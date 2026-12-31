# 2.4.3 发布说明

2.4.3 修 2.4.2 装机后暴露出的第二个真机故障：**`browser_*` 工具仍全部报 `bridge_timeout`，且面板页签显示 `ERR_UNSAFE_PORT`**。根因不在 discovery（2.4.2 的注入作用域修复是必要的一步），而在桥绑定的端口：`bridge.port: 0` 让系统在 Windows 上把回环端口分到了 **6668**（Chromium 的阻止端口列表里的一个，ieftf/IRC 备用端口段），DSH 面板是 Electron `<webview>`，Chromium 网络栈直接拒绝连接该端口，桥其实在监听，面板永远连不上，工具侧只能等到 `bridge_timeout`。这不是插件能通过改 discovery 解决的，而是端口选择问题。

这一版在 `Bridge.#listen()` 里做两件事：

- **自动模式（`port: 0`，默认）跳过 Chromium 阻止端口**：监听后读回真实端口，若落在阻止列表里立即关闭并重新 `listen`（最多 40 次尝试，每次最多 10 次 `EADDRINUSE` 重试，间隔 10ms）；把真正的端口写回 `#port` 并同步 `#origin`。日志写 `bridge port <n> is blocked by Chromium; picking another`。
- **显式配置的端口不绕过**：用户写死 `bridge.port: 6668` 时保持原语义（照绑、不改端口），这样「我明确要这个端口」与「系统随便挑的」两种意图都被尊重，且不会在设置页/文档没改的情况下静默换端口。README 的排障表提示改回 `0` 或换端口。

没有新增工具（仍 20 个），没有新增配置键（仍 32 个），没有错误码变化（仍 21 个）。

## 1. 发布物

| 项 | 值 |
| --- | --- |
| 包 | `dsh-plugin-agent-browser` @ **2.4.3** |
| 版本 | **2.4.3** |
| 产物 | `dist/dsh-plugin-agent-browser/dsh-plugin-agent-browser-2.4.3.tgz`，469,640 B / 37 文件；sha256 `3cc2557e333ffc33fbffbaa41d196ad594519f5fda97e08f1705d61e9b187830` |
| 单测 | **645 / 645** |
| 单测文件 | 57 |
| 配置字段 | 32（未变） |
| 工具 | 20（未变） |
| 错误码 | 21（未变） |

改动的文件：

- `plugin/bridge.js` —— 新增导出 `CHROMIUM_BLOCKED_PORTS`（Chromium `net/base/port_util.cc` 的 `kRestrictedPorts` 全量，含 6668、6000、6665–6667、6669、6697、10080 等 80 个端口）与 `isChromiumBlockedPort(port)`；`Bridge` 新增私有 `#autoPort`（仅 `port === BRIDGE_PORT` 即 0 时为真）与 `#blockedPorts`（构造参数 `blockedPorts` 可注入，测试用 seam，默认用内置 Set）；重写 `#listen()`：自动模式下读到被阻止端口就关闭重挑，显式端口原样保留；`EADDRINUSE` 自动重试 10 次；关闭竞争下正确清理；最终把真实端口写回 `#port` 并生成 `#origin`。
- `plugin/apply.js` —— `HOST_REV` 46 → 47。
- `plugin/test/bridge.test.mjs` —— 新增 4 例：阻止端口表覆盖 6668 与 Chromium 代表性端口、非阻止端口返回 false；OS 自动挑的端口不在阻止列表且 origin 一致；自动模式挑到被阻止端口时关闭并重挑（断言 `seen` 3 次、最终端口为第三次、日志 `blocked by Chromium` 恰好 2 条）；显式端口即使被标为阻止也保持不变。import 增加 `node:net` 的 `createServer as createNetServer` 与 `CHROMIUM_BLOCKED_PORTS` / `isChromiumBlockedPort`。
- `dist/dsh-plugin-agent-browser/package.json` —— `version` 2.4.2 → 2.4.3；`engines.dsh` 保持 `>=0.2.2-rc.3 <0.5.0`。
- `README.md` / `README.en.md` —— 版本 badge、安装示例、单测数 641 → 645、工程化底座一行补充「自动避开 Chromium 阻止端口」、发布说明链接指向 2.4.3。
- `dist/dsh-plugin-agent-browser/README.md`（随包用户手册）—— 完整字段表 `bridge.port` 一行补充自动避让与显式端口不绕过的说明；排障表新增 `bridge_timeout` + `ERR_UNSAFE_PORT` 一行。
- `docs/README.md` —— 收录本发布说明与 `docs/release/release-notes-2.4.1.md`、`docs/release/release-notes-2.4.2.md`。

## 2. 安装 / 升级

1. `plugin_manager remove_bundle target="dsh-plugin-agent-browser"`（同版本号重装会报 `already-installed`；当前装机是 2.4.2）。
2. `plugin_manager install_bundle target="…/dsh-plugin-agent-browser-2.4.3.tgz"`。
3. **重启 DSH 或刷新页面**（宿主半 `HOST_REV` 45 → 47，需重新加载插件；客户端 `CLIENT_REV` 未变，面板页签无需强刷）。

YAML 不需要改：没有新键，`config` 原样保留。

## 3. 行为变化

| 之前 | 现在 |
| --- | --- |
| `bridge.port: 0` 时系统分到 6668，桥在监听但 Chromium webview 拒绝连接，面板永远连不上，所有 `browser_*` 报 `bridge_timeout` | `bridge.port: 0` 时监听后若端口在 Chromium 阻止列表里，关闭重挑，直到避开；工具与面板正常连接 |
| 端口只在启动时绑一次，失败或不可达没有重选 | 自动模式下最多 40 次避让尝试、每次端口占用最多 10 次重试（10ms 间隔） |
| 显式 `bridge.port` 与自动端口无区别 | 显式端口保持原样（含被阻止端口），自动端口才会避让 |
| 单测 641 / 57 个文件 | 645 / 57 个文件 |

## 4. 新增的测试

- `Chromium blocked ports cover the port that broke DSH 0.4 (6668)` —— 阻止表含 6668 及 6000/6665–6667/6669/6697/10080；常见正常端口 5258/9001/4321/18443 为 false；表是数组。
- `an OS-picked bridge port is never on Chromium's blocked list` —— 默认自动端口 > 0 且不在阻止表，`origin` 与 `port` 一致。
- `a blocked auto-picked port is closed and re-picked` —— 注入 `blockedPorts.has` 前两次为真，断言最终绑定第三次到的端口、日志两条「blocked by Chromium」。
- `an explicitly configured port is kept even if it is on Chromium's list` —— 显式端口照原样保留。

## 5. 已知限制

1. **端到端已复验通过，但「人在别处」的 `panel_not_open` 分支仍是按设计报错、不自动抢窗**：2.4.3 装机到 DSH Desktop 0.4.0-rc.1 后，先确认桥绑到 **13881**（Chromium 安全端口，6668 已不再监听）、discovery 200、`/health` `clients: 1`，日志 `dispatch → openTabIn → dispatch abandoned → settled ok:false` 走完整条链路并返回明确错误（当时桌面窗口停在别的会话，本会话面板不在屏幕上，故按设计 `panel_not_open`）。随后在另一个全新启动的 DSH 实例（2026-12-31，GUI `127.0.0.1:3484`）上复验：桥自动分到安全端口 **3485**（再一次避开 6668），discovery 200，`/health` `clients: 2`，**`browser_open https://example.com` 返回 `Opened https://example.com/ — Example Domain`，`browser_snapshot` 返回 gen 1 / 1 refs / 8 lines / 19 nodes walked / 924 B（含页面正文与 `[ref=e1]`/`loc`）**——`browser_open` / `browser_snapshot` 端到端链路确认可用。
2. 阻止端口表是 Chromium 源码 `kRestrictedPorts` 的一份**静态快照**（2026-12-29 抄录），不是运行时询问 Chromium。若未来 Chromium 增删列表，需要手动同步 `plugin/bridge.js` 的 `CHROMIUM_BLOCKED_PORTS`。
3. 显式把 `bridge.port` 设成 6668 等阻止端口时**不会**自动改端口，仍会复现 `ERR_UNSAFE_PORT`；请改回 `0` 或换一个端口。
4. 其余同 2.4.2（discovery 注入作用域修复；磁盘恢复推迟、跨域 iframe 手势不记录等未变）。

## 6. 验收

| 项 | 结果 |
| --- | --- |
| 单测 | 645 / 645（57 个文件） |
| `check-docs` / `audit` | 全绿 |
| 兼容矩阵 | `engines.dsh` `>=0.2.2-rc.3 <0.5.0` 未变；显式端口语义与旧宿主 discovery 分支由单测覆盖 |
| 真机 | 2.4.2 在 0.4.0-rc.1 上定位到 6668 与 `ERR_UNSAFE_PORT`。2.4.3 装机后：桥监听 `127.0.0.1:13881`（不在阻止表内，6668 不再监听）、`/agent-browser/discovery` 200、`/health` `clients: 1`、无 `ERR_UNSAFE_PORT` 连接失败；同一次窗口停在其它会话时 `browser_open` 按设计返回 `panel_not_open`（非 `bridge_timeout`）。**2026-12-31 新启 DSH 实例复验通过**：桥自动分到安全端口 3485、discovery 200、`clients: 2`，`browser_open https://example.com` 成功打开、`browser_snapshot` 返回 gen 1 / 1 refs / 8 lines / 19 nodes / 924 B |

## 7. 回滚

回到 2.4.2：`plugin_manager remove_bundle` 后安装 `dist/dsh-plugin-agent-browser/dsh-plugin-agent-browser-2.4.2.tgz`（`467,728 B / 37 文件`，sha256 `c988897494e5798296cec35e366e035c6644ad8e92620272f314581a5577fba9`）。注意 2.4.2 在 DSH 0.4 上仍会因系统分到 6668 而 `bridge_timeout`，回滚只适用于排查其它变量的情形。

更远的回滚基线：2.4.1（`466,035 B / 37 文件`，sha256 `ef1dd817616b2a63b0b33c31467dec77f71fb0ebfef1b366cc8e69c4254d5096`）、2.4.0（`465,963 B / 37 文件`，sha256 `d86d2147348e1277321d13c44a0aef053d0a8792eec2429f186e55562a0bab20`）。
