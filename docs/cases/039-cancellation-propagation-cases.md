# 案例 039 — 取消传播真机验收（TICKET-066 / 1.5.31）

- 日期：2026-11-29
- 版本：1.5.31（`CLIENT_REV 70`，`cancel.pageWork` 默认 `true`）
- 夹具：`tmp/live-cancel-server.mjs`（`127.0.0.2:24682`，慢速下载，`?delay=<ms>` 50–5000）、`tmp/live-cancel-page.mjs`（绑 `0.0.0.0:24683`，表单页）
- 取消入口：DSH 界面底部输入框右侧的「停止生成」按钮，或快捷键 **Esc Esc**（`input.stop` / `response.stop`，`apply.ts:295`）。浏览器面板里没有停止控件。

## 1. 结论

| 编号 | 场景 | 结果 | 证据 |
|---|---|---|---|
| L2 | **页面内长作业**：`browser_download({ withPageSession: true })` 读 2 MiB / `?delay=1200`（约 38 秒）时按 Esc Esc | ✅ 页面侧传输被中止，工具 475 ms 返回，无文件落盘 | 夹具 `transfer aborted after 0 bytes (delay 1200ms)`；timeline `#7 ok browser_download (none) 475ms`；`browser_files` 无新增 |
| L3 | **待答确认条**：`browser_click` 在表单提交按钮上弹出确认条后按 Esc Esc | ✅ 确认条撤回，工具 2232 ms 返回 `cancelled`（不是 30 秒超时），页面零副作用，审批槽位释放 | 回执 `cancelled: the caller stopped this call…`；页面 `提交次数：0 / 点击次数：0`；timeline `#11 FAILED browser_click [cancelled] 2232ms` |
| L1 | **面板队列里已拉到、尚未执行的命令**被取消 | 🟡 单 agent 串行下不可达（设计 + 代码审查覆盖，未取得真机触发） | 见 §4：DSH 对非并发安全工具串行执行，第二条命令根本没被派发（`tool call aborted before dispatch`） |

对照（未取消）：`browser_wait` 跑满 `15078 ms`、随后 `browser_click` `committed 106ms`；同 URL 慢速下载未取消时 `committed` 用时 11.5–37 秒并落盘。

## 2. 回执原文

### L2 — 页面作业中止

```
Error: tool call aborted
```

夹具日志（下载服务）：

```
[02:53:12] GET /slow.pdf cookie
[02:53:13] slow.pdf transfer aborted after 0 bytes (delay 1200ms)
```

动作时间线：

```
#7 10:53:13 ok browser_download (none) 475ms — url=http://127.0.0.2:24682/slow.pdf?delay=1200 withPageSession=true
```

对照（未取消的同一 URL 不带 delay 或未及时停止）：

```
#4 37349ms  committed
#5 15961ms  committed
#6 11502ms  committed
```

`browser_files { kind: "download" }` 最新仍是 `downloads/slow-2.pdf`（10:47），取消没有留下新文件。

### L3 — 确认条撤回

```
Error: cancelled: the caller stopped this call before the panel finished it. Nothing already sent to the page can be undone, so re-read the page before acting again.
```

页面状态（`browser_read`）：

```
提交次数：0 / 点击次数：0
```

动作时间线：

```
#11 10:55:02 FAILED browser_click [cancelled] 2232ms — loc=css:#submit
```

对照与后续：

- 撤回若不生效，该调用会挂到 30 秒并以 `approval_timeout` 结束；实际 2232 ms。
- 撤回后审批槽位立刻可用：随后新源 `127.0.0.4` 的写动作仍正常弹条；用户点「允许」的那次成功（`#13 committed 14813ms`），点「拒绝」的那次返回 `approval_denied`（`#16 FAILED [approval_denied] 5228ms`）。
- 同一站点第二次点击因为已在确认条上选过「本会话允许本站」，不再弹条——这是预期行为，不是撤回的副作用。

## 3. 机制（和 1.2.4 的区别）

1.2.4（TICKET-021）把取消做到「不再等结果、不再下发新命令」：`exec.signal` 经 `execSignals` 传给工具与桥，已 abort 的调用在出宿主前抛 `cancelled`，已投递到面板的命令只丢结果。1.5.31 再往下三层：

1. **确认条撤回**：`bridge.approve` 接受 `exec.signal`，abort 时 `#finishApproval(..., 'cancelled')` → reject `cancelled`；面板下一轮轮询发现审批不在帧里，自动撤条。
2. **面板队列跳过**：`runCommand` 入口检查 `cancelledIds`，命中则不执行（防御「已拉到面板、卷在 per-tab 队列链里等待」的命令）。
3. **页面作业中止**：页面会话下载把 `AbortController` 注册到 `window.__dshPageCancels[id]`，取消帧到达时客户端调 `Guest.cancelPageWork(id)`；页面在 fetch 前/后、`arrayBuffer` 前/后、编码循环每块检查，返回 `stage:"cancelled"`。由配置 `cancel.pageWork`（默认 `true`）控制，关掉回 1.5.30 行为。

## 4. L1 为什么没有真机触发（如实记录）

本轮设计里 L1 的路径是：命令已经被面板拉下来、但还卷在 per-tab 的 `enqueue` 链里等前一条命令，此时取消应当跳过它。真机复现时发现它不可达：

- 同一轮消息里发 `browser_wait`（15 s）+ `browser_click`，按下 Esc Esc 后：
  - `browser_wait` → `Error: cancelled: the caller stopped c24 before the panel finished it. …`（2646 ms，见 timeline `#23`）；
  - `browser_click` → `Error: tool call aborted before dispatch`。
- 说明第二条命令**根本没被 DSH 派发**：DSH 的工具管线对 `isConcurrencySafe() === false` 的工具串行执行，前一个工具体结束（或被取消）之前，后一个工具体不会开始。本插件里只有 `snapshot`/`read`/`timeline`/`files` 是并发安全（纯读），所有写页面或等待的工具都不安全，所以同一 agent 不会有第二条页面命令排在面板队列里。
- 因此 L1 分支保留为**防御性代码**（多 agent / 未来并发路径），真机证据只覆盖 L2 与 L3。单测层面覆盖了「取消到达时队列中的命令不再执行」的桥侧语义（`cancel-propagation.test.mjs` 前四个用例），面板侧 `runCommand` 入口判断属于同一条取消链路的末端。

## 5. 边界

- 取消只保证「不再等、不再发新命令、给页面里的长作业发停止信号」，**不撤销已经发生的动作**（已按下的点击、已提交的表单、已落盘的文件）。
- `browser_eval` 里正在跑的任意 JS 无法被中断（页面没有通用抢占式暂停），只能丢弃结果。
- 页面已导航走或崩溃时 `cancelPageWork` 静默失败：作业已不存在，无需处理。
- 取消仍只接 `exec.signal`（宿主中断），没有 `AbortSignal.any` 与超时合流；桥自己的超时依旧按 `bridge_timeout` / `action_unknown` 分类。
- 面板没有自己的「停止」按钮（取消入口保持与 DSH 宿主一致）；面板 UI 只显示相位与确认条。

## 6. 复跑步骤

1. `node tmp/live-cancel-server.mjs`（下载，`127.0.0.2:24682`）与 `node tmp/live-cancel-page.mjs`（表单，`0.0.0.0:24683`）后台启动。
2. 面板 `browser_open http://127.0.0.2:24682/login`，先 `browser_download { url:"…/tiny.pdf", withPageSession:true }` 拿到站点确认（允许一次 / 本会话允许本站）。
3. L2：`browser_download { url:"http://127.0.0.2:24682/slow.pdf?delay=1200", withPageSession:true }`，看到工具卡片开始跑就按 Esc Esc；预期立即 `tool call aborted`、夹具日志 `transfer aborted`、`downloads/` 无新文件。
4. L3：`browser_open http://127.0.0.4:24683/form.html`，`browser_click { loc:"css:#submit" }`，确认条出现后按 Esc Esc；预期 `cancelled` 而非 `approval_timeout`，页面计数不变，随后可在同站再次弹条。
5. L1：同轮发 `browser_wait` + `browser_click` 并打断，观察第二条命令是否 `aborted before dispatch`（当前宿主行为）。
