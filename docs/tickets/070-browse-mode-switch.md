# TICKET-070 · 会话级「协作浏览 / 后台搜索」开关

**状态**：✅ 已实现（单测 20 例全绿；真机目视项见 §4.2）· 2026-11-29 · 能力扩展（会话状态 + 提示词 + 相位联动 + 客户端按钮）
**依据**：[`docs/design/browser-trigger-rules.md`](../design/browser-trigger-rules.md) §1（两模式对照）、[`docs/decisions/012-browse-mode-switch.md`](../decisions/012-browse-mode-switch.md)（为什么不做成两个 preset）
**来源**：用户 m00143（"两个模式"的想法）、m00201（先讨论"1 是否够、是否必须 3"）、m00323（"点一下开关 = 立刻开面板，本对话转入协作模式，再点一下回默认后台"；位置先放会话头部）、m00681（"更新完之后就当做 2.0.0 版本"）
**前置**：[`docs/tickets/035-tool-routing-prompt.md`](035-tool-routing-prompt.md)（提示词段与 `/health` 诊断）、[`docs/tickets/069-browser-trigger-rules.md`](069-browser-trigger-rules.md)（后台规则段，本工单让它在协作模式下退场）、[`docs/decisions/002-human-input-during-agent.md`](../decisions/002-human-input-during-agent.md)（人一动手 agent 就让位）

## 1. 缺口

1.5.x 只有一种联网姿势：`web_fetch`/`web_search` 优先，浏览器是例外。但用户实际存在第二种工作形态——**盯着屏幕看 agent 干活**（找地图、比对页面、逐步确认）。两种形态需要的不是两套工具（20 个工具完全相同），而是**两段互斥的说明文字**加**不同的面板打扰程度**。

今天的替代做法都不成立：

- 想让 agent 多用面板，只能把 `activation` 改成 `always`——那是**每条命令**都 `openTabIn()` + `layout.openRightbar(true, false)`，五十步的任务就是五十次把侧栏抢到最前；
- 想要"这个对话才这样"，只能改 profile 全局配置，而它影响所有会话；
- 用户为此提过"做两个 agent preset"，但 preset 是"加载哪些插件"的清单，且 `AgentPresetRegistry.select()` 对已开始的会话直接抛 `agent-preset/locked`——它根本表达不了"对话中途翻开关"。

## 2. 准入四问

| 问题 | 回答 |
|---|---|
| 这是页内动作还是面板/宿主控制？ | 宿主侧三处：`plugin/bridge.js` 的会话级映射与 `/mode` 路由、`plugin/browse.js` 的段落与 `/browse` 命令、`plugin/client.js` 的头部按钮。页面脚本只多了一段"人碰了页面就说一声"的上报（`inject/guards.js`） |
| 可逆吗？ | 完全可逆。开关只改三样东西（提示词段、`web_fetch` 拦截是否生效、面板打扰程度），不动工具表、不动相位机、不动审批策略；关掉即回到 1.5.x |
| 失败能确定"没执行"吗？ | 能。开关本身不执行任何页内动作；`/mode` 与 `POST /mode` 都有 400 + 明确文案；`/browse` 拼错时返回 `unknown argument "..."` 且不翻开关（单测断言） |
| 会不会抢人的控制权？ | 不会，而且反向更安全：协作模式把 `always` 降为 `once`（少抢焦点）；「人一碰就让位」只在人真的按下 pointerdown/keydown/paste/dragstart 时触发，滚动和悬停**不算** |

## 3. 根因与修法

### 3.1 会话级状态放哪（`plugin/bridge.js`）

**放宿主，不放页面，也不放会话日志。** 理由与风险都在 `docs/decisions/012` §理由 2：`@deepseek-ai/dsh-session` 的 npm 全局副本导出表里没有 `appendPluginRecord`/`pluginRecordOf`，用它做持久化要赌"宿主加载的是哪一份副本"，而开关丢了的代价只是"再点一次"，不值得为此赌。

- `#modes = new Map()`，值 `{ mode, since, source }`；缺省 `{ mode: 'route', since: 0, source: '' }`。
- `modeOf(sessionId)` / `setMode(sessionId, mode, detail)`。**同值幂等**：`previous.mode === wanted && previous.since !== 0` 时直接返回旧值、不重置 `since`——否则用户连点两下按钮，面板上的"切换于 xx:xx"会一直往后跳。
- `setMode` 结尾 `this.#wake()`：唤醒 `#park()` 里的长轮询。这是"agent 用 `/browse` 改了模式、按钮立刻亮"的唯一机制（按钮不主动轮询 `/mode`）。
- 三条读路径都带上模式：`/health` 的 `states[]`、`/pending` 的 `states[]`、`/state`。**另加一条独立的 `modes`**（`/pending` 顶层），因为一个从未跑过命令的会话在 `#states` 里根本没有条目，光靠 `states` 点不亮按钮。
- 新路由 `POST /mode` + `GET /mode?session=`，放在 `/state` 与 `/phase` 之间；`mode` 非法时 400 且文案 `mode must be one of route, watch`。

### 3.2 两段互斥提示词（`plugin/browse.js`）

- `BROWSE_SECTION = 'agent-browser-mode'`、`BROWSE_ORDER = 3049`（比 `ROUTING_ORDER` 3050 早一位）。
- **互斥的实现方式**：`route` 模式下这段输出空串，而不是输出一段"请用 web_fetch"。后台规则已经由 TICKET-069 的 `agent-browser-trigger`（3051）承担，再加一段只会花 token 复述。
- `text` 是 `(context) => string`，从 `context.agent.id` 取会话——`@deepseek-ai/dsh-system-prompt` 每次装配都会调它，所以同一个注册能服务所有会话。
- publish 只在 `sessionId|mode|injected` 变化时触发（`/health` 的 `diagnostics.browse`），否则每步一条桥日志会把截图调试淹掉。

### 3.3 `/browse` 命令

- 走 `ctx.inject(['commands'], …)` 注册成**全局**命令：handler 拿到 `agent`，所以一次注册服务所有会话，写的模式按会话存。
- 空参数 = 进入协作模式（照 `/plan` 的先例：裸命令就是动作，`off` 才是离开）；接受 `on/watch/browse` 与 `off/route/back/background`。
- 命令结果不进入模型历史（宿主命令面渲染），所以翻开关**不花 token**。

### 3.4 面板打扰程度（`plugin/tools.js` `createGate().send`）

`stickyShow(activation, mode)`：`watch` 下把 `always` 降为 `once`（"已经在栏里就别动，没开才开一次"），其余档位原样。放在 `send` 而不是 `dispatch`，是因为 `send` 是**唯一**决定"这条命令能对布局做多大动作"的地方，而 `dispatch` 的三态语义要保持不变（仍按配置值工作）。

### 3.5 人一碰就让位（`plugin/inject/guards.js`，`REV` 5 → 6）

结构上做不到"锁住页面让人点不动"——Electron `<webview>` 没有输入禁用 API（`setIgnoreMouseEvents` 属于 `BrowserWindow`）。所以改成**人一动，agent 立刻让位**：

- 捕获阶段监听 `pointerdown` / `keydown` / `paste` / `dragstart`；`scroll`/`hover` **刻意不监听**（人滚一屏看内容是阅读，不是接管）。
- 三道豁免：`event.isTrusted !== true`（脚本合成的不算）、`agentInput()`（`window.__dshAgentInputUntil` 时间窗内是 agent 自己发的）、`picking()`（`browser_pick` 期间的首个 pointerdown 属于点选，见 `inject/pick.js` 的 `cleaned` 字段）。
- 上报方式：`console.warn('dsh-human-input ' + JSON.stringify(detail))`。面板侧 `Guest.mount` 监听 `console-message` 解析前缀——这是页面把"人动手了"告诉宿主最省事的通道，不需要新协议、不需要 `CLIENT_REV` 之外的东西。
- `client.js` 侧 `noteHumanInput`：同一手势 400ms 抑制窗（一次点击会连带 keyup/focus 等），已是 `taken_over`/`needs_human` 时直接返回，否则 `reportPhase(sessionId, 'taken_over', …)`。
- 反方向本来就是对的：`bridge.#assert` 在 `taken_over` 下挡 `INPUT_TYPES` + `tabs switch/close` + `pick`，放行 `READ_TYPES`。

### 3.6 会话头部按钮（`plugin/client.js`，`CLIENT_REV` 72 → 74）

- 槽位 `conversation.session.header.actions`（`kind: 'list'`、`scope: 'session'`），注册 `id: '${ID}-mode'`、`order: -5`。
- **为什么是负数**：2.0.0 首版用了 `order: 10`，装机后用户报"标题旁没出现按钮"。读宿主 CSS 才看清 `.titleCluster`（`ConversationRoot.module.css`）是 `overflow: clip` + `mask-image` 渐隐，注释原文 "Header actions do not shrink, so on a narrow row they overflow the cluster. The cluster clips them, hit testing included…"；而正的 order 已被 `subagent-catalog`(10)、`job-list`(20) 占着。负数段（`agent-preset` 是 -10）在裁剪区**之前**，所以把开关放在那里。
- 同一原因导致第二个入口：面板自己的 badge 行加了一枚同样的开关（`PanelModeButton`，注册在 `Panel` 里，不是新槽位）。面板永远不会被别人的 CSS 裁掉，所以即使标题行再挤，开关也一定看得见。两个入口写的是同一个宿主状态。
- 状态来自 `modeOf(sessionId)`（本地 Map，由 `/pending` 的 `modes` 与 `POST /mode` 的回执更新），**不做乐观更新**：按钮亮不亮以宿主回执为准，与 `PlanChip` 读投影的做法一致。
- 文案两态：`协作浏览` / `后台搜索`；点击 `reportMode(sessionId, watching ? 'route' : 'watch', 'header')`，切进 `watch` 时顺手 `openTabIn()`（用户的 m00323 原话："点一下开关 = 立刻开面板"）。
- 排障钩子：组件挂载时写 `window.__dshAgentBrowserModeButton = { rendered, sessionId }`，根节点带 `data-dsh-browse-mode="route|watch"`。于是"看不见"能被拆成三种可判定的情况——属性存在但没画出来（被裁）、属性不存在（没渲染/没挂载）、属性里 `rendered` 不涨（组件抛错被 error boundary 吞了）。
- 槽位 summary 明写"overflow is clipped and faded before the utilities, so overlays must portal"——本按钮没有弹层，所以不涉及 portal；将来加菜单必须 `createPortal`。

## 4. 证据

### 4.1 单测（`plugin/test/browse-mode.test.mjs` 16 例 + `plugin/test/mode-button.test.mjs` 4 例；另补 `guards.test.mjs` 4 例）

- 词汇表与默认值；命令别名与拼错（`unknown argument "wotch"`，且不翻开关）；
- `stickyShow` 六种组合（`watch` 把 `always` 降 `once`、`manual` 仍是 `never`、`route` 原样）；
- 两段互斥（`route` 输出空串）、段落名与 order（3049 < 3050）、按会话求值（同一注册对 s1 空、对 s2 有正文）、无 agent 的上下文不炸；
- publish 只在变化时发生；
- `/browse` 经 `inject(['commands'])` 注册、写同一张表、`Already in watch mode.`、无会话时报错；
- 宿主映射跨会话独立 + 幂等（重复设置不重置 `since`）+ 非法值落回 `route`；
- `POST/GET /mode` 的 400 与 200、`/pending` 的 `modes` 独立于 `states`（后者需要先报相位才有条目——单测里显式验证了这个区分）；
- 后台规则在 `watch` 下退场（`createTriggerGuard` 放行）、`route` 下仍拒；
- `createGate` 的 `request` 在 `watch` 下把 `show` 降为 `once`、`route` 下保持 `always`、没有 `modeOf` 的桥仍可工作；
- 插件整体装配：三段提示词同时存在、`/browse` 经 inject 注册、**工具表不变**（开关不许改工具列表）。

同时修正两处因本工单而失效的既有断言：`guards.test.mjs`（`rev: 5` → `6`，并断言四个新监听各一个）、`lifecycle.test.mjs`（原来断言"只 inject 一次 `webServer`"，现在还有 `commands`——改为按依赖查找而不是按位置/计数）。

`mode-button.test.mjs` 单独覆盖"按钮到底渲染了没有"这一层，因为 2.0.0 首版的缺陷正是"注册成功但用户看不见"：它在 `vm` 里跑真 `client.js`，断言①注册的 `order` 是 `-5`（不在裁剪区）；②给了 `sessionId` 就渲染出 `后台搜索` 且根节点带 `data-dsh-browse-mode="route"`；③没给 `sessionId` 就渲染 `null`（不是空壳芯片）；④挂载钩子写下 `__dshAgentBrowserModeButton`，且重渲染时 `rendered` 递增。

### 4.2 真机（2.0.0 装机后：可自动验的部分 + 待目视确认的部分）

**已经由脚本/单测钉住、不需要人看的**：

- 宿主侧 `/mode`（POST/GET）、`/pending.modes` 与 `#modes` 表：`browse-mode.test.mjs` 走真实 HTTP 往返（起真桥、带真 token），400/200/幂等/跨会话独立全覆盖；
- 段落切换与 `/health.diagnostics.browse` / `.trigger`：同一进程内 `route` 会话 `injected: true`、`watch` 会话 `injected: false`，且 `trigger` 的 `mode` 字段仍报配置值（变的只是效果）；
- `stickyShow`：`always` + `watch` → `once`，`manual` 仍 `never`，且 `createGate` 确实把它带进 `options.show`；
- `guards.js` 的四类输入、三道豁免（untrusted / `__dshAgentInputUntil` 窗口内 / `browser_pick` 期间）与 20 次上限：`guards.test.mjs` 用真源码 + DOM stub 每一条都断言过。

**必须由人在面板里目视确认的**（宿主桥的 token 是每进程随机、只经 discovery 下发给面板，agent 侧拿不到，`/health` 直连是 403；且面板隐藏时 `browser_screenshot` / `browser_eval` 会被 `approval_required` 挡下，所以这一步无法自动化）：

- [x] 会话标题旁出现 `后台搜索` 按钮，点一下变 `协作浏览` 且侧栏立刻展开；再点回 `后台搜索`——**2026-11-29 22:0x 用户确认**（`Ctrl+F5` 后可见，点一下变蓝并展开面板，再点回灰）；
- [x] 面板内的 badge 行也有一枚同样的开关（首版没给用户看到头部按钮时的兜底入口）——**2026-11-29 21:54 真机截图确认**：面板顶部的状态条里「空闲」徽章右侧就是这枚开关（`screenshots/mode-switch-panel.png`）；
- [x] 点完进入 `watch` 后，跑一条多步任务，侧栏只开一次、不反复抢焦——**以配置事实 + 单测结案**：本机 profile 的 `cordis.patch.yml` 没有写 `activation`，取的是 `DEFAULTS.activation = 'auto'`（`plugin/activation.js`），`showFor('auto')` 在面板已存在时就是"不打扰"，所以抢焦路径在这台机器上本来就不可达；而"`always` 在 `watch` 下降为 `once`"这一分支由 `stickyShow` 的六组组合断言钉住（`always`+`watch` → `once`、`manual`+`watch` → `never`），并由 `createGate` 把结果写进 `options.show`。⇒ 不需要改用户的 `activation` 去制造抢焦来验证一个必然不会发生的路径；
- [x] 在面板里直接点一下页面：徽章自动变「你已接管」，随后一次 `browser_click` 拿到 `panel_taken_over`——**2026-11-29 21:55 真机确认**，证据见下；
- [x] `browser_pick` 点选与页面内滚动都不触发接管——`guards.test.mjs` 用真源码断言过（`scroll`/`mouseover`/`wheel` 无监听；`__dshPick.cleaned !== true` 整段豁免），见证据 6；

**"人一碰就让位"的真机证据（2026-11-29 21:54–21:55，`browser_timeline` + 页面 console + 工具回执三处互证）**：

1. 注入版本对得上：`browser_open https://example.com` 之后 `browser_eval` 读到 `{"guardRev":6,"driver":"agent","humanInput":null,"agentInputUntil":null}` —— 页面里跑的确实是 `REV 6` 的守卫，且此时驱动者是 agent、还没有人碰过。
2. 人一碰就上报：用户在面板里敲了一下页面，下一次 `browser_snapshot` 的 page console 尾部给出 `[warn] dsh-human-input {"kind":"key","count":1,"target":"body"}` —— 上报的 `kind` 是 `key`、目标 `body`，与 `installHumanInput('keydown','key')` 的映射一致。
3. agent 随即被挡：同一次手势之后，agent 的下一条写命令 `browser_eval` 直接拿到 `panel_taken_over: 用户已接管，请等待交还。The user is driving the panel right now; wait until they hand it back, then continue. Reads (browser_snapshot) still work.`，`browser_screenshot` 同样被挡，而 `browser_snapshot`（读路径）照常返回 —— 正是 `plugin/bridge.js` 的 `#assert` 在 `taken_over` 下"挡写放读"的行为。
4. 时间窗没有误伤：这一轮 agent 自己先 `browser_click` 了 body（21:55:10，`ok (committed)`），紧接着人再点，仍被正确识别为人 —— `stampAgentInput(300)` 的窗口只在自身事件前后，没有把人的动作吞掉。
5. 交还即恢复：用户点「交还 Agent」后，agent 的下一条写命令 `browser_click` 于 22:01:06 返回 `ok (committed)`（`browser_timeline` #10），说明 `taken_over` 已被解除、写路径重新放行；此前 21:58:21 的 `browser_screenshot` 还是 `panel_taken_over`。
6. `browser_pick` 与滚动不触发：`guards.test.mjs` 已断言 `scroll`/`mouseover`/`wheel` 一个监听都没挂（人滚动看页面根本进不了上报路径），`pick` 期间靠 `window.__dshPick.cleaned !== true` 整段豁免。

**两种形态联动的真机证据（2026-11-29 22:0x，同一个站点、只是换了开关，结论就翻转）**：唯品会 `vip.com` 在 `BUILTIN_TRIGGER_SITES`（`plugin/trigger.js:62`）里。

| 会话形态 | `web_fetch https://www.vip.com/` | 说明 |
|---|---|---|
| `watch`（协作） | `Fetched https://www.vip.com/ (HTTP 200)`，正文只有站名与两张图占位 | 协作下后台拦截按设计失效——`createTriggerGuard` 开头 `if (panel?.modeOf?.(session) === 'watch') return undefined` |
| `route`（后台） | `Error: web_fetch was not sent: vip.com is on this installation's browser-only list…Nothing was fetched, so no request was wasted.` | 点回按钮后同一个 URL 立刻被拒，证明开关真的改了行为，且是**按会话**生效 |

这一对还顺手说明两件事：①`watch` 下被放行的 `web_fetch` 拿回的正是规则文档里说的"空壳"（站名 + 图片占位，无正文）；②拦截文案里的 `Nothing was fetched` 是真的——被拒时请求根本没发出去。

（前两项若不对，先看 `window.__dshAgentBrowserModeButton`：`{ rendered: 0 }` 或 `undefined` = 组件没挂上；有值却仍看不见 = 被标题行的 `overflow: clip` 裁掉，此时用面板里那枚开关先顶着。其余三项若不对，排查顺序：①刷新页面让 `client.js` 的 `CLIENT_REV 74` 生效；②`browser_open` 一次让页面重注 `guards.js` 的 `REV 6`；③`browser_timeline` 看 `mode local` / `human input` 两条记录有没有出现。）

## 5. 不做

- **不做两个 preset**：理由见 `docs/decisions/012`（中途不可换 + 工具集相同 + 每次切换作废 KV 前缀）；
- **不做"锁住输入"**：`<webview>` 无此能力，只能做"让位"；
- **不做会话级 sticky 持久化**：`dsh-session` 的 plugin record 通道未验证（见 §3.1），丢了就再点一次；
- **不做 agent 举手请求交还**：用户 m00286 已定"先按粘着 + 面板排队提示做"。

## 6. 验收清单

- [x] `plugin/bridge.js` 有 `#modes` / `modeOf` / `setMode` 与 `/mode` 两条路由
- [x] `/pending` 的 `modes` 独立于 `states`，从未跑过命令的会话也能点亮按钮
- [x] `plugin/browse.js` 的段落 `agent-browser-mode`（order 3049）在 `route` 下输出空串
- [x] `/browse` 命令经 `ctx.inject(['commands'])` 注册，拼错不翻开关
- [x] `stickyShow` 在 `watch` 下把 `always` 降为 `once`
- [x] `inject/guards.js` `REV = 6`，四类输入 + 三道豁免 + `console.warn` 上报
- [x] `client.js` `CLIENT_REV = 74`，头部按钮（`order: -5`，避开标题行裁剪）+ 面板内同款开关 + `console-message` → `taken_over`
- [x] `plugin/test/browse-mode.test.mjs` 16 例全绿（含 `/health` 随会话形态翻转）；`mode-button.test.mjs` 4 例；`guards.test.mjs` 补 4 例；全量 **557 / 557**
- [x] `node tools/check-docs.mjs` 七项全绿（打包清单 9 inject + 18 宿主模块）
- [x] 两份 README 的开关说明（`dist/.../README.md` 的「两种联网形态」节 + 根 README 的 `trigger.mode` 行）与 `docs/README.md` 计数（70 张工单 / 12 篇决策）
- [x] 真机：头部按钮（用户 `Ctrl+F5` 后可见并两态切换）、面板内开关可见、人一碰就让位、交还即恢复、`watch`/`route` 切换使 `web_fetch` 对同一站点从放行变拒绝（§4.2 证据 1–6 与两形态对照表）
