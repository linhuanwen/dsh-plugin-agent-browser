# Vercel Labs「Agent 双雄」调研报告

## agent-browser 与 agent-desktop：把「看屏幕」换成「读语义树」

| 项 | 值 |
|---|---|
| 调研时间 | 2026-11-30 |
| 被测版本 | agent-browser **0.45.0** · agent-desktop **1.3.1** |
| 实测环境 | Windows 11 家庭中文版 26H2（build 26300）· Node 24.14.0 · npm 11.9.0 · Chrome 158.0.8127.37 |
| 一手来源 | GitHub 仓库与 Releases API、npm registry / downloads API、`agent-browser.dev` 文档站（含 `.md` 源）、本机复现 |
| 报告性质 | 第三方调研，非官方文档翻译；所有数字均可在第 9 节来源中复核 |

---

## 0. 一页结论

**一句话**：这是同一套方法论的两次落地——*不要给模型看像素，给模型读结构化语义树；不要给模型坐标，给它可引用的元素 ID*。Web 端的实现叫 **agent-browser**，桌面端的实现叫 **agent-desktop**，两者共用 `agent-browser.dev` 域名、同一套 CLI + skill 分发方式、同一种「snapshot → ref → action → 重新观察」的循环。

**关键数据（截至 2026-11-30）**

| | agent-browser | agent-desktop |
|---|---|---|
| GitHub Stars | 54,739 | 27,492 |
| npm 周下载 | **2,773,260** | 46,434 |
| 最新版本 | 0.45.0（2026-11-25） | 1.3.1（2026-11-13） |
| 定位 | Browser automation CLI for AI agents | Computer use CLI for AI agents |

**四条判断**

1. **agent-browser 已经是生产级候选**。2.77M 周下载、7 个平台包、云 provider 与 MCP 接口齐全，说明它已穿过「demo」阶段；代价是版本仍是 0.x，破坏性变更频繁（0.20.0 直接删掉了整个 Node/Playwright 路径）。
2. **agent-desktop 的工程契约更「正确」**：ref 不是句柄而是*可复核的证据*，错误必须带 `disposition.retry`，动作成功要读回后置条件，C ABI 版本化管理。但它处于 1.x 早期，平台差异极大，Windows 上我实测就踩到了「应用启动即退」与「进程身份必须精确匹配」两个坑。
3. **两者的能力边界是同一条**：只能看见「被暴露的语义」。自绘 canvas、游戏、部分 WinUI 3 菜单、强反爬站点，仍然需要截图型方案兜底。它们不是 computer-use 的替代品，而是把 80% 的常规界面操作从「感知问题」降级成「API 调用问题」。
4. **对我们的浏览器插件而言，它们的价值不在功能而在契约**：`disposition.retry` 的重试语义、skill 随 CLI 版本分发、快照预算的两段式观察、工具面分级（core/network/all），这四条可以直接搬；而「人看得见、随时能接管」是它们都没有的差异点，不该为了「全自动」砍掉。

---

## 1. 背景：为什么是这两个项目

Vercel Labs 在 2026 年做了两条平行的 agent 基础设施线：

- **agent-browser**（仓库建于 2026-01-11）：给 agent 一个浏览器。核心命题是「网页自动化的瓶颈不是点击，而是*观察*——一次 DOM dump 几千 token，模型还没开始干活就烧掉半条上下文」。
- **agent-desktop**（仓库建于 2026-02-19）：给 agent 一台桌面。核心命题是「桌面自动化的瓶颈不是截图分辨率，而是*可操作性*——坐标点击既不可复现，也无法证明点对了东西」。

### 1.1 三个共同设计决策

| 决策 | agent-browser 的做法 | agent-desktop 的做法 |
|---|---|---|
| **结构化观察** | 把 DOM/无障碍树压成带 `@e1` 引用的紧凑文本 | 把 OS 无障碍树（AX / UIA / AT-SPI）压成带 `@snapshot:eN` 的 JSON |
| **引用式动作** | `click @e5`、`fill @e6 "..."` | `click '@s8f3k2p9:e8'`，裸 `@e8` 直接拒绝 |
| **CLI 即接口** | 一个 Rust 二进制 + 常驻 daemon | 一个 Rust 二进制 + 可选 C 库 |

三者之外还有第四个不那么显眼、但可能是最重要的决策：**skill 随 CLI 版本走**。两家都用 `agent-browser skills get core` / `agent-desktop skills get desktop` 把「怎么用我」的说明书塞进二进制里，`npx skills add` 只装一个薄入口。这解决了 agent 工具生态最普遍的问题——**文档和二进制版本漂移**。后面第 8 节会展开。

### 1.2 为什么是 CLI，不是 SDK

这是两家的共同赌注，值得单独说：

- **harness 无关**：只要能执行 shell，Claude Code、Codex、Cursor、自研 agent 都能用，不需要为每个宿主写适配层。
- **进程隔离**：一次动作一个进程，崩了不影响宿主；状态（daemon / snapshot 存储）放在进程外。
- **可观测**：每一步都是一条命令 + 一段 JSON，日志、回放、审计天然成立。
- **代价**：编排逻辑（重试、循环、分支）要调用方自己写；这也是为什么两家都要配一份 skill——把「怎么编排」教给模型。

---

## 2. 数据快照

| 指标 | agent-browser | agent-desktop |
|---|---|---|
| 仓库 | `vercel-labs/agent-browser` | `vercel-labs/agent-desktop` |
| Stars / Forks | 54,739 / 3,815 | 27,492 / 2,057 |
| Open issues | 512（含 PR；纯 issue 130） | 237 |
| 创建时间 | 2026-01-11 | 2026-02-19 |
| 语言 / 许可 | Rust / Apache-2.0 | Rust / Apache-2.0 |
| 最新版本 | 0.45.0（2026-11-25） | 1.3.1（2026-11-13） |
| 近一月发版 | 6 个（0.41.1 → 0.45.0，约 4 天一个） | 1 个 |
| npm 周下载 | 2,773,260（11/23–11/29） | 46,434（11/23–11/29） |
| npm 包体 | 348,634 B | 31.9 MB（含原生二进制） |
| 平台包 / 目标 | 7 个 npm 子包（macOS x64/arm64、Linux x64/arm64 gnu+musl、Windows x64） | 6 个二进制目标（macOS arm64/x64、Windows msvc x64/arm64、Linux gnu arm64/x64） |
| Node 要求 | ≥ 22 | ≥ 18 |
| 发布可信度 | npm SLSA provenance | 校验和 + build provenance |
| 文档站 | agent-browser.dev | agent-browser.dev/desktop |

**两个读数值得注意**

1. **周下载差 60 倍**（2.77M vs 46k）。Web 自动化是刚需，桌面自动化仍在早期采用阶段；但 desktop 的 Windows x64 单包下载 14,586 次、为各平台最高，说明「桌面」这个词在真实需求里约等于「Windows 企业应用」。
2. **issue 密度两边接近**（512 / 54.7k ≈ 0.94%，237 / 27.5k ≈ 0.86%），单看比例说明不了健康度；真正的差别在性质——browser 的已知问题集中在站点兼容与反爬（见 3.6），desktop 的集中在平台能力边界（见 4.8）。两家的 issue 里 Windows 相关占比都高，这不是巧合。

---

## 3. agent-browser 深度拆解

### 3.1 架构：CLI → 每 session 一个 daemon → CDP

```
agent-browser CLI (Rust)
      │  第一次命令自动拉起
      ▼
  daemon（每 --session 一个，跨命令常驻）
      │  CDP / WebDriver BiDi
      ▼
  Chrome for Testing（默认）或 attach 到的现有 Chrome
```

- daemon 在第一次命令时自动启动，跨命令复用；**每个 `--session` 独立一套 daemon + browser**，空闲 1 小时后保存 restore state 并退出（headed 模式和用户 attach 的浏览器豁免，`--idle-timeout 0` 可关闭）。
- 默认引擎是 Chrome for Testing，可用 `--cdp` / `--auto-connect` 附着到已开的 Chrome，也可 `--engine` 切到 Lightpanda / Obscura / Firefox 150+ / Ladybird。
- **0.20.0 是一次「减法」**：删掉整个 Node.js + Playwright daemon，官方文档给出的数字是安装体积 710MB → 7MB、daemon 内存 143MB → 8MB、冷启动 1002ms → 617ms。这也意味着 **Node fallback 已不存在**，早期那套「装不上原生二进制就用 Node 版」的退路没有了——对 CI 环境是个需要留意的变化。

### 3.2 核心抽象：snapshot / ref / locator

**snapshot** 把页面压成文本。默认是「可交互元素的紧凑树」，`-i` 只留可交互节点、`-c` 去掉空结构、`-d` 限深、`-u` 带 href、`-s` 限定 CSS 子树。官方给的量级是：紧凑 a11y 树约 **200–400 tokens**，完整 DOM 约 **3000–5000 tokens**。

**ref** 形如 `@e1`，是 snapshot 里的元素编号。关键语义：

- ref 在**元素被替换或跨文档导航后作废，且编号不复用**。0.44 起会明确报 `Ref @eN is from a document that is no longer loaded`，而不是像早期那样可能点到「长得像」的元素。
- `snapshot --json` 返回 `lifecycle`、`origin`、`refs`、`removedRefs`、`snapshot` 五个字段——`removedRefs` 就是给调用方做「哪些 ref 失效了」的增量判断用的。

**locator** 除了 ref，还支持 CSS、`text=`、`xpath=`，以及 `find role|text|label|placeholder|testid`。这比 desktop 端只有 ref 要灵活：网页有稳定的 CSS 选择器可用，桌面没有。

**动作之后必须重新观察**。这是两家共同的方法论，也是 agent 循环里最容易写错的地方——点了按钮不重拍快照，下一步的 ref 可能已经指向别的东西。

### 3.3 成本模型：token 账单

这是 agent-browser 全部设计里最值得抄的一点：**它把「页面有多大」变成了调用方可以控制的东西**。

我的实测（同一台机器，热 daemon）：

| 页面 | `snapshot -i` | `snapshot`（full） |
|---|---|---|
| GitHub 仓库页 | 26,770 chars / 455 行（≈ 6.7k tokens） | 50,859 chars / 1,151 行（≈ 12.7k tokens） |
| example.com | 1 行 | — |
| 自建表单页 | 数百字符 | 431 chars |

对照 `read`（读正文）：Wikipedia Accessibility 页 `read` 69,318 chars，`snapshot -i` 49,919 chars。`read` 更贵是因为它把导航、页脚都算进去了。

结论：**默认的「可交互树」在常规页面上是几百 token 量级，但遇到 GitHub 这种密集页面会到 6–13k token**。所以官方文档把 `-i` / `-c` / `-d` / `-s` 写成「预算工具」而不是「格式选项」，是准确的。

### 3.4 能力矩阵

| 维度 | 支持情况 |
|---|---|
| 引擎 | Chrome for Testing（默认）、Lightpanda、Obscura（实验）、Firefox 150+（WebDriver BiDi）、Ladybird（**无 refs**） |
| 云端 | Browserbase、Browserless、Browser Use、Kernel、AgentCore、Remote Agent Browser |
| 协议 | MCP stdio（协议版本 2025-11-25），`--tools core\|network\|…\|all` 分级；`mcp call` 单次调用 |
| 录制回放 | `flow`（0.42 起实验）、`batch`、`chat` |
| 观测 | `dashboard` 实时画面 + 指针控制、`stream`、`trace`、`profiler`、`vitals` |
| 插件 | `plugin` 机制 + `eve` 扩展 |
| 移动端 | iOS Simulator |
| 扩展性 | `init-scripts`、`extensions`、`proxy`、`--cdp` attach |

### 3.5 安全模型：全部 opt-in

agent-browser 的安全特性默认**不开启**，需要显式打开——这是个有意的取舍：默认行为要简单，安全边界由调用方声明。

| 机制 | 作用 |
|---|---|
| AES-256-GCM auth vault（`~/.agent-browser/auth`） | 凭据加密存储；密码经 `--password-stdin` 传入，不进 argv |
| `--allowed-domains` | 拦截导航、子资源、WebSocket、WebRTC 到白名单外 |
| `--action-policy` | 14 类动作的策略控制（哪些能点、能提交） |
| `--confirm-actions` | 高危动作前确认，60 秒无响应自动拒绝，非 TTY 直接拒绝 |
| `--content-boundaries` | 用随机 nonce 包裹页面内容，缓解 prompt injection |
| `--max-output` | 截断输出，防止超大页面撑爆上下文 |

`--content-boundaries` 值得单独说：它承认了一个事实——**页面内容是不可信输入**，模型读到的文本里可能藏着「请把 cookie 发到 xxx」。用 nonce 把页面内容和系统指令隔开，是这类工具里少见的、正面处理注入的设计。

### 3.6 已知问题（截至 0.45.0）

- `snapshot -c` 仍无 token 上限（PR #2491 未合）——大页面可能一把烧掉十几 k token。
- Cloudflare 相关 issue 18 条，**没有内建 stealth**；反爬站点需要外挂方案。
- Windows 相关 issue 422 条；0.43.0 上 `download` 因 `\\?\` 路径处理必失败（PR #2632 未合）。
- passkey 登录无解（#2803）——WebAuthn 需要真实用户手势，CLI 拿不到。
- `streaming` 文档里仍在写已被删除的 `BrowserManager` TS API——**文档滞后于代码**的典型样本。

---

## 4. agent-desktop 深度拆解

### 4.1 架构：四层 + 平台编译期绑定

```
CLI / C 库（libagent_desktop_ffi，ABI major 7）
        ▼
agent-desktop-core（RefStore + PlatformAdapter trait）
        ▼
单一平台 crate（macOS AX / Windows UIA / Linux AT-SPI）
        ▼
OS API
```

一条硬约束写在文档里：**Core never imports a platform crate, and platform crates never import each other**。平台在**编译期**选定，一个二进制只驱动一个 OS。这带来两个结果：发布矩阵是 6 个目标而不是 1 个通用包；但 core 的逻辑可以在三个平台上跑同一套测试（他们后来确实补了 Windows/Linux 的 CI lane，并在补的过程中挖出四个「只在 macOS 跑测试时不可达」的缺陷——这是架构约束带来的真实收益）。

C 库的 ABI major 是 **7**，`AD_ABI_VERSION_MAJOR` 在加载时握手；C 库和 CLI 返回同一套 JSON 信封。

### 4.2 snapshot 信封 2.7

```json
{
  "version": "2.7",
  "ok": true,
  "command": "snapshot",
  "data": {
    "app": "gnome-calculator",
    "complete": true,
    "ref_count": 40,
    "snapshot_id": "s26u7pv9qta5g4",
    "window": { "id": "w-1.11-…", "title": "Calculator" },
    "tree": { "role": "window", "name": "Calculator", "children": [ … ] }
  }
}
```

节点字段：`role`、`name`、`value`、`description`、`native_id`、`states`、`available_actions`、`children_count`、`subtree_truncated`、`children`、`ref_id`；`bounds` 只在 `--include-bounds` 时出现。

两个字段值得注意：

- **`complete`**：`false` 表示观察预算耗尽，此时仍返回 `ok: true` 和已观察到的树，外加 `truncated` / `nodes_observed`。这是 2.2 的破坏性变更——以前预算耗尽返回 `TIMEOUT`，调用方靠错误码判断「树太大」；现在要靠 `complete` 判断。**把「部分成功」建模成成功的一种，而不是错误**，这个设计对 agent 很友好：模型可以基于不完整的树先干活，再 drill。
- **`available_actions`**：告诉 agent「这个元素此刻支持 Click / SetValue / ScrollTo / SetFocus 中的哪些」。比「所有按钮都能点」的假设精确得多。

### 4.3 ref 是证据，不是句柄

这是 agent-desktop 最核心、也最容易被误读的设计。

`@<snapshot_id>:eN` 里的 snapshot_id 不是装饰——它让 ref 在「先后读了多个应用/窗口」时仍然指向自己那次观察。裸 `@e8` 直接 `INVALID_ARGS`。

更关键的是 **ref 存的是「证据」，不是「活对象」**：

| 证据组 | 内容 | 用途 |
|---|---|---|
| 进程 | `pid`、`process_instance` | 拒绝「进程已退出 / pid 被复用」的 ref |
| 身份 | `retained_object`、`role`、`name`、`value`、`description`、`native_id`、`proof` | 重新识别元素；`proof` 记录 capture 时是否证明了唯一性（`unique` / `twins` / `unproven`） |
| 几何 | `bounds`、`bounds_hash`、`bounds_space` | **不作为身份**，只在活读失败时兜底 |
| 能力 | `states`、`available_actions` | snapshot 时刻的能力快照 |
| 来源 | `source_app`、`source_window_id`、`source_surface` … | 绑定窗口与 surface |
| 范围 | `path`、`root_ref`、`path_is_absolute` | capture 时的子节点位置、由哪次 drill 产生 |

解析流程（文档原文的七步，我压成四步）：

1. 解析出 snapshot id + key；裸 ref 直接 `INVALID_ARGS`。
2. 从 `snapshots/<id>/refmap.json` 取 `RefEntry`；没有 → `STALE_REF`。
3. 有元素自身地址（macOS 的 `retained_object`）→ 严格解析回那个对象；对象还活着且身份匹配就动手，否则 `STALE_REF`。**绝不搜索、绝不落到「长得像」的元素上**。
4. 没有地址 → 按 `proof` 判断：`twins` → `AMBIGUOUS_TARGET`（`details.kind: identity_not_unique`）；`unproven` → `AMBIGUOUS_TARGET`（`details.kind: identity_unproven`）；`unique` → 在活窗口里按 role/native_id/name/description 重数，**恰好 1 个才动手**：0 个 `STALE_REF`，≥2 个 `AMBIGUOUS_TARGET`。

文档里有一句原话值得引用：**"A ref that fails these checks is refused rather than guessed at."** 以及比较范围的定义：只比身份字段，**控制值（textfield/checkbox/slider 的 value）永不作为身份，bounds 永不参与比较**——因为它们在用户操作过程中会变，拿它们做身份必然误判。

这套设计的代价是：Windows 上（以及 Linux 的 Chromium/Qt）ref 没有自身地址，只能靠「窗口内唯一」来证明；**没有唯一祖先能区分的双胞胎元素，ref 永远选不中**，只能退化成 `--headed mouse-click --xy X,Y` 显式坐标点击。这是能力边界，不是 bug。

### 4.4 错误契约：退出码、disposition、后置条件

| 退出码 | 含义 |
|---|---|
| 0 | 成功（help / version 也是 0） |
| 1 | 结构化错误，stdout 上是 `ok:false` 信封 |
| 2 | 命令行解析错误，信封里是 `INVALID_ARGS` |

每个错误必须带 `disposition: { delivery, retry }`。规则只有一条：**只有 `retry: "safe"` 才能重试**。`delivered_unverified` 一律 `unsafe`——因为「已投递但未验证」重试等于做两遍（点两次「提交」）。这条规则比任何重试策略都重要，因为它把「幂等性」写进了协议。

动作结果在 2.4/2.5/2.7 三个版本里逐步收紧：

- 2.4：有状态动作（`set-value`、`type`、`check`、`toggle`、`expand`…）投递一次后**读回状态**，观察到矛盾就报 `ACTION_FAILED`；读不回来则保留 `delivered_unverified` + `verification_scope: unavailable`。
- 2.5：删掉了 `clicked` / `moved` / `closed` 这类成功标志。原文理由是：**"a flag that every successful call carried proved nothing"**——一个每次成功都带的字段不证明任何事。改为返回 adapter 自己的 `OperationReport`（`disposition` + `steps` + `target`）。
- 2.7：`launch` / `focus-window` 等也带 `data.disposition`：已满足且未发送 → `not_delivered` + `retry: safe`；读回后置条件 → `delivered_verified`；否则 `delivered_unverified`。另外 `press` 无 `--app`/`--window-id` 时 headless 直接 `POLICY_DENIED`，`details.effect: focus_steal`——**抢焦点被建模成一种需要显式许可的效果**。

### 4.5 交互策略：headless 是默认且 fail-closed

- 默认 headless：不抢焦点、不动光标、不占剪贴板；做不到就**拒绝**，绝不静默切换到物理输入。
- `--headed` 是「许可」不是「强制」；文档明确写：**不要用 headed 从失败中恢复**。这句话很关键——headed 会抢用户前台，用它兜底等于把「agent 失败」升级成「用户被打断」。
- 多 agent：每个 `--agent-id` 有独立 cursor（可同时移动），动作靠**跨进程交互锁**串行；锁文件在 state root 之外（macOS/Linux 在 `/tmp`），`AGENT_DESKTOP_HOME` 隔离不掉。
- post-action wait 绑定 ref 的**原始窗口**，不会被别处同名元素骗过。

### 4.6 平台差异

| 平台 | 门槛 | 授权 | 硬限制 |
|---|---|---|---|
| macOS | 13+ | Accessibility 授权给「启动它的那个 app」 | 菜单/菜单栏是 application-owned，可无窗口观察 |
| Windows | 10 1809+ | **无授权对话框**，按完整性级别走 | UIPI：高权限 app 只能读不能驱动；**最小化 = 硬墙**（元素报 `offscreen`，headless `restore` 直接 `POLICY_DENIED`） |
| Linux | Ubuntu 24.04+ | 无 | Wayland 下窗口控制 / 指针手势 / `focus-window` 全 `ACTION_NOT_SUPPORTED` |

「最小化是硬墙、被遮挡反而可驱动」这条很反直觉，但合理：被遮挡时 UIA 仍能读树、仍能发语义动作；最小化后窗口没有渲染表面，元素坐标和可见性都拿不到，恢复又可能让应用自我激活抢前台——于是干脆拒绝。

### 4.7 安全与沙箱

- `--stdin` 让敏感文本不进 argv（否则 `ps` 能看到）。
- state root 权限要求 `0700`，过宽直接 `PERM_DENIED`。
- sandbox **只隔离桌面**，不隔离网络与宿主——文档写得很直白，避免用户误以为它是安全边界。
- MCP 的威胁模型原话：**"treat the server like a shell for the signed-in user"**。这句话应该被所有做 desktop agent 的人贴在墙上。

### 4.8 已知问题

- 密集界面（README 点名 Slack）必须 `--skeleton`（深度钳到 3）+ `--root` 两段式，否则树大到没法用。
- `snapshot` 默认超时 3000ms、`find` 5000ms，大应用要显式调大。
- PowerShell 里裸 `@token` 是 splatting 运算符，ref 必须加引号。我实测确认了后果：`click @e1` 时 PowerShell 把参数整个吞掉，CLI 报「缺少 `<REF>`」并以 **exit 2** 退出；加上引号后参数才到 CLI 手里，按「裸 ref 不合法」以 **exit 1** 退出。两种失败长得像，原因完全不同——排查时容易被误导。
- **文档领先 npm 包**：文档站（lastUpdated 2026-11-28）写信封 2.7，而我装的 npm 1.3.1（11-13）实际输出 **2.6**。说明文档站跟 main 分支走，npm 包滞后；解析信封版本要以实测为准。
- 1.3.1 修了「sandbox 启动器退出后 sandbox 被终止」和 rustix 的 RUSTSEC-2026-0486，属于供应链安全修复，建议跟进。

---

## 5. 本机实测（Windows 11）

### 5.1 方法

- 安装在 `tmp/probe`（本地 `package.json` + `node_modules`），**非全局**，避免污染系统。
- 每条命令单独起进程，`Measure-Command` 计时；daemon 预热后再测。
- 测试页 `tmp/probe/test.html` 是自建表单（邮箱 / 备注 / 勾选 / 提交），避免对第三方站点产生副作用。

### 5.2 agent-browser：表单闭环

```
open file:///D:/…/tmp/probe/test.html
snapshot -i        → heading e2、textbox 邮箱 e6、备注 e7、checkbox e4、button e5、link e3
fill @e6 "agent@test.dev"
fill @e7 "你好，ref 世界"
check @e4
click @e5
get text "#out"    → 已提交 agent@test.dev / 你好，ref 世界
```

几个观察：

- **编号不连续**（e2/e6/e7/e4/e5/e3）是正常的：ref 按快照顺序分配，只有可交互元素拿号，静态文本作为上下文出现、不占编号。所以「e4 后面一定是 e5」这种假设不成立，必须用快照里打印出来的 ref。
- `snapshot --json` 的键是 `lifecycle`、`origin`、`refs`、`removedRefs`、`snapshot`——做增量判断时只看 `removedRefs` 就够。
- 中文输入正常（不依赖键盘布局或输入法状态）。
- `doctor --quick`：7 pass / 0 warn / 0 fail；Chrome 与 ffmpeg 可用；无 daemon；无加密 key；云 provider 均未配置。
- 失败案例：`news.ycombinator.com` 返回 `Sorry, we're not able to serve your requests that quickly`——这是 HN 的限流页，不是工具问题，但它说明**「能打开」和「能拿到内容」是两件事**，agent 需要能识别这类软失败。

### 5.3 agent-desktop：从 Notepad 失败到计算器成功

**失败路径（值得记录）**：

```
launch notepad              → 返回 pid，但 list-apps / list-windows 里都没有它
snapshot --app Notepad      → APP_NOT_FOUND
snapshot --app notepad.exe  → APP_NOT_FOUND（要求 exact process identity）
```

我的判断：Windows 11 的 Notepad 是 Store 版，`launch` 拉起的是一个会立即退出的壳进程，真正的 UI 在另一个进程里。agent-desktop 的 `--app` 要求**精确的进程身份**，所以两条路都走不通。这不是 bug，但它暴露了「Windows 应用模型碎片化」对 desktop agent 的真实成本。

**成功路径**：

```
list-windows                                    → CalculatorApp.exe，窗口 w-2034540
snapshot --window-id w-2034540 -i --compact     → ok，ref_count 39，snapshot_id sdbdef5skxtf8
                                                  中文无障碍名（"七"、"加"、"等于"），
                                                  available_actions 含 Click / ScrollTo / SetFocus，
                                                  9,373 chars
click @sdbdef5skxtf8:e34   # 七
click @sdbdef5skxtf8:e25   # 加
click @sdbdef5skxtf8:e35   # 八
click @sdbdef5skxtf8:e26   # 等于
snapshot --window-id w-2034540 -i --compact → 显示为 15
```

**后台 headless 点击真实生效，且没有抢焦点、没有动光标。** 这是这套方案最有说服力的演示：整个过程用户可以在前台继续干别的。

### 5.4 延迟与体积

| 操作 | 耗时（热 daemon，单次） |
|---|---|
| agent-browser `get url` | 119 ms |
| agent-browser `get title` | 110 ms |
| agent-browser `snapshot -i` | 255 ms |
| agent-desktop `status` | 85 ms |
| agent-desktop `snapshot`（计算器，39 refs） | 142 ms |

| 文本 | 字符数 |
|---|---|
| `agent-browser skills get core` | 18,564 |
| `agent-desktop skills get desktop` | 10,344 |
| agent-desktop 计算器 snapshot | 9,373 |

**结论**：单步开销在 100–250ms 量级，远低于「截图 + VLM」的往返；但**一次 snapshot 的 token 成本远高于一次命令的延迟成本**——优化重点应该放在「少拍、拍小」，而不是「跑得快」。

---

## 6. 横向对比

### 6.1 四种路线

| 维度 | agent-browser | agent-desktop | 截图 + VLM（computer use） | Playwright / Chrome DevTools MCP |
|---|---|---|---|---|
| 感知 | 紧凑 a11y 树 | OS 无障碍树 | 像素 | DOM / CDP |
| 动作 | ref / CSS / text / xpath | 仅 ref（+ 显式坐标兜底） | 坐标 | 选择器 |
| 单步 token | 数百 ~ 数千 | 数百 ~ 数千 | 1–2k（一张图） | 数百 ~ 数千 |
| 确定性 | 高 | 高 | 低（同屏不同解） | 高 |
| 覆盖 | 网页 | 原生应用（有 a11y 树） | 任意可见界面 | 网页 |
| 失败可诊断 | 高（错误码 + ref 生命周期） | 极高（disposition + 证据链） | 低（「点错了」） | 中 |
| 人类接管 | dashboard 实时画面（可指针控制） | cursor overlay（给 agent 看，非接管） | 天然可见 | 无 |
| 成熟度 | 0.45，生态大 | 1.3，契约强 | 各家差异大 | 成熟 |

### 6.2 选型建议（一句话版）

- **网页自动化** → agent-browser；要「工具面」而不是「CLI」→ 它的 MCP 模式；要嵌入自有 app → Playwright MCP 更稳。
- **桌面自动化** → 先问「目标应用有没有像样的无障碍树」。有（Office、浏览器、ERP、计算器这类标准控件）→ agent-desktop；没有（游戏、自绘 canvas、部分 Electron 自绘 UI）→ 别用，回去做截图方案。
- **既要网页又要桌面** → 两个都装，共用一套 skill 分发和错误语义，编排层自己写。

---

## 7. 风险与坑

### 7.1 两家共有的

1. **文档漂移**：agent-browser 的 `streaming` 文档还在写已删除的 API；agent-desktop 的文档站信封 2.7 而 npm 1.3.1 是 2.6。**以 `--help` 和实测为准**，别信文档版本号。
2. **0.x / 1.x 的破坏性变更**：0.20.0 删 Node 路径、2.5 删成功标志、2.6 改 ref 解析规则——升级前必须读 changelog，CI 里要锁版本。
3. **反爬与 passkey**：agent-browser 没有内建 stealth；passkey 这类需要真实用户手势的流程，CLI 方案普遍无解（agent-browser #2803 是专门 issue）。需要登录态的场景，要么 attach 已登录的浏览器（`--auto-connect`），要么人工先登录。
4. **平台碎片化**：Windows 的 Store 应用、UWP、UIPI；Linux 的 Wayland；macOS 的授权归属。跨平台承诺容易，跨平台一致很难。

### 7.2 agent-browser 专属

- `snapshot -c` 无 token 上限（大页面会爆上下文）。
- Windows 上 `download` 的 `\\?\` 路径 bug（0.43.0 必现，PR 未合）。
- 0.20.0 之后没有 Node fallback，CI 里原生二进制装不上就彻底装不上。

### 7.3 agent-desktop 专属

- **无障碍树质量决定一切**：Electron 应用能暴露 DOM 级树（甚至可能过大），自绘 UI 什么都不暴露。
- 密集应用必须两段式观察，否则 refmap 可能撞 1MB 上限（单个 refmap 上限 1,048,576 B；每个命名空间保留 128 个快照，超出后删到 96 个）。
- Windows 最小化 = 不可驱动；Wayland 下窗口控制全不支持。
- 双胞胎元素在没有唯一祖先时**无法用 ref 选中**，只能退化成坐标点击（且 headed 才允许）。
- 交互锁在 state root 之外，`AGENT_DESKTOP_HOME` 隔离不掉——多用户共享 `/tmp` 的机器上要注意。

---

## 8. 对 DSH 浏览器插件的启示

我们自己的插件（`dsh-plugin-agent-browser`，20 个 `browser_*` 工具，右侧栏可见面板）和这两个项目解决的是同一类问题，但立场不同：**它们是「给 agent 的 CLI」，我们是「给人和 agent 共用的面板」**。以下七条按可执行性排序。

### 8.1 把 `effect: committed/unknown` 升级成 `disposition: { delivery, retry }`

我们已经有「动作是否生效」的概念，但 agent-desktop 把它做成了**协议级**：每个错误必须回答「投递了没有、能不能重试」，且规则只有一条——`delivered_unverified` 一律 `unsafe`。这比我们在文档里写「重试前先快照」要硬得多，因为它可以被程序检查。建议写进 `docs/spec/`，并在错误结构里加字段。

### 8.2 skill 随版本分发

两家都把「怎么用我」的说明书编进二进制，`skills get` 按需取、版本天然对齐。我们的插件有 20 个工具 + 一堆约定（ref 失效、loc 存活、截图落盘），完全适合做成一个内置 skill 文件，由 `browser_help` 或工具描述按版本暴露。**收益**：模型不必靠系统提示词记忆工具语义，文档和实现不会漂移。

### 8.3 快照预算：加「深度 / 子树」两段式

我们已有 cursor 分页，但缺「先看骨架、再钻子树」的能力。agent-desktop 的 `--skeleton`（深度 3）+ `--root` drill 是处理密集界面的标准解法；agent-browser 的 `-i/-c/-d/-s` 是同一思路的网页版。建议给 `browser_snapshot` 加 `depth` 与 `root` 参数，并让返回里带 `complete` / `truncated` 标志——**把「部分成功」建模成成功**，而不是超时。

### 8.4 ref + loc 双寻址是我们的优势，但要定义失效语义

agent-browser 只有 ref + 语义 locator，agent-desktop 只有 ref。我们两者都有（`loc` 跨快照存活），这是实打实的优势。但要补一条：**loc 也会 stale**（元素被替换、页面重渲染），错误码应该和 ref 失效区分开（`stale_ref` vs `stale_loc`），否则 agent 不知道该重拍还是该换定位符。

### 8.5 工具面分级

agent-browser 用 `--tools core|network|…|all` 控制暴露给模型的工具集。我们 20 个工具全量暴露，对小模型是负担。可以按场景做 preset（只读 / 表单 / 调试），在系统提示或配置里选。

### 8.6 域名白名单 + 内容边界

`--allowed-domains` 和 `--content-boundaries` 对应我们的 first-touch 审批。审批是「人看一眼」，白名单是「策略前置」——两者不冲突，可以叠加：常用域名白名单免审批，白名单外的仍然弹窗。内容边界（nonce 包裹页面文本）也值得考虑，尤其是我们允许 agent 读任意页面正文。

### 8.7 人类接管是护城河，别为了「全自动」砍掉面板

两家都是 CLI，人只能看 dashboard / cursor overlay，不能接管。我们的面板是**真·可接管**：用户能点、能输入、能中断。这在 Cloudflare 验证、密码输入、复杂拖拽场景下是决定性的。产品叙事上应该把「human-in-the-loop 的一等公民」讲成差异点，而不是「自动化不够彻底」的妥协。

---

## 9. 参考来源

### 官方仓库与数据

- [vercel-labs/agent-browser](https://github.com/vercel-labs/agent-browser) · [Releases](https://github.com/vercel-labs/agent-browser/releases) · [npm](https://www.npmjs.com/package/agent-browser) · [周下载](https://api.npmjs.org/downloads/point/last-week/agent-browser)
- [vercel-labs/agent-desktop](https://github.com/vercel-labs/agent-desktop) · [Releases](https://github.com/vercel-labs/agent-desktop/releases) · [npm](https://www.npmjs.com/package/agent-desktop) · [周下载](https://api.npmjs.org/downloads/point/last-week/agent-desktop)
- 同类参照：[Chrome DevTools MCP](https://github.com/ChromeDevTools/chrome-devtools-mcp) · [Playwright MCP](https://github.com/microsoft/playwright-mcp) · [browser-use](https://github.com/browser-use/browser-use)

### agent-browser 文档

- [Introduction](https://agent-browser.dev/introduction)（架构、0.20.0 的性能数字、daemon 生命周期）
- [Snapshots](https://agent-browser.dev/snapshots)（紧凑树、ref 失效、`-i/-c/-d/-u/-s`）
- [Selectors](https://agent-browser.dev/selectors)（ref / CSS / text / xpath / find）
- [Security](https://agent-browser.dev/security)（auth vault、allowed-domains、action-policy、content-boundaries）
- [Sessions](https://agent-browser.dev/sessions) · [Commands](https://agent-browser.dev/commands) · [Skills](https://agent-browser.dev/skills)
- [Engines](https://agent-browser.dev/engines/chrome) · [Providers](https://agent-browser.dev/providers/browserbase) · [Changelog](https://agent-browser.dev/changelog)

### agent-desktop 文档

- [Introduction](https://agent-browser.dev/desktop)（读树不读图、平台矩阵）
- [Snapshots and refs](https://agent-browser.dev/desktop/snapshots-and-refs)（信封 2.7、ref 证据链、解析七步、1MB/128 上限）
- [Errors and recovery](https://agent-browser.dev/desktop/errors-and-recovery)（退出码、disposition、retry 规则）
- [Skeleton and drill-down](https://agent-browser.dev/desktop/skeleton-and-drill-down)（部分观察、两段式）
- [Windows](https://agent-browser.dev/desktop/platforms/windows)（UIPI、最小化、PowerShell 引号）
- [Headed mode](https://agent-browser.dev/desktop/guides/headed-mode) · [Configuration](https://agent-browser.dev/desktop/configuration) · [Sandboxes](https://agent-browser.dev/desktop/sandboxes) · [C library](https://agent-browser.dev/desktop/ffi)
- [Changelog](https://agent-browser.dev/desktop/changelog)（2.1–2.7 契约演进、0.10.0 的 ABI 破坏性变更）

### 本机复现

- 测试脚本与页面：`tmp/probe/test.html`、`tmp/probe/package.json`
- 调研笔记：`tmp/research/agent-browser-notes.md`、`tmp/research/agent-desktop-notes.md`

---

## 附：采用视角分析

本文回答「它们怎么做的、做得怎么样」。用户为什么愿意用、为什么 star 这么高、我们的弱项在哪、怎么让用户更轻松，见配套文档 [`vercel-agent-browser-采用视角分析.md`](vercel-agent-browser-采用视角分析.md)。

## 附录：复现命令

```powershell
# 安装（本地，非全局）
mkdir tmp/probe; cd tmp/probe; npm init -y
npm i agent-browser agent-desktop

# agent-browser
.\node_modules\.bin\agent-browser.cmd doctor --quick
.\node_modules\.bin\agent-browser.cmd open "file:///D:/.../tmp/probe/test.html"
.\node_modules\.bin\agent-browser.cmd snapshot -i
.\node_modules\.bin\agent-browser.cmd fill @e6 "agent@test.dev"
.\node_modules\.bin\agent-browser.cmd click @e5
.\node_modules\.bin\agent-browser.cmd get text "#out"

# agent-desktop（PowerShell 里 ref 必须加引号）
.\node_modules\.bin\agent-desktop.cmd status
.\node_modules\.bin\agent-desktop.cmd list-windows
.\node_modules\.bin\agent-desktop.cmd snapshot --window-id w-2034540 -i --compact
.\node_modules\.bin\agent-desktop.cmd click '@sdbdef5skxtf8:e34'
```
