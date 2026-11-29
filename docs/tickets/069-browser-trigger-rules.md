# TICKET-069 · 后台模式的浏览器触发硬规则与站点清单

**状态**：✅ 已实现（单测 12 例全绿；真机验收见 §4.2）· 2026-11-29 · 能力扩展（配置 + 提示词 + 守卫）
**依据**：[`docs/design/browser-trigger-rules.md`](../design/browser-trigger-rules.md)（规则正文与 17 站点清单）、[`docs/decisions/011-browser-trigger-hard-rules.md`](../decisions/011-browser-trigger-hard-rules.md)（为什么是硬规则 + 可配置清单）
**来源**：用户 m00543「1、硬规则；2、可以，做一个插件配置；3、直接开；确定好先落文档」
**前置**：[`docs/tickets/035-tool-routing-prompt.md`](035-tool-routing-prompt.md)（`routing` 段落与 `/health` 诊断）、[`docs/tickets/024-policy-guards.md`](024-policy-guards.md)（`ctx.tools.guard`）、[`docs/tickets/016-config-surface.md`](016-config-surface.md)（配置分组与 volatile/restart 分法）、[`docs/tickets/037-first-touch-approval.md`](037-first-touch-approval.md)（站点级清单的配置形状参照）

## 1. 缺口

插件现在只有一段**正向**路由提示词（`agent-browser-routing`，order 3050）：它说「需要登录态 / 要 JS / 要下载 / 要截图时用 `browser_*`」，但**没有反向规则**，也没有任何机制表达「这类站点连 `web_fetch` 都不该试」。

由此产生三种可观测的浪费：

1. **撞空壳**。裸 HTTP 打开百度地图/高德/12306/1688 时只拿到 4–54 个可见字符的前端外壳（`docs/design/browser-trigger-rules.md` §7.2 实测 13 个站点），`web_fetch` 的这次往返注定失败，而模型很容易把「加载中…」当成页面内容；
2. **反过来的浪费**：一个 20 页的取摘要任务如果逐页开浏览器，每页都要付渲染 + `browser_snapshot`（默认 8000 字符上限）的成本；
3. **提示词不进「是否真的生效」的账**。`routing.injected` 可查，但那只能证明段落注入了，不能证明模型照着做了——§10 的对照实验已经给出反例（改描述前后都是 `0/2`）。

## 2. 准入四问

| 问题 | 回答 |
|---|---|
| 这是页内动作还是面板/宿主控制？ | 既不是页内也不是面板：是**宿主侧的两处**——`plugin/index.js`/`config.js` 的配置面、`plugin/apply.js` 的提示词段与 `ctx.tools.guard` 分支。不改页面脚本，不改桥协议，不改 `CLIENT_REV` |
| 可逆吗？ | 可逆。`trigger.mode: 'off'` 等于今天的行为；清单是纯数据，删掉即回到全默认；`mode` 是 volatile，撤回不需要重装 |
| 失败能确定"没执行"吗？ | 能。拦 `web_fetch` 时工具体从未运行（守卫在体前），错误里必须写明「未发出请求」；拦不到时（见 §3.3）明确降级为软规则，不假装拦住了 |
| 会不会抢人的控制权？ | 不会。不新增确认条、不改接管状态机；最坏情况是多提示一句「这条改用浏览器」 |

## 3. 根因与修法

### 3.1 配置面（`trigger` 组）

- `plugin/config.js` `DEFAULTS` 增加：`trigger: { mode: 'hard', sites: [] }`。
- `plugin/index.js` `CONFIG_FIELDS`：`trigger` 里 `mode` 为 `volatile`，`sites` 为 `restart`（与 `approvals.mode` / `approvals.sensitiveSites` 同一分法）。
- `normalizeConfig`：`mode` 走 `oneOf(['hard','hint','off'])`；`sites` 走 `texts(...)`，逐项校验「host 或 host/路径前缀」形状，非法项抛 `TypeError`（与现有 `natural`/`oneOf` 风格一致）。
- **覆盖语义**：`sites` 为空 = 用内置 17 条；非空 = **整表替换**。这条必须写进用户 README 的字段表，否则「我只想删掉拼多多」无从表达。

### 3.2 提示词段（必要条件）

- 新增段落 `agent-browser-trigger`，order 与 `ROUTING_ORDER`（3050）相邻（建议 3049 或 3051，实现时定）。
- `text: () => …` 每步求值：`trigger.mode !== 'off'` **且**会话处于后台模式时输出 `TRIGGER_TEXT`（§2 六步表 + §5 禁止清单的压缩版），否则空串。会话模式的读取走后续的会话级状态（TICKET-070），未落地前先只按 `trigger.mode` 判断。
- `TRIGGER_TEXT` 必须**自带判定表**，不能只说「优先 `web_fetch`」——没有站点清单的规则等于没有规则。
- `/health` 增加 `trigger: { mode, sites: <生效条数>, source: 'builtin'|'config' }`，让「规则生效了没有」能像 `routing.injected` 一样从外部核对。

### 3.3 工具侧拦截（充分条件，**已验明可行**）

**更正（实现时取证）**：`ctx.tools.guard` 是**进程级**守卫，不是"只对本插件注册的工具名生效"。`dsh-tools` 的 `guard(guard)` 把守卫追加到全局层（`layer.guards.append(guard)`），调用点在 `const denialReason = decision.kind === 'allow' ? this.guardReason(exec) : decision.reason`，位于 `tools/pre-execute` 瀑布之后、工具体之前；`exec` 由 `createExecution` 构造，字段含 `name`、`arguments`（冻结快照）、`agent`。因此 `web_fetch`（宿主 `@deepseek-ai/dsh-tool-web` 的工具，参数 `{ url: string }`）**拦得到**。

实现（`plugin/apply.js` 的 `createTriggerGuard(config, panel)`）：

- 只处理 `exec.name === 'web_fetch'`；`exec.arguments.url` 不是字符串就放行；
- `trigger.mode !== 'hard'` 直接放行（`hint`/`off` 只写提示词）；
- 命中清单即返回拒绝文案（`trigger.js` 的 `refuseFetchReason`，写明"请求未发出"、改用 `browser_open`、清单可能过期）；
- 计数用 `Map<sessionId\0site, count>`，同会话同站点被拒超过 `TRIGGER_RETRY_LIMIT`（2）次即放行；`size > 200` 时清空（有界内存）；
- 降级：`activation: 'manual'` 且 `hasClient()` 为假时不拦（拒绝等于让人无路可走）；`watch` 模式放行（后台规则不适用于协作模式，见 TICKET-070）。

不拦读路径（`browser_snapshot`/`browser_read`/`browser_wait`），否则一次误判就能把 agent 卡死。

### 3.4 不做

- 不做预算/计数器（`docs/decisions/011` 理由 5）；
- 不做页面级白名单（`docs/design/browser-trigger-rules.md` §3.3）；
- 不在插件里实现抓取或搜索。

## 4. 证据

### 4.1 单测（`plugin/test/trigger-rules.test.mjs`，12 例全绿）

- `trigger.mode` 三值 × 清单命中/未命中 × 面板可用/不可用 的判定矩阵；
- `sites` 覆盖语义（空用内置 17 条、非空整表替换）；非法 `sites` 抛 `TypeError`（消息含 `trigger.sites entry`）；
- `host` 覆盖子域、`host/path` 按段对齐（`cn.bing.com/maps` 不命中 `/mapsearch`）；
- 跨会话独立计数、非清单站/非本工具/无 `url` 全放行；
- 段落名 `agent-browser-trigger` 与 `TRIGGER_ORDER === 3051`；`triggerPromptState` 四态；
- `triggerText` 关键词（background mode / 清单 / 403 / 404 / 空清单渲染 `none`）；`refuseFetchReason` 文案；
- `createPolicy` 的 guard 未被放宽。

全量例数由 521 → **553**（新增 trigger 12 + browse 16 + guards 4），`README.md` 的 badge 与 `tools/audit.mjs` 的 G 项已同步。

### 4.2 真机（2.0.0 装机后实测）

- **清单内被拒，且拒了两次才放行**：`web_fetch https://map.baidu.com/` 连拒 2 次，第三次放行。拒稿原文：

  > `web_fetch was not sent: map.baidu.com is on this installation's browser-only list, because a plain HTTP GET returns an empty shell (or a sign-in page) instead of the content. Use browser_open for this URL instead — the panel renders it, and a human can sign in there. Nothing was fetched, so no request was wasted.`

  第三次回执 `Fetched https://map.baidu.com/ (HTTP 200)`，正文只有「百度地图」四个字——**这正是它该在清单上的原因**（裸 GET 只有 4 字）。次数与 `TRIGGER_RETRY_LIMIT = 2` 一致。
- `web_fetch https://www.12306.cn/` 同样连拒两次、第三次放行（`HTTP 200`，重定向到 `/index/`），说明计数按「会话 × 站点」而非全局。
- **清单外不受影响**：`web_fetch https://www.douban.com/` 一次通过（HTTP 200、正文完整），证明清单精度，没有把能读的站也拦掉。
- **`browser_*` 不受 trigger 影响**：`browser_open https://example.com` → `Opened https://example.com/ — Example Domain`。
- **`/health.trigger` 可观测**：单测钉住了「同一进程内 `route` 会话 `injected: true`、`watch` 会话 `injected: false`」这一条（`browse-mode.test.mjs` 的 `/health shows the trigger rule switching off when a session enters watch mode`）；真机上 `/health` 需要桥的 bearer token，面板侧才拿得到，故这条以单测为准（原因见 §5 与本仓 `docs/decisions/012` 的「已知未覆盖」）。

## 5. 不做

- 不把清单写死成常量（用户明确要配置）；
- 不预先假定「拦不到 `web_fetch`」。§3.3 已验明 `ctx.tools.guard` 是进程级守卫，宿主自己的工具也拦得住，因此硬规则按原设计落地；若将来宿主改了守卫的作用域，退回「提示词 + 文档」的半交付时**必须**在本工单如实降级，不能继续声称硬拦。

## 6. 验收清单

- [x] `plugin/config.js` 有 `trigger` 组，`DEFAULTS.trigger.mode === 'hard'`、`DEFAULTS.trigger.sites` 为空数组
- [x] `plugin/index.js` 的 `Config.trigger` 与 `check-docs` 第 1 项（配置字段 28 个）一致
- [x] 用户 README 字段表与配置示例 YAML 同步（`check-docs` 第 1、3 项）
- [x] `triggerText` 含六步判定 + 禁止清单，且 `trigger.mode === 'off'` 时输出空串（单测）
- [x] `/health` 暴露 `trigger` 状态（`diagnostics.trigger`），且能观察到随会话形态开关（单测 `browse-mode.test.mjs` 的 `/health shows the trigger rule switching off…`；真机 `/health` 需桥 token，面板侧才拿得到）
- [x] `browser_open` description **本轮不改**，理由已写在 §5 与 `docs/design/browser-trigger-rules.md` §6（1.4.15 已加 "When to use it"，§10 的对照实验测得 0/2 → 0/2，改描述无效；清单由提示词段与守卫承担）
- [x] 复核 `web_fetch` 拦截的可行性，结论（**能**，依据见 §3.3）写回本工单
- [x] `node tools/check-docs.mjs` 七项全绿（`audit` 待打包后复跑）
- [x] `docs/README.md` 的「## tickets/ —— N 张工单」计数与文件数一致（70）
