# 为什么它们能拿 5 万 star，而我们卡在「能用」

## 从用户采用角度重看 agent-browser / agent-desktop，以及 dsh-plugin-agent-browser 该补什么

- 日期：2026-11-30
- 数据口径：GitHub / npm / HN API 当日晚间快照；本机 Windows 11 实测；我们的竞品报告 `docs/research/2026-11-24-browser-automation-competitive-report.md`
- 一句话：**它们赢的不是「浏览器自动化能力」，而是「试用成本约等于 0 + 第一次就见效 + 失败看得懂」。star 是分发的结果，不是质量的证明。我们的护城河（面板 = 用户那个浏览器）恰恰把这三件事都变难了；要补的不是能力，是把护城河重新包装成「更省事」。**

---

## 0. 先把「star 高」这件事拆开

### 0.1 数字对照

| 项目 | 创建时间 | stars | 周下载（npm） | 下载/star | 一句话 |
| --- | --- | --- | --- | --- | --- |
| agent-browser | 2026-01-11 | 54,739 | 2,773,260 | **50.7** | 真在用 |
| agent-desktop | 2026-02-19 | 27,492 | 46,434 | **1.7** | 大量「收藏待用」 |

两个数字放在一起看，结论很直接：

- agent-browser 每个 star 背后有 **50 次周下载**，说明 star 与真实使用基本同步；
- agent-desktop 只有 **1.7 倍**，说明 2.7 万 star 里有相当比例是「以后可能用得上」的收藏行为——这不丢人，但它提醒我们：**star 会奖励「看起来该有」的东西，不奖励「今天真的用了」的东西。**

### 0.2 一个反常识：HN 上没有它们的高分帖

用 Algolia 查 Hacker News，agent-browser 相关提交最高只有 **7 分 3 条评论**（"Agent-Browser – Browser Automation for AI"，2026-08-02），最早的一条 2 分。54,739 star 不是社区讨论炸出来的。

那 star 从哪来？三个渠道，按贡献排序：

1. **Vercel 品牌 + 「Vercel Labs」的实验背书**：对 Next.js 受众，「Vercel 做的」本身就是一次点击理由；
2. **skills 生态**：`npx skills add agent-browser` 把工具直接塞进 Claude Code 的默认工作流——工具出现在用户每天用的 prompt 里，就不需要用户「决定采用」；
3. **教程与视频**：Cole Medin 的《Your AI Coding Workflow NEEDS This New Agent Browser CLI》（2026-01-18）这类内容，把「ref 比 Playwright 的选择器稳」讲成了可复制的 5 分钟教程。

**推论**：star 是分发指标，不是产品指标。要盯的是首次成功时间、任务成功率、7 日留存、接管率。

---

## 1. 用户为什么愿意用 agent-browser（按用户旅程排序，不按架构）

### 1.1 装它不需要下决心

`npm i -g agent-browser` 就完事，官方说 0.20.0 把安装体积从 **710MB 降到 7MB**、daemon 内存 143MB→8MB、冷启动 1002ms→617ms——用户不关心这些数字，用户只关心「不用再装一套 Playwright」。

对比 Playwright MCP：Node + 浏览器二进制 + MCP server 配置 + 每个 harness 一份 JSON 片段。EveryInc 的 `compound-engineering-plugin` 在提交 `31bd85f` 里把 Playwright MCP 换成 agent-browser CLI，理由写得很直白：**No MCP server required, simpler Bash-based workflow**。

> 用户的真实心理：我不是在选「最好的浏览器工具」，我是在选「今晚能不能少配一个服务」。

### 1.2 第一条命令就有结果

`agent-browser open <url>` 再 `snapshot -i`，返回一棵带 `@e1` 的紧凑树；example.com 这种页面只有一行。用户 60 秒内就能判断「这东西行不行」。

这是采用的分水岭：**大多数工具死在「装了，但不知道下一步干嘛」**。agent-browser 的每一步都有可读输出，用户不需要读文档就能试第二步。

### 1.3 它替我省钱——这是 AI coding 用户最痛的点

每一步一张截图 = 1–2k tokens + 一次视觉推理；a11y 树一次 200–400 tokens。对按 token 付费的人，这不是「优化」，是账单。

- 厂商口径：比 Playwright MCP 少 82.5%–94% tokens（营销数字，无公开 harness，存疑）；
- 一个独立小样本（Public Browser 在 HN 发的 30 任务测试，Opus 5）：agent-browser 0.38.1 **104 calls / 4.53M tokens / 29 通过**，Playwright MCP **162 calls / 7.84M tokens / 30 通过**；作者同时指出 agent-browser 的响应仍小 28%。

样本很小，方向成立：**用户感知到的不是「token 数」，是「同样的活，账单小一半、agent 少绕圈」。**

### 1.4 它不抢我的机器

headless 是默认；attach 到用户现有 Chrome 时还有专门的「后台模式，不抢焦点」需求（issue #1247，12👍，open）。这条不是能力，是**信任**：

> 用户怕的不是 agent 点错，是 agent 把鼠标抢走、把他的屏幕当舞台。

### 1.5 它用我的登录态

issue #42（13👍，completed）要求 `--user-data-dir` 复用现有 Chrome 的登录态；现在 `--auto-connect` / `--cdp` 直接附着用户已登录的浏览器。

网页自动化的第一大门槛从来不是「点按钮」，是**登录**。它把门槛降到一条命令，用户当然愿意。

### 1.6 失败看得懂、能自己修

统一 JSON 信封、`@e1` 引用、错误里带 suggestion、`doctor` 一条命令自检。agent 能读、能自查、能换策略；人不用读源码就知道哪一步断了。

**可读的失败 = 可修复的失败 = 用户愿意再试一次。**

### 1.7 可组合、可退出

CLI 原语，bash / jq / CI 都能编排；不绑定 harness；skill 随 CLI 版本走（`skills get core`），文档不会漂。反过来，MCP server 是「又一个要维护的服务」，CLI 是「已经在那儿的命令」。

### 1.8 但用户的抱怨没消失——这恰恰是我们的机会

按 reactions 排的 issue 说明用户真正在意什么：

| 用户抱怨 | issue | 反应 | 状态 |
| --- | --- | --- | --- |
| Windows 上 npm shim 调 `/bin/sh`，装完不能用 | #148、#262 | 15👍 / 10👍 | 已关 |
| Chromium revision 不匹配，打开就崩 | #107、#244 | 15👍 | — |
| 要过 Cloudflare/反爬（stealth） | #120 | 15👍 | **closed not planned** |
| 跨域 iframe 里的登录/支付/验证码 | #279 | 12👍 | open |
| 附着现有 Chrome 时别抢焦点 | #1247 | 12👍 | open |
| 元素级截图 | #587 | 8👍 | open |
| `--profile` 不生效 | #207 | 9👍 | open |

结论：**5 万 star 不等于「它什么都能干」，而是「它在最常见的 80% 场景里，让用户 5 分钟就成功了一次」。** 剩下 20%——验证墙、跨域 iframe、别抢我的屏幕——恰好是「人类就在旁边」能解决的。这是我们的结构性机会，不是我们的能力短板。

---

## 2. agent-desktop：需求更硬、门槛更高、扩散更慢

### 2.1 它卖的是「确定性」

无障碍树 = 语义 API；ref = 证据链（按身份重数，恰好 1 个才动手，0 个 `STALE_REF`，多个 `AMBIGUOUS_TARGET`）；错误 = 契约（`disposition.delivery/retry`，只有 `retry: safe` 才能重试）。

对用户：同样的操作，不会因为分辨率、主题、窗口位置变了就点错。**「不会点错」比「能点」值钱。**

### 2.2 它把「不打扰」写成了默认

headless 默认且 fail-closed：不抢焦点、不动光标、不占剪贴板，做不到就拒绝；`--headed` 只是许可，不是失败后的逃生门。

对「把整台电脑交给 agent」这件事，这是决定性的：**它先证明自己不会乱动，用户才敢把桌面上交。**

### 2.3 它说的是「要被审计」的语言

JSON 信封、退出码 0/1/2、错误契约、C ABI、sandbox、state root 0700——这是工程团队和安全团队的语言。买它的人不是「想玩 automation」，是「要在受控环境里跑自动化」。

### 2.4 为什么扩散只有 agent-browser 的 1/60

- **平台恐惧**：macOS 辅助功能授权、Wayland 限制、锁屏误报、UWP 应用识别——issue 里全是这类（#385、#448、#625、#712、#435）；
- **覆盖边界**：没有无障碍树的应用（自绘 canvas、游戏、部分 WinUI 3）完全不可用；第一次失败，用户很难给第二次机会；
- **安装重**：31.9MB 原生二进制、按平台分 6 个包；
- **需求基数小**：需要「操作桌面应用」的人，远少于「操作网页」的人。

但 27,492 star 说明：**需求一旦对上（企业内自动化、Electron 应用测试、辅助技术），用户非常愿意给星——因为「确定性」值钱。**

---

## 3. star 的机制（诚实版）

### 3.1 三个乘数

**品牌（Vercel Labs）× 人群（AI coding，GitHub 上最活跃的一群）× 试用成本（≈0）**。三者相乘，才有 10 个月 5 万星。单看任何一个都不够。

### 3.2 skills 市集是新的 npm

`npx skills add` 把工具装进 Claude Code 的默认工作流。**工具出现在用户的 prompt 里，用户就不需要「决定采用」**——这是 2026 年最便宜的分发渠道，也是我们完全没有的渠道。

### 3.3 star 通胀与「收藏行为」

agent-desktop 的 1.7 倍下载/star 比已经说明问题：star 里有大量「以后可能用」。所以——

> 不要拿 star 当竞品强度指标。拿「周下载 / 首次成功率 / 7 日留存」当指标。

---

## 4. 我们的弱项（用户视角，不是代码视角）

> **勘误（2026-11-30 复核 2.3.1）**：本表依据 11 月 24 日的竞品报告，部分条目已经过时。已修：`effect` 三态与 `action_unknown`（cases/017）、稳定 `loc`（019）、快照预算与 `cursor` 续读（020/036）、页面会话下载（038）、同源 iframe 直连（040）、Turnstile 实测命中（tickets/033）。仍成立：跨域 iframe、非 Cloudflare 挑战页、面板重载空白、长任务中断、工具面 32,637 字符。最新校准见 `docs/design/product-roadmap.md` §0；下表保留原判断以记录当时的依据，引用时请连同本条一起引用。

| # | 用户遇到的现象 | 根因 / 证据 | 用户的结论 | 修法 |
| --- | --- | --- | --- | --- |
| 1 | 「我用不了」 | 只有 DSH Desktop 用户能用；Claude Code / Codex 用户不在漏斗里 | 这插件跟我没关系 | 不是修 bug 能解决的：要么把 DSH 用户里的浏览器需求做深，要么以「远程面板」形态另立项 |
| 2 | 「第一次就卡住」 | 装插件 → 开面板 → 可能撞 lease 冲突 → 再 snapshot；没有 30 秒 demo | 太麻烦，下次再说 | 面板内一键示例 + doctor 人话 + 冲突一键修复 |
| 3 | 「它有时候不灵」 | 原判断已修（见上方勘误）；仍成立：跨域 iframe 只能坐标；非 Cloudflare 挑战页未取样；面板重载后页面空白、长任务断在半路 | 这插件不稳 | 上游 `mainFrame.frames` 探针 + 结构化交接摘要 + 会话恢复 + 挑战页厂商矩阵 |
| 4 | 「它很贵」 | 20 个 `browser_*` 工具描述常驻 32,637 字符（≈9,066 tokens，占 profile 工具面 45.0%，2.2.0 实测）；快照已有预算与 `cursor` 续读，仍缺 `find` / `diff` 这类「少读」入口 | 每次对话都先付一笔「工具税」 | 默认工具子集 + 其余走 skill；用 `find` / `diff` 降低单次观察成本 |
| 5 | 「出错时它说的话我不懂」 | 21 个错误码带 `retryable`/`hint`，`effect` 三态已上线；仍缺「agent 可自愈 / 必须叫人」的统一分类与交还后的下一步建议 | 一出错就得人来猜 | 把 `effect`/`retry` 用到交接与恢复；错误分「agent 可自愈 / 必须叫人」两类并给下一步 |
| 6 | 「它没告诉我它在干什么」 | 有 `taken_over` 相位，但面板里没有「agent 正在做什么 / 暂停 / 该你接管了」的显式状态 | 我不敢让它跑 | 面板内动作时间线 + 「该你接管」提示 + 一键暂停 |
| 7 | 「我找不到它」 | 没有 `llms.txt` 式机器可读文档、没有一条命令的 skill、没有对比页、没有 60 秒视频 | 不知道它存在，或不知道它比 Vercel 的好在哪 | 对外叙事 + skill + 对比 demo |

### 4.1 最关键的一条

「不知道做没做成」这一层已经补上（`effect` 三态 + `action_unknown` + 稳定 `loc`）。现在真正卡住「放手」的是另外三件事：**跨不过的墙**（跨域 iframe、非 Cloudflare 挑战页）、**接不上的人**（接管交还后 agent 重新全量观察、面板重载空白）、**拖得住的腿**（32.6k 字符工具税、长页面全量快照）。竞品补的是前两条的通用版本，我们补的是「墙后面那个人」——这是形态决定的差异，详见 `docs/design/product-roadmap.md` §0。

---

## 5. 让用户更轻松：按「第一次 5 分钟 / 第一周 / 第一月」分层

### 5.1 第一次 5 分钟（决定转化）

1. **面板内「一键示例」**：打开 example.com → snapshot → 高亮 ref → 一行说明「这就是 agent 看到的」。30 秒内让用户看到价值，而不是先读 300 行文档。
2. **doctor 说人话 + 修复按钮**：lease 冲突不要只给指引，给「关掉另一个后端」的按钮；权限/网络失败给「重试」和「复制诊断」两个动作。
3. **安装后默认开一个试用页**，不是空面板。

### 5.2 第一周（决定信任）

> 下列第 4–7 条中的 `effect` 三态、Turnstile 修复、快照预算与 `loc` 已在 2.0–2.3 落地，保留原清单作为「信任层」的完整定义；未完成的只剩「交还后的下一步建议」。

4. **P0 可靠性契约**：所有写操作统一返回 `effect: committed | unknown | not_delivered` 与 `retry: safe | reobserve | never`；`unknown` 一律禁止静默重放。
5. **修 TICKET-033（真实 Turnstile 漏报）**，并把 `needs_human` 做成一键接管：截图 + 高亮目标 + 「你来点」，用户点完 agent 自动续跑。
6. **快照预算**：元素数上限、cursor 续读、frames/遮挡头、token 估算写进结果元数据——让 agent 自己决定「要不要再看一眼」。
7. **ref 生命周期**：跨快照稳定（`loc=` 或稳定 id），或至少显式返回 `removedRefs` 并提示「请重拍」。

### 5.3 第一月（决定留存与口碑）

8. **把 20 个工具压成「3 个核心 + 一个 skill」**：核心常驻，其余按需从 skill 读（browserpaw 用 48 行 skill、agent-browser 用 `skills get` 解的是同一个问题）。
9. **错误人话化**：每个 code 一句「用户该做什么」+ 一句「agent 该做什么」。
10. **可观测**：首次成功时间、任务成功率、接管率、重试风暴次数，做成 `/browser-doctor` 的 dashboard。
11. **对外叙事**：一页「为什么用面板」——登录态零搬运、看得见、随时接管；一个 60 秒对比视频：同一任务，Vercel 工具跑到验证墙停下 vs 我们跑到验证墙**交给用户点一下**、agent 接着跑完。**这个镜头 Vercel 的工具拍不出来，这是我们的独占叙事。**

### 5.4 不该做的

- 不追 CDP 全能力 / 独立浏览器：一旦独立浏览器进场，登录态优势立刻消失，我们变成「更弱的 browser-cdp」；
- 不做 MCP / 跨 harness 分发：会丢掉面板、策略、接管三个独占物（除非以「远程面板」形态另立项）；
- 不为了 star 做 demo 而牺牲「用户那个浏览器」的语义。

---

## 6. 一句话回答「用户为什么选我们」

> 不是「我们也能点网页」，而是「**agent 在你自己的浏览器里干活，你看得见、随时能接手，登录态不用搬**」。对 DSH 用户，这是唯一不需要把密码交给模型的方案。

但要让他们相信这一点，必须先做到三件事：**30 秒见效、失败看得懂、不确定时叫人不硬撞。**

---

## 7. 证据与来源

**数据（2026-11-30 快照）**
- GitHub API：`/repos/vercel-labs/agent-browser`、`/repos/vercel-labs/agent-desktop`
- npm：`/downloads/point/last-week/{agent-browser,agent-desktop}`、registry latest
- HN：Algolia `query=agent-browser`
- 本机实测：`tmp/probe`，agent-browser 0.45.0 / agent-desktop 1.3.1，Windows 11 26H2

**用户声音（可点开）**
- [agent-browser #1247 附着时别抢焦点](https://github.com/vercel-labs/agent-browser/issues/1247)
- [agent-browser #42 复用现有 Chrome 登录态](https://github.com/vercel-labs/agent-browser/issues/42)
- [agent-browser #279 跨域 iframe](https://github.com/vercel-labs/agent-browser/issues/279)
- [agent-browser #120 stealth 请求（not planned）](https://github.com/vercel-labs/agent-browser/issues/120)
- [agent-browser #148 Windows npm shim](https://github.com/vercel-labs/agent-browser/issues/148)
- [agent-desktop #385 macOS 27 cursor overlay](https://github.com/vercel-labs/agent-desktop/issues/385)
- [agent-desktop #625 锁屏误导错误](https://github.com/vercel-labs/agent-desktop/issues/625)
- [agent-desktop #435 GNOME 50 native_window_unproven](https://github.com/vercel-labs/agent-desktop/issues/435)

**第三方（搜索所得，未逐篇复核原文，按标题与日期引用）**
- Cole Medin《Your AI Coding Workflow NEEDS This New Agent Browser CLI》，2026-01-18
- EveryInc/compound-engineering-plugin commit `31bd85f`（用 agent-browser CLI 替换 Playwright MCP）
- OrchestKit CHANGELOG v2.0.0（弃用 Playwright MCP）
- Pulumi 博客《Self-Verifying AI Agents: Vercel's Agent-Browser in the Ralph Wiggum Loop》
- Korben《agent-desktop》评测，2026-11-12
- playwriter research notes，2026-10-21（质疑 token 基准）
- HN 讨论「Public Browser」30 任务对比（agent-browser 0.38.1 vs Playwright MCP）

**我们自己的判断**
- `docs/research/2026-11-24-browser-automation-competitive-report.md` §0.2 / §4.3 / §4.4 / §5
- `vercel-agent-browser-vs-agent-desktop-调研报告.md`（能力、契约、实测细节）
