# TICKET-068 · 缩放后的输入坐标（帧点击静默落空）

**状态**：✅ 已实现并真机通过（2026-11-29，1.5.33）· 缺陷修复（非能力扩展）
**来源**：1.5 线结项回归（`docs/release/1.5-final-report.md` §6.3 的 R1）、用户 m14315「先修复问题」
**报告**：`docs/cases/041-zoom-click-cases.md`

## 1. 缺口

回归时在 `demo/frames.html` 上用 1.5.32 冒烟，出现「回执说点了，页面没反应」：

1. 快照里帧内按钮 `f1e4` 有正确 loc，`browser_click {ref:"f1e4"}` 回执
   `Clicked button "帧内按钮" at (70, 236).`，但帧内 `count` 停在 0。
2. 同页顶层按钮点击同样静默失效（只在某些缩放状态下），说明**不是 iframe 专属**——
   任何小目标/远离左上角的目标都可能中招，只是顶层按钮大、偏差被吞掉。
3. 探针页（`tmp/click-probe.html`）装上 mousedown/click 监听后可以看到：缩放为 0.87 时
   点击**根本没有落到页面文档里**（监听一次都没触发）；把缩放恢复 100% 后同一坐标立刻命中。
4. 结论：`this.zoom`（面板以为的缩放）与 guest 实际渲染缩放不一致时，
   `Guest.dipScale()` 用错的系数乘输入坐标，真实输入整体偏移；比例约等于 `旧缩放 / 新缩放`。

## 2. 准入四问

| 问题 | 回答 |
|---|---|
| 谁会做、做到哪一步 | 面板自己（`plugin/client.js`）；不新增工具、不改协议、不改页面脚本 |
| 可逆吗 | 可逆。纯坐标算术修正，行为等价于「缩放立刻生效」；老版本回滚仅需重装 1.5.32 |
| 失败可判吗 | 可判。修完后偏移不再发生；宿主报告实际缩放时 `browser_zoom` 回执带 `actual` 并提示漂移 |
| 会放大副作用吗 | 不会。只是让输入落在用户本以为的位置；不越过任何确认/策略边界 |

## 3. 根因与修法

**根因**：`<webview>.setZoomFactor()` 在宿主侧是**异步**生效（返回 thenable，渲染稍后才换比例），
而 `setZoom()` 之前没有 await 它、却立刻把 `this.zoom` 改成新值。于是「调完缩放马上点击」
（以及挂载时按记忆恢复缩放后的第一次点击、`fitWidth` 重排后的点击）用的是新系数，
页面还是旧比例 → 坐标乘错、静默落空。

**修法（`plugin/client.js`，`CLIENT_REV` 71→72）**：

1. `setZoom`：`setZoomFactor` 返回 thenable 时 `await`；之后用 `actualZoom()`
   （宿主暴露 `getZoomFactor` 时）读回**实际因子**并写入 `this.zoom`，缩放记忆 Map 也存实际值。
2. `dipScale()`：优先返回 guest 实际因子（`syncZoomFromGuest()`），差超过 0.001 时把
   `this.zoom` 与记忆 Map 一起校准；宿主不报告时回退 `this.zoom`（行为与 1.5.32 相同）。
3. 导航事件（`did-stop-loading` / `did-navigate`）后同步一次实际缩放——导航可能重置缩放。
4. `browser_zoom` 工具回执新增可选 `actual`；两者不一致时渲染
   「The guest is really at N% — clicks use that factor.」，不再「假装成功」。

## 4. 证据

### 4.1 单测

- 新增 `plugin/test/zoom.test.mjs` 4 例：回执带 `actual`；漂移文案
  （`really at 87%` / `clicks use that factor` / 面板尺寸）；宿主不报告 `actual` 时渲染与旧版一致；
  参数校验（无 factor/delta/reset、越界 factor、delta 超 ±1）在碰桥之前就拒绝。
- 全量 **517 → 521** 通过。`node tools/check-docs.mjs` 七项全绿（配置 26、工具 20、YAML 16）。

### 4.2 真机（`docs/cases/041`）

修复前（1.5.32）在 `browser_zoom {factor:0.87}` 后点击帧内按钮 → 回执 `(70, 236)`、帧内 `count 0`；
探针页 mousedown 监听零触发。修复后（1.5.33）同一矩阵全部命中：

| 场景 | 期望 | 结果 |
|---|---|---|
| 新标签页、记忆缩放 87%（探针页） | 帧内按钮 + 1 | ✅ 落点 client `(45, 76)`，期望 `(46, 76)` |
| `factor:0.87` 后不重新快照直接点 | +1 | ✅ 连点 2 次 `count 0→2` |
| `reset:true`（页面 575×829）后点 | +1 | ✅ `count 3` |
| 重新打开页面后点 | +1 | ✅ `count 1` |
| 0.6 → 点、1.3 → 点、0.75 → 点（都不重新快照） | 每次 +1 | ✅ `2 → 3 → 4` |
| 同缩放连点 3 次 | +3 | ✅ `7` |

### 4.3 验收期发现

1. 这个 bug 只在「缩放刚变化/刚恢复记忆值」的窗口里出现，所以 TICKET-067 当天用固定缩放
   验收 L1–L6 时看不出来；回归换了一个缩放状态才暴露。
2. 顶层大按钮会把偏移「吃掉」（命中区域大），帧内小按钮/远处目标才会静默失败——这也是
   它长期没被发现的原因。
3. 本宿主没有 `getZoomFactor`（`canZoom` 为 true 但只能写不能读），因此 `actual` 目前恒缺省；
   真正兜底的是「await 异步生效」这一步，读回实际值是给别的宿主/未来版本的加固。
4. 修复同时也解释了 1.5.32 真机里 `browser_zoom {reset:true}` 有时报面板 661、有时报 575 的漂移。

## 5. 不做

- 不做「点击前自动 snapshot」：坐标在点击时按 DOM 实时测量，无需快照。
- 不改页面侧 `viewportPointOf`（它的帧内 rect + 宿主偏移公式是对的，探针在比例正确时误差 ≤2px）。
- 不做输入后二次校验（已经命中/落空由页面反应决定，工具不替页面判语义）。
- 不顺带重构缩放记忆（`zooms`/`fitZooms` 以 sessionId 为 key 的跨标签共享仍是已知边界）。

## 6. 验收清单

- [x] 根因定位到 `setZoom` 未等待异步 `setZoomFactor`
- [x] `dipScale()` 优先用实际因子，导航后同步
- [x] `browser_zoom` 回执/文案能显示漂移（有 `actual` 时）
- [x] 新增 `zoom.test.mjs` 4 例；全量 521/521
- [x] `node tools/check-docs.mjs` 七项全绿
- [x] 1.5.33 打包装机（414,635 B / sha `d407b646…`）
- [x] 真机矩阵：87% / 100% / 60% / 130% / 75% / 重开页面 全部命中
- [x] 发布（commit 80598ee / tag v1.5.33 / Release 462212177，资产 414,635 B / sha d407b646… / 仓库简介不变）
