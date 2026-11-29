# TICKET-066 取消传播：把「取消」做到页面里

状态：✅ 已实现并真机通过（L2/L3；L1 设计+代码审查）· 2026-11-29，1.5.31 · 阶段 B3（高风险，SPEC-004 要求单独规格 + 用户可见开关）
依据：`docs/spec/004-capability-admission-spec.md` §6 B3「取消传播」；`docs/tickets/021-cancellation.md`（1.2.4 的取消基线）；用户 m12679 批准按顺序推进。

## 1. 缺口

1.2.4（TICKET-021）把取消做到了「不再等、不再下发新命令」：`exec.signal` 经 `execSignals` 传给工具与桥，已 abort 的调用在出宿主前抛 `cancelled`，已在面板里执行的命令只丢结果。再往下三层仍然每层都漏一点：

1. **面板队列**：一条命令被 poll 到、卷进每标签的 `enqueue` 串行链里排队时，`cancel` 帧只把它记进 `cancelledIds` 并 `guest.stop()`；等它前面那条命令跑完，它照样执行页面动作，只是结果被丢——**动作已经发生**。
2. **确认条**：`bridge.approve()` 等 `/decision` 时没有信号。调用方放弃后确认条还挂在面板上，session 还被这条待答审批占着，下一次写动作直接 `approval_required`（「另一个确认还在等你」），要白等 30 秒。
3. **页面作业**：页面会话下载（8 MiB 传输）、慢加载在页面里继续跑。`guest.stop()` 只打断加载中的导航，`fetch`/编码/提交数据不会停——取消只停了「等」，没停「做」。

面板没有自己的停止按钮（用户只能按 DSH 宿主的停止），这不算缺口：取消的入口仍是 DSH 的中断；本 ticket 只要求**中断之后**，上面三层都跟着停。

## 2. 准入四问

| 问题 | 回答 |
| --- | --- |
| 这是页内动作还是面板/宿主控制？ | 面板/宿主控制：取消来自宿主 `exec.signal`，桥与面板只做传播；页面侧只多一个可中止的 `AbortController` 注册表，不新增页面可见变化。 |
| 可逆吗？ | 可逆：取消本身不改页面状态；被中止的下载不落盘（宿主不会收到字节）。已经发生的动作不被撤销（与 1.2.4 相同）。 |
| 失败能确定"没执行"吗？ | 能：取消时若命令还在宿主队列 → 直接 `cancelled`，零下发；若已被面板拉走 → 读类型仍然 `cancelled`，写类型按既有规则 `action_unknown`（可能已执行）；页面作业中止后回执 `stage:"cancelled"`，宿主不写盘。 |
| 会不会抢人的控制权？ | 不会：取消只由宿主中断触发；确认条被撤回时面板下一轮轮询自动撤条（用户不再被打扰）。新增开关 `cancel.pageWork` 默认开，可退回 1.5.30 的「只丢结果、页面自己跑完」。 |

## 3. 设计

### 3.1 面板队列：迟到的命令不再执行

`plugin/client.js`（`CLIENT_REV` 69 → 70）：

- `runCommand` 入口先查 `cancelledIds`：`if (cancelledIds.delete(command.id)) { report('cancel skipped', …); return }`。命令在真正执行前这一刻才查，所以「已 poll 到、还在 per-tab 链里等」的命令会被跳过——这是 1.2.4「漏掉的那个动作」。
- `cancel` 帧到达时仍保留原有动作：`rememberCancelled`、`running.get(target)` 有 guest 则 `guest.stop()`、从 `deferred` 摘掉未挂面板的命令、`report('cancel', …)`、不回包。

### 3.2 桥：确认条跟着调用一起失效

`plugin/bridge.js`：

- `approve(sessionId, options)` 接受 `options.signal`；已 abort 直接 `cancelledError()`（连问都不问）。
- 建 entry 时若给了信号，挂 `abort` 监听：`entry.onAbort = () => this.#finishApproval(sessionId, entry, 'cancelled')`。
- `#finishApproval` 新增 `'cancelled'` 分支：先 `removeEventListener`（超时/人类作答/撤回都不能留下悬挂监听），`note('approval withdrawn')`，`entry.reject(cancelledError())`。审批从 `#approvals` 删除后，面板下一轮 `takeApprovals` 发现当前条不在帧里就 `clearApproval()`——**撤条复用既有轮询，不需要新协议**。
- `plugin/tools.js` 的 `createGate.confirmWrite` 从 `execSignals.getStore()` 取 `exec.signal`，透传给 `bridge.approve`——工具层不改调用点，信号沿 async 上下文流下来。

### 3.3 页面：可中止的作业

- 新页面态 `window.__dshPageCancels = { [commandId]: AbortController }`；`plugin/inject/pagedownload.js` 拿到 `token` 时注册，`answer()` 先注销。
- 检查点：fetch 前、fetch catch、response 后、`arrayBuffer()` catch/之后、编码循环每块起点；fetch 本身带 `signal`，所以传输会在网络层中止。
- 任一检查点命中回 `{ok:false, stage:'cancelled', message:'the caller cancelled …'}`；宿主侧 `pageDownloadOne` 把 `stage:'cancelled'` 翻成 `DownloadError('cancelled', …)`，不写盘。
- 客户端 `Guest.cancelPageWork(id)` 执行一小段 best-effort JS：查注册表、有 `abort()` 就调用；失败静默（页面可能已经导航走）。
- 开关：`cancel.pageWork`（默认 `true`，改后重载）。关掉后 cancel 帧只丢结果、不调 `cancelPageWork`，回到 1.5.30 行为。

### 3.4 配置（用户可见开关）

```yaml
    cancel:
      pageWork: true
```

- `cancel.pageWork`（boolean，默认 `true`）：取消时是否让页面停下正在跑的作业。
- 生效方式：改后重载；叶子字段 25 → 26，YAML 顶层 15 → **16**。
- `plugin/config.js`、`plugin/index.js`、`plugin/apply.js`、两份 README 与设置页表格同步。

### 3.5 已知边界

- 确认条撤回、队列跳过不受 `cancel.pageWork` 影响（它们只动宿主/面板状态，不动页面）。
- `browser_eval` 里正在跑的任意 JS 无法被中断（页面里没有通用的抢占式暂停），只能丢弃结果；页面会话下载是唯一有检查点的长作业。
- 已经发生的动作（已按下的点击、已提交的表单）不会被撤销——与 1.2.4 一致。
- 取消仍只接 `exec.signal`（宿主中断），没有 `AbortSignal.any` 与超时合流；桥自己的超时仍按 `bridge_timeout` / `action_unknown` 分类。
- 页面已导航走或崩溃时，`cancelPageWork` 静默失败：作业已不存在，无需处理。

## 4. 证据

- 单测：`plugin/test/cancel-propagation.test.mjs` **8 例**——待答审批被撤回并 reject `cancelled`、撤回后审批槽位不占且 `/decision once` 正常、已 abort 的信号零帧、工具 gate 把 `exec.signal` 透传给 `bridge.approve` 且取消后只发 `inspect`、页面下载注册表注册/清理、在途 fetch 中止 → `stage:'cancelled'`、编码中途中止无 base64、无 token 行为不变。
- 配置：`config.test.mjs` 默认 settings 加 `cancel:{pageWork:true}`；新增分组用例（默认 / `false` / `cancel:null` 回落）；错误值 `cancel.pageWork:'yes'`。
- 全量：`node --test plugin/test/*.test.mjs` **510/510**。
- 门禁：`node tools/check-docs.mjs` 七项全绿（配置叶子 26、工具 20、YAML 顶层 16、decisions 10、B11、file:line 12、打包清单 9 个 inject + 16 个宿主 + `dist/package.json` files）。
- 真机（`docs/cases/039-cancellation-propagation-cases.md`，2026-11-29，1.5.31）：
  - **L2 页面作业中止 ✅**：`browser_download { url:"…/slow.pdf?delay=1200", withPageSession:true }` + **Esc Esc** → 475 ms 返回 `tool call aborted`；夹具日志 `slow.pdf transfer aborted after 0 bytes (delay 1200ms)`；`downloads/` 无新文件；时间线 `#7 ok browser_download (none) 475ms`。
  - **L3 确认条撤回 ✅**：`browser_click { loc:"css:#submit" }` 弹出确认条后 **Esc Esc** → 2232 ms 返回 `cancelled:`（不是 30 秒 `approval_timeout`）；页面 `提交次数：0 / 点击次数：0`；时间线 `#11 FAILED browser_click [cancelled] 2232ms`；撤回后同站与新源都能重新弹条。
  - **L1 面板队列跳过 🟡 不可达**：DSH 对非并发安全工具串行执行，第二条页面命令在前一条结束前不会被派发（`tool call aborted before dispatch`），因此该分支保留为防御性代码，未取得真机触发。

### 4.1 验收期发现与收口（2026-11-29）

1. **取消入口是 Esc Esc 或输入框右侧「停止生成」**——面板里没有停止控件；文档与案例统一写这两个入口。
2. **`exec.signal` 确实由 DSH 传入工具**：`@deepseek-ai/dsh-tools` 的 `dispatchToolBody` 把 caller signal 与 wrapper signal 合流后写回 `exec.signal`，被取消的调用在 DSH 侧标成 `AbortError / TOOL_ABORTED`，插件内部再映射成 `cancelled` / `action_unknown`。
3. **L1 在单 agent 下不可达**：`isConcurrencySafe() === false` 的工具在同一批里串行，第二条命令在前一条结束前不会开始；队列跳过只能作为多 agent / 未来并发路径的防御。
4. **确认条撤回靠轮询收敛**：宿主把审批从 `/pending` 的 `approvals` 帧里拿掉，面板下一轮轮询自动撤条；不需要新增协议。
5. **页面作业中止受 `cancel.pageWork` 控制**：默认开，关掉回 1.5.30 行为（丢结果但页面跑完）。

## 5. 不做

- 不做面板自己的「停止」按钮（取消入口保持为 DSH 宿主中断；面板 UI 只显示相位与确认条）。
- 不做通用页面 JS 抢占式中止（不注入 `debugger`/不停渲染进程），只给有检查点的长作业（页面会话下载）加令牌。
- 不做 `AbortSignal.any` 与超时合流（TICKET-021 §6.5 的既有遗留，不在本 ticket 扩）。
- 不撤销已完成动作、不回滚已落盘文件。
- 不改取消的既有错误语义：读类型 `cancelled`、写类型 `action_unknown`。

## 6. 验收清单

- [x] 面板 `runCommand` 入口跳过已取消的命令（`CLIENT_REV` 70）
- [x] `bridge.approve` 接受 `exec.signal`，撤回确认条并 reject `cancelled`
- [x] 工具 gate 透传 `exec.signal` 到审批
- [x] 页面会话下载可中止（注册表 + 检查点 + `stage:"cancelled"`）
- [x] 配置 `cancel.pageWork` 默认开，可退回旧行为
- [x] 单测 510/510、check-docs 七项全绿
- [x] 1.5.31 打包装机 + 真机证据（L2/L3，`docs/cases/039`；L1 降级为设计 + 代码审查）
- [x] 发布（commit ec26d4c / tag v1.5.31 / Release &2034336 / 仓库简介）
