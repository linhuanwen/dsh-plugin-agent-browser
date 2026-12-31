# discovery 路由带有效登录凭据返回空 400：调查记录（2026-12-29）

- 目的：排查 `browser_*` 工具全部报 `bridge_timeout` 的根因，只做定位，不修改插件代码
- 环境：DeepSeek Harness Desktop，`http://127.0.0.1:5258`，插件版本 2.4.1（仓库 `plugin/` 与 profile 安装副本 SHA256 一致）
- 方法：用本机浏览器会话 cookie 直接请求 `GET /agent-browser/discovery`，对照无 cookie / 跨站 / 首页请求，并静态追宿主源码调用链

## 结论摘要

| # | 问题 | 结论 |
|---|---|---|
| Q1 | 路由是否注册成功 | ✅ 已注册。无 cookie → `401 unauthorized`，跨站 `sec-fetch-site: cross-site` → `403 forbidden`（都不是 404；路由和鉴权前的校验都在） |
| Q2 | 带有效 cookie 返回什么 | ❌ **`400`，响应体为空**（`Content-Length: 0`）。首页 `GET /` 带同一 cookie 返回 `200`，说明 cookie 本身有效，不是登录问题 |
| Q3 | 400 是谁返回的 | ⚠️ DSH `WebServer` 源码里只有 handler 抛异常时才会兜底成空 400；据此推断异常出在 `registerDiscovery` 的 handler 里，或其前置 `webserver/request` 监听器里 |
| Q4 | 插件 handler 做了什么 | `plugin/apply.js:399` `registerDiscovery(ctx, bridge, log)` → `plugin/apply.js:422` `const connection = ctx.get?.('connection')` → `plugin/apply.js:428` `const admission = admit(request)`。鉴权已通过，写到这里抛错即会被兜底成 400 |
| Q5 | 是否与历史同类故障相同 | ⚠️ 不同。`docs/tickets/029-discovery-registration-race.md` 的旧问题是 `registerDiscovery()` 一次取不到 webServer 就永久 no-op（全 404/超时）；1.3.7 已改成 `ctx.inject(['webServer'], ...)` 等待注册并用 `ctx.get?.('connection')` 现取。本轮路由确实在，是 handler 执行期抛错 |

**判定：路由注册和鉴权都没问题，故障点在 discovery handler 的 `connection`/`admit` 这一段（或其前置请求监听器）抛了异常；只靠静态阅读已到尽头，下一步需抓真实异常栈。**

## 证据原文

### 直接请求对照

```text
GET /agent-browser/discovery  无 cookie                        → 401 "unauthorized"
GET /agent-browser/discovery  cookie（本机会话）               → 400 ""（空 body）
GET /agent-browser/discovery  cookie + Origin 同源             → 400 ""
GET /agent-browser/discovery  cookie + sec-fetch-site:cross-site → 403 "forbidden"
GET /                          同一 cookie                     → 200
```

- cookie 名/格式：`dsh-auth-<sha256("127.0.0.1:5258").base64url>`，值 `v1.<payload>.<sig>`；payload 含 `version:1, deviceKind:"desktop", nonce, authority:"127.0.0.1:5258", issuedAt, expiresAt`。
- 探针脚本：`D:\dsh-temp\probe-11.cjs`（临时文件，不在仓库内）。

### 路径上的相关代码

`plugin/apply.js`：

```js
311  export const DISCOVERY_PATH = '/agent-browser/discovery'
399  function registerDiscovery(ctx, bridge, log) {
422        const connection = ctx.get?.('connection')
428        const admission = admit(request)
```

`C:\Users\林焕文\.dsh\profiles\desktop\node_modules\dsh-plugin-agent-browser\` 下的 `apply.js`/`bridge.js`/`client.js`/`tools.js` 与仓库 `plugin/` 下同名文件 SHA256 完全一致。

### 已排除的猜测

- 路由未注册 / 404：排除（不是 404）。
- 登录凭据失效：排除（同一 cookie 能访问 `GET /` 200；无 cookie 是 401 说明凭据解析器本身能识别）。
- Host/Origin/跨站校验：排除（直接构造同源 Origin 仍是 400；跨站被正确拦成 403）。
- `ctx.get('connection')` 在插件上下文里拿不到：未排除，但现在是「拿到后抛错」还是「`ctx.get` 本身抛错」还没有区分。
- `connection.admit(request)` 内部抛错（如 token login 准入/设备识别、`readBrowserDeviceDetails`、认证 provider `authenticate` 链）：未排除。
- 有别的插件的 `webserver/request` 监听器先抛错：未排除。

## 建议的下一步（未执行）

1. 在 profile 的 `apply.js`（`C:\Users\林焕文\.dsh\profiles\desktop\node_modules\dsh-plugin-agent-browser\apply.js`）的 discovery handler 外层临时加 `try/catch`，把 `error` 和 `error.stack` 写到 `D:\dsh-temp\discovery-err.log`（或插件自己的 log），重载插件/重启 Desktop 后再请求一次，拿到真实异常栈。
2. 如果日志显示不在 handler 内，再在 `webserver/request` 监听器或宿主 `Connection.authentication` 的 provider 链上加同样的临时 catch，确认是哪一层抛的。
3. 拿到异常栈后再决定是插件侧修复（例如把 `ctx.get`/`admit` 的调用方式改成兼容 DSH 0.4 的写法）还是需要反馈宿主兼容问题。
