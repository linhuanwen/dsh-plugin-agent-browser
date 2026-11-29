# 案例 041 · 缩放后的输入坐标（R1）真机验收

日期：2026-11-29
版本：修复前 1.5.32 → 修复后 1.5.33
相关：`docs/tickets/068-zoom-input-coordinates.md`、`docs/release/1.5-final-report.md` §6.3

## 结论

| 编号 | 场景 | 结果 |
|---|---|---|
| Z0 | 1.5.32：`browser_zoom {factor:0.87}` 后点帧内按钮 | ❌ 回执 `(70, 236)`，帧内 `count` 不变 |
| Z0b | 1.5.32：同状态下探针页 mousedown 监听 | ❌ 零触发（事件没进页面文档） |
| Z1 | 1.5.33：新标签页记忆缩放 87%，点帧内按钮 | ✅ 落点 client `(45, 76)`（期望 46, 76） |
| Z2 | 1.5.33：`factor:0.87` 后不重新快照连点 2 次 | ✅ `count 0→2` |
| Z3 | 1.5.33：`reset:true`（575×829）后点 | ✅ `count 3` |
| Z4 | 1.5.33：重新打开 `demo/frames.html` 后点 | ✅ `count 1` |
| Z5 | 1.5.33：0.6 → 点 / 1.3 → 点 / 0.75 → 点（均不重新快照） | ✅ `2 → 3 → 4` |
| Z6 | 1.5.33：同缩放连点 3 次 | ✅ `7`（全部命中） |

结论：修复后所有缩放状态下输入坐标与页面几何一致；修复前 87% 状态下点击整体偏移、静默落空。

## 回执原文

修复前（1.5.32）：

```
> browser_click {ref:"f1e4"}
Clicked button "帧内按钮" at (70, 236).
> browser_read {loc:"f1:css:#inner-count"}
count 0
```

探针页（`tmp/click-probe.html`，帧内 mousedown/click 监听）：

```
load @14ms scrollY=0 vp=661x953 host=24,125,423,263 inner=12,64,68,24
（点击后没有任何 down/click 记录）
```

修复后（1.5.33）：

```
> browser_zoom {factor:0.87}
Zoom set to 87%. The page now believes the panel is 661 × 953 CSS px.
> browser_click {ref:"f1e4"}
Clicked button "帧内按钮" at (70, 236).
> browser_read {loc:"f1:css:#inner-count"}
count 1
```

探针页（帧内监听）：

```
down @110445ms scrollY=0 vp=661x953 host=24,125,423,263 inner=12,64,68,24 client=44,74
click @110445ms ...
```

## 机制

`<webview>.setZoomFactor()` 在宿主侧异步生效（返回 thenable），旧代码没 await 就更新了
`this.zoom`；`Guest.dipScale()` 于是用新系数乘输入坐标，页面还按旧比例渲染 → 真实输入整体偏移，
比例约为 `旧缩放 / 新缩放`。1.5.33 等异步生效、读回实际因子（宿主可报告时）、导航后同步，
并在 `browser_zoom` 回执里暴露 `actual` 与漂移提示。

## 已知边界

- 本宿主没有 `getZoomFactor`（只能写不能读），`actual` 恒缺省；兜底靠「await 生效」。
- 缩放记忆 `zooms`/`fitZooms` 以 sessionId 为 key、跨标签共享——多标签同时开时后挂载的标签会
  沿用记忆缩放；这是既有设计，不在本工单范围。
- 修复只保证输入坐标跟随实际缩放；页面是否响应仍由页面决定。

## 复跑步骤

1. `browser_open {path:"demo/frames.html"}`。
2. `browser_zoom {factor:0.87}` → `browser_snapshot` → 连续 `browser_click {ref:"f1e4"}` 两次。
3. `browser_read {loc:"f1:css:#inner-count"}` 应为 `count 2`。
4. `browser_zoom {reset:true}` → 再点一次 → `count 3`；重新 `browser_open` 后点一次 → `count 1`。
5. 依次 `factor:0.6 / 1.3 / 0.75` 各点一次（不重新快照），每次都应 +1。
