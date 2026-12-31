# 工单 075：交还时只有一行快照——升级成变化摘要 v2

**状态**：✅ 已实现并发布（2.4.0，2026-12-03，提交 `18aa489`；单测 587→635 / 57 文件；V1 真机通过，V2/V3 由单测覆盖，见 §5 真机记录）· **来源**：用户 m00464「可以，按照这个写好spec」、m00621「按照现在这个写tickets」· **规格**：[006-handoff-and-resume-spec.md](../spec/006-handoff-and-resume-spec.md) §4.1 / §5 / §6.1 / §7

## 1. 缺口

现行链路（2.3.1），四步：

1. 人点「交还」→ `client.js:4014` `handBack()`；
2. 取 `inject/snapshot.js` 源码后 `guest.snapshot({ source, maxChars: 1_200, includeImage: false })`，交给 `digestOf()`（`client.js:855`）压成一行：`title · url · N refs · 首行 120 字符`；
3. `reportPhase(sessionId, 'agent', { reason: 'user handed back', digest })`（`client.js:4035`）→ `POST /phase`；
4. `bridge.js:424` `setPhase` 存进 `#states.digest`（`bridge.js:431` 只认字符串），`tools.js:616` `takeDigest()` 读后即清，`tools.js:109` `digestLine()` 渲染成 `While you were away: …`。

四个具体缺口：

1. **只有现状，没有变化**。人把页面滚到报错的位置，摘要仍是「标题 · URL · ref 数」——agent 不知道去哪看、该不该重拍。
2. **人做了什么完全丢失**。点了哪个按钮、在哪个字段里输入过，一条都没有；而这恰好是 agent 最需要的「人解决了什么」。
3. **没有基线**。只有交还瞬间的一张快照，连「页面变了」这句话都无从判断。
4. **一行 120 字符的尾部**。首行往往是 `text "Home"` 这类噪声，真正的变化不在里面。

真机场景：cases/006 的 Cloudflare 走查里，人过墙后交还，agent 收到的一行摘要无法区分「人解了验证」与「人只是点了一下登录」；下一步只能重拍整页（GitHub 仓库页 26,770 字符 ≈ 6,700 tokens）——摘要本该省下的钱又花回去了。

## 2. 准入四问

| 问题 | 回答 |
|---|---|
| 谁会做 | 被验证墙、登录页、二次验证卡住，需要人接管再交还的会话；也包括人「顺手改了两下页面」的普通接管 |
| 可逆吗 | 只加字段。旧宿主只读 `digest` 字符串（`bridge.js:431`），`digestData` 被忽略；`handoff.enabled=false` 回到一行 |
| 失败可判吗 | 基线 800ms、交还快照 1,200 字符都有超时兜底；失败时摘要降级为「URL + 人操作」并明说基线不可用，不抛错、不改变 `ok` |
| 会放大副作用吗 | 两次快照都只读无障碍树、不拍图、不进上下文、不计 `usage`；人操作只记「角色 + 名称 + 坐标」，不记值 |

## 3. 根因与修法

### 3.1 数据与协议（M1，2 天）

`digestData` 的形状（v2）：

```js
{
  v: 2,
  at: 1764556000000,          // 交还时刻
  awayMs: 133000,
  url: { from, to, changed },
  title: { from, to, changed },
  changed: { added: [{ role, name }], removed: [...], total },  // 前 8 条，total 是全量
  user: { clicks: [{ role, name, x, y }], typed: [{ role, name }] },  // ≤5 / ≤3，无值
  console: { count, last },   // last ≤120 字符
  network: { count, last },   // last 是一条 URL
  hint: 'continue' | 'needs_human' | ''
}
```

`digest` 仍是同一段渲染文本（≤ `handoff.maxChars`，默认 600），与 `digestData` 一起随 `POST /phase` 上报（§6.1）。宿主侧：

- `setPhase` 的 detail 增加 `digestData`；形状合法（`v === 2` 且各字段类型对）时存 `{ v: 2, text: digest, data }`，否则存字符串（旧面板路径）。
- `#states` 的类型从 `digest: string` 变成 `digest: string | { v, text, data }`；`takeDigest()` 原样返回（**调用方必须兼容两种**）。
- `tools.js:616` 与 `tools.js:557` 改成：`const d = value?.digest; const text = typeof d === 'string' ? d : d?.text ?? ''`，渲染逻辑不变；`browser_timeline` 在 `tools.js:4989` 之后的记录包装里，见到 `d?.data` 就额外记一条 `handoff` 条目（`tool: 'handoff'`，含完整 data）。
- 兼容测试要覆盖三种输入：只有 `digest`、两者都有、`digestData` 形状非法。

为什么用「双字段」而不是版本协商：`/health` 载荷（`bridge.js:1083-1112`）里没有插件版本，面板与宿主是两个独立加载的字节（`client.js` 与 `plugin/index.js`），能对上的只有「同时发、各自挑认识的读」。这与 TICKET-074 里 `links` 由宿主下发是同一个思路：**兼容靠数据形状，不靠握手**。

### 3.2 基线与人操作轨迹（M2，3 天）

- **基线**：进入 `needs_human`（`client.js:835`）或 `taken_over`（`client.js:4010`）时立刻私下拍一张：`guest.snapshot({ source, maxChars: 4_000, includeImage: false })`，800ms 超时；结果只留在面板内存（按 session），交还后清掉。**不进上下文、不计 usage、不 toast。**
- **人操作**：面板在主框架上挂 `pointerdown`（捕获阶段）与 `input`，只记 `role`、无障碍 `name`、视口坐标；`input` 只记元素身份不记值；密码框（`type=password`）直接跳过。缓冲 32 条，交还即清。
- **交还**：再拍一张 1,200 字符快照，与基线做 `(role, name)` 多重集 diff；URL/标题单独比较。
- 降级：基线缺失（超时、面板中途重挂）→ `changed` 为空、`hint` 为 `continue`，摘要里写「基线不可用，以下只有地址与人操作」。

基线时机放在进入人类相位的那一刻，而不是交还时：交还时页面已经是「人处理完」的样子，再拍就没有对照物了。

### 3.3 渲染与预算（M3，1.5 天）

- 上限 `handoff.maxChars`，默认 **600**（120–1500）。600 的理由是算式：前缀 40 + URL 80–160 + 增删 5 条 ~120 + 人操作 ~60 + console 尾 80 + hint 40 ≈ 450–500；300 在「URL 长 + 有 console 错误」时必然截断。
- **分项上限先于总上限**：URL 160、每条增删 40、每条点击 32、console 80、network 80、hint 60。避免一类挤掉另一类。
- 仍超长时按 `network → console → user.typed → user.clicks → changed 尾部` 丢，末尾追加 `(+N more in browser_timeline)`；URL/标题与 `hint` 永不丢。
- 无差异且无 URL 变化 → 整段只有 `no visible change`。
- toast：`已交还 · 页面变了 N 处` / `已交还 · 页面没有可见变化`（3 秒）；`browser_timeline` 展开显示完整 data。

## 4. 不做

1. **不加新工具、不加新错误码**（20 工具 / 21 码不变）；深读走已有的 `browser_timeline`。
2. **不做截图对比**。像素 diff 要图像依赖，且「可见变化」用 a11y 树足够回答。
3. **不记录输入值、按键序列、密码框**。
4. **不做跨域 iframe 内的人操作**（主框架都拿不到证据，摘要里不承诺）。
5. **不做磁盘持久化**——那是 076 的推迟项，与本单无关。

## 5. 验收清单

- [x] V1：墙 → 接管 30s（点页面 + 悬停）→ 交还，下一条 snapshot 含 `While you were away`，增量 ≤600 字符，含 URL/增删/点击；timeline 有完整 data
- [ ] V2：只滚动不点击，摘要不出现 `clicked`；页面没变时输出 `no visible change`
- [ ] V3：基线快照注入超时，摘要降级为 URL+人操作，交还 <1500ms，不报错
- [x] 单测新增 ≥12 例：协议三形态兼容、diff 多重集、预算丢弃顺序、密码框跳过、降级
- [x] 全量单测通过；`node tools/audit.mjs` 与 `node tools/check-docs.mjs` 全绿
- [x] 配置三处同步（`config.js` / `index.js` / `apply.js`），`handoff` 可热生效

> 真机记录（2026-12-03，临时 2.3.2-m6.0 包）：V1 通过——接管后点击「添加卡片」两次、填邮箱、交还，下一条 snapshot 含增删、点击坐标、输入元素（值未泄漏）、console 计数与 hint；V2 首次暴露「只有 hint」的问题，修复后的 `no visible change` 由单测覆盖，未再次真机重跑；V3 由 30ms 超时单测覆盖。临时包已移除，工作区只留源码与 demo 页面。
