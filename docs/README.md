# 文档索引

这个目录放的是「写下来的东西」。产品代码在 `plugin/`、`dist/`，工程工具在 `tools/`（打包 `pack`、文档一致性 `check-docs`、全项目可靠性审计 `audit`），跑出来的截图在 `screenshots/`。

> 文档/产物是否互相对得上，不用人肉核对：`node tools/audit.mjs` 一条命令检查版本号、tgz 体积与 sha256、代码-产物逐字节一致、文档索引覆盖、坏链接、工单/案例/单测数量、七项门禁与包卫生。

## design/ —— 设计判断

| 文件 | 讲什么 |
| --- | --- |
| [browser-use-contract.md](design/browser-use-contract.md) | 为什么不复用 DSH 官方的浏览器工具：48 行互斥锁、MCP provider、三条路线对比 |
| [web-tools-and-agent-browser.md](design/web-tools-and-agent-browser.md) | `web_search` / `web_fetch` / 侧栏浏览器三层怎么分工，什么时候该用哪一层 |
| [browser-trigger-rules.md](design/browser-trigger-rules.md) | 后台模式下**什么条件**才调浏览器：六步判定、17 站点「必然要浏览器」清单、失败升级与禁止清单（27 站实测） |
| [official-docs-review.md](design/official-docs-review.md) | 对着官方文档逐条核对的记录（含 file:line 引用） |
| [product-roadmap.md](design/product-roadmap.md) | 2.4–3.0 产品路线：先校准旧弱项，再把「适用 / 放心 / 放手」写成可验收定义，按 A 墙 / B 人 / C 成本 / D 长尾排三条主线与指标 |
| [axioms-and-derivations.md](design/axioms-and-derivations.md) | 公理与推导 v1.1：A1–A7（A3–A5 试用）、形态边界、决策点清单、任务契约草案、20 工具的推导表、三本台账与季度四问 |

## spec/ —— 契约

| 文件 | 讲什么 |
| --- | --- |
| [001-agent-browser-plugin-spec.md](spec/001-agent-browser-plugin-spec.md) | 工具契约、状态机、快照格式、安全边界、A1–A13 验收项 |
| [002-official-alignment-spec.md](spec/002-official-alignment-spec.md) | B1–B11 / M1–M5 / U1–U7 与版本线 1.1.0–1.4.3 的对齐 |
| [003-first-touch-approval-spec.md](spec/003-first-touch-approval-spec.md) | 站点级首次写动作确认：C1–C12 可验收契约、判定表、桥协议、面板规格、验收与回滚（实现见 TICKET-037–039） |
| [004-capability-admission-spec.md](spec/004-capability-admission-spec.md) | 能力准入契约与两步走：准入四问、证据四件套、写动作三态语义、阶段 A 边界收口（040–043）与阶段 B 三层扩展 |
| [005-next-capability-candidates.md](spec/005-next-capability-candidates.md) | 1.5 结项后的下一步候选（讨论稿）：取舍框架、12 个候选（find/diff/元素截图/交接摘要/策略面板/上游依赖…）、推荐排序与待拍板问题 |
| [006-handoff-and-resume-spec.md](spec/006-handoff-and-resume-spec.md) | 2.4 可续跑的契约：交接摘要 digest v2（H1–H8，默认 ≤600 字符、基线+交还 diff、timeline 深读）与会话恢复（R1–R6，memory/off 本期、disk 推迟），含桥协议、验收 V1–V8 与工期 |

## decisions/ —— 为什么要这样选

13 篇短记录，每篇一个取舍（通道选型、不用 CDP、动态端口与令牌、单一包三种角色、站点级首次写动作确认、后台浏览器触发硬规则、会话级联网形态开关、花费按三口径分开报……），索引见 [decisions/README.md](decisions/README.md)。

## cases/ —— 取证与案例

| 文件 | 讲什么 |
| --- | --- |
| [001-dsh-browser-internals.md](cases/001-dsh-browser-internals.md) ~ [009-spec-audit.md](cases/009-spec-audit.md) | 探针结果、通道与挂载、快照引擎、动作工具、接管、本地文件、打包、spec 审计 |
| [010-validation-cases.md](cases/010-validation-cases.md) | V1–V12 能力矩阵 + 1.4.13 抽跑记录 + 五个坑 |
| [011-task-cases.md](cases/011-task-cases.md) | T1–T8 任务型案例 |
| [012-industry-research-cases.md](cases/012-industry-research-cases.md) | R1–R8 行业调研案例 |
| [013-hardening-cases.md](cases/013-hardening-cases.md) | H1–H8 加固案例（鉴权、守卫、配置面、错误契约） |
| [014-practical-cases.md](cases/014-practical-cases.md) | S1–S6 实用案例（取表、下载、隔离、故障处置） |
| [015-first-touch-cases.md](cases/015-first-touch-cases.md) | F1–F12 首次写动作确认夹具（读动作零打扰、首次确认、拒绝/超时/不可见、站点豁免、敏感站、off 回退、提交分类、接管作废） |
| [016-js-dialogs-cases.md](cases/016-js-dialogs-cases.md) | JS 弹窗夹具：alert/confirm/prompt 保守拦截与记录、迟到的弹窗进入下一次结果、页面不冻结（record 模式；off 对照待 TICKET-040） |
| [017-action-effect-cases.md](cases/017-action-effect-cases.md) | 写动作回执三态：`effect: none/committed/unknown` + `action_unknown`；真机两条 unknown（eval 页面抛错、接管中断）与已知边界 |
| [018-browser-wait-cases.md](cases/018-browser-wait-cases.md) | `browser_wait` 四种情形真机：立即命中 / 等出现（可见性判定）/ 等消失 / 超时可接受；三个验收期发现 |
| [019-loc-locator-cases.md](cases/019-loc-locator-cases.md) | 快照稳定定位符 `loc="css:…"`：ref 过期后用 loc 完成输入/点击、`stale_loc` 与 `bad_loc` 的页面侧表现；三个验收期发现 |
| [020-snapshot-cursor-cases.md](cases/020-snapshot-cursor-cases.md) | 快照续读：长列表截断 → `cursor` 续读到尾、页面变化后 `stale_cursor`、不带 cursor 的旧行为对照；三个验收期发现 |
| [021-browser-upload-cases.md](cases/021-browser-upload-cases.md) | `browser_upload` 真机：单文件/多文件、单文件 input 拒绝列表、越界与非 file input 拒绝、拒绝确认零副作用；三个验收期发现 |
| [022-scroll-into-view-cases.md](cases/022-scroll-into-view-cases.md) | `browser_scroll` 寻址滚动：按 `loc` 滚到远端元素、按 `ref` 滚回顶部、旧 `dy` 行为不变、失效地址 `stale_loc`、地址与 `dy` 混用被拒 |
| [023-console-tail-cases.md](cases/023-console-tail-cases.md) | 页面 console 尾巴：`[log]`/`[error]`/`[pageerror]`/`[unhandled]` 进下一次快照、无新日志时不重复、普通按钮不再误判提交类 |
| [024-tabs-cases.md](cases/024-tabs-cases.md) | 面板标签页：`newTab` 开第二张、`list` 标题与真实 URL、切换后页面状态保留、关最后一个回落空白页、`tab_not_found`/`tab_limit`；三个验收期发现（URL 缓存、空白页标题、客户端 bundle 缓存） |
| [025-network-tail-cases.md](cases/025-network-tail-cases.md) | 页面 network 失败尾巴：fetch 成功只计数、fetch 404/传输失败/XHR 404 出现在下一次快照的 `page network (M failed of N request(s)):` 里、再快照不重复；分母含成功请求 |
| [026-drag-cases.md](cases/026-drag-cases.md) | `browser_drag` 拖拽：loc→loc、`dx`/`dy`、`toX`/`toY` 三种落点都触发页面 pointer 处理器；写动作确认条覆盖拖拽（超时 `approval_timeout`）；越界/失效地址在派发前拒绝；三个验收期发现 |
| [027-pick-cases.md](cases/027-pick-cases.md) | `browser_pick` 页内点选：人点图标按钮/重复行/canvas 拿到 `loc`，页面收不到点击（计数 0），随后 `browser_click {loc}` 真点到；超时/面板取消/接管拒绝都是明确回执；五个验收期缺陷（漏打包、秒取消、点击泄漏、loc 前缀、Esc 焦点） |
| [028-box-select-cases.md](cases/028-box-select-cases.md) | `browser_pick {mode:"box"}` 框选：人拉框拿到框内元素列表，框选不向页面派发事件（计数不变、无文字选区），用返回的 `css:[data-testid="row-export"]` 真点一次计数 +1；limit/截断、空框、超时、element 模式对照 |
| [029-visible-feedback-cases.md](cases/029-visible-feedback-cases.md) | 页面内可见反馈（`feedback`）：click 涟漪+点、hover 光标点、scroll/type 元素高亮、drag 连线+双点都在页面里画出来；页面收不到事件；配置诊断（`source` 长度、`drawn`）、五个验收期问题（点映射、type 无 rect、`inject/feedback.js` 漏打包 → check-docs 第 7 项、bundle 缓存、截图时延） |
| [030-action-timeline-cases.md](cases/030-action-timeline-cases.md) | 动作时间线与截图证据（`browser_timeline`）：open/click/screenshot/失败都被记录，截图带 `file` 与字节数，写动作带 `(committed)`，页面级拒绝保留 `[stale_loc]`；`failedOnly`/`tool`/`limit` 过滤；读日志不记账、重装清空；面板「动作 N 条」；五个验收期问题（漏 COPY、漏 package files、summary `undefined`、error 码、读入账） |
| [031-page-read-cases.md](cases/031-page-read-cases.md) | `browser_read` 页面阅读：整页正文 541 字（隐藏文字不出现）、两张表格的表头行列、`loc` 收窄与 `maxChars` 截断、`ref` 读 h1、失效 `loc` 与多命中 `selector` 的错误文案；纯读零审批 |
| [032-files-index-cases.md](cases/032-files-index-cases.md) | `browser_files` 文件索引：37 张历史截图按时间列出并正确截断、`kind:"download"` 空提示、`match` 与 `since` 过滤、纯读零审批、面板关着仍可查；下载桶受 loopback 策略限制、由单测覆盖 |
| [033-fill-cases.md](cases/033-fill-cases.md) | `browser_fill` 表单批量填写：三字段一次填 + 提交（select 按文本命中）、坏地址原子失败、密码框拒绝、面板隐藏 `approval_required`、时间线 `committed` 与失败码；`submit:{loc}` 变体由单测覆盖 |
| [034-batch-upload-cases.md](cases/034-batch-upload-cases.md) | `browser_upload` 批量上传：两个文件输入只弹一次确认、页面读完 3 个文件的名称与字节数、单 input 旧形状不回归 |
| [035-batch-download-cases.md](cases/035-batch-download-cases.md) | `browser_download` 批量下载：一次确认两个 URL、一个成功一个 404 的逐项回执、`browser_files` 索引到成功文件、混入本机地址整批拒绝（零确认零传输） |
| [036-snapshot-budget-cases.md](cases/036-snapshot-budget-cases.md) | 快照预算规划：长正文页 900 预算内保留全部 ref、正文省略/重复折叠、500 预算续读两片、默认 8000 行为不变 |
| [037-multitab-cases.md](cases/037-multitab-cases.md) | 多标签定向与读并行：后台标签点击、两个标签同轮快照、未知标签 `tab_not_found`、`browser_pick { tab }` 切前台；`tabs.parallel:false` 由单测覆盖 |
| [038-page-session-download-cases.md](cases/038-page-session-download-cases.md) | 带页面登录态的下载：登录后 `withPageSession` 读到受保护文件（回执 `via:"page-session"`）、同一 URL 普通下载 401 且夹具日志显示 `no-cookie`、未登录文件提示进面板登录；关闭开关时零审批零请求（`stage:"disabled"`），跨源/连接失败给同源/CORS/CSP 引导 |
| [039-cancellation-propagation-cases.md](cases/039-cancellation-propagation-cases.md) | 取消传播：慢速页面会话下载在传输中被 Esc Esc 中止（页面侧 fetch 0 字节断开、工具 475 ms 返回、无文件落盘）、确认条弹出后取消（2232 ms 返回 `cancelled` 而非 30 秒超时、页面零副作用）；L1 面板队列跳过在单 agent 串行下不可达，如实降级 |
| [040-iframe-cases.md](cases/040-iframe-cases.md) | 同源 iframe 直连：快照帧内元素带 `f1:css:…` loc、帧内 ref/loc 点击真的落到按钮（修复前坐标漏宿主偏移、静默失败）、整页正文含 `[iframe f1 "…"]` 分节与帧内表格、wait 回 `inside iframe f1`；跨域占位与 L7 点选按单测/边界如实记录 |
| [041-zoom-click-cases.md](cases/041-zoom-click-cases.md) | 缩放后的输入坐标（TICKET-068）：R1 的修复前证据（`Clicked … at (70, 236).` 但 count 0、探针 0 条 mousedown）与修复后 Z1–Z6（0.6/0.75/0.87/1.3/reset/连点全部命中），含异步 `setZoomFactor` 根因与 `actual` 回执 |
| [cases/shots/](cases/shots/) | 案例截图原图 |
| [cases/outputs/](cases/outputs/) | 案例执行产物：R4/R8/S1–S6 的记录、素材与报告 |

## research/ —— 调研与探针

| 文件 | 讲什么 |
| --- | --- |
| [2026-12-29-discovery-400-probe.md](research/2026-12-29-discovery-400-probe.md) | discovery 路由带有效登录凭据返回空 400 的调查：路由已注册、鉴权没问题（401/403/首页 200），异常在 `registerDiscovery` 的 `ctx.get?.('connection')` / `connection.admit(request)` 一段；附已排除项、证据原文与临时 try/catch 抓栈方案 |
| [2026-11-28-cookie-download-probe.md](research/2026-11-28-cookie-download-probe.md) | 带 Cookie 下载通道探针：同源登录态可读、eval 上限 30,000 字符、跨源需 CORS、CSP 可封路、宿主无 `session.fetch` 暴露；判定 GO（带约束）/ NO-GO（宿主原生） |
| [2026-11-29-iframe-direct-probe.md](research/2026-11-29-iframe-direct-probe.md) | iframe 直连探针：同源帧为何可以（`contentDocument` 在页面侧可读）、跨域帧为何不行（同源策略 + `<webview>` 只作用主框架 + 宿主只暴露 acquire/release/bind），以及向上游要 `webContents.mainFrame.frames` 探针的建议 |
| [2026-11-24-browser-automation-competitive-report.md](research/2026-11-24-browser-automation-competitive-report.md) | 5 个同类项目（BrowserSkill / browserpaw / browser-mcp / browser-automation / dsh-browser-cdp）的横评，与我们护城河和短板的对照，P0–P2 建议与两周清单 |

## tickets/ —— 76 张工单

按时间编号，每张记录一个失败模式、根因与验收证据。分段索引（逐张状态见 `PROGRESS.md` 的能力台账）：

| 工单段 | 覆盖范围 | 讲什么 |
| --- | --- | --- |
| 001–009 | [001-feasibility-probe.md](tickets/001-feasibility-probe.md) ~ [009-action-surface-gaps.md](tickets/009-action-surface-gaps.md) | 可行性探针、包骨架、快照引擎、动作工具、接管与检测、本地静态服务、打包、下载、动作缺口 |
| 010–019 | [010-hover-and-stacked-controls.md](tickets/010-hover-and-stacked-controls.md) ~ [019-bridge-auth-and-discovery.md](tickets/019-bridge-auth-and-discovery.md) | hover/堆叠控件、表单目标、面板缩放、导航失败、activation、fit 宽度、配置面、单次副作用、包元数据、桥鉴权与发现 |
| 020–029 | [020-structured-errors.md](tickets/020-structured-errors.md) ~ [029-discovery-registration-race.md](tickets/029-discovery-registration-race.md) | 结构化错误、取消、defineTool 迁移、web 卡片、策略守卫、文档门禁、检测误报、搜索兜底、截图可见性、注册竞态 |
| 030–036 | [030-address-bar-and-stale-bundle.md](tickets/030-address-bar-and-stale-bundle.md) ~ [036-settings-section-page.md](tickets/036-settings-section-page.md) | 地址栏与陈旧 bundle、工具冲突诊断、接管导航、验证墙漏报、截图大载荷、工具路由提示词、设置页 |
| 037–043 | [037-first-touch-approval.md](tickets/037-first-touch-approval.md) ~ [043-approval-live-acceptance.md](tickets/043-approval-live-acceptance.md) | 首次写动作确认的实现拆分（host 判定 / 面板确认条 / 配置与案例 / 真机验收）、白屏收口、JS 弹窗、effect 三态 |
| 044–049 | [044-browser-wait.md](tickets/044-browser-wait.md) ~ [049-console-tail.md](tickets/049-console-tail.md) | `browser_wait`、快照 `loc=`、`cursor` 续读、`browser_upload`、寻址滚动、console 尾巴 |
| 050–059 | [050-tabs.md](tickets/050-tabs.md) ~ [059-fill.md](tickets/059-fill.md) | 标签页、network 尾巴、拖拽、点选/框选、可见反馈、动作时间线、页面阅读、文件索引、表单批量填写 |
| 060–069 | [060-batch-upload.md](tickets/060-batch-upload.md) ~ [069-browser-trigger-rules.md](tickets/069-browser-trigger-rules.md) | 批量上传/下载、快照预算、Cookie 下载探针、多标签定向、页面登录态下载、取消传播、iframe 直连、缩放输入坐标修复、后台浏览器触发硬规则 |
| 070 | [070-browse-mode-switch.md](tickets/070-browse-mode-switch.md) | 会话级「协作浏览 / 后台搜索」开关：宿主侧模式表、两段互斥提示词、`/browse`、会话头部按钮、人一碰就让位 |
| 071 | [071-settings-coverage.md](tickets/071-settings-coverage.md) | 设置页补齐到全部 11 组配置：混合组的即时/重载按子字段判定、保存后清面板缓存、`bridge` 明确不暴露 |
| 072 | [072-token-accounting.md](tickets/072-token-accounting.md) | 把「这个插件花了多少 token」按三个口径算给用户看：固定在场 / 调用产出 / 整步参考，搜索接口内部消耗如实标「未统计」 |
| 073 | [073-site-list-editing.md](tickets/073-site-list-editing.md) | 让「必须开浏览器的站点」在设置页里可改：宿主下发内置 17 条、多行编辑、可一键填入再删改 |
| 074 | [074-rule-doc-link.md](tickets/074-rule-doc-link.md) | 补上 2.3.0 推迟的「完整判定规则」外链：URL 由宿主下发、缺值不渲染、单测去读文件防 404 |
| 075 | [075-handoff-digest.md](tickets/075-handoff-digest.md) | 交还摘要从一行快照升级成 digest v2：基线 + 交还 diff、人操作轨迹、默认 600 字符预算（SPEC-006 H1–H8，M1–M3，✅ 2.4.0 已发布） |
| 076 | [076-session-resume.md](tickets/076-session-resume.md) | 面板重挂后回到原页：`POST /target` 上报、`GET /resume` 载回活动标签、pending 惰性标签、`mode=memory`（SPEC-006 R1–R6，M4，✅ 2.4.0 已发布，`disk` 模式推迟） |

## release/ —— 上线与发布

| 文件 | 讲什么 |
| --- | --- |
| [launch-test-plan.md](release/launch-test-plan.md) | G0–G5 上线门禁与逐项执行结果 |
| [launch-report-1.4.13.md](release/launch-report-1.4.13.md) | 1.4.13 Windows 首发的上线报告与签字 |
| [release-notes-1.4.md](release/release-notes-1.4.md) | 1.4.x 的产物、行为变化、未验证项与回滚 |
| [release-notes-1.5.md](release/release-notes-1.5.md) | 1.5.x 累积发布说明：1.5.0 信任闸门版（验证墙漏报修复 + 首次写动作确认）、1.5.4 写动作三态、1.5.5–1.5.25 阶段 B 能力（wait/loc/cursor/upload/寻址滚动/console 与 network 尾巴/标签页/拖拽/点选与框选/可见反馈/动作时间线/页面阅读/文件索引） |
| [release-notes-2.0.md](release/release-notes-2.0.md) | **2.0.0 发布说明**：后台浏览器触发硬规则（`trigger`）+ 会话级联网形态开关（`route`/`watch`）、行为变化、边界与回滚 |
| [release-notes-2.1.md](release/release-notes-2.1.md) | **2.1.0 发布说明**：设置页补齐到 11 组、混合组按子字段判定「即时/重载」、保存后清面板缓存、`bridge` 有意不暴露 |
| [release-notes-2.2.md](release/release-notes-2.2.md) | **2.2.0 发布说明**：设置页新增「花费」区块，按三个口径分别报固定在场、调用产出与整步参考用量 |
| [release-notes-2.3.md](release/release-notes-2.3.md) | **2.3.0 发布说明**：站点清单改成设置页里的多行编辑，内置 17 条可查看、可一键填入再删改 |
| [release-notes-2.3.1.md](release/release-notes-2.3.1.md) | **2.3.1 发布说明**：设置页补上「完整判定规则」外链（URL 由宿主下发，缺值不渲染） |
| [release-notes-2.4.0.md](release/release-notes-2.4.0.md) | **2.4.0 发布说明**：交接摘要 v2（差异/人类动作/600 字符预算/基线降级）与面板内存恢复（`/target`、`/resume`、pending 标签、恢复标记、设置页），含真机验收、已知限制与回滚 |
| [release-notes-2.4.1.md](release/release-notes-2.4.1.md) | **2.4.1 发布说明**：DSH 0.4 兼容修复——`engines.dsh` 放宽到 `<0.5.0`、`routing: auto` 兼容 `ctx.tools.getAll()` |
| [release-notes-2.4.2.md](release/release-notes-2.4.2.md) | **2.4.2 发布说明**：修复 DSH 0.4 下 discovery 空 400 / `bridge_timeout`——`registerDiscovery` 在声明 `connection.authentication` 的注入作用域里调 `admit`，异常 fail-closed |
| [release-notes-2.4.3.md](release/release-notes-2.4.3.md) | **2.4.3 发布说明**：修复自动桥端口落到 Chromium 阻止端口（如 6668）导致面板 `ERR_UNSAFE_PORT` / `bridge_timeout`——`bridge.port: 0` 自动避开阻止列表，显式端口保持不变 |
| [release-notes-2.4.4.md](release/release-notes-2.4.4.md) | **2.4.4 发布说明**：修复地址栏 / 标签条 / `/state.page.url` / 审批弹窗站点归属显示 `[object Promise]`——`Guest` 同名 `url()` 覆盖，异步读取改名 `currentUrl()`，同步调用恢复真实地址字符串 |
| [1.5-final-report.md](release/1.5-final-report.md) | **1.5 线结项报告**：能力矩阵（20 工具/21 错误码/26 配置/521 例）、边界与已知风险（含 R1 帧点击）、证据索引、版本产物表、全线回归结果与下一步建议 |
| [g3-ptc-prompt.md](release/g3-ptc-prompt.md) / [g3-ptc-result.md](release/g3-ptc-result.md) | G3 PTC 冒烟门的提示词与执行结果 |
| [profile-install-baseline.txt](release/profile-install-baseline.txt) | 装机事故前的依赖基线快照 |

## assets/

`hero.svg`（手写示意图）、`icon.svg`、`case-*.jpg`（真实运行截图，`python tools/make-readme-assets.py` 可重新生成）。
