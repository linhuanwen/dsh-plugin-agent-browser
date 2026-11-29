# 决策 011：后台模式的浏览器触发做成「硬规则 + 可配置清单」，而不是又一段提示词

> 状态：`已定`，已实现（TICKET-069；`web_fetch` 拦截已可用，见下）。
> 日期：2026-11-29。
> 关联：[../design/browser-trigger-rules.md](../design/browser-trigger-rules.md)（规则正文与 17 站点清单）、[../design/web-tools-and-agent-browser.md](../design/web-tools-and-agent-browser.md) §10（"只改描述没用"的对照实验）、[009-web-tools-division-of-labor.md](009-web-tools-division-of-labor.md)（不新增搜索工具）、[002-human-input-during-agent.md](002-human-input-during-agent.md)（人机让位）。

## 背景

插件已经有 `routing` 提示词段（order 3050），它只说"什么时候该用 `browser_*`"，**没有反向规则**，也没有办法表达"这类站点连 `web_fetch` 都不该试"。

用户的原话是（m00543）：「1、硬规则；2、可以，做一个插件配置；3、直接开；确定好先落文档」。在这之前的三次讨论里定下了三件事：

- 需要一份**必然要浏览器的站点清单**，并且每个都真撞一次记录结果（m00509）；
- 命中清单时**直接开**，不许先试一次 `web_fetch`（m00543 第 3 点）；
- 清单要能改，做成**插件配置**，不要写死在代码里（m00543 第 2 点）。

于是有一个真正的选择：这批规则是"再写一段更细的提示词"，还是"提示词 + 工具侧拦截"。

## 决策

1. **规则落在两处：一段按会话状态切换的提示词（必要），加 `ctx.tools.guard` 里的站点级拦截（充分）。** 只有提示词时，模型可以无视；只有拦截时，模型不知道该怎么办。两处都写才闭环。
2. **清单是配置，不是常量。** 内置 17 条（27 个站点实测得出），`trigger.sites` 非空则整表替换；清单本身是 restart 级纯数据，`trigger.mode` 是 volatile（每条命令现读）。
3. **拦截只拦"明知会失败的那一次"，且必须可降级。** 具体拦 `web_fetch` 到清单站点这一种；不拦读路径（`browser_snapshot` / `browser_read` / `browser_wait`），否则一次误判就能把 agent 卡死。
4. **降级条件写明**：面板不可用、同站同会话已失败 2 次、`trigger.mode === 'hint'`——满足任一即放行并附提示。

## 理由

1. **描述与提示词赢不过上层文本。** `docs/design/web-tools-and-agent-browser.md` §10 的对照实验：给 `browser_open` / `browser_snapshot` 加"When to use it / When not to"之后，A/B 两组选中 `browser_*` 的次数仍是 `0/2 → 0/2`——因为技能正文和用户写的 `~/.dsh/AGENTS.md` 排在描述前面。**同一段文本已经在这次实验里证明不足以改变工具选择**，再加一段同层文本没有理由突然生效。
2. **但拦截单独也不行。** 拦住 `web_fetch` 之后，模型必须知道替代动作是 `browser_open` 而不是"换一个地址再试 `web_fetch`"，否则会陷入重试。所以拦截的错误文案本身就是规则的一部分，两者共用一份判定表。
3. **清单必须可配，因为它是经验数据。** 17 条来自 2026-11-29 一次抓取，站点改版就会过期；写死在代码里意味着改一条要发一个版本。配置化之后，用户第一次撞上新的空壳站就能自己加一条。
4. **"直接开、不许先试"是省一次往返，不是省 token。** 命中清单时 `web_fetch` 必然返回空壳：一次请求、一段几十字的"加载中"，然后还是得开浏览器。跳过它省的是网络往返和一次误判机会——空壳正文很容易被模型当成"页面就是这样"。
5. **不做预算是刻意的。** 用户明确说本轮不考虑预算（m00509 第 1 点）。计数器类的限制要么松到无效，要么紧到挡任务；真正浪费的模式（拿浏览器替代 `web_fetch` 批量抓取）用禁止清单表达更准。

## 后果

- `plugin/config.js` 新增 `trigger` 组（`mode` volatile + `sites` restart），`plugin/index.js` 的 `CONFIG_FIELDS`、用户 README 字段表、配置示例 YAML 三处同步——`node tools/check-docs.mjs` 的第 1、3 项会强制这三处一致。
- 提示词段与 `agent-browser-routing` 并列：新段落名建议 `agent-browser-trigger`，order 仍在 3050 附近，`text()` 按 `trigger.mode !== 'off'` 且会话处于后台模式时输出，否则空串。切模式不重载插件。
- 拦截点挂在 `plugin/apply.js` 的 `ctx.tools.guard(createTriggerGuard(...))` 上。**实现时验明：`ctx.tools.guard` 是进程级守卫，不是"只对本插件工具生效"**——`dsh-tools` 的 `guard()` 把守卫追加到全局层，调用点在工具体之前，且 `exec.name` / `exec.arguments` 都可读（`exec` 由 `createExecution` 造，含 `arguments` 的冻结快照）。因此 `web_fetch`（宿主 `dsh-tool-web` 的工具）**拦得住**：只按 `exec.name === 'web_fetch'` 过滤即可，不需要等宿主开新接缝。原先"拦不到"的判断是错的，已在 TICKET-069 中更正。
- 若最终拦不到 `web_fetch`，本决策的第 3 条降级为"提示词 + `browser_open` 描述"的软规则，**决策本身仍然成立**（清单与判定表不变），只是"充分条件"那一半落空。这属于可接受的部分交付，必须在实现工单里如实写明，不能假装拦住了。**实现结论：拦得到**，故第 3 条按原样成立。
- 17 条清单会给 `/health` 增加一段可查状态（`trigger: { mode, sites, hits }`），让"规则生效了没有"可以像 `routing.injected` 一样从外部核对，而不是靠观察模型行为猜。
