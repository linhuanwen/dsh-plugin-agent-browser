# 2.4.2 发布说明

2.4.2 修一个 DSH 0.4 上的真机故障：**`browser_*` 工具全部报 `bridge_timeout`**。根因不在浏览器面板，而在插件提供给面板的 discovery 路由：2.4.1 在 DSH 0.4 上能被加载、面板也能打开，但插件在 `registerDiscovery` 里用插件自己的上下文读 `connection` 并调用 `admit(request)`。DSH 0.4 的 `connection.admit` 会进一步走 `connection.authentication` 校验浏览器登录，而 Cordis 按「读取服务的上下文」解析属性，插件上下文没有声明 `connection.authentication` 依赖，于是调用抛 `cannot get property "connection:authentication" without inject`；宿主 WebServer 把 handler 异常兜底成**空 400**，面板拿不到桥地址，只能一直等，工具侧表现为 `bridge_timeout`。

这一版按 DSH 官方模式（与 `dshmarket` 相同）在 `registerDiscovery` 里用 `ctx.inject(['connection', 'connection.authentication'], …)` 建一个带声明的作用域，从该作用域读 `connection` 再调用 `admit`；没有该注册表的旧宿主继续走本上下文 + legacy `requestRejection`，两者都没有时仍报 `discovery_unavailable`。没有新增工具（仍 20 个），没有新增配置键（仍 32 个），没有错误码变化（仍 21 个）。

## 1. 发布物

| 项 | 值 |
| --- | --- |
| 包 | `dsh-plugin-agent-browser` @ **2.4.2** |
| 版本 | **2.4.2** |
| 产物 | `dist/dsh-plugin-agent-browser/dsh-plugin-agent-browser-2.4.2.tgz`，467,728 B / 37 文件；sha256 `c988897494e5798296cec35e366e035c6644ad8e92620272f314581a5577fba9` |
| 单测 | **641 / 641** |
| 单测文件 | 57 |
| 配置字段 | 32（未变） |
| 工具 | 20（未变） |
| 错误码 | 21（未变） |

改动的文件：

- `plugin/apply.js` —— `HOST_REV` 45 → 46。`registerDiscovery()` 新增一个 `ctx.inject(['connection', 'connection.authentication'], …)` 作用域并保存 `gateCtx`；每个请求从 `(gateCtx ?? ctx).get('connection')` 取连接服务，再用宿主期望的 admission facts（把请求的 path-only `url` 绝对化，保留 method/headers/socket）调用 `admit()`；对象返回里 `rejection` 为数字才拒绝、`{ peer }` 视为通过、其余非对象（如 `undefined`）按 fail-closed 403；`admit` 抛错记日志并按 403 拒绝；`requestRejection` 旧宿主分支保留。disposer 统一先摘路由再 `disposeGate()`，webServer 晚到或等待注入失败时也不泄漏作用域。
- `plugin/test/lifecycle.test.mjs` —— 新增 4 条用例覆盖：通过注入作用域走 `admit` 成功且 facts（绝对 url、method、cookie、socket）正确；`admit` 抛错 / 返回 401/403/503 / 返回 `undefined` 的拒绝与 fail-closed 映射；legacy `requestRejection` 宿主继续可用；既无 `connection` 也无 gate 时仍 503 `discovery_unavailable`。
- `dist/dsh-plugin-agent-browser/package.json` —— `version` 2.4.1 → 2.4.2；`engines.dsh` 保持 `>=0.2.2-rc.3 <0.5.0`。
- `README.md` / `README.en.md` —— 版本 badge、安装示例、单测数 637 → 641、单测文件 57（未变）、发布说明链接。
- `docs/README.md` —— 收录本发布说明与 `docs/research/2026-12-29-discovery-400-probe.md`。
- `docs/research/2026-12-29-discovery-400-probe.md` —— 空 400 的调查记录（只定位、不改代码）。

## 2. 安装 / 升级

1. `plugin_manager remove_bundle target="dsh-plugin-agent-browser"`（同版本号重装会报 `already-installed`）。
2. `plugin_manager install_bundle target="…/dsh-plugin-agent-browser-2.4.2.tgz"`。
3. **刷新 DSH 页面**（客户端 bundle 未变，但宿主半更新后需重新加载插件）。

YAML 不需要改：没有新键，`config` 原样保留。

## 3. 行为变化

| 之前（DSH 0.4） | 现在 |
| --- | --- |
| discovery handler 调 `connection.admit` 抛 `without inject`，宿主兜底空 400；面板取不到桥地址，所有 `browser_*` 报 `bridge_timeout` | discovery 在声明了 `connection.authentication` 的注入作用域里调用 `admit`，返回 200 与桥地址/令牌，工具正常连接 |
| `admit` 异常时外层无捕获，直接落到宿主的空 400 | 捕获并 fail-closed 返回 403 `forbidden`（不把桥令牌交给未验证调用方） |
| `admit` 返回 `undefined` 被当成「无 rejection」放行 | 视为非通过，返回 403 `forbidden` |
| 单测 637 / 57 个文件 | 641 / 57 个文件 |

## 4. 新增的测试

- `discovery admits through the injected connection scope on DSH 0.4` —— 假宿主必须经注入作用域才给 `connection`，断言 200、`mark`、`admit` 恰好一次，且传入的 facts 带绝对 `url`（`http://127.0.0.1:5258/agent-browser/discovery?x=1`）、原 `method`、`headers.cookie` 与 `socket`。
- `discovery maps admission rejections and fails closed when admit throws` —— `admit` 抛 `cannot get property "connection:authentication" without inject` 时 403；401/403/503 分别映射 `unauthorized` / `forbidden` / `discovery_unavailable`；返回 `undefined` 时 403。
- `discovery keeps working with a legacy requestRejection host` —— 注入作用域保持冷启（旧宿主的注册表没有 `connection.authentication`），`requestRejection` 首次 `undefined` → 200、第二次 401 → `unauthorized`。
- `discovery still answers 503 with neither connection service nor gate` —— 两者都没有时 503 `discovery_unavailable`。

## 5. 已知限制

1. **真机只确认了 discovery 这一半**：2.4.2 装机到 DSH Desktop 0.4.0-rc.1 后，`/agent-browser/discovery` 从空 400 恢复为 **200**（返回桥 origin、端口与令牌），2.4.2 的注入作用域修复有效。但工具仍 `bridge_timeout`：桥被系统分到端口 **6668**（Chromium 阻止端口表里的一个），面板页签报 `ERR_UNSAFE_PORT`，桥在监听而面板连不上。该故障与 discovery 无关，已由 2.4.3 的自动端口避让修复并在真机上确认。
2. 其余同 2.4.1（DSH 0.4 兼容修复；磁盘恢复推迟、跨域 iframe 手势不记录等未变）。

## 6. 验收

| 项 | 结果 |
| --- | --- |
| 单测 | 641 / 641（57 个文件） |
| `check-docs` / `audit` | 全绿 |
| 兼容矩阵 | `engines.dsh` `>=0.2.2-rc.3 <0.5.0` 未变；旧宿主 `requestRejection` 分支由单测覆盖 |
| 真机 | 2.4.1 在 0.4.0-rc.1 上复现 discovery 空 400 与 `bridge_timeout`；2.4.2 装机后 discovery 返回 200（修复确认），但桥绑到 6668 导致面板 `ERR_UNSAFE_PORT`、工具仍 `bridge_timeout`（由 2.4.3 修复） |

## 7. 回滚

回到 2.4.1：`plugin_manager remove_bundle` 后安装 `dist/dsh-plugin-agent-browser/dsh-plugin-agent-browser-2.4.1.tgz`（`466,035 B / 37 文件`，sha256 `ef1dd817616b2a63b0b33c31467dec77f71fb0ebfef1b366cc8e69c4254d5096`）。注意 2.4.1 在 DSH 0.4 上会再次出现 discovery 空 400 / `bridge_timeout`，回滚只适用于想先退回 0.2/0.3 或排查其它变量的情形。

更远的回滚基线：2.4.0（`dist/dsh-plugin-agent-browser/dsh-plugin-agent-browser-2.4.0.tgz`，`465,963 B / 37 文件`，sha256 `d86d2147348e1277321d13c44a0aef053d0a8792eec2429f186e55562a0bab20`）。
