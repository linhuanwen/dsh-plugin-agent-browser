# 决策 012：两种联网形态做成「一个会话级开关」，而不是两个 agent preset

> 状态：`已定`，已实现（TICKET-070）。
> 日期：2026-11-29。
> 关联：[../tickets/070-browse-mode-switch.md](../tickets/070-browse-mode-switch.md)（实现与证据）、[../design/browser-trigger-rules.md](../design/browser-trigger-rules.md) §1（两模式对照）、[011-browser-trigger-hard-rules.md](011-browser-trigger-hard-rules.md)（后台规则，本决策让它随模式退场）、[002-human-input-during-agent.md](002-human-input-during-agent.md)（人机让位）。

## 背景

用户提出过三种做法（m00143 → m00201 → m00323）：

1. 一个会话级标志 + 一段说明文字 + 一条斜杠命令；
2. 只改提示词；
3. **两个 agent preset**：一个"后台搜索型"，一个"协作浏览型"，新建对话时选。

用户的追问很具体（m00201）：「1 是否能做到我们想要的地步，还是必须要 3 才可以」。随后又自己补了两次修正：预设切换"成本浪费点就浪费点吧，顶多就是重新读一下之前的上下文"（m00286），以及"点一下开关 = 立刻开面板…再点一下回默认"（m00323）——后者说明他要的是**一个按钮两个状态**，不是两个入口。

## 决策

1. **做成一个会话级开关，两个值：`route`（默认，后台搜索）与 `watch`（协作浏览）。** 用一条斜杠命令 `/browse`、一个会话头部按钮、以及一段按会话求值的系统提示词表达。不做预设，也不做第二套工具。
2. **开关只改三件事**：提示词段（互斥）、`web_fetch` 的后台规则是否生效、面板的打扰程度（`always` → `once`）。**不改**工具表、不改相位机、不改审批策略。
3. **状态存宿主（`plugin/bridge.js` 的内存 Map），不存会话日志。** 丢了代价是"再点一次"，不值得为持久化去赌一份未验证的导出。
4. **人一碰就让位，而不是锁住输入。** `pointerdown`/`keydown`/`paste`/`dragstart` 视为接管；滚动与悬停不算；`browser_pick` 的首个 pointerdown 豁免。

## 理由

1. **preset 中途根本换不了，不是"成本高"而是"没有入口"。** `AgentPresetRegistry.select()` 第一句就是 `if (boundary.openTurnStartSeq !== null || boundary.lastTurn > 0) throw new RemoteError('agent-preset/locked', 'This session has already started')`。绕过 Remote 调内部 `recompose` 也不行：它的注释第一句是 "Rebind a **blank** Agent; the caller owns the blank-session check"，内部 `mount → bind → join` 而 `join` 里 `if (this.bindings.has(key)) throw`——一个 agent 只能挂一个 preset，换等于销毁重建 agent。那是改内核，不是插件能做的事。用户提出的"重新读一下上下文"并不能解决这一点。
2. **即便能做，preset 也是错的表达方式。** preset 是"加载哪些插件、因此有哪些工具"的清单；而这里两种形态的工具**完全相同**（同一套 20 个 `browser_*`），差别只是几段说明文字和一个展示策略。用"换插件树"表达"换一段话"会连带重排上下文前缀——`@deepseek-ai/dsh-agent-preset` 的 README 明写"已有 Agent 保留插件和提示词，新 Agent 从当前定义构建前缀"，即每次切换都作废 KV 缓存。而本插件的形态本来就是**每条命令现读**的（`plugin/tools.js` 的 `send` 里 `readField(policy?.activation, DEFAULT_ACTIVATION)`），改值不需要重开会话、不需要重注册工具——把存储位置从全局搬到会话就够了。
3. **两段提示词必须互斥，不能叠加。** 后台规则（TICKET-069 的 `agent-browser-trigger`）说的是"能不用浏览器就不用"，协作模式说的是"能用就用"。同时在场时模型只会挑一段听。所以 `watch` 时让 trigger 段退场（`isBackground` 回调读 `bridge.modeOf(...)`），`route` 时让 browse 段输出空串。
4. **"锁住输入让人点不动"在结构上不可行。** Electron `<webview>` 文档原文："You can not add keyboard, mouse, and scroll event listeners to `webview`"；`setIgnoreMouseEvents` 属于 `BrowserWindow` 而非 `<webview>`，`<webview>` 没有任何输入禁用 API。所以只能做"人一动就让位"——这也正是 DECISIONS-002（D12）的结论："不要禁止人动手，要让人一动手 agent 立刻让位"。
5. **`isTrusted` 单独不够，所以要时间窗。** `plugin/client.js` 里 agent 的点击、按键都是 `element.sendInputEvent(...)` 发的**真实输入**，在页面侧同样是 `isTrusted === true`。不区分的话，agent 自己的每一步都会把自己判成"人接管了"。因此 `clickAt`/`tap` 之前先写 `window.__dshAgentInputUntil = Date.now() + 300`，`guards.js` 在这个窗口内不上报。
6. **状态放宿主还有一个功能性理由**：`/pending` 长轮询 + `#wake()` 让"agent 用 `/browse` 改了模式"能立刻点亮面板按钮。状态若放页面里，就得让按钮自己轮询。

## 后果

- **新增源文件** `plugin/browse.js`（段落 + 命令 + `stickyShow`），`tools/pack.mjs` 的 COPY 与 dist `package.json` 的 `files` 都加了它——`check-docs` 第 7、`audit` C 项会强制这件事。
- **`bridge.js` 多了一张会话表**（`#modes`），`/health`、`/pending`、`/state` 三个读路径都多一个 `mode` 字段；`/mode` 是新增路由，旧客户端不认识也不影响（面板只在 `/pending` 里找它认识的键）。
- **`inject/guards.js` 的 `REV` 5 → 6**：这是"页面侧脚本变了"的信号，`guards.test.mjs` 里对 `rev` 的断言必须同步，否则装了新插件却跑着缓存的旧脚本会没人发现。
- **`client.js` 的 `CLIENT_REV` 72 → 73**：按钮是客户端代码，不 bump 会拿到缓存里的旧 bundle。
- **切模式要付一次前缀重算**：`watch` 段在/不在改变了系统提示词，那一次调用 KV 缓存前缀作废。开关是低频动作（一个对话通常翻一两次），这个代价可接受；但它也是"不做两个 preset"的原因之一——preset 每次切换作废的不止一段。
- **已知未覆盖**：模式不持久化（重启后回 `route`）；不做"agent 举手请求交还"（用户 m00286 已定先只做粘着 + 面板排队提示）；`taken_over` 不自动过期，agent 只能等人点「交还 Agent」。
