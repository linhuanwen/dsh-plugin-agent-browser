<div align="center">

<img src="docs/assets/icon.svg" width="84" alt="agent browser panel" />

# DSH-Agent 侧边自动化操作浏览器

**在 DeepSeek Harness 的右侧栏里，让 Agent 用你的真浏览器干活：它看得见、点得动，你随时可以接管。**

`dsh-plugin-agent-browser` · DSH 桌面端插件 · [English](README.en.md)

<p>
  <img alt="version 2.4.4" src="https://img.shields.io/badge/version-2.4.4-2563eb?style=flat-square" />
  <img alt="DSH 0.2.2 - 0.4.0" src="https://img.shields.io/badge/DSH-0.2.2%20~%200.4.0-1d4ed8?style=flat-square" />
  <img alt="20 tools" src="https://img.shields.io/badge/tools-20-0f766e?style=flat-square" />
  <img alt="650 tests passed" src="https://img.shields.io/badge/tests-650%20passed-16a34a?style=flat-square" />
  <img alt="platform Windows and macOS" src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS-475569?style=flat-square" />
  <img alt="license MIT" src="https://img.shields.io/badge/license-MIT-0284c7?style=flat-square" />
</p>

[看它干活](#它真的在干活) · [三十秒上手](#三十秒上手) · [它能做什么](#它能做什么) · [两种姿态](#两种姿态后台搜索--协作浏览) · [接管](#人机验证与接管) · [文档地图](#文档地图)

</div>

<p align="center"><img src="docs/assets/hero.svg" width="760" alt="示意图：左边是对话，右边是侧栏里的真浏览器面板；顶部徽章显示检测到验证、等你处理，面板底部有我来接管按钮" /></p>

DSH 桌面端本来就能开网页：你点开、你操作。这个插件补的不是"又一个浏览器"，而是**让 Agent 能用同一块面板**——它看得到带 `ref` 的元素、点得动、填得进、能把文件带回来，中间还能把鼠标交还给你。

内置的 `web_search` / `web_fetch` 负责「匿名、快速、只读」地取网页文字；这里负责「用你的登录身份、看得见、能动手」的那一半。

## 它真的在干活

两张真实运行的截图，都是「抓取通道做不到、必须开浏览器」的那一类活。

<div align="center">

<table align="center">
<tr>
<td align="center" width="50%"><img src="docs/assets/case-ccgp-list.jpg" width="320" alt="政府平台搜索结果页，按关键词与时间筛出的一批公告" /><br /><sub><b>政府平台</b><br />按关键词与时间筛出一批公告，<br />再逐条翻页整理成表格</sub></td>
<td align="center" width="50%"><img src="docs/assets/case-baidu-earth.jpg" width="320" alt="地图的地貌图层，可见山体、水系与高速路网" /><br /><sub><b>地图地貌</b><br />切到地貌图层、缩放到目标范围，<br />截下来当写作的参考图</sub></td>
</tr>
</table>

</div>

这两件事的共同点是：**页面必须真的跑起来才有内容**。前者的列表是 JS 拉取后渲染的，后者的地形瓦片是动态加载的——用 `web_fetch` 抓，只会拿到一个空壳。

## 两种姿态：后台搜索 / 协作浏览

同一个对话里，你可能希望它一直安安静静地查资料，也可能希望它一边做一边把页面摊在你眼前。2.0 起这两件事分开管：**每个对话有一个自己的开关**，这是日常用起来最要紧的一件事——它决定了 Agent 默认走哪条通道、面板开不开、以及后台那套站点拦截还生不生效。

| 姿态 | 什么时候用 | 它的行为 |
|---|---|---|
| **后台搜索**（默认，`route`） | 查资料、读文档、核对事实 | 先用 `web_fetch` / `web_search`；只有页面必须跑 JS、要登录、要动手、要截图时才开面板。碰到「裸抓只有空壳」的站点（地图、购物、12306 这类）直接开浏览器，**不浪费那一次 `web_fetch`** |
| **协作浏览**（`watch`） | 要一起看页面、逐步确认、让你随时接手 | 能用浏览器就用，面板开着不反复抢，做完截图把结果摆出来；后台那套站点拦截同时失效，因为此时"先试一次抓取"已经不是浪费而是合理选择 |

切换方式有两种，效果完全一样：

- **会话标题旁那个按钮**（`后台搜索` ⇄ `协作浏览`），点成协作会顺手展开面板；
- **斜杠命令**：`/browse` 进协作，`/browse off` 回后台。

状态按对话记，互不影响；**不落盘**，DSH 重启后回到后台搜索。它不改工具表、不改接管状态机、不改审批策略——只改提示词用哪一段、`web_fetch` 的后台拦截生不生效、面板会不会来抢焦点。

## 三十秒上手

### 1. 确认环境

| 项 | 要求 |
|---|---|
| 宿主 | **仅 DSH Desktop（Electron）**。面板依赖 `<webview>` 与 `globalThis.dshDesktop.browser` 租约，Web 版没有这两样 |
| DSH 版本 | `>=0.2.2-rc.3 <0.5.0`（`0.2.2-rc.5` 与 `0.4.0-rc.1` 实测） |
| 操作系统 | Windows / macOS 桌面端 |
| 网络 | 通道只监听 `127.0.0.1`；页面访问走面板自己的网络栈，带你的登录态 |

### 2. 装包

在对话里让 Agent 安装仓库里的 tgz（装完通常无需重启；若面板行为还是旧的，说明客户端 bundle 被缓存了，完整重启一次 DSH 即可）：

```text
plugin_manager action: install_bundle
                target: dist/dsh-plugin-agent-browser/dsh-plugin-agent-browser-2.4.4.tgz
```

### 3. 开面板，然后说一句话

点右侧栏的 **+**，在引导页里选 **「浏览器（Agent）」**。首次打开会让你自己登录目标站点，登录态留在面板里，同一进程内后续页面与 Agent 直接复用。

接下来不用记工具名，直接说你想让它做什么：

> 打开一个政府招投标平台，按「服务器 + 近一个月」搜一遍，把前几条整理成表格，再截一张整页图。

它会自己走完 `browser_open` → `browser_snapshot` → 按 `ref` 点搜索框、点搜索、翻页 → `browser_screenshot`。你可以在面板里看着它一步步动，卡住了随时接管。

## 它能做什么

| 能力 | 具体是什么 |
|---|---|
| **侧栏里的真浏览器** | Electron `<webview>`，不是截图流、也不是无头浏览器。登录态、Cookie、JS 渲染、跨域 iframe 都是真的，页面就在你眼前 |
| **快照带 `ref`** | `browser_snapshot` 把无障碍树 + 一张截图一起给模型，可交互元素都带 `[ref=eN]`，能算出稳定路径时还带 `[loc="css:…"]`；点击、输入、悬停直接用 ref/loc，不用猜坐标。树被预算截断时返回 `cursor`，下次带 `cursor` 续读下一段 |
| **二十个工具** | 打开 / 快照 / 阅读 / 点选 / 标签页 / 等待 / 点击 / 拖拽 / 滚动 / 悬停 / 缩放 / 截图 / 输入 / 按键 / 上传 / 求值 / 下载 / 时间线 / 文件索引 / 表单批量填写 |
| **看得见的动作** | 每个动作后页面里补画一笔落点痕迹（点击涟漪、悬停光标点、元素高亮、拖拽连线），独立覆盖层、页面收不到事件；`feedback.enabled` 可关闭 |
| **验证墙不硬闯** | 检测到 Cloudflare、reCAPTCHA、滑块这类验证页就停下，把控制权交给你；你过完再交还，Agent 会收到一段「你不在时发生了什么」的摘要 |
| **证据落盘** | 截图默认拼接整页，下载件落盘，两者都带尺寸 / 字节数 / sha256，能直接当报告附件 |
| **失败不毁现场** | 导航失败自动退回上一页，错误里带 `nav_dns` / `nav_cert` / `nav_blocked` 等具体原因；错误页上不会返回空树假成功 |
| **工程化底座** | 动态端口（自动避开 Chromium 阻止端口）+ 每进程令牌、21 个稳定错误码、取消、策略接缝、650 个单测 |

## 什么时候该开面板

先问一句：**我需要的只是这几段文字，还是这个页面本身？**

只要命中下面任意一条，就该开面板；一条都不命中，就别开——浏览器比抓网页慢，也更贵。

| 触发条件 | 具体长什么样 |
|---|---|
| **内容在登录之后** | 订单、账单、后台、邮箱、内部系统、会员价——`web_fetch` 只能拿到登录页 |
| **内容要跑完 JS 才出现** | 单页应用、无限滚动、点「加载更多」、切换标签页才有的表格 |
| **必须动手才走得下去** | 点按钮、填表单、选日期、翻页、hover 出菜单、在 canvas 或地图上缩放拖动 |
| **要把文件带回来** | 附件、报表、导出的表格——下载落到工作区，带字节数与 sha256 |
| **要留下「当时页面长这样」的证据** | 整页拼接截图 + 尺寸 + sha256，能证明报告里那张图就是当时截的那张 |
| **中途必须有人** | 验证码、滑块、要你判断的歧义——它停下，你处理，处理完再续跑 |

反过来，这三种情况**不要**用它：

- 只是读一篇公开文章、一份静态文档 → `web_fetch`，最便宜；
- 只是想找到网址、找到资料在哪 → `web_search`；
- 要做的是你本人的主观决定（选哪个方案、这笔钱要不要付）→ 你来点，别交给 Agent。

上面这六条是**判断标准**；至于「什么时候该把面板亮出来」，那是另一件事，见[设置页](#设置页)。

## 它补的是哪一层

| 你要做的事 | `web_search` | `web_fetch` | DSH 自带浏览器（你手动） | 本插件（Agent 动手） |
|---|:---:|:---:|:---:|:---:|
| 找网址、找资料在哪 | ✅ | | | |
| 读公开的静态文章、文档 | | ✅ 最便宜 | | |
| 打开 JS 渲染 / 登录后才有的页面 | | ✗ | ✅ | ✅ |
| 用你的登录态（Cookie、扫码、账号） | | ✗ | ✅ | ✅ |
| 点按钮、填表、翻页、悬停、缩放 | | ✗ | ✅ 手动 | ✅ 自动 |
| 留下整页证据、把附件下载回来 | | | ✅ 手动 | ✅ 带 sha256 |
| 遇到人机验证 | | | ✅ | 检测到就交给你 |

浏览器本身不缺，缺的是**给 Agent 用的那一层**：可寻址的元素（`ref`）、可回放的错误（21 个稳定错误码）、可交还的控制权（顶部那条接管按钮）。这三样才是这个插件的正文。

判据、计费与边界讨论见 [`docs/design/web-tools-and-agent-browser.md`](docs/design/web-tools-and-agent-browser.md)。

## 人机验证与接管

面板顶部有一条徽章，四种状态：

| 状态 | 含义 |
|---|---|
| `Agent 正在操作（mm:ss）` | Agent 在用 |
| `等待你处理（人机验证）` | 检测到验证页，输入类工具被拦下 |
| `你已接管（mm:ss）` | 你在面板里自己动手 |
| `空闲` | 没人动 |

- **只检测，不绕过**。遇到 Cloudflare / reCAPTCHA / 滑块，页面内画一圈红框提示你，Agent 的调用拿到 `needs_human`，它应当把控制权交给你而不是硬试。
- **不用先点按钮也算接管**。只要你在面板里按下鼠标、敲键盘、粘贴或开始拖拽，插件就知道你动手了，自动切到「你已接管」，Agent 随即停手（下一次调用会拿到明确错误而不是跟你抢）。滚动、悬停、点输入框都不算——那只是你在看。点选元素的 `browser_pick` 那一下也不算。接管不会自动过期，等它做完你点「交还 Agent」。
- **密码永不进入对话**。`browser_type` 对密码框一律拒绝，密码由你在面板里输入。
- **交接有摘要**。交还时截一张图 + 一段文字摘要，Agent 下一次快照就能读到「你不在时页面变成了什么样」。

## 安全与隐私

- 通道**只监听 `127.0.0.1`**，动态端口 + 每进程 43 字符令牌 + Host 校验；令牌只经宿主发现路由下发给面板。
- 本地静态服务**只读、仅当前工作区**、随机端口 + 路径令牌 + 双重路径校验，拒绝目录穿越与符号链接。
- **密码框内容永不进入模型上下文**；`browser_eval` 可整体关闭（`evalEnabled: false`）。
- 下载默认拦截 24 类可执行扩展名，单文件 50 MiB 上限，重名不覆盖。
- `sessions.allowlist` 可以限定只有哪些会话能驱动浏览器（子代理默认拿不到）。
- 截图与下载只落在工作区的 `screenshots/`、`downloads/`。

## 二十个工具

最常用的六个：

| 工具 | 作用 |
|---|---|
| `browser_open` | 打开 http(s) 地址；或传 `path` 打开工作区里的 HTML（自动起只读本地服务）；`newTab:true` 在面板里另开一个标签 |
| `browser_snapshot` | 读无障碍树（带 `[ref=eN]` / `[loc="css:…"]`）+ 一张截图；被预算截断时返回 `cursor`；页面自己的 console 错误与失败的 fetch/XHR 附在末尾 |
| `browser_click` | 点某个 `ref`；ref 过期时用快照里的 `loc`，或直接传 CSS `selector`（失败分型报告 `not_found` / `multiple` / `occluded` / `disabled`） |
| `browser_screenshot` | 存 PNG 到工作区 `screenshots/`，返回路径、尺寸、sha256；默认长页拼接成整页图 |
| `browser_pick` | 请人直接在页面上指路：点一个元素或拉框取一组，都变成结构化引用；图标按钮、重复行、canvas 控件这类快照读不出的目标最适合先 pick |
| `browser_download` | 把附件下到工作区 `downloads/`，返回路径、字节数、sha256；可批量，需要登录态时用 `withPageSession: true` |

<details>
<summary><b>展开全部二十个工具</b></summary>


| 工具 | 作用 |
|---|---|
| `browser_open` | 打开 http(s) 地址；或传 `path` 打开工作区里的 HTML（自动起只读本地服务）；`newTab:true` 时在面板里另开一个标签，当前页留在后面不丢 |
| `browser_pick` | 请人直接在页面上指路：`mode:"element"`（默认）点一个元素，`mode:"box"` 拉一个框拿走框里每个元素，都变成结构化引用（`loc` + 可读名 + `rect` + 落点坐标）；点选期间页面**收不到**按下、拖动和松手；`timeoutMs` 默认 60000（夹 3000–120000）、`limit` 默认 20（夹 1–100），超时或 Esc 是正常回执不是错误 |
| `browser_tabs` | 列出、切换、关闭面板里的标签页（`action: "list"` / `"switch"` / `"close"`，`tab` 传标签 id）；切换保留每个标签的页面状态 |
| `browser_snapshot` | 读当前页面的无障碍树（带 `[ref=eN]`；能算出稳定路径时紧跟 `[loc="css:…"]`）+ 一张截图；`includeImage:false` 可省掉截图；被字符预算截断时返回 `cursor`，带 `cursor` 再调用可续读下一段（页面变了返回 `stale_cursor`） |
| `browser_read` | 读页面**渲染出来的文字或表格**，不靠无障碍树：`mode: "text"` 返回可见文字并截断到 `maxChars`，`mode: "table"` 返回每张表的 caption、表头与行；纯读、零审批 |
| `browser_wait` | 等某个 CSS 选择器或页面文字出现（`gone:true` 等它消失），超时返回 `timedOut`；纯读、无需确认 |
| `browser_click` | 点某个 `ref`；ref 过期时改用快照里的 `loc="css:…"`（跨快照有效），或直接传 CSS `selector` |
| `browser_drag` | 拖拽：`from` 按住、`to` 松开，`steps` 2–30 默认 8；适合滑块、可排序列表、看板、canvas 手柄；原生 HTML5 drag-and-drop 不覆盖 |
| `browser_fill` | 表单批量填写：一次传 1–50 个字段，可带 `submit: true` 或 `submit: { loc }`；所有地址在第一次击键前校验完，坏地址 / 密码框 / 非可编辑控件整批失败且一个字段都不写 |
| `browser_scroll` | 滚动页面/容器（`dy` / `to` / `container`），或把某个元素滚进视口，返回位置、`atBottom`、元素 `rect` 与 `visible` / `fullyVisible` |
| `browser_hover` | 把指针移到元素上但不按，返回落点与 `grew`；叠卡、悬浮菜单要先 hover 再点 |
| `browser_zoom` | 缩放页面 25%–300%；缩小会给页面更宽的排版视口，桌面站才塞得进窄侧栏 |
| `browser_screenshot` | 存 PNG 到工作区 `screenshots/`，返回路径、尺寸、sha256；默认长页拼接成整页图 |
| `browser_type` | 往输入框写文字（`ref` 或 `loc` 定位），`submit:true` 顺带回车；**密码框一律拒绝** |
| `browser_press` | 按一个键或组合键；`Alt+Left` / `Alt+Right` / `F5` 会走面板的导航动作 |
| `browser_upload` | 把工作区里的文件放进页面的 `<input type=file>`；单文件 2 MiB、单 input 合计 4 MiB、批量合计 8 MiB，路径不许出工作区 |
| `browser_eval` | 在页面里求值（不够用时才用，永远不要用它绕过登录或验证）；可整体关闭 |
| `browser_download` | 把附件下到 `downloads/`，返回路径、字节数、sha256；默认在宿主侧 fetch（不带页面 Cookie），需要登录态时加 `withPageSession: true`。可执行类扩展名会被拒 |
| `browser_timeline` | 回读这台宿主上最近执行过的动作：工具、成败、错误码、参数摘要、文件路径；纯读、零审批，面板关着也能查 |
| `browser_files` | 列出工作区里这台宿主写下的文件，可按 `kind` / 路径子串 / `since` 过滤；纯读、零审批，DSH 重启后仍可查 |

</details>

> `browser_snapshot` 默认每次附图。截图对视觉 token 不便宜，这是刻意的取舍：Agent 看不到页面就只能猜。需要省 token 时传 `includeImage:false`。

## 它是怎么工作的

```text
Agent（对话）
   │  browser_* 工具调用
   ▼
host 半 · 注册工具 / 策略 / 下载 / 静态服务
   │  长轮询：127.0.0.1 动态端口 + 每进程令牌
   ▼
client 半 · 侧栏 tab / 四态徽章 / 三张工具卡片 / <webview>
   │  executeJavaScript
   ▼
页面注入层 · snapshot / actions / detect / guards
```

- **为什么要三层**：工具跑在宿主侧，才有文件与网络权限；`<webview>` 只能活在渲染器里；页面内的遍历与命中必须进页面执行。三层之间只有一条本机回环通道。
- **为什么不用 CDP / Playwright**：桌面端已经把浏览器租约给了渲染器，再拉一个外部 Chrome 就不是"侧栏里那一个"。取舍见 [`docs/decisions/005`](docs/decisions/005-loopback-bridge-over-cdp.md)。
- **为什么长轮询**：面板侧只能发起请求，宿主拿不到渲染器的主动推送。长轮询 + 队列是这个约束下最省事的一条路。

## 设置页

装好之后，**「设置」左侧会多一页「浏览器面板」**（插件启用时出现，禁用即消失）。不用去翻 `cordis.patch.yml`，参数都在这里改。

![设置 → 浏览器面板：顶部是桥的状态行，下面按行为、后台联网规则、写动作确认、页面弹窗、预算、下载、搜索兜底、会话白名单、可见反馈、多标签与取消、本地文件服务十一组排列](docs/assets/settings-page.png)

顶部那行现况（桥 `http://127.0.0.1:6549` · 工具 20 个 · 面板 client 1 个）就是排查入口：数字不对，先看插件有没有加载，再看是不是有别的后端在抢面板。

| 分组 | 能改什么 | 保存后 |
|---|---|---|
| 行为 | 面板自动打开（`activation`）/ 系统提示词路由段（`routing`）/ 导航后缩到面板宽度 / 占用 browserUse 槽 / 允许 `browser_eval` | 立即生效，下一次工具调用就按新值走 |
| 后台联网规则 | `trigger.mode`（硬规则 / 只写提示词 / 关）+ 必须开浏览器的站点清单（多行编辑，可一键填入内置 17 条） | `mode` 立即生效；改清单才重载 |
| 写动作确认 | `approvals.mode`、等待时长、额外敏感站点 | `mode` 立即生效；其余重载 |
| 页面弹窗 | `dialogs.mode`（拦截并记录 / 原生） | 插件重载约 1–2 秒，面板自动重连 |
| 预算 | 导航超时、快照默认字符上限、`eval` 上限 | 同上 |
| 下载 | 下载目录、单文件上限、额外禁用的扩展名、是否允许借用页面登录态 | 同上 |
| 搜索兜底 | 导航失败时是否附同站候选、候选条数 | 同上 |
| 会话白名单 | 只允许哪些会话驱动浏览器（留空 = 全部，子代理默认拿不到） | 同上 |
| 可见反馈 | 动作落点痕迹开关与停留时长 | 同上 |
| 多标签与取消 | 读动作并行、取消是否让页面停下作业 | 同上 |
| 本地文件服务 | 工作区页面的单文件上限 | 同上 |

<details>
<summary><b>「面板自动打开」到底管什么</b></summary>


它只管**浏览器面板本身**：`browser_open` / `snapshot` / `click` / `type` / `scroll` / `hover` / `zoom` / `screenshot` / `press` / `eval` 这十个工具被调用时，要不要把右侧栏展开、把面板带到前台。它**不影响** `web_search` / `web_fetch`——那两个是 DSH 内置的联网工具，跑在宿主里，永远不碰面板。

| 选项 | 实际行为 |
|---|---|
| **自动（需要时）** `auto` | 只有当这个会话还没有活着的面板时，才打开并展开右侧栏；之后不再动布局。你手动收起侧栏后，它会保持收起 |
| **每次调用都打开** `always` | 每条浏览器命令都把面板带到前台（即使你已经切到别的视图）；适合"想盯着它操作"的场景，代价是每次操作都会抢一次焦点 |
| **从不自动打开** `manual` | 从不打开。当前没有面板时，命令立即失败并返回 `panel_not_open`，提示你自己开页签或改成 `auto` |

两个例外要知道：

- 普通 `browser_download` 不受这三档影响——它在宿主侧用 `fetch` 跑，既不开面板也不需要面板；`withPageSession: true` 例外，它要借面板页面的登录态，因此需要一个活着的面板。
- `auto` / `always` 只能打开面板页签并展开右栏，**不能把你切换到别的会话**。如果那条命令所属的会话不在屏幕上，面板拿不到页面，5 秒后仍会返回"panel is not on screen"，此时切回那个会话再重试即可。
- 这个对话处于**协作浏览**（`watch`）时，`always` 会自动降为 `auto` 的行为——第一次要开时开一次，之后不再每条命令抢焦；`manual` 仍然是 `manual`。这三档是全局偏好，形态是每个对话自己的，两者叠加时形态优先。

</details>

保存只提交你改动过的字段；写配置走的是 DSH 自己的 config editor，所以**本插件永远不会去改你的 `cordis.patch.yml`**。需要重载的那几组，页面会等插件重新连上、读回新值之后再提示成功。

> 如果页面提示「这个 profile 不能保存插件配置」，说明宿主没给它 config editor（常见于只读 profile）——此时表单只读，配置只能按下一节写 YAML。

<details>
<summary><b>配置：手写 YAML 与「哪些字段能热改」</b></summary>


日常改配置优先用设置页。只有在没有界面、或要把配置写进版本库时，才需要手写 YAML。

在 `cordis.patch.yml` 里给插件写 `config` 时，**这一行是整行替换，不是深合并**：只写一个字段，其余字段会全部回到默认值。正确写法是把整份配置抄全、只改你要改的那几行。完整模板与全部字段的说明见[用户手册](dist/dsh-plugin-agent-browser/README.md#配置)。

最常改的几个旋钮：

| 字段 | 默认 | 说明 |
|---|---|---|
| `activation` | `auto` | `auto` 只有需要页面的动作才展开面板；`always` 每次都亮；`manual` 要你自己先开 |
| `evalEnabled` | `true` | 是否允许 `browser_eval` 在页面里跑任意 JS；不可信页面建议关 |
| `trigger.mode` | `hard` | 后台联网规则：`hard` 让清单内站点的 `web_fetch` 直接失败并改用 `browser_open`；`hint` 只写提示词；`off` 回到 1.5.x。清单见 `trigger.sites`（空 = 内置 17 条） |
| `approvals.mode` | `first-touch` | 写动作（输入、提交、下载、脚本）在同站点第一次出现时问一次；`off` 回到 1.4.x 的直接执行 |
| `approvals.timeoutMs` | `30000` | 确认条等待时长，超时按「拒绝」处理，不执行 |
| `approvals.sensitiveSites` | `[]` | 这些站点每次都问，即使选过「本会话允许本站」 |
| `dialogs.mode` | `record` | 页面 `alert/confirm/prompt` 默认被拦截并记录（`confirm` 答否、`prompt` 答取消），页面不冻结；`off` 恢复原生弹窗（会冻结到人点掉） |
| `feedback.enabled` | `true` | 每个动作后在页面上画一笔落点痕迹，纯展示层、页面收不到事件 |
| `searchFallback.enabled` | `false` | 导航失败时附上同站候选（按次计费，默认关，绝不自动打开） |
| `tabs.parallel` | `true` | 不同标签的读动作可以同时跑（写仍串行）；关掉后整会话回到串行 |
| `cancel.pageWork` | `true` | 调用被取消时，除了丢弃结果，还让页面停下正在跑的作业 |

`trigger.mode`、`approvals.mode`、`searchFallback.enabled` 是**按字段即时生效**的——它们所在的那一组可以一半即时、一半重载，保存回执里的 `restart` / `restarting` 会写清楚这次到底动了哪些。

</details>

<details>
<summary><b>写动作确认与三态回执</b></summary>


读动作从不打扰：`open`、`snapshot`、`scroll`、`hover`、`screenshot`、普通链接近导航都直接执行。六类写动作会在一处**站点 × 会话**粒度上问一次：输入文字（type）、会提交表单的点击/Enter（submit）、下载（download）、页面脚本（eval）、上传文件（upload）、拖拽（drag）。确认条长在面板顶部，三个按钮「允许一次 / 本会话允许本站 / 拒绝」，Enter 等于拒绝；面板不可见时立即失败而不是干等 30 秒；你点「我来接管」的那一瞬，待确认的写动作自动作废。

页面里的 JS 弹窗（`alert` / `confirm` / `prompt`）默认由注入守卫拦截并记录，不会冻结页面、也不会擅自点「确定」；内容会出现在随后那次操作的结果里（`blocked dialogs`），可用 `dialogs.mode` 切回原生行为（[`docs/tickets/041`](docs/tickets/041-js-dialogs.md)）。

写动作的结果带三态 `effect`：成功是 `committed`；在命令离开宿主前失败（参数、审批、策略、人工相位）是 `none`，重试是安全的；面板已经把命令拉走却丢了回执（超时、取消、被接管、插件停止）是 `unknown`，此时工具报 `action_unknown`（不可重试），hint 会要求先 `browser_snapshot` 核对页面再决定——**不要重发同一动作**。这条规则对 `submit` / `download` / `eval` 尤其重要（[`docs/spec/004`](docs/spec/004-capability-admission-spec.md) §4 B4、[`docs/tickets/042`](docs/tickets/042-action-effect-tri-state.md)）。

</details>

<details>
<summary><b>已知限制（19 条）</b></summary>


- **阅读的边界**：`browser_read` 只读 `innerText`/`<table>`，不读几何、样式与 HTML 源码；只认真表格；跨域 iframe 文本不可读；截断时会给 `truncated` 与 `totalChars`。
- **仅桌面端**。Web 版 profile 没有 `<webview>` 与浏览器租约，启用后面板不出现、工具返回明确的 `unavailable` / `panel_not_open`，不会静默超时。
- **一个 profile 只能启用一个浏览器后端**。两套插件都注册 `browser_*` 工具，宿主会拒绝第二次注册；启用前先停掉另一个。
- **DSH 窗口在后台或最小化时不绘制**，也不接收合成输入：点击会"没反应"、截图会超时。把窗口切到前台即可，这不是插件 bug。
- **跨域 iframe 只能给占位**，里面的元素必须用坐标点；canvas 同理。
- **验证墙可能漏报**。检测器按 URL / 标题 / DOM / 文案判断；已补上「正在进行安全验证 / 验证您是人类」这类文案、`challenge-platform` iframe 与打开后 2 秒内的二次复检，并在 `nopecha.com/demo/cloudflare` 真站回归通过（[`docs/tickets/033`](docs/tickets/033-challenge-detection-gap.md)）；其他厂商的墙尚未取样，上线仍按「检测可能不触发，请人工接管」使用。
- **写动作确认按站点判断，不按登录态**：面板读不到 HttpOnly Cookie，所以无法区分「登录后的页面」；只好用「站点首次写动作」这个可观测信号代替（[`docs/spec/003`](docs/spec/003-first-touch-approval-spec.md)）。
- **只覆盖六类写动作**：输入、会提交表单的点击/Enter、下载、脚本、上传、拖拽。非表单按钮的副作用（比如「删除」按钮发 `fetch`）按读处理，不会被拦。
- **`browser_download` 默认走宿主侧 `fetch`，不带页面 Cookie**：需要登录态才能下载的链接会拿到登录页而不是文件。可开启 `downloads.pageSession` 并传 `withPageSession: true`，让面板页面带着自己的 Cookie 去读（只对同源或站点放行 CORS 的文件有效，CSP 也可能拦）。
- **批量上传/下载是「逐项执行、一次确认」**：整批在动手前校验，开跑后个别失败会如实列在结果里，已完成的项不会被回滚。
- **`target=_blank` 的附件是黑洞**：点了既不导航也不落盘，附件一律用 `browser_download({ url })`。
- **动作时间线活在当前宿主进程**：最多 200 条，DSH 退出/插件重载即清空、不落盘；只记工具调用（不记页面内部事件或其他插件）。
- **文件索引只看两个产出目录**：`browser_files` 只列 `<workspace>/screenshots/` 与下载目录（不递归、不读内容、不删除不移动）。
- **取消传播到页面为止，不撤销已发生的动作**：取消会立即失败、撤掉还在等你的确认条、跳过排队未执行的命令，并按 `cancel.pageWork` 通知页面中止正在跑的长作业；已经落到页面上的动作不会被撤销，写动作若已被面板拉走，取消后返回 `action_unknown`。页面里的任意 JS（`browser_eval`）无法被中断，只能丢弃结果。
- **多标签里写仍串行**：页面工具都接受 `tab`（`browser_tabs list` 的 id），命令落到该标签、活动标签不变；`browser_snapshot` / `browser_read` 可并发；后台标签截图可能因不可见而空白/延迟；`tabs.parallel:false` 可退回串行。
- **整页拼接有上限**：默认 10000 CSS 像素、最多 16000 设备像素行，超了会停下并在结果里标 `truncated`。
- **JS 弹窗只覆盖页面脚本期**：守卫在 `dom-ready` 后注入，内联脚本在解析期弹的窗、以及 `beforeunload` 的「页面留人」仍未处理；普通 `alert/confirm/prompt` 已拦截并记录。
- **联网形态只活在当前宿主进程**：`route` / `watch` 存在宿主内存里，按对话记、不落盘，DSH 重启或插件重载后全部回到 `route`（[`docs/decisions/012`](docs/decisions/012-browse-mode-switch.md)）。
- **「人一碰就让位」只对注入了 `guards.js` 的页面有效**：`about:blank`、`chrome-error://` 这类内部页与跨域 iframe 内部拿不到事件；`keydown` 只上报"有人在打字"这个事实，不上报键值。

另外，`web_fetch` 的站点拦截只看 host/path：重定向到别的站点后不再复判，被拦站点 2 次之后会放行一次（让你有机会自己判断），所以它**不是一道安全边界**，只是省一次注定失败的抓取（[`docs/design/browser-trigger-rules.md`](docs/design/browser-trigger-rules.md)）。

更多已知问题与处置见[用户手册 · 故障排查](dist/dsh-plugin-agent-browser/README.md#故障排查)。

</details>

## 文档地图

| 文档 | 内容 |
|---|---|
| [用户手册](dist/dsh-plugin-agent-browser/README.md) | 安装 / 升级 / 卸载、全部配置字段、20 个工具、故障排查 |
| [与内置联网工具的分工](docs/design/web-tools-and-agent-browser.md) | 三层能力对比、`search → fetch → open` 判据、计费风险 |
| [后台模式触发规则](docs/design/browser-trigger-rules.md) | 17 个「必须开浏览器」站点清单、失败升级的三种情形、为什么按站点不按页面 |
| [为什么不复用官方浏览器工具](docs/design/browser-use-contract.md) | 48 行互斥锁、MCP provider、三条路线对比 |
| [技术规格](docs/spec/001-agent-browser-plugin-spec.md) | 工具契约、状态机、快照格式、安全边界 |
| [官方对齐规格](docs/spec/002-official-alignment-spec.md) | B1–B11 / M1–M5 / U1–U7 与版本线 |
| [决策记录](docs/decisions/README.md) | 13 篇：通道选型、为什么不用 CDP、动态端口与令牌、首次写动作确认、后台触发硬规则、联网形态开关、花费三口径…… |
| [取证与验收](docs/cases) | 41 篇：探针结果、快照引擎、接管、打包、spec 审计、五套案例集 |
| [ticket 列表](docs/tickets) | 76 张，含失败模式与验收证据（索引见 [`docs/README.md`](docs/README.md)） |
| [发布说明](docs/release/release-notes-2.4.4.md) | 各版本产物、行为变化、未验证项、回滚 |
| [工作区日志](PROGRESS.md) | 开发期进度、踩坑、下一步 |

## 仓库结构

```
plugin/         插件源码 —— 20 个工具、快照引擎、桥、守卫、注入脚本，以及 58 个测试文件
dist/           打包产物 —— 可安装的 tgz、装机版 README、cordis.patch.yml
demo/           本地测试夹具 —— V2/V3/V4 直接跑的那几个文件
tools/          工程工具 —— pack（打包）、check-docs（文档一致性）、audit（全项目审计）、testsite（本地测试站）、case-run（案例探针）、probe（取证脚本）
docs/           全部文档 —— design / spec / decisions / cases / research / tickets / release / assets
screenshots/    运行截图 —— 案例证据与复跑留档
```

## 开发

仓库是纯 JS，**没有构建步骤**；插件源码在 `plugin/`，发布产物在 `dist/`。

```bash
# 单测（650 例 / 58 个文件）
node --test --test-timeout=60000 plugin/test/*.test.mjs

# 打包 tgz
node tools/pack.mjs

# 文档 ↔ 代码一致性（配置字段 / 工具名 / 示例 YAML / 决策索引 / B11 引用）
node tools/check-docs.mjs

# 全项目可靠性审计（版本/产物 sha/代码-产物一致/文档索引/坏链接/数量/门禁/卫生）
node tools/audit.mjs
```

`docs/assets/hero.svg` 是手写的示意图；`docs/assets/` 里另有几张真实运行截图，`python tools/make-readme-assets.py` 可以从截图重新生成（Pillow，可选）。

开发循环是「改 `plugin/` → `node tools/pack.mjs` → `plugin_manager install_bundle <tgz>`」，约 10 秒。改 `client.js` 要 bump `CLIENT_REV` 才会重新执行 client 半。更多约定（哪些字段能热改、重装后第一条命令为什么超时、link 安装的坑）写在 [`PROGRESS.md`](PROGRESS.md) 末尾。

## 反馈

若发现有问题或有修改建议，可以直接开 [issue](https://github.com/linhuanwen/dsh-plugin-agent-browser/issues) 描述问题或建议。

## 友链

本项目已链接认可 [LINUX DO](https://linux.do) 社区。

## License

[MIT](LICENSE) © 2026 linhuanwen
