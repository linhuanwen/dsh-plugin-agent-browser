# 040 同源 iframe 直连验收案例（TICKET-067 / 1.5.32）

> 目的：验证 `browser_snapshot` / `browser_click` / `browser_read` / `browser_wait` / `browser_pick` 在**同源 iframe** 里能端到端工作，并把跨域帧的边界说清楚。
>
> 夹具：`demo/frames.html`（顶层 `#top-btn` + 两个 iframe：`#same` → `demo/frame-same.html`、`#opaque` → `demo/frame-opaque.html`），由 `browser_open { path }` 的只读本地服务提供（每次打开端口不同）。计数文本写成 `count N`（单字符文本会被快照的可见性过滤跳过，这是夹具踩过的坑）。

## 结论

| # | 场景 | 结论 | 回执要点 |
|---|---|---|---|
| L1 | 快照遍历同源帧 | ✅ | `7 refs · 35 lines · 91 nodes walked`；帧内元素带 `f1eN` ref **和** `f1:css:…` loc（修复前只有 ref、没有 loc） |
| L2 | `browser_click { ref: f1e4 }` 帧内点击 | ✅ | `Clicked button "帧内按钮" at (70, 236).` → 帧内 `count 0 → 1`（修复前回执 `at (46, 130)`、计数不变：坐标是帧内相对值，真实点击落到了顶层页面别处） |
| L3 | `browser_click { loc: "f1:css:#inner-btn" }` 地址点击 | ✅ | 同一坐标，`count 1 → 2`（`f1:` 前缀被 actions 解析回帧文档） |
| L4 | `browser_read`（整页正文） | ✅ | `Read 260 rendered character(s)`，正文里出现 `[iframe f1 "frame-same.html"]` 分节、帧内文字与表格行（修复前只有 39 字、帧内内容完全缺失） |
| L5 | `browser_read { mode: "table" }` | ✅ | `Table 1 — 帧内表格 (in iframe f1) (2 row(s))`，随后 `名称 \| 数量 / 苹果 \| 3 / 香蕉 \| 5`（表项带 `frame` 字段） |
| L6 | `browser_wait` 帧内元素 | ✅ | `Condition met after 0.0s: appeared (inside iframe f1).`；`{ text: "这一段只存在于 iframe" }` 同样命中并带 `(inside iframe f1)`（修复前 selector/text 都超时） |
| L7 | `browser_pick` 帧内点选 | 🟡 单测覆盖 | 面板实际点选在本轮未取到（见下），由 `plugin/test/frames.test.mjs` 第 7 例覆盖：帧 window 上挂 `pointerdown`、点在 `#inner-btn` 上返回 `loc:"f1:css:#inner-btn"`、`frame:"f1"`、`point` 已加上宿主偏移 |

## 回执原文

**L1 快照（节选）**

```
- page "frames demo" url=http://127.0.0.1:12620/t/demo/frames.html
  - heading "iframe 夹具（TICKET-067）" [ref=e1] [loc="css:html > body:nth-of-type(1) > h1:nth-of-type(1)"]
  - iframe "frame-same.html"
    - heading "同源 iframe 内容" [ref=f1e3] [loc="f1:css:html > body:nth-of-type(1) > h2:nth-of-type(1)"]
    - paragraph
      - button "帧内按钮" [ref=f1e4] [loc="f1:css:#inner-btn"]
      - text "帧内点击"
      - text "count 0"
    - paragraph
      - textbox "在帧内输入文字" [ref=f1e5] [loc="f1:css:#inner-input"]
  - iframe "frame-opaque.html"
    - button "第二个 iframe 按钮" [ref=f2e7] [loc="f2:css:#other-btn"]
```

**L2 / L3 点击**

```
Clicked button "帧内按钮" at (70, 236).
```

之后快照：`text "count 1"` → 第二次（loc）后 `text "count 2"`。

**L4 整页正文**

```
Read 260 rendered character(s) from body "iframe 夹具（TICKET-067） 顶层按钮：顶层按钮 顶层点击 count 0".

iframe 夹具（TICKET-067）

顶层按钮：顶层按钮 顶层点击 count 0

[iframe f1 "frame-same.html"]
同源 iframe 内容

帧内文字：这一段只存在于 iframe 的文档里。

帧内按钮 帧内点击 count 2

帧内输入

帧内表格
名称 数量
苹果 3
香蕉 5

[iframe f2 "frame-opaque.html"]
第二个 iframe

这一页用来观察：截图里两个 iframe 如何并排显示。

第二个 iframe 按钮 count 0
```

**L5 表格**

```
Read 1 table(s) under body "iframe 夹具（TICKET-067） 顶层按钮：顶层按钮 顶层点击 count 0".

Table 1 — 帧内表格 (in iframe f1) (2 row(s))
  名称 | 数量
  苹果 | 3
  香蕉 | 5
```

**L6 等待**

```
Condition met after 0.0s: appeared (inside iframe f1). Snapshot again to see what is on the page now.
Condition met after 0.0s: appeared (inside iframe f1). Snapshot again to see what is on the page now.
```

## 修复前的对照（同一天、同一夹具）

- `browser_click { ref: "f1e4" }` → `Clicked button "帧内按钮" at (46, 130).`，随后快照仍是 `count 0`：`clickPayload` 返回的是元素在**帧内**的 `getBoundingClientRect()`，面板按顶层视口坐标去点，点到了别处。
- `browser_read`（整页）→ `Read 39 rendered character(s)`，只有顶层文字；`browser_read { loc: "f1:css:#inner-btn" }` → `Error: loc must start with "css:" …`（`read.js` 先截前 4 个字符判断 `css:`、后解析 `f1:` 前缀，顺序反了）。
- `browser_wait { text: "这一段只存在于 iframe 的文档里" }` / `{ selector: "#inner-input" }` → 都超时（wait 只看顶层文档）。
- 快照里帧内元素只有 `[ref=f1e3]`，没有 `[loc=…]`（`cssPathOf` 拿顶层 document 校验，帧内路径必然不命中，于是被降级为空 loc）。

## 已知边界

- **只覆盖同源帧**：`contentDocument` 可读的帧才能快照/读取/动作/点选；跨域帧在快照里是 `[cross-origin: use coordinates]` 占位，`browser_read` 只标注 `— cross-origin, content not readable`。跨域帧内部需要主进程 `webContents.mainFrame.frames` 探针（或宿主新 IPC），当前插件拿不到，见 `docs/research/2026-11-29-iframe-direct-probe.md`。
- 本轮夹具的两个 iframe 都由同一个本地服务提供（同源），因此**跨域占位只在单测里覆盖**（`frames.test.mjs` 用没有 `contentDocument` 的 iframe 断言 `— cross-origin, content not readable`），不是真机证据。
- `browser_pick` 的框选模式仍只在顶层收集元素（帧内点选框会吞掉，不收集）；元素模式已支持同源帧。
- `browser_fill` 的 `fields[].loc` / `submit.loc` 现在也接受 `f1:css:…`；坐标点击、截图与拖拽的落点换算同样按帧偏移处理。
- 嵌套 iframe（帧里的帧）按文档顺序编号，`f1`/`f2` 对应顶层顺序；当前夹具未构造嵌套帧，未单独验收。

## 复跑步骤

1. `browser_open { path: "demo/frames.html" }`。
2. `browser_snapshot` → 确认帧内 ref 带 `f1:css:…` loc。
3. `browser_click { ref: "f1e4" }` → 快照 `count 1`；再 `browser_click { loc: "f1:css:#inner-btn" }` → `count 2`。
4. `browser_read` → 正文含 `[iframe f1 "frame-same.html"]`；`browser_read { mode: "table" }` → `(in iframe f1)`。
5. `browser_wait { selector: "#inner-input" }` → `appeared (inside iframe f1)`。
6. `browser_pick` 后人在面板里点「帧内按钮」→ 回执 `loc: "f1:css:#inner-btn"`、`frame: "f1"`。
