# TICKET-067 iframe 直连：同源帧端到端（跨域记录为受阻）

状态：✅ 已实现并真机通过（同源帧 L1–L6；跨域记录为受阻）· 2026-11-29，1.5.32 · 阶段 B3（高风险，SPEC-004 要求单独规格 + 用户可见开关）
依据：`docs/spec/004-capability-admission-spec.md` §6 B3「iframe 直连（`webContents.mainFrame.frames` 探针）」；用户 m12679 批准按顺序推进（065 → 066 → 067）。
前置：`docs/tickets/050-tabs.md`（标签/租约）、`docs/tickets/053-pick.md`、`docs/tickets/054-pick-box.md`、`docs/tickets/057-read.md`、`docs/tickets/062-snapshot-budget.md`。

## 1. 缺口

同源 iframe 已经有一半能力：`snapshot.js` 遍历 `contentDocument` 并给出 `f1e2` 形式 ref，`actions.js` 的 `resolve` / `resolveLoc` 能按 `fN:` 前缀进帧，点击坐标也写了「加上 iframe 偏移」的注释。但真机一格一格试出来的是另一回事：

1. **点击进帧会静默失败**。`plugin/inject/actions.js` 的 `clickPayload`（约 :1319-1356）在 `frame` 分支跳过 `pickPoint` 后直接返回 `spot`——`spot` 是 `element.getBoundingClientRect()` 的**帧内相对坐标**；`hoverPayload` 同样。面板用这组坐标发 `sendInputEvent`，真实输入落在顶层视口的另一处：回执 `Clicked button "帧内按钮" at (46, 130)`，页面计数不动。实测 `demo/frames.html` 的 `f1e4` 与 `f2e7` 都如此。
2. **快照不给帧内元素的 loc**。`snapshot.js` 的 `walk()` 在帧分支往栈里压 `inner.body`，但栈项没有 `doc`，`cssPathOf(node, doc)` 始终拿顶层 `document` 校验 → 帧内元素永远没有 loc，只有一次性 ref（跨快照不可用）。
3. **`browser_read` 不认 iframe**。`frameDocument` 查 `iframe[name="f1"]`（快照实际写的是 `data-dsh-frame="1"`）；`resolveLoc` 先要求 `css:` 开头、后解析 `fN:` 前缀（顺序反了），带 `f1:` 的地址直接 `bad_loc`；默认 body 只读顶层文档（实测 39 字符，帧内文字与表格都没有）。
4. **`browser_wait` 不查同源帧**。帧内文字、帧内 `#inner-input` 都超时。
5. **`browser_pick` 不覆盖 iframe**。监听挂在顶层 `window`，帧内点击不冒泡到父文档，点选只能点中 iframe 宿主本身。
6. **跨域帧完全不可读**。`contentDocument` 为 null；宿主 `DesktopBrowserGuests` 只暴露 `acquire`/`release`/`bind`，`<webview>.executeJavaScript` 只作用主框架，插件拿不到 `webContents.mainFrame.frames`。

## 2. 准入四问

| 问题 | 回答 |
| --- | --- |
| 这是页内动作还是面板/宿主控制？ | 页内为主：修的是页面侧脚本（actions/snapshot/read/wait/pick）；面板只多一个 `CLIENT_REV` 变化，不新增宿主 IPC。 |
| 可逆吗？ | 可逆：快照/读取/等待是读；点击坐标修正后落点从「错处」变成「对处」，不新增副作用；pick 仍是「只点选、不动作」。 |
| 失败能确定"没执行"吗？ | 能：帧内元素找不到回 `stale_ref`/`stale_loc`；跨域帧显式报 `cross-origin`，不会假装点到。 |
| 会不会抢人的控制权？ | 不会：pick 只在新开点选时挂帧监听，结束/取消即拆；不给跨域帧任何自动动作。 |

## 3. 设计

### 3.1 actions：帧内落点换算回顶层视口

- 新增 `frameHostOf(frame)`（`document.querySelector('[data-dsh-frame="'+frame+'"]')`）与 `toViewport(element, frame)`：`getBoundingClientRect()` 的帧内坐标 + 宿主 iframe 的 `getBoundingClientRect().left/top`，并把宿主 `scrollIntoView({block:'center'})` 后再量一次。
- `clickPayload`：`frame` 非空时用 `toViewport` 得到顶层坐标，再做顶层视口边界检查；`hoverPayload` 同样换算 `point`/`rect`。
- `drag` 已有 `viewportPointOf`（同样思路），改为复用同一 helper，避免三处实现漂移。

### 3.2 snapshot：帧内元素也带 loc

- `walk()` 的栈项增加 `doc`；进入同源帧时压 `{node: inner.body || inner.documentElement, doc: inner, …}`。
- 循环里 `var doc = frame.doc`（顶层为 `document`），`cssPathOf(node, doc)` 用它校验；`loc` 仍是 `fN:css:…`，长度上限 120 不变。
- 进入帧时先清掉该帧文档里旧的 `[data-dsh-ref]`（顶层现在清、帧里没清）。

### 3.3 read：同源帧的正文与表格

- `frameDocument(prefix)` 改查 `[data-dsh-frame="'+prefix+'"]`；`resolveLoc`/`resolveRef` 先解析 `^(f\d+):` 前缀再要求 `css:`。
- `mode:"text"` 无地址：顶层 body 正文 + 每个同源帧一节 `\n\n[iframe fN "<src>"]\n` + 帧 body 正文；跨域帧只写一行 `[iframe fN "<src>" cross-origin: content not readable]`。
- `mode:"table"` 无地址：顶层表格 + 同源帧表格，表项加可选 `frame:"fN"`；`render` 在表头后标 `(in iframe fN)`。
- 有地址时行为不变（只是现在真的能进帧）。

### 3.4 wait：同源帧里也算

- 新增 `frameDocs()`：按 `document.querySelectorAll('iframe')` 顺序，同源且有 body 的收集 `{prefix, doc}`（前缀优先用 `data-dsh-frame`，没有就按序号）。
- `text`：先查顶层 `body.innerText`，再逐帧查；`selector`：先顶层 `querySelector`，再逐帧；命中回执带 `frame:"fN"`。
- `gone:true` 的反转语义不变（全部文档都找不到才算「消失」）。

### 3.5 pick：同源帧内点选

- `start` 时除顶层 `window` 外，对每个同源帧 `document` 挂同一套 `pointerdown`/`click` 捕获监听；帧内命中时用帧文档的 `cssPathOf` 生成 `fN:css:…`，回执 `frame:"fN"`。
- 帧内那一击同样被吞掉（不改页面）；`stop`/超时/取消统一拆监听。
- 边界：box 框选仍只覆盖顶层文档（框选的坐标是顶层视口，帧内拖动事件不会冒泡）。

### 3.6 跨域：记录为受阻，不猜点

- `snapshot` 对跨域帧保留 `[cross-origin: use coordinates]`；`read` 写 `content not readable`；`pick`/`click` 不提供跨域 DOM 地址。
- 需要 DSH 上游开口：主进程 `webContents.mainFrame.frames` 探针（或 `session.fromPartition(partition).fetch` 之外的 `executeJavaScriptInFrame` IPC）。本轮写成 `docs/research/2026-11-29-iframe-direct-probe.md`，作为向上游的请求清单，不在本 ticket 伪造能力。

### 3.7 客户端与工具

- `plugin/client.js` `CLIENT_REV` 70 → **71**（页面脚本与参数没改，但页面脚本内容变了，bundle 必须刷新）。
- `browser_click`/`browser_read`/`browser_wait`/`browser_pick`/`browser_snapshot` 的描述各补一句「同源 iframe 里的元素用 `f1e2` / `f1:css:…` 形式，跨域帧只能按坐标」。

## 4. 证据

### 4.1 单测

- 新 `plugin/test/frames.test.mjs` 7 例：快照遍历同源帧且帧内元素带 `f1:css:…` loc、帧内旧 ref 被清掉、read 正文含 `[iframe f1 "…"]` 分节与帧内文字、read 表格带 `frame:"f1"`、`f1:css:#inner-btn` 可读且 `f1:css:#nope` 报 `stale_loc`、wait 的 selector/text 在帧内命中并带 frame、pick 监听挂到帧 window 且 point 加宿主偏移（帧内 30,50 + 宿主 100,50 → 130,100）。
- 既有测试全部保持：`read.test.mjs` 20、`wait.test.mjs` 16、`pick.test.mjs` 26、`actions.test.mjs` 50、`snapshot-loc`/`snapshot-cursor` 10。
- 全量 `node --test plugin/test/*.test.mjs` → **517 / 517 pass**（510 + frames 7）。

### 4.2 门禁

`node tools/check-docs.mjs` 七项全绿：配置字段 26、工具 20、YAML 16（默认值一致）、decisions 10、B11、file:line 12、打包清单 9 个 inject 脚本 + 16 个宿主模块。

### 4.3 真机（`demo/frames.html`，1.5.32）

| # | 场景 | 结果 |
|---|---|---|
| L1 | 快照遍历同源帧 | ✅ 帧内元素同时带 `f1eN` ref 与 `f1:css:…` loc |
| L2 | `browser_click {ref:"f1e4"}` | ✅ `Clicked button "帧内按钮" at (70, 236).` → 帧内 `count 0→1` |
| L3 | `browser_click {loc:"f1:css:#inner-btn"}` | ✅ 同一坐标，`count 1→2` |
| L4 | `browser_read` 整页 | ✅ 260 字，含 `[iframe f1 "frame-same.html"]` 分节与帧内表格 |
| L5 | `browser_read {mode:"table"}` | ✅ `Table 1 — 帧内表格 (in iframe f1) (2 row(s))` |
| L6 | `browser_wait` 帧内 | ✅ `appeared (inside iframe f1)`（selector 与 text 都命中） |
| L7 | `browser_pick` 帧内点选 | 🟡 真机未取到（人工两次超时，第一次点到顶层 body），由 `frames.test.mjs` 第 7 例覆盖 |

回执原文、修复前对照与复跑步骤见 `docs/cases/040-iframe-cases.md`。跨域帧的宿主探针结论见 `docs/research/2026-11-29-iframe-direct-probe.md`。

### 4.4 验收期发现

1. **两处工具层把页面侧成果又挡掉了**：`browser_read` 的 `loc` 校验仍写死 `css:` 开头（`f1:css:…` 被拒），`mode:"table"` 的 tables 逐项映射时漏带 `frame`（render 因此不显示 `in iframe`）——页面脚本改完后必须再从工具层走一遍，否则会被参数校验/映射过滤。
2. **`Guest.wait` 自己重建结果对象**，把 `probe.frame` 丢了：页面脚本返回了 frame 也没用，客户端转发层要显式透传（这也是 `CLIENT_REV` 70→71 的唯一原因）。
3. **夹具文本长度坑**：快照的 `walk()` 会跳过单字符文本节点（`raw.length < 2`），计数写成 `"0"` 时看不到变化，必须写 `count 0` 这类可读文本再断言。
4. **`browser_fill` 的地址校验同样只认 `css:`**：虽然本 ticket 没有真机用到填写，但 `fields[].loc`/`submit.loc` 也同步放宽到 `fN:css:`，避免下一张工单再踩。
5. **跨域帧的边界要在文档里说两次**：快照里写 `[cross-origin: use coordinates]`，read 里写 `content not readable`；单测用一个没有 `contentDocument` 的 iframe 断言这两处，不伪造真机跨域证据。

## 5. 不做

- 不做跨域帧的 DOM 读写（需要宿主 frames 探针；不伪造、不猜坐标）。
- 不做框选覆盖 iframe（框选坐标是顶层视口，帧内拖动不冒泡）。
- 不改工具参数形状（`ref`/`loc` 已有 `fN` 前缀约定），不新增工具/错误码。
- 不处理 PDF/插件嵌入对象内部（`<object>`/`<embed>`）——那不是 DOM。

## 6. 验收清单

- [x] `plugin/inject/actions.js` 帧内 click/hover 坐标换算 + 单测
- [x] `plugin/inject/snapshot.js` 帧内 loc 输出 + 单测
- [x] `plugin/inject/read.js` 帧地址修正 + 帧正文/表格 + 单测
- [x] `plugin/inject/wait.js` 同源帧查找 + 单测
- [x] `plugin/inject/pick.js` 同源帧点选 + 单测
- [x] `plugin/client.js` `CLIENT_REV` 71；工具描述补充（dist 双份）
- [x] 全量 510 → 517 全绿；`node tools/check-docs.mjs` 七项全绿
- [x] 1.5.32 打包/装机；`docs/cases/040-iframe-cases.md` 真机证据（L7 按单测记录）
- [x] 文档：release notes 1.5.32、PROGRESS、docs/README、SPEC-004 B3、跨域研究报告
- [x] 发布：commit `9a5765c` / tag v1.5.32 / Release `462057111`（413,431 B / sha `099b2347…`）/ 仓库简介
