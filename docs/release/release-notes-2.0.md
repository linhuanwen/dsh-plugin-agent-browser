# 2.0.0 发布说明（两种联网形态）

> 目的：把 2.0.0 说清楚——它只做两件事，都是关于「agent 什么时候该动浏览器」：**后台模式的触发硬规则**（TICKET-069）与**会话级的形态开关**（TICKET-070）。没有新增工具（仍 20 个）、没有新增错误码（仍 21 个）、没有改通道与快照格式。
>
> 为什么是 2.0 而不是 1.5.34：这是第一次让插件**按配置与会话状态改变 agent 的行为**——1.5.x 的每项能力都是「多一个工具 / 多一个参数」，agent 想用就用；2.0.0 起插件会**拒绝**一次 `web_fetch`、会**改写**系统提示词段落。行为面从「能力」扩到「约束」，按 semver 该走大版本。
>
> 日期：2026-11-29。适用对象：DSH **Desktop**，宿主实测 `0.2.2-rc.5`。上一版基线：1.5.33。

## 1. 发布物

| 项 | 值 |
|---|---|
| 包名 / 版本 | `dsh-plugin-agent-browser` @ **2.0.0**（1.5.33 + TICKET-069 后台浏览器触发硬规则 + TICKET-070 会话级联网形态开关，见 §3） |
| 产物 | `dist/dsh-plugin-agent-browser/dsh-plugin-agent-browser-2.0.0.tgz`，435,782 B / 36 文件；sha256 `85db78a94d5a000bb2dc05681d51657a6f83d60fc2a67181ef21352ecd7a0265` |
| 许可 / 元数据 | `license: MIT`、`private: false`、`engines.dsh: ">=0.2.2-rc.3 <0.3.0"`、peer `@deepseek-ai/schemastery ^3.19.0` |
| 新增源文件 | `plugin/trigger.js`（默认清单 17 条、`normalizeSitePattern`、`matchedSite`、`decideFetch`、`refuseFetchReason`、`triggerText`）；`plugin/browse.js`（`BROWSE_SECTION` 段落、`parseBrowseInput` 别名表、`stickyShow`、`registerBrowseCommand`） |
| 改动的源文件 | `plugin/config.js`（`trigger` 组 + `DEFAULT_TRIGGER`）、`plugin/index.js`（`Config.trigger`）、`plugin/apply.js`（`HOST_REV` 39→40、`TRIGGER_SECTION` 3051、`registerTriggerPrompt`、`createTriggerGuard`、`registerBrowsePrompt`、gate 增 `modeOf`）、`plugin/bridge.js`（`#modes` + `/mode` + 三个读路径的 `mode`）、`plugin/tools.js`（`send` 用 `stickyShow`）、`plugin/client.js`（`CLIENT_REV` 72→74、头部按钮 `order: -5`、面板内同款开关、`__dshAgentBrowserModeButton` 自检钩子、`console-message` 上行、`stampAgentInput`）、`plugin/inject/guards.js`（`REV` 5→6、四类 trusted 输入上报） |
| 单测 | `557 / 557` 通过（`node --test plugin/test/*.test.mjs`）；新增 `trigger-rules.test.mjs` 12 例、`browse-mode.test.mjs` 16 例、`mode-button.test.mjs` 4 例、`guards.test.mjs` 补 4 例 |
| 单测文件 | 51 个（`plugin/test/*.test.mjs`） |
| 文档一致性 | `node tools/check-docs.mjs` 七项全绿（配置字段 28、工具 20、YAML 17 顶层字段、decisions 12、B11、file:line 12、打包清单：9 个 inject 脚本 + 18 个宿主模块 + `dist/package.json` files） |

## 2. 安装 / 升级 / 卸载

```powershell
plugin_manager install_bundle target="D:\...\dist\dsh-plugin-agent-browser\dsh-plugin-agent-browser-2.0.0.tgz"
plugin_manager list_plugins   # 目标行：include:agent-browser-panel / enabled true / fiberPhase active
```

- 装完**刷新一次 DSH 页面**：`CLIENT_REV` 72→74（会话头部按钮与「人一碰就让位」的上行都在客户端 bundle 里），不刷新看不到新按钮；若刷新后仍是旧行为，完整重启 DSH（bundle 缓存会复用已执行过的旧模块）。
- 装完**再刷新一次页面**让页面里的 `guards.js` 重新注入：`REV` 5→6，已打开的页面还跑着旧脚本，`browser_open` 一次即可重注。
- 升级保留 profile 里的 `config` 行。**2.0.0 的两个新键都有默认值**（`trigger.mode: 'hard'`、`trigger.sites: []`），不写也会生效——也就是说升级后后台模式立刻开始拦那 17 个站点的 `web_fetch`。不想要就显式写 `trigger.mode: 'off'`。
- 同版本重装需 `remove_bundle` 再 `install_bundle`（同版本会被「already installed」挡回）。

## 3. 行为变化（会让人「咦」的地方）

| 变化 | 1.5.33 | 2.0.0 | 影响 |
|---|---|---|---|
| `web_fetch` 打清单站点 | 照发，拿回空壳或登录页 | `trigger.mode: 'hard'` 时**直接拒绝**，回执写明「请求未发出」并指路 `browser_open` | 17 个站点（5 地图 + 8 电商票务 + 大众点评 + 微博/小红书/知乎）省掉一次注定失败的往返；同会话同站点被拒 2 次后第 3 次放行，`trigger.mode: 'off'` 完全回 1.5.33 |
| 系统提示词段落 | 两段（routing 3050） | 三段（mode 3049 / routing 3050 / trigger 3051），且**按会话互斥**：`watch` 会话里 trigger 段自动退场 | 切模式会改提示词前缀，那一次调用要重算 KV |
| 面板可见性 | `activation: always` 每条命令都把面板拉到最前 | `watch` 模式下 `always` 自动降为 `once`（开着就不动，关掉的下次再开）；`manual` 仍是 `manual` | 五十步任务不再五十次抢焦 |
| 你在面板里动手 | 只有点「我来接管」才切相位 | `pointerdown`/`keydown`/`paste`/`dragstart` 一到就切 `taken_over`，agent 随即停手 | 不用先点按钮；滚动与悬停不算；`browser_pick` 的那一下豁免 |
| 会话标题旁 | 无 | 多一个按钮：`后台搜索` ⇄ `协作浏览`；点成协作会顺手把面板展开。放进标题行的**前置段**（`order: -5`），因为它右边的区域会被标题行裁掉；面板顶部的状态条里还有一枚同样的开关兜底 | 一个对话一套姿态，不影响别的会话 |
| `/browse` 命令 | 无 | `/browse`（进协作）、`/browse off`（回后台）、`/browse watch`；拼错报 `unknown argument` | 命令结果只给人看，不进模型历史 |
| 配置字段 | 26 | **28**（`trigger.mode`、`trigger.sites`） | 设置页多一组「后台联网规则」 |
| 单测 | 521 | **557** | 新增 36 例 |

## 4. 两个新开关怎么工作（用户视角）

**后台联网规则（`trigger`）**：默认 `hard`。agent 在后台模式下先判断、再行动——本地页/loopback 直接 `browser_open({path})`；命中清单直接开浏览器、不浪费一次 `web_fetch`；已知静态站先 `web_fetch`；只在三种结果上升级（正文 <200 字 / 403·429·503 或挑战页 / 明确「请启用 JavaScript」），404 与网络层失败**不升级**。清单是配置：留空 = 内置 17 条，写了就整表替换；`host` 覆盖子域，`host/path` 按段对齐。`hint` 只写提示词不拦，`off` 完全关闭。

**形态开关（`route` / `watch`）**：默认 `route`（后台搜索）。点会话标题旁的按钮或打 `/browse` 就进 `watch`：提示词换成「能用浏览器就用」，后台的站点拦截同时失效，面板开着并且尽量不被抢走。再点一次回 `route`。状态按会话记，**不落盘**——重启 DSH 后回 `route`。

## 5. 已知限制与未验证项

- **形态不持久化**：换会话、重建面板都保留，但 DSH 重启后回 `route`。宿主没有给外部插件开「写会话日志」的通道（`appendPluginRecord` 不在已安装的 `dsh-session` 导出里），不值得为它赌一份未验证的导出。见 `docs/decisions/012-browse-mode-switch.md`。
- **「人一碰就让位」只对注入了 `guards.js` 的页面有效**：`about:blank`、`chrome-error://`、跨域 iframe 内部不算；`keydown` 只报类型不带内容；同一次手势 400ms 内只上报一次。
- **`taken_over` 不自动过期**：人动手后 agent 一直等着，直到点「交还 Agent」。这是刻意的（1.5.x 的「点到按钮才算接管」没有过期问题，自动过期则会让 agent 在人还没看完时抢回控制权）。
- **`web_fetch` 拦截只看 URL 的 host/path**：重定向到清单站点、或站点自己的静态资源接口，不在判定范围内；被拒 2 次后放行，所以清单过期（站点改版变得能静态读）的代价是「多试一次」。
- **清单只覆盖 27 个实测站点的结论**：境外站点（谷歌地图）本机不可达未判定；直播/视频类站点没有设备模式，浏览器里也未必好读。
- **切模式付一次 KV 前缀重算**：开关是低频动作，一次对话通常翻一两次，这个代价可接受；不要来回抖。
- 其余边界与 1.5.33 相同，见 `docs/release/release-notes-1.5.md` §5 与 `docs/release/1.5-final-report.md` §3。

## 6. 回滚

| 手段 | 做什么 |
|---|---|
| 只关后台规则 | `trigger.mode: 'off'`（volatile，改完立刻生效，无需重启）→ `web_fetch` 与提示词都回 1.5.33 行为 |
| 只关拦截、保留提示词 | `trigger.mode: 'hint'` → 段落仍写、`web_fetch` 不再被拒 |
| 只关形态开关 | 不用关：默认 `route` 就是 1.5.33 的后台姿态；`watch` 只在人点了之后才生效 |
| 只关「人一碰就让位」 | 无单独开关；回滚整包到 1.5.33（`dsh-plugin-agent-browser-1.5.33.tgz`，414,635 B / sha256 `d407b6467ce639b0544e0001f11d7c2b313c661802ba113aecfaea4ff6ed8afa`） |
| 版本回滚 | 重装 `dsh-plugin-agent-browser-1.5.33.tgz`；profile 里多出来的 `trigger` 键会被忽略（未知键不报错） |
