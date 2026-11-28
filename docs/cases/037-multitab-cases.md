# 037 多标签定向与读并行（TICKET-064）装机案例

日期：2026-11-28 · 版本：1.5.29（`CLIENT_REV` 68）· 装机方式：`remove_bundle` + `install_bundle 1.5.29.tgz`
夹具：`demo/console.html`（t1，页面自带点击计数与 console 尾巴）、`demo/wait.html`（t2）
静态端口：`http://127.0.0.1:10553/t/demo/…`

## 1. 结论

| 编号 | 场景 | 结果 |
| --- | --- | --- |
| M1 | 后台标签定向点击：活动标签 t2，`browser_click { loc:"css:#log-one", tab:"t1" }` | ✅ 回执 `Clicked button "console.log 一条" at (85, 164).`；t2 仍是活动标签；t1 页面计数从 0 变 1 |
| M2 | 两个标签的读并行：同一轮消息里发 `browser_snapshot { tab:"t1" }` 与 `{ tab:"t2" }` | ✅ 两个结果各自对应自己的页面（t1 gen 1 + 点击次数 1 + `page console (1 entry)`；t2 gen 1 加载完成），互不串页 |
| M3 | 未知标签：`browser_snapshot { tab:"t9" }` | ✅ `Error: tab_not_found: there is no tab "t9" in this panel. Call browser_tabs({ action: "list" }) and use an id from that answer.`，没有向任何页面派发事件 |
| M4 | 定向点选：活动标签 t2，`browser_pick { tab:"t1", timeoutMs:120000 }` | ✅ 面板自动把 t1 切到前台，人点中按钮后回执 `The person picked button "console.log 一条" (loc: css:#log-one)…`；`browser_tabs list` 显示 `active t1` |
| M5 | `tabs.parallel:false` 串行回退 | ⚠️ 未单独做真机（改该配置需要重载会话）；由配置单测（默认 `true`/可置 `false`/非法值拒绝）与面板队列代码路径覆盖，文档如实注明 |
| M6 | 未带 `tab` 的旧调用 | ✅ 行为不变：所有既有夹具照常跑，活动标签仍是默认落点 |

## 2. 回执原文

```text
> browser_tabs { action:"switch", tab:"t2" }
Switched to t2.
* t2: browser_wait 夹具 — http://127.0.0.1:10553/t/demo/wait.html
  t1: 页面 console 观测夹具 — http://127.0.0.1:10553/t/demo/console.html

> browser_click { loc:"css:#log-one", tab:"t1" }
Clicked button "console.log 一条" at (85, 164).

> browser_snapshot { tab:"t1", maxChars:2000 }   ┐ 同一轮消息
> browser_snapshot { tab:"t2", maxChars:2000 }   ┘
Snapshot gen 1 · 6 refs · 10 lines · 31 nodes walked · 1ms · 595 B
- page "页面 console 观测夹具" url=http://127.0.0.1:10553/t/demo/console.html
  …
  - text "点击次数：1 最近一次：console.log 普通日志"
page console (1 entry):
- [log] 夹具：普通日志 1

Snapshot gen 1 · 4 refs · 14 lines · 39 nodes walked · 1ms · 71.5 KB
- page "browser_wait 夹具" url=http://127.0.0.1:10553/t/demo/wait.html
  …

> browser_snapshot { tab:"t9" }
Error: tab_not_found: there is no tab "t9" in this panel. …

> browser_pick { tab:"t1", timeoutMs:120000 }
The person picked button "console.log 一条" (loc: css:#log-one). …

> browser_tabs { action:"list" }
2 tab(s), active t1.
* t1: 页面 console 观测夹具 — …
  t2: browser_wait 夹具 — …
```

## 3. 验收期发现

1. **`tab` 路由必须在工具层之外也生效**：第一个实现只把 `tab` 拼在 `bridge.request` 的 params 里，而 `confirmBefore` 的 `inspect` 与工具实际命令是两条独立请求——方向核对后改为「工具包装器开 `withTab` 作用域 + 桥代理统一盖章」，`inspect` 与命令才会落在同一个标签上。
2. **`browser_tabs` 自己早就有 `tab` 参数**（switch/close 的目标），契约测试一度误判为「非页面工具不该有 tab」；测试按工具语义区分，避免把已有参数当回归。
3. **后台标签的读快照 `gen` 是每标签独立计数**：M2 两个结果都是 `gen 1`，这是预期（`data-dsh-gen` 挂在各自文档上），不是串页。
4. **点选需要可见性**：`browser_pick { tab }` 会主动切前台；如果不切，人看不到高亮也点不到目标。行为已在回执与 `browser_tabs list` 中核对。
5. **`tabs.parallel:false` 需要重载会话**（`CONFIG_FIELDS.tabs = 'restart'`），本次未为它单独重启一次 DSH；配置单测覆盖默认值/关闭/非法值，面板队列代码在 `tabsConfig()` 为 `false` 时把整会话放回一条链。

## 4. 复跑步骤

1. `browser_tabs { action:"list" }` 记下 t1/t2 的 id（没有就 `browser_open { newTab:true }` 开一个）。
2. `browser_tabs { action:"switch", tab:"t2" }` 让活动标签停在 t2。
3. `browser_click { loc:"css:#log-one", tab:"t1" }` → 期望成功、t2 仍活动。
4. 同一轮消息发两个 `browser_snapshot`（分别带 t1/t2）→ 期望各自页面内容。
5. `browser_snapshot { tab:"t9" }` → 期望 `tab_not_found`。
6. `browser_pick { tab:"t1" }` → 期望面板切到 t1 并等人点。

## 5. 已知边界

- 写动作仍然串行（`isConcurrencySafe:false`）；可并行的是 `browser_snapshot` 与 `browser_read`（读）。
- 人工相位按**会话**判定：某个标签遇到验证墙/被接管，整会话的输入命令都会被挡住。
- 后台标签截图（`browser_screenshot { tab }`）可能因不可见而空白/延迟；未纳入本次验收。
- `tab` 只接受 `browser_tabs list` 给的 id；标签被关闭后旧 id 立即失效（`tab_not_found`）。
- 定向读不会改变 `browser_tabs list` 的 `active`，也不会把标签切到前台（`browser_pick` 除外）。
