# 后台模式下的浏览器触发规则

> 状态：`已实现`（2.0.0 / TICKET-069：`trigger` 配置、提示词段、`web_fetch` 守卫三处已落码，单测 12 例）。
> 日期：2026-11-29。
> 关联：[web-tools-and-agent-browser.md](web-tools-and-agent-browser.md)（三层分工与 §10 对照实验）、[../decisions/011-browser-trigger-hard-rules.md](../decisions/011-browser-trigger-hard-rules.md)（为什么是硬规则）、[../decisions/009-web-tools-division-of-labor.md](../decisions/009-web-tools-division-of-labor.md)（不新增搜索工具）、[../decisions/002-human-input-during-agent.md](../decisions/002-human-input-during-agent.md)（人机让位）。

本文回答一个问题，只回答这一个：**默认模式（后台搜索模式）下，什么条件下必须调用面板浏览器、什么条件下必须不调用。**

协作模式（人点了开关、面板开着、agent 边做边汇报）不适用本规则，那套规则另立（见 §1）。

## 0. 结论

后台模式的默认动作是 `web_fetch` / `web_search`——一次 HTTP 拿干净文本，不开面板、不烧视觉 token。浏览器是**例外通道**，只被四件事触发：

1. **目标是本地产物**（工作区文件、loopback 端口、我们自己生成的页面）；
2. **站点命中「必然要浏览器」清单**（实测确认静态抓取只拿到空壳的站点）；
3. **要动手**（点击、翻页、填表、切图层、下载附件）；
4. **要身份或要证据**（登录后的内容、截图留证）。

除此之外一律不开。这不是"尽量少开"，是**规则**：命中第 2 条时连 `web_fetch` 都不许先试一次——那一次调用必然失败，白付一次往返和一段空文本。

## 1. 两种模式，本文只管一种

| | 后台模式（默认） | 协作模式（人点开关后） |
|---|---|---|
| 首选通道 | `web_search` / `web_fetch` | `browser_*` |
| 面板 | 默认不开；只在本文规则命中时开一次（sticky：开着就不动，绝不每条命令抢焦） | 一直开着，人看得见 |
| 本文规则 | **适用** | 不适用（能用浏览器就用，可截图、可逐步汇报） |
| 判定负担 | 严格：先判后行动（§2） | 宽松：先开了再说 |

模式是会话级的，存在当前对话日志里，切一次付一次系统提示词前缀重算的代价；具体形态（一个按钮两态、文案、投影）见 [../spec/005-next-capability-candidates.md](../spec/005-next-capability-candidates.md) 与后续实现工单。本文只定义后台模式那一半的规则文本。

## 2. 判定顺序（六步，按序短路）

任何联网动作之前先走这张表，命中即停，不回头：

| 步 | 情形 | 动作 | 为什么 |
|---|---|---|---|
| 1 | 目标是工作区里的文件、本机 loopback 端口、或我们自己生成的页面 | `browser_open({ path })` | 内置 `web_fetch` 读不了本地文件；这类页面通常靠 JS 渲染（canvas、图表），只有真浏览器出得来图 |
| 2 | URL 的站点命中「必然要浏览器」清单（§3） | **直接** `browser_open`，跳过 `web_fetch` | 实测这些站点裸 HTTP 只回空壳（§7）；先试 `web_fetch` 是浪费往返，还会把一段"加载中…"当真内容 |
| 3 | 已知目标 URL，且不属于上述两类 | `web_fetch` | 一次调用拿 Markdown，不开面板、不烧视觉 token |
| 4 | 只知道要查什么，不知道具体 URL | `web_search`（优先 `site:<域名> 关键词`）→ 拿到深层页 URL → 回到第 3 步 | 比在站内搜索框里点更可靠；搜索只当 URL 解析器，不当答案来源 |
| 5 | 需要点击/翻页/填表/切图层/下载附件，或需要登录态，或要一张留作证据的截图，或第 3 步失败 | `browser_open` | 只有真浏览器有身份、有输入栈、有产物 |
| 6 | 以上都不成立 | 不联网，直接说明「这需要联网/需要你登录」 | 别为了"做点什么"而开浏览器 |

两处容易判错的地方：

- **第 1 步的本地页面也是最便宜的一类**。`browser_open({ path })` 回执只有一行 `Opened … — <title>` 加一行 `Served from the workspace by a read-only local server on port N`，约 120 字；`browser_screenshot` 回执约 80 字且**图片不进模型上下文**。真正贵的是 `browser_snapshot`（受 `limits.snapshotMaxChars`，默认 8000）。所以"本地页面会不会多花 token"的答案是：不开快照就不贵。
- **第 5 步的"需要登录"不是"没有账号"**。用户可能有账号，只是当前会话里没登；这属于"要身份"，开浏览器让他自己登，不要因为"我没有账号"就放弃这条路径。

## 3. 「必然要浏览器」清单

### 3.1 默认清单（17 个，全部来自 §7 实测）

| 类别 | 站点 | 证据（裸 HTTP 拿到的可见正文） |
|---|---|---|
| 地图（瓦片靠 JS 按需加载） | `map.baidu.com` | 4 字 |
| | `amap.com` | 22 字（末尾带 `?amap_migrate_retry=1`） |
| | `map.qq.com` | 61 字 |
| | `cn.bing.com/maps` | 7 字（跳到 `/maps`） |
| | `tianditu.gov.cn` | 16 字 |
| 电商/票务（前端渲染） | `12306.cn` | 10 字 |
| | `1688.com` | 8 字 |
| | `pinduoduo.com` | 534 字，但是 JS mount point |
| | `douyin.com` | 0 字 |
| | `fliggy.com` | 38 字 |
| | `you.163.com` | 26 字 |
| | `vip.com` | 54 字 |
| | `goofish.com` | 191 字 |
| 人机验证墙 | `dianping.com` | 跳 `verify.meituan.com`，title「验证中心」 |
| 登录墙 | `weibo.com` | 跳 `passport.weibo.com/visitor/…` |
| | `xiaohongshu.com` | 跳 `/login?redirectPath=…` |
| | `zhihu.com` | 跳 `/signin?next=…` |

三类都进同一张清单，因为对 agent 来说结论相同：**这条 URL 用 `web_fetch` 拿不到可用正文**。区别只在于到了浏览器里要做什么——地图要等瓦片，电商要等挂载，登录墙要等人。

### 3.2 配置形状（已实现）

清单必须是**配置**，不是写死的常量：站点会改版、会有新的空壳站，人得能加会能删，不用改代码。

```yaml
trigger:
  mode: hard          # hard = 按本文 §2 判定并在工具侧拦截；hint = 只写进提示词；off = 不启用
  sites: []           # 留空 = 用内置 17 条；非空 = 整表替换（host 或 host+路径前缀）
```

三条约束（实现一致）：

1. `mode` 是 volatile（每条命令现读，改值立刻生效），与 `activation` / `routing` / `approvals.mode` 一致；
2. 清单本身是 restart 级纯数据（与 `limits` / `approvals.sensitiveSites` 一致），改完要重载插件；
3. 覆盖语义：`sites` 非空 = **整表替换内置清单**（人的清单说了算），否则"我只是想删掉拼多多"这种需求无从表达。**没有做 `extraSites`**——真要做"只追加"，把内置 17 条抄进 `sites` 再加一行即可，多一个键反而多一套合并语义要解释（`plugin/trigger.js` 的 `triggerSites()`）。

### 3.3 为什么按站点、不按页面

清单的粒度是 host（`cn.bing.com/maps` 这种带路径的是例外，因为 `cn.bing.com` 的搜索页本来就能静态读）。理由：

- 页面路径是无穷的，清单要能穷举才有判定价值；
- 站点级判定允许保守——命中就开浏览器，代价是一次多开面板；页面级误判的代价是把"加载中…"当真内容（更糟）；
- 反过来的漏洞要写清：**没命中清单不等于能静态读**。没有命中时仍按 §2 第 3 步试 `web_fetch`，失败了按 §4 升级。清单是省一次往返的白名单，不是"静态可读"的证明。

## 4. 失败升级与不升级

`web_fetch` 返回了，但结果不可用时，只允许三种情况升级到 `browser_open`：

| 升级条件 | 判据 |
|---|---|
| 200 但正文太薄 | strip 掉 script/style 后的可见正文 < 200 字 |
| 被挡 | 403 / 429 / 503，或落在挑战页（`verify.*`、`challenge-platform`、`人机验证`、`滑动验证`、`访问过于频繁`） |
| 明确的 JS 占位 | 正文里只有「Loading…」「请启用 JavaScript」「需要开启 JavaScript」这类句子 |

**不升级**（直接告诉模型/人"这条路走不通"，别再试浏览器）：

- 404 / 410：页面没了，换浏览器也一样没有；
- DNS 失败、TLS 错误、连接超时：网络层问题，开浏览器只会同样超时，还多花一次面板挂载；
- 付费墙（正文被截断且页面明示订阅）：浏览器里也没登录态，属于"要人接手"；
- 明确的 302 到登录页**且**清单未收录该站：先按第 5 步试一次浏览器，但不要连续重试。

## 5. 禁止清单

这四条是硬禁止，写进提示词也写进工具描述：

1. **不许用浏览器替代 `web_fetch` 做批量抓取。** 一次任务里超过 5 个页面只取摘要/正文，一律 `web_fetch` 循环；开浏览器会让每页都付一次渲染与快照成本。
2. **不许提前开面板。** 没确定要动手之前 `browser_open` 只会把人从别的视图里拽出来。
3. **不许"只查一条摘要"就开浏览器。** 那是 `web_search` 的活。
4. **不许在没命中 §2 任何一步时联网。** 说不清要什么就先问。

## 6. 怎么落地：提示词段 + 工具侧拦截

只改工具描述不够——[web-tools-and-agent-browser.md](web-tools-and-agent-browser.md) §10 的对照实验测过：改前改后都是 `0/2` 选中 `browser_*`，因为技能正文与人写的 `AGENTS.md` 排在描述前面。所以规则要落在两处：

### 6.1 提示词段（必要条件）

在现有 `agent-browser-routing`（order 3050）之外新增一段，仅当 `trigger.mode !== 'off'` **且**当前会话处于后台模式时输出正文。段落内容是 §2 的六步表 + §5 的禁止清单的压缩版，**按会话状态切换**（`text: (context) => …` 每步求值）——这正是 `plugin/apply.js` 里 `registerRoutingPrompt` 已经在用的写法，不需要新机制。

### 6.2 工具侧拦截（充分条件）

`ctx.tools.guard` 是**进程级**守卫：`dsh-tools` 把守卫追加进全局层，调用点在 `tools/pre-execute` 之后、工具体之前，`exec` 里带 `name` 与冻结的 `arguments`。所以它拦得住宿主自己的 `web_fetch`，不必限于本插件注册的 20 个工具（实现时验明，见 TICKET-069 §3.3）。用它拦两类调用：

| 被拦的调用 | 条件 | 返回 |
|---|---|---|
| `web_fetch` 到清单站点 | `trigger.mode === 'hard'` 且 host 命中清单 | 结构化错误：这条 URL 静态抓不到，改用 `browser_open` |
| `browser_open` / `browser_snapshot` 等 | 后台模式且不满足 §2 任一步（例如只是"想看看"） | 不拦，只提示——**读路径不设卡**，防止把 agent 卡死 |

**拦截必须可降级**，否则一次误判就让任务死掉。降级条件（满足任一即放行并附一句提示）：

- 面板当前不可用（`activation: manual` 或没有客户端）；
- 同一会话里这条站点已经失败过 2 次；
- `trigger.mode === 'hint'`。

这条降级不是"软"，是把"硬规则"限定在**规则本身可靠**的范围内：清单错了（站点改版）时，代价应该是"多试一次 `web_fetch`"，不是"任务无法完成"。

## 7. 实测证据（27 个站点）

### 7.1 方法

脚本 [../../tools/probe/static-fetch-triage.mjs](../../tools/probe/static-fetch-triage.mjs)：对每个站点发一次普通 HTTP GET（UA `Chrome/131`，12s 超时，并发 5，`MAX_BYTES` 512KB），strip 掉 `<script>`/`<style>`/`<noscript>`/注释后统计可见字符数，按下面的规则判档。原始结果 `tmp/static-triage.json`（`--json` 输出，可复跑）。

判定档位：`static-ok`（可见正文 ≥ 200 字）/ `shell`（< 200 字，前端渲染）/ `login`（finalUrl 落在登录墙）/ `blocked`（落在挑战页）/ `unknown`（请求本身失败）。

### 7.2 结果

| 档位 | 数量 | 站点（可见正文/去向） |
|---|---|---|
| `static-ok` | 9 | 当当 1630、豆瓣 4545、京东 2728、美团 1765、苏宁易购 3858、淘宝 589、天猫 715、携程 3245、B 站 770 |
| `shell` | 13 | 12306 (10)、1688 (8)、百度地图 (4)、必应地图 (7)、抖音 (0)、飞猪 (38)、高德 (22)、拼多多 (534)、腾讯地图 (61)、天地图 (16)、网易严选 (26)、唯品会 (54)、闲鱼 (191) |
| `blocked` | 1 | 大众点评 → `verify.meituan.com`「验证中心」 |
| `login` | 3 | 微博 → `passport.weibo.com/visitor/`、小红书 → `/login?redirectPath=`、知乎 → `/signin?next=` |
| `unknown` | 1 | 谷歌地图（本机不可达，未判定） |

### 7.3 一次误判与修法（务必写进实现）

第一版把 5 个**正常**站点误判成 `blocked`：裸 `captcha` / `geetest` 关键字命中了正常页面——豆瓣正文里有 `$('#lzform').find('.item-captcha')`、腾讯地图加载 `ssl.captcha.qq.com/tencent-kepler.js`、B 站内联数组里有 `static.geetest.com`、唯品会引 `//captcha.vip.com/getbootstrap`、知乎引 `captcha.zhihu.com`。

修法两条：

1. 挑战特征只留**强特征**：`cf-chl`、`challenge-platform`、`urn:challenge`、`verify\.meituan\.com`、`punish\?`、`人机验证`、`滑动验证`、`访问过于频繁`；
2. 判登录墙改看 **finalUrl**（`WALL_HOSTS = passport\. / /signin / /login / /visitor/ / verify\.`），不再在正文里找关键词。

教训一句话：**"页面里出现了 captcha 这个词"和"页面是 captcha 墙"是两件事**。实现时的守卫如果照第一版写，会把豆瓣、B 站这种完全可静态读的站点也推去开浏览器。

## 8. 不做的事

- **不做预算/配额**。本轮明确不引入"一次任务最多开几次浏览器"这类计数器：它要么太松（等于没有），要么太紧（挡住正当任务），而 §5 的禁止清单已经覆盖了真正的浪费模式。
- **不做页面级白名单**。见 §3.3。
- **不在本插件里实现抓取**。`web_fetch` 走宿主 seam，插件不拼 HTTP（[../decisions/009-web-tools-division-of-labor.md](../decisions/009-web-tools-division-of-labor.md) §6.5）。
- **不自建搜索引擎**。搜索仍是宿主的 `web_search`。

## 9. 已知未覆盖

| # | 问题 | 现状 |
|---|---|---|
| 1 | 直播/视频类站点（抖音、B 站页内播放）需要 `eval` 或设备模式才能取到有用内容 | 本机有 `browser_eval`，没有设备模式（Kimi 的 `tab.set_device_mode` 我们没对等物） |
| 2 | 谷歌地图等境外站点本机不可达 | 未判定，未入清单 |
| 3 | 清单里 `cn.bing.com/maps` 是 path 级例外，实现时 host 匹配要支持"host + 可选路径前缀" | 已实现：`patternCovers()` 按段对齐（`/maps` 不覆盖 `/mapsearch`），有单测 |
| 4 | 站点改版会让清单过期（今天的空壳可能明天能静态读） | 靠"降级条件"兜底，不靠人工维护及时性 |

## 10. 与其它文档的关系

| 文档 | 回答的问题 |
|---|---|
| 本文 | 后台模式下**什么条件**才调浏览器，以及那张 17 站点清单 |
| [web-tools-and-agent-browser.md](web-tools-and-agent-browser.md) | 三层能力**怎么分工**（谁更便宜、谁有什么能力），以及"只改描述没用"的实验 |
| [../decisions/009-web-tools-division-of-labor.md](../decisions/009-web-tools-division-of-labor.md) | 为什么不新增搜索类工具、搜索引擎为什么只当 URL 解析器 |
| [../decisions/011-browser-trigger-hard-rules.md](../decisions/011-browser-trigger-hard-rules.md) | 为什么这批规则要做成**硬规则 + 可配置清单**，而不是又一段提示词 |
| [../spec/005-next-capability-candidates.md](../spec/005-next-capability-candidates.md) | 1.5 结项后的候选清单（本文的实现是其中"策略面板"一项的细化） |
