# 038 带页面登录态的下载（TICKET-065）装机案例

日期：2026-11-29 · 版本：1.5.30（`CLIENT_REV` 69）· 装机方式：`remove_bundle` + `install_bundle 1.5.30.tgz`
夹具：`tmp/live-page-session-server.mjs`（监听 `http://127.0.0.2:24680`；`/login` 种 `demo_session=ok; Path=/; HttpOnly; SameSite=Lax`，`/files/report.pdf` 带 Cookie 200 / 不带 401，`/files/locked.pdf` 恒 401，每次请求打印 `cookie` / `no-cookie`）
前置：配置里把 `downloads.pageSession` 打开（本机写进 profile 的 `cordis.patch.yml`，`downloads` 属于 `restart`，**完整重启 DSH** 后生效）；面板里 `browser_open http://127.0.0.2:24680/login` 让该标签持有登录态。

## 1. 结论

| 编号 | 场景 | 结果 |
| --- | --- | --- |
| M0 | 配置关时请求页面会话：`browser_download { url:"/files/report.pdf", withPageSession:true }` | ✅ `Download failed at disabled: page-session downloads are off. …`——零审批、零页面请求（夹具日志没有该 URL），提示要么去设置打开 `downloads.pageSession`，要么退回普通下载 |
| M1 | 打开开关并重启后：`browser_download { url:"http://127.0.0.2:24680/files/report.pdf", withPageSession:true }` | ✅ 首次弹确认条（download 类、`target.pageSession:true`，文案区分「用当前页面的登录态…」）；人点允许后回执 `Saved downloads/report.pdf (2048 bytes, sha256 b3ede5ec…) from the page session`；夹具日志 `GET /files/report.pdf cookie` |
| M2 | 对照：同一 URL 的普通下载 `browser_download { url:"…/files/report.pdf" }` | ✅ 宿主 fetch 没有页面 Cookie：回执 `the server answered 401 Unauthorized` 且未写盘；夹具日志 `GET /files/report.pdf no-cookie` |
| M3 | 登录态不足：`browser_download { url:"…/files/locked.pdf", withPageSession:true }` | ✅ `http: the page session is not signed in for this file (the server answered 401). Sign in inside the panel, then retry.`，未写盘 |
| M4 | 页面读不到（跨源/无 CORS/连接失败）：`browser_download { url:"http://127.0.0.2:24681/files/x.pdf", withPageSession:true }` | ✅ `connect: the page could not read the file: Failed to fetch. A page-session download only works for same-origin files, or sites that allow CORS for this page; a CSP connect-src can also block it.`，未写盘 |
| M5 | 落盘核对：读 `downloads/report.pdf` + `browser_files { kind:"download" }` | ✅ 文件 2048 B、`%PDF-1.4` 开头、宿主重算 sha256 与回执一致；`browser_files` 列出 `downloads/report.pdf — 2.0 KB · 2026-11-29 10:15` |
| M6 | 同站点第二次页面会话下载（M3 之后） | ✅ 不再弹确认（本会话本站已授权）；只有页面侧失败仍按稳定文案返回 |

## 2. 回执原文

```text
> browser_download { url:"http://127.0.0.2:24680/files/report.pdf", withPageSession:true }   # M0：开关还关着
Download failed at disabled: page-session downloads are off. The user can enable them in settings (downloads.pageSession), or this call can stay a plain download, which carries no cookies.

Nothing was saved. Do not describe the file contents; report the failure instead.

> browser_download { url:"http://127.0.0.2:24680/files/report.pdf", withPageSession:true }   # M1：开关打开 + 重启
Saved downloads/report.pdf (2048 bytes, sha256 b3ede5ec1b038a49b8d83725a546d314502047dd204ca9ea906a4a4a228d13e4) from the page session

> browser_download { url:"http://127.0.0.2:24680/files/report.pdf" }                          # M2：普通下载
Nothing was downloaded: the batch was refused before any transfer (1 url(s)).
Failed:
* http://127.0.0.2:24680/files/report.pdf — http: the server answered 401 Unauthorized
Those files were not saved; say so instead of describing them.

> browser_download { url:"http://127.0.0.2:24680/files/locked.pdf", withPageSession:true }     # M3
Nothing was downloaded: the batch was refused before any transfer (1 url(s)).
Failed:
* http://127.0.0.2:24680/files/locked.pdf — http: the page session is not signed in for this file (the server answered 401). Sign in inside the panel, then retry.
Those files were not saved; say so instead of describing them.

> browser_download { url:"http://127.0.0.2:24681/files/x.pdf", withPageSession:true }          # M4
Nothing was downloaded: the batch was refused before any transfer (1 url(s)).
Failed:
* http://127.0.0.2:24681/files/x.pdf — connect: the page could not read the file: Failed to fetch. A page-session download only works for same-origin files, or sites that allow CORS for this page; a CSP connect-src can also block it.
Those files were not saved; say so instead of describing them.

> browser_files { kind:"download", limit:5 }                                                   # M5
2 file(s) in the workspace, newest first (0 screenshot(s), 2 download(s)).
* [download] downloads/report.pdf — 2.0 KB · 2026-11-29 10:15
* [download] downloads/download-1795849460075 — 577 B · 2026-11-28 15:04
```

夹具请求日志（证明「页面带 Cookie」与「宿主不带 Cookie」是两种通道）：

```text
[2026-11-29T02:15:31.827Z] GET /login no-cookie
[2026-11-29T02:15:35.614Z] GET /login no-cookie
[2026-11-29T02:15:44.105Z] GET /files/report.pdf cookie        # M1 页面会话
[2026-11-29T02:15:59.146Z] GET /files/report.pdf no-cookie     # M2 宿主 fetch
[2026-11-29T02:16:03.980Z] GET /files/locked.pdf cookie        # M3 页面会话但服务端仍 401
```

## 3. 验收期发现

1. **开关关着时是真正的「零动作」**：M0 的拒绝发生在执行前（`stage:"disabled"`），没有弹确认条、也没有任何请求到夹具；这比「先弹条再失败」对用户更友好，单测也断言了 `approvals === 0`、`pageDownload === 0`。
2. **`downloads` 是 `restart` 类配置**：改完必须完整重启 DSH；只重装 tgz 或只切插件启停都不会让宿主用新配置（本案例重启两次：一次换 `CLIENT_REV` 69 客户端，一次开 `pageSession`）。
3. **审批归在既有的 `download` 类**：页面会话下载与普通下载共享「每个站点首次写动作确认」的授予；回执 `via:"page-session"` 是唯一区分两种通道的字段，`browser_timeline` 与 render 都能看到。
4. **页面侧读失败无法细分 CORS / CSP / 网络**（探针 Q3/Q4 已证实浏览器不给区分信息）：统一 `stage:"page_fetch"` + 引导文案，把「同源或站点放行 CORS」「CSP `connect-src` 也可能拦」写在同一句里。
5. **单 URL 全失败沿用了批量文案**：M2/M3/M4 的抬头是 `Nothing was downloaded: the batch was refused before any transfer (1 url(s)).`——这是 1.5.27 批量下载路径的既有文案，单文件时读起来略怪，但不影响语义；本 ticket 不改它（避免把发布改动扩到下载文案）。

## 4. 已知边界（验收时再次确认）

- 继承 TICKET-063 探针结论：同源可读；跨源需要站点返回精确 `Access-Control-Allow-Origin: <页面源>` + `Access-Control-Allow-Credentials: true`；CSP `connect-src` 可拦；302 到 CDN 的下载多半读不到。
- Cookie 值不出浏览器：面板页面带自己的登录态去读，插件和模型都拿不到 Cookie 文本；`document.cookie` 也看不到 HttpOnly。
- 信任边界：字节是页面交给宿主的（恶意页面理论上能在页面上下文里改写 `fetch`）；因此默认关、逐站点确认、上限 `min(downloads.maxBytes, 8 MiB)`、HTML 冒充文档与页面自称字节数不符都会被拒。
- 人工相位是会话级的（与 TICKET-064 一致）：`pageDownload` 属于 `READ_TYPES`，`needs_human` 下属于「读」的放行范围，超时走 `bridge_timeout`（可重试，不会报 `action_unknown`）。

## 5. 复跑步骤

1. 启动夹具：`node tmp/live-page-session-server.mjs`（确认 `http://127.0.0.2:24680/login` 200）。
2. 配置 `downloads.pageSession: true` 后**完整重启 DSH**；`browser_open http://127.0.0.2:24680/login`。
3. 依次跑 M0（关掉开关时）/M1/M2/M3/M4；M1 首次需要在面板确认条上点「本会话允许本站」。
4. 核对 `downloads/report.pdf` 的字节与 sha256（`node -e` 或 `browser_files`），以及夹具日志里的 `cookie` / `no-cookie`。
