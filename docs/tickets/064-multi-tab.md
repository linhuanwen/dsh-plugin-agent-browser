# TICKET-064 多标签并行：逐调用 `tab` 定向 + 读动作并行

状态：✅ 已实现并真机通过（2026-11-28，1.5.29）· 阶段 B3（高风险，SPEC-004 要求单独规格 + 用户可见开关）
依据：`docs/spec/004-capability-admission-spec.md` §7 U1；用户 m10790 批准的后续顺序。

## 1. 缺口

1. 现在所有页面工具都作用在**活动标签**上：想同时看 t1 的表单和 t2 的列表，只能来回 `browser_tabs switch`，每次切换都会把活动标签从人眼前换走。
2. `browser_snapshot` / `browser_read` 是纯读，但一个会话内仍被当作串行动作；两个标签的信息只能一份一份拿。
3. 后台标签的状态（滚动位置、表单草稿、页面状态）目前只能通过切换才能观察到。

## 2. 准入四问

| 问题 | 回答 |
| --- | --- |
| 这是页内动作还是面板/宿主控制？ | 面板 + 桥的控制："这次命令去哪个标签"。不新增页内能力。 |
| 可逆吗？ | `tab` 参数本身不改变页面；定向读完全可逆。定向写=在目标标签上执行原本就会执行的动作，语义与"先 switch 再执行"一致。 |
| 失败能确定"没执行"吗？ | 能：未知标签 id 在面板侧直接拒绝（`tab_not_found`），不会向任何页面派发事件。 |
| 会不会抢人的控制权？ | 默认不切活动标签：定向读写落在目标标签，人眼前的标签不变。唯一例外是 `browser_pick`——把人点选请到目标标签前会先把它切到前台（否则人看不到点选高亮）。人工相位（`taken_over`/`needs_human`）仍按会话生效，不做旁路。 |

## 3. 设计

### 3.1 工具层

- 所有页面工具增加可选 `tab` 参数（`browser_tabs { action:"list" }` 返回的 id）：`browser_snapshot`、`browser_read`、`browser_wait`、`browser_click`、`browser_drag`、`browser_scroll`、`browser_hover`、`browser_zoom`、`browser_screenshot`、`browser_type`、`browser_press`、`browser_upload`、`browser_eval`、`browser_pick`。
- `tab` 只是字符串（1–120 字）；不传 = 活动标签（旧行为完全不变）。未知 id 由面板回 `tab_not_found`（复用现有错误码，无新增）。
- 读动作并行：`browser_snapshot` 与 `browser_read` 的 `isConcurrencySafe()` 改为 `true`（不同标签的读可以同时进行）；写动作保持 `false`（DSH 仍串行调度写，审批一次一条）。

### 3.2 面板侧

- `TabStore.tabById(id)`：按 id 找标签（含 guest/slot）。
- 命令路由：`resolveGuest(command)` 读 `command.params.tab`；空 = `activeGuest()`；未知 id → `settle` 一个 `tab_not_found: there is no tab "…" in this panel. Call browser_tabs({ action: "list" }) …` 的错误，不跑页面。
- 执行队列：
  - `tabs.parallel: true`（默认）→ 每个标签一条 Promise 链：同标签命令串行，不同标签可并行；活动标签变更只影响"人看到的画面"，不影响命令落点。
  - `tabs.parallel: false` → 整个会话一条链，行为与 1.5.28 完全一致（用户可见的关闭开关）。
- `browser_pick`：若带 `tab` 且不是活动标签，先 `activate(tab)` 再进入点选，并在提示里说明"已切到标签 X"。
- `browser_open { tab }` 不新增语义（open 用 `newTab` 表达开新标签）；打开已有标签用 `browser_tabs switch`。
- `CLIENT_REV` 67 → 68。

### 3.3 配置（用户可见开关）

新增配置组 `tabs`：

```yaml
    tabs:
      parallel: true
```

- `tabs.parallel`（boolean，默认 `true`）：`false` 时会话内所有页面命令回到串行。
- 生效方式：改后重载（面板每次取 `/config` 的快照；无需重启 DSH）。
- 配置叶子字段 23 → 24、YAML 顶层 14 → 15；`plugin/config.js`、`plugin/index.js`、`plugin/apply.js`、两份 README 同步。

### 3.4 已知边界

- 人工相位仍按**会话**判定：某个标签遇到验证墙/被接管时，整会话的输入命令都会被挡住（这是安全默认，不做 per-tab 相位）。
- 写命令仍串行（`isConcurrencySafe:false`），不提供"两个标签同时提交"的并行写。
- 后台标签的 `capturePage` 可能因不可见而空白/延迟；`browser_screenshot { tab }` 先按现状返回，文档写明边界。
- 定向读不会把标签切到前台，也不改变 `browser_tabs list` 的 `active`。

## 4. 证据计划

- 单测：`plugin/test/multitab.test.mjs`（`tab` 透传、参数校验、读动作并发标记、配置默认值）；`config.test.mjs` 加 `tabs.parallel` 用例。
- 全量：470 → 约 480。
- 门禁：`node tools/check-docs.mjs` 七项（配置叶子 24、工具 20、YAML 15、打包清单不变）。
- 真机（`docs/cases/037-multitab-cases.md`）：开 t1/t2 → 在 t2 定向点击（t1 保持活动）→ 同时发两个标签的 snapshot（并行）→ `browser_pick { tab:"t2" }` 自动切前台 → 未知标签 `tab_not_found` → `tabs.parallel:false` 串行回退（改配置后重载）。
- 版本：1.5.29；工具仍 20、错误码仍 21。

### 4.1 验收期发现与收口（2026-11-28）

1. **审批 `inspect` 与动作必须落在同一标签**：工具层原先把 `params.tab` 直接透传给桥；若审批前先 inspect 判断提交类，inspect 不带 `tab` 会落到活动标签。改为桥内用 `AsyncLocalStorage` 盖章（`withTab`/`currentTab`），`createTools` 用 `tabAware` 代理让同一命令的 `request` 调用都带同一个 `tab`。
2. **`browser_tabs` 自带 `tab` 参数**：并发/参数测试里它天然带 `tab`，逐工具断言 `tab` 时必须把它排除在"页面工具"之外。
3. **每个标签独立的 `gen`**：快照续读的 stamp 由 URL + 引用数生成，两个标签同 URL 也不会串页；真机同轮两标签快照各自 `gen` 正确。
4. **`browser_pick { tab }` 必须先切前台**：后台标签的点选高亮/拉框层人看不到，面板在 `runCommand` 前先 `store.activate(target.id)`；真机验证 `browser_tabs list` 的 `active` 随之变化。
5. **`tabs.parallel:false` 需要重启会话验证**：配置走 `/config` 快照重载，面板命令队列的 `policy` 每次取快照，但真机串行回退改配置后需重开会话；本次由 `config.test.mjs` 与面板队列代码路径覆盖，真机未单独跑，文档如实注明。

## 5. 不做

- 不新增页面侧能力、不新增工具/错误码。
- 不做 per-tab 人工相位、不做并行写、不做标签级缩放/内存预算、不做 `browser_open` 定向重载。
- 不改 `browser_tabs list/switch/close` 的语义。

## 6. 验收清单

- [x] `tab` 参数出现在 15 个页面工具的 parameters 里，工具层原样透传
- [x] 面板按 `tab` 路由，未知 id 返回 `tab_not_found` 且不派发页面事件
- [x] `tabs.parallel` 默认 true、false 时整会话串行
- [x] `browser_pick { tab }` 自动切前台
- [x] 单测与 check-docs 全绿
- [x] 1.5.29 打包装机 + 真机证据（case 037）
