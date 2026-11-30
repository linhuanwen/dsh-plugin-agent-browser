# 工单 072：把「这个插件花了多少 token」如实算给用户看

**状态**：✅ 已实现并通过真机验收（单测 16 例全绿：`plugin/test/usage.test.mjs` 14 例 + `plugin/test/settings.test.mjs` 2 例；用户 m03517 确认设置页「花费」可见且数字随浏览器操作增长）·**来源**：用户 m02678 ·**报告**：装了这个插件之后，用户看不出它到底让对话多花了多少钱——工具描述每个请求都发一遍、`browser_snapshot` 一次吐几千字、`web_search` 背后还藏着一次模型调用。没有数字，就没法判断「值不值」。

## 1. 缺口

三件事同时缺：

1. **没有账**。插件不记录任何用量，`/health` 只有相位与诊断，用户想估算只能自己去翻会话日志。
2. **一个数说不清**。即使想加，也没法用「插件花了 X tokens」一句话回答：工具定义是每个请求都付的固定成本，结果文本是注入后步步重读的累积成本，服务商报的整步用量又含整个 prompt。三个口径混成一个数，一定是错的。
3. **搜索的真实花费拿不到**。宿主只记录搜索请求（`web/deepseek-search-llm-request`），响应的 usage 被丢弃（`dsh-web-search-deepseek/lib/index.js` 的 `recordRequest` 只存 `{ endpoint, apiVersion, body }`）。要拿这个数只能挂 `node:diagnostics_channel` 嗅探 HTTPS 流量——那是另一个量级的复杂度与风险。

## 2. 准入四问

| 问题 | 回答 |
|---|---|
| 谁会做 | 任何装了这个插件、关心花费的人。不需要懂 token 怎么算 |
| 可逆吗 | 完全可逆。只读统计，不改配置、不影响任何工具行为；关掉插件即消失 |
| 失败可判吗 | 可判。`GET /usage` 有 meter 就返回快照，没有就返回空账本（200），meter 抛错是 500 且带原文；页面读不到时显示错误行 + 重试 |
| 会放大副作用吗 | 不会。订阅 `session/event` 只做加法，异常被吞掉，绝不影响产生事件的那一步 |

## 3. 根因与修法

### 3.1 计量器 `plugin/usage.js`（新文件）

`createUsageMeter()` 折叠四种事件，纯记账、不碰页面、不调模型：

- `tool/call` → 记 `callId → name`（`CALL_MEMORY = 4000` 上限，超出丢最旧），并把名字挂到当前 `${turn}:${step}` 的待结算桶上；
- `assistant/message` → 把 `data.usage`（`inputTokens / outputTokens / cacheReadTokens / cacheWriteTokens`）暂存到同一个桶；
- `tool/result` → 用 `message.toolCallId`（回退 `message.source.callId`）找回工具名，按 `toolFamily()` 分到 `browser` / `web`，累加 `calls`、`chars`、`maxChars`；
- `step/end` → 结算：这一步调用过哪些族，就把 usage 记到 `browser`、`web` 或 `both` 槽。**用了两族就进 `both`，不重复计**；一个族都没用的步骤只计 `steps`，不记任何用量。

`setTools(tools)` 从真正注册的定义量出固定成本（`schemaChars()` 序列化 `{ name, description, parameters }`，正是 wire `ToolSchema` 的形状，所以是测量不是估算），`snapshot()` 按 `schema.chars × 总步数` 给出「本进程一共把这些定义发了多少字符」。

`resultChars()` 递归下探 `content`，因为 `browser_*` 的结果多一层 `tool-result` 包装，`web_fetch` 是平的。`CHARS_PER_TOKEN = 3.6`，`estimateTokens()` 是唯一的换算入口，页面与测试共用。

### 3.2 接线

- `plugin/apply.js`：`createUsageMeter()` → `usage.setTools(tools)` → `bridge.setUsageReader(() => usage.snapshot())`；在 `ctx.effect` 里 `ctx.on('session/event', …)`，把 disposer 推进 `disposers`（**最后 push，所以 `reverse()` 时最先拆**——半拆状态不能还在收事件）。`HOST_REV` 41 → 42。
- `plugin/bridge.js`：`#usage = null` + `setUsageReader(reader)`；路由 `GET /usage` 贴 `/timeline`，无 meter 返回空账本，抛错返回 500。
- `plugin/client.js`：`CostSection` 组件，挂在设置页可编辑分组之后（只读，不进草稿，不参与保存）。`CLIENT_REV` 75 → 76。

### 3.3 三个口径怎么写

页面把三张卡分开，各自带一句「这是什么、不是什么」：

1. **固定在场** —— `N 个工具的定义，每个请求都发一遍`，外加 `schema.chars × 步数`。这一项最反直觉，所以放第一：本机实测 20 个 `browser_*` 占 60 个工具总字符的 **45.0%**（32,637 / 72,506 字符 ≈ 9,066 tokens / 20,141），用不用浏览器都在付。附一条占比条与最贵的三个工具。
2. **调用产出** —— 注入上下文的文本量，分浏览器/搜索两行，并明说「之后的每一步都会重读它，所以实际影响比这个数大」。
3. **整步用量（参考）** —— 调用过这些工具的步骤里服务商报的整步用量，明说「它含整个 prompt，不是本插件独占的部分」。

第四张卡 **没算在内的** 单独写清楚：搜索接口内部那次模型调用「宿主只记录了请求、丢掉了响应里的用量，所以这里如实标为『未统计』，不做估算」；以及「本进程启动之前的对话也不在内」。

### 3.4 为什么只能统计本进程

`session/event` 是 append 火线：`#appendRecord` 里 `invokeContainedSessionObservers(entry.emitCtx, 'session/event', …)`，而**构造函数 seed 不发事件**（replay / fork / resume 进来的事件不经过它）。所以计量器天然只覆盖本进程启动之后的活动，界面据此标注「本进程启动以来」，而不是假装覆盖全部历史。

## 4. 证据

### 4.1 单测

`plugin/test/usage.test.mjs`（14 例）：`toolFamily` 两族分类与忽略无关工具；`schemaChars` 与 wire 三键同形、缺字段不抛；`resultChars` 平铺与嵌套包装、垃圾输入归零；`estimateTokens` 拒绝负数与 NaN；浏览器步进 `browser` 槽、混合步进 `both`（且 `browser`/`web` 槽的 `steps` 保持 0，证明没有双计）；无相关工具的步骤只计 `steps`；无匹配 callId 的结果不归因；老的 `source.callId` 形状仍能 join；固定成本只量本插件工具、`charsSent = chars × 请求数`；多会话分账且总计求和；表满时淘汰最旧并计 `dropped`；垃圾输入不抛；快照带 `since: 'host-start'` 与行字段。

`plugin/test/settings.test.mjs` 新增 2 例：无 meter 的 `GET /usage` 返回空账本（200）；有 meter 时返回快照，meter 抛错则 500 且带原文。

`plugin/test/settings-coverage.test.mjs` 新增 1 例：设置页真的渲染「花费」区块，且文案里出现 `固定在场`、`调用产出`、`整步用量（参考）`、`未统计`、`本进程启动以来`，并把 `/usage` 返回的 `20 个工具` 渲染出来（证明整节不是静态文案）。

全量：**582 例 / 582 通过**（53 个测试文件）。

### 4.2 真实日志重放（不是真机，但是真数据）

设置页的刷新按钮没法由 agent 点（面板隐藏时 `browser_eval` 报 `approval_required`、桥的 token 每进程随机且只经 discovery 下发给面板），所以「数字会动」这条改用**真实会话日志重放**来证：`tools/probe/usage-replay.mjs <session.v4.jsonl.zstd>` 用多帧 zstd 解压在跑的会话日志、把每个事件喂进真正的 `createUsageMeter`，同时用 `request/header` 里真正发出去的 `tools` 数组反查固定成本（如果 `schemaChars` 漂了，这里立刻对不上）。

本会话实测（2026-11-30，9600+ 事件 / 1500+ 步）：

```text
all tools        60 tools, 72506 chars
browser_*        20 tools, 32637 chars = 45.0% of all tool text
web_*            2 tools, 566 chars
meter agrees     yes
steps            1526 (schemas sent ~50,667,778 chars)
calls            browser 27, web 11
result text      browser 7643 chars, web 69747 chars
browser          steps 27, fresh 129410, cacheRead 3407360, output 13034
web              steps 11, fresh 22306, cacheRead 1439616, output 8000
```

三条值得记的结论：①计量器对固定成本的算法与 wire 完全一致（`meter agrees yes`），且 45.0% 这个数在真实日志上是可复现的，不是估的；②`both` 槽为 0，说明这份日志里没有一步同时用了两族，也说明「不双计」不是靠运气——单测里用合成事件覆盖了那条路径；③联网搜索的**注入文本**（69,747 字符）比浏览器的（7,643 字符）大一个数量级，而浏览器的**整步用量**更大（27 步 / 340 万缓存读）——这正是三个口径必须分开列的理由，合成一个数会把两种完全不同的开销抹平。

### 4.3 真机待确认

设置 → 浏览器面板 → 底部「花费」区块出现四张卡；跑一次 `browser_open` + `browser_snapshot` 后点「刷新」，②的浏览器行计数增加；`GET /dsh-agent-browser/usage`（带 discovery token）返回同一份快照。

## 5. 不做

1. **不嗅探搜索接口的 HTTPS 流量**。`dsh-cost-meter` 用 `node:diagnostics_channel` 做到了，但那是另一个量级的耦合：要认接口地址、要处理多 provider、要在宿主升级时跟着改。用户已确认「如实标未统计」比「估一个数」好。
2. **不做持久化账本**。写盘要处理并发、迁移、清理，而按会话日志重算随时可得。本进程启动以来够用，且结论永远与日志一致。
3. **不把三个数合成一个总分**。合成必然要选权重，而权重取决于用户在乎什么（省钱 vs 省上下文），插件无从判断。
4. **不在面板状态条显示**。常驻数字会引诱人盯着它，而它每步都在变；设置页是按需查看的正确位置。

## 6. 验收清单

- [x] `plugin/usage.js` 计量器：四类事件折叠、两族分账、`both` 不双计、按上限淘汰
- [x] `plugin/apply.js` 订阅 `session/event` 并在拆卸时先退订
- [x] `plugin/bridge.js` 的 `GET /usage`：无 meter 空账本、有 meter 快照、抛错 500
- [x] 设置页「花费」区块：三张口径卡 + 「没算在内的」+ 刷新
- [x] 文案明示「搜索接口内部调用未统计」与「本进程启动以来」
- [x] 打包清单与 `files` 加入 `usage.js`，`check-docs` 的宿主模块计数同步为 19
- [x] 单测 16 例（usage 14 + 路由 2）+ 页面渲染 1 例，全量 582/582
- [x] 真实日志重放：`tools/probe/usage-replay.mjs` 对在跑的会话验证固定成本 45.0% 可复现、`both` 槽不双计（见 §4.2）
- [x] 真机：设置页看到「花费」，跑一次浏览器操作后数字增长（用户 m03517 确认；agent 侧同期的日志重放也复现了增长：`browser_*` 28→30 次、注入文本 7,687→7,902 字符、cacheRead 3,583,104→3,938,048）
