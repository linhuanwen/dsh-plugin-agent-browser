# iframe 直连探针（TICKET-067）：同源可以，跨域要宿主开口

> 日期：2026-11-29 · 对应能力：1.5.32 的同源 iframe 直连 · 相关：`docs/tickets/067-iframe-direct.md`、`docs/cases/040-iframe-cases.md`

## 问题

`browser_snapshot` 早就把 iframe 画成树，但里面的元素只能看不能用：

- 快照里帧内元素只有 `ref`（`f1e3`），没有 `loc`；
- 按帧内 ref 点击，回执坐标是**帧内相对坐标**，真实点击落到顶层页面别处（静默失败）；
- `browser_read` 读不到帧里的正文/表格，`f1:css:…` 地址被工具层拒绝；
- `browser_wait` 在帧内永远超时；
- `browser_pick` 点进帧里，拿到的是帧宿主（iframe 元素）而不是帧内控件。

TICKET-067 要把「同源帧」补成端到端，并明确「跨域帧」能不能做。

## 结论

**同源帧：可以，已实现（1.5.32）。** 页面侧 `iframe.contentDocument` 是同一个渲染进程里的普通文档对象，`executeJavaScript` 在主框架里就能拿到它；因此快照、读取、等待、动作、点选全部可以在帧文档上直接做，不需要任何宿主改动。已交付的接缝：

- `snapshot.js`：`walk()` 的栈项带 `doc`，进入同源帧时清掉帧内旧 `data-dsh-ref`，帧内元素同时写 `data-dsh-ref` 与 `f1:css:…` loc；
- `actions.js`：`viewportPointOf(box, frame)` 把帧内 rect 换算到顶层视口（宿主 `scrollIntoView` + 宿主 `getBoundingClientRect` 偏移），click/hover/drag 复用；`f1:css:…` 地址在帧文档里解析；
- `read.js`：`frames()` 按文档顺序列出同源帧，正文按 `[iframe f1 "…"]` 分节，表格带 `frame` 字段，`f1:css:…` 地址可用；
- `wait.js`：`documents()` 顶层 + 同源帧逐个查，回执带 `frame`（render 显示 `inside iframe f1`）；
- `pick.js`：监听器挂到每个同源帧的 window，回执 loc 带 `f1:`、point 加宿主偏移。

**跨域帧：本次没做，原因是宿主没有开口，不是插件没写。**

## 探针与证据

1. 页面侧在顶层文档里对跨域 iframe 取 `contentDocument`：返回 `null`（Chromium 的同源策略），拿不到任何节点。
2. `<webview>` 暴露给插件客户端的只有 `executeJavaScript` 一类接口，它作用在**主框架**；插件拿不到 `webContents`，也就拿不到 `webContents.mainFrame.frames`（主进程里的子帧树）。
3. 宿主 `DesktopBrowserGuests`（DSH 主进程）只提供 `acquire(owner, workspace)` / `release` / `bind`，每个 lease 绑一个 `<webview>`；`guest session` 留在主进程，插件宿主 ctx 里只有 `configEditor` / `hmr` / `tools` / `slots`，没有 frame 级通道。
4. 因此跨域帧可以做到的上限是：快照里给占位（`[cross-origin: use coordinates]`），点击/拖拽用视口坐标（`sendInputEvent` 是 trusted input，Chromium 会命中最上层子帧），但**读不到**里面的 DOM/文字/状态，也无法判断点中的是哪个元素。

## 建议

- 近期：跨域帧保持占位与坐标点击，文档写清楚（`dist README` 边界 bullet 已加）；需要读跨域内容时，让用户在面板里点选（`browser_pick` 拿到的是顶层可见元素，跨域里只能拿到宿主）。
- 若一定要做：向上游要一个受策略约束的宿主能力，二选一——`webContents.mainFrame.frames` 的只读探针（列出子帧 URL/序号），或在 guest session 上暴露 `frame.executeJavaScript` 的受控 IPC（按帧序号 + 只读脚本白名单）。两者都要过 SPEC-004 的 B3 高风险门槛（单独规格 + 用户可见开关），不能由插件自己绕过同源策略。

## 已知边界（同源帧）

- 嵌套帧按文档顺序编号（`f1`、`f2`…），本轮夹具没有构造嵌套帧，未单独验收。
- `browser_pick` 的框选模式仍然只在顶层收集元素（框内 iframe 里的元素不收集，但这次框选不会漏给页面）。
- 帧内元素的 `loc` 依赖「下一次快照」写入 `data-dsh-frame`；若页面在快照后重建了 iframe，`f1:css:…` 可能 `stale_loc`，重新快照即可。
