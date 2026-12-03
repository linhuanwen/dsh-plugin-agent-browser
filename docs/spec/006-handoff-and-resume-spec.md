# SPEC-006：可续跑 —— 交接摘要与会话恢复

- 状态：设计定稿，待实现（2026-12-01）
- 关联公理：A1（面板即用户的浏览器）、A2（人可接管）、A3（结果可判定）、A6（托管优先，只在决策点邀请人）
- 关联文档：`docs/design/axioms-and-derivations.md`、`docs/design/product-roadmap.md` §3（2.4）、`docs/spec/005-next-capability-candidates.md` §2.6
- 现状取证：`docs/cases/006-takeover.md` §5（现行一行摘要）
- 版本线：2.4.0 交接摘要 → 2.4.1 内存恢复；磁盘恢复推迟（见 §11 #5）
- 一句话：**人接管时不丢上下文，面板重载后不回到空白页。**

## 1. 目的

接管是 A1/A2 的护城河，但今天交还之后，agent 只能重拍整页快照，等于人刚才做的事白干；面板一重载，访客页就回到空白，agent 撞上空面板还以为页面本来如此。这两件事都在违反 A3——agent 无法判定「我离开期间发生了什么」和「我现在看到的是不是原来那页」。

本规格把 2.4 从路线图落成三条可验收承诺：

1. **交还即交代**：人把控制权交回时，agent 在下一个工具结果里拿到一份结构化摘要（默认 ≤600 字符，可配），覆盖「URL 变了没有、页面增减了什么、人点了哪里、console/network 尾巴、建议下一步」五类。
2. **重载可续跑**：面板重载/标签重挂载后，回到上次的 URL，并在快照里明说「已恢复、表单值没有恢复」。
3. **失败要明说**：摘要降级、恢复失败都必须在结果里留下文字，不允许静默跳过。

## 2. 非目标

- 不新增工具（20 个工具不动），不新增错误码（21 个不动）。
- 不恢复表单值、滚动位置、POST 结果、文件选择框、页面内 JS 状态——这些不在「可恢复」的承诺里，只承诺**明说没恢复**。
- 不跨 profile、不跨浏览器实例恢复；恢复的页面不重放任何 agent 动作。
- 不做「人操作录制回放」（与 A2/A6 冲突），不做定时快照（接管期间对页面零打扰，见 cases/006 §4）。
- 不改变审批、相位、租约语义；摘要与恢复都不触发写动作确认。

## 3. 术语

| 术语 | 定义 |
| --- | --- |
| 接管（taken_over） | 人点面板接管，或 agent 撞上验证墙后进入 needs_human 并转 taken_over |
| 交还（hand back） | 人点「交还 Agent」，相位回 `agent` |
| 基线快照 | 进入 needs_human / taken_over 时，面板私下拍一次快照，只用于 diff，不返回给模型 |
| 交还摘要 | 交还时生成的 digest v2 对象 + 一行渲染文本 |
| 恢复（resume） | 面板重新挂载后，按宿主保存的目标把标签页载回原 URL |
| 目标（target） | 宿主侧按 session/tab 记录的 `{url, title, active, at}`，只存 URL 与标题 |

## 4. 要求

### 4.1 交接摘要（H）

#### H1 结构化数据，固定渲染（P0）

digest 从字符串升级：`digest` 字段**继续承载一段默认 ≤600 字符的渲染文本**（可配；旧宿主零改动），新增 `digestData` 字段承载 v2 对象；新宿主有 `digestData` 时优先使用，否则按一行文本处理。两者一起随 `POST /phase` 上报。

```json
{
  "v": 2,
  "at": 1764556000000,
  "awayMs": 133000,
  "from": { "url": "https://example.com/login", "title": "Sign in" },
  "to":   { "url": "https://example.com/app",    "title": "Dashboard", "navigated": true },
  "refs": { "added": 5, "removed": 2, "total": 41 },
  "changed": [
    { "role": "link", "name": "Docs", "change": "added" },
    { "role": "button", "name": "Sign in", "change": "removed" }
  ],
  "user": {
    "clicks": [ { "x": 412, "y": 236, "role": "link", "name": "Docs" } ],
    "typed":  [ { "role": "textbox", "name": "Email" } ],
    "picks":  [ "css:#submit" ],
    "navigations": [ "https://example.com/app" ]
  },
  "console": { "errors": 1, "last": "Uncaught TypeError: …" },
  "network": { "failed": 0, "last": "" },
  "hint": "page changed — snapshot before the next write"
}
```

渲染文本固定前缀复用现状（`plugin/tools.js:110`）：

```
While you were away (2m13s): URL changed → https://example.com/app; +5/−2 refs (link "Docs", button "Sign in"); you clicked 3× (link "Docs"); 1 console error; next: browser_snapshot
```

验收：同一份 digest 两次渲染结果逐字节相同；`changed` 按 (role, name) 排序；坐标一律视口 CSS 像素。

#### H2 生成时机：基线 + 交还（P0）

| 时点 | 动作 | 预算 | 失败处理 |
| --- | --- | --- | --- |
| 进入 `needs_human`（检测到墙） | 拍基线快照 `-i`，只留 `{role,name}` 集合 | ≤4000 字符、800ms 超时 | 丢弃基线，摘要降级 |
| 进入 `taken_over`（人直接接管） | 同上，若 60s 内没有基线 | 同上 | 同上 |
| 交还（→ `agent`） | 拍一次 `maxChars:1200` 快照（沿用 cases/006 §5）并做 diff | ≤1200 字符 | 只报 URL/标题/人操作 |

基线快照不进入工具结果、不写 timeline 正文、不计入 usage 的 browser 字符（内部调用）。

#### H3 五类内容与「只说有把握的」（P0）

| 类别 | 数据来源 | 上限 | 不允许 |
| --- | --- | --- | --- |
| URL / 标题 | 页面地址与标题 | 1 条 | 不猜跳转原因 |
| 元素增减 | 基线 vs 交还的 (role,name) 多重集 | 8 条 | 不说「登录成功了」这类推断 |
| 人操作 | 页面捕获阶段的指针/输入事件（只记角色+名称+坐标） | 点击 5 条、输入 3 条 | 不记输入值、不记密码框、不记按键内容 |
| console / network | 现有缓冲的尾巴 | 各 1 条 | 不整段贴日志 |
| 建议下一步 | 规则化：URL 变了→`browser_snapshot`；元素变了→`browser_snapshot -i`；无变化→`continue` | 1 条 | 不生成计划 |

页面没有可观察变化时，渲染为 `While you were away (12s): no visible change`，不许编造变化。

#### H4 预算与降级顺序（P0）

渲染文本硬上限由 `handoff.maxChars` 决定，**默认 600**（范围 120–1500）。

为什么不是 300：一段真实摘要通常是「前缀 ~40 + URL 80–160 + 增删 5 条 ~120 + 人操作 ~60 + console 尾 ~80 + hint ~40 ≈ 450–500 字符」；300 会在「URL 较长 + 有 console 错误」时必然截断，把最该说的变化挤掉。600 字符按中文约 300–400 tokens、英文约 150 tokens，相比重拍整页（GitHub 仓库页 26,770 字符 ≈ 6,700 tokens）仍是 1–2 个数量级的节省。

分项上限先于总上限生效，避免一类挤掉另一类：URL 160、每条增删 40、每条点击 32、console 尾 80、network 尾 80、hint 60。

总长仍超时按 **network → console → user.typed → user.clicks → changed 尾部** 丢弃，末尾追加 `(+N more in browser_timeline)`；URL/标题与 `hint` 永不丢。

#### H5 送达与读后即清（P0）

沿用现有链路：`POST /phase` 带 digest → 宿主 `#states.digest` → 下一条工具结果由 `takeDigest()` 读取并清空（`plugin/bridge.js:536`、`plugin/tools.js:616`）。摘要只出现一次；agent 若没看，也不重复打扰。

#### H6 深读入口：timeline（P0）

完整 digest 另存一条 `browser_timeline` 事件（kind `handoff`，text 为渲染行，details 为完整对象，受 200 条环形上限约束）。摘要里那句 `(+N more in browser_timeline)` 指向它。**不新增工具、不加 snapshot 参数。**

#### H7 开关（P0）

`handoff.enabled`（默认 `true`）关闭后回到 2.3.1 的一行摘要（`标题 · URL · N refs · 首行文本`），digest 仍以字符串上报，行为零回归。

#### H8 面板可见（P1）

交还时面板 toast：`已交还 · 页面变了 3 处`（无变化则 `已交还 · 页面没有可见变化`），3s 消失；timeline 面板里该条可展开看完整摘要。toast 不阻塞、不弹模态。

### 4.2 会话恢复（R）

#### R1 触发与范围（P0）

恢复只在**面板重新挂载**时发生：插件重载、侧栏重开、标签被 `keepMounted` 重挂、DSH 重启（仅 `resume.mode: "disk"`）。恢复不改变相位（停在 `idle`），不自动执行任何工具动作。

验收：重载后 3s 内，活动标签载回上次 URL；其他标签惰性恢复（首次切换时才 `loadURL`）。

#### R2 目标存储（P0）

面板在导航/开关标签后 500ms 节流上报 `POST /target`：`{sessionId, tabs:[{id,url,title,active}], at}`。宿主只接受 `http:`/`https:`，其余（`file:`、`about:`、`chrome-error:`、`data:`）一律丢弃——与 `plugin/policy.js` 的 scheme 策略一致。

#### R3 恢复动作（P0）

面板挂载后、建访客前调用 `GET /resume?session=<id>`：

| 返回 | 行为 |
| --- | --- |
| `{tabs:[…]}` 非空 | 活动标签立即 `loadURL`；失败则落空白页并记录失败 |
| 空 / 404 / 超时 | 保持现状（空白页），不报错 |
| `mode: "off"` | 等同空 |

#### R4 标记与失败（P0）

- 恢复成功后的**第一次** `browser_snapshot` 头部加一行：`Page restored after the panel reloaded; form values, scroll position and POST state were not restored.`，`details.resumed = true`。
- 恢复失败时头部改为：`Page could not be restored (navigation_failed); the panel is blank.`，`details.resume_failed = true`，不新增错误码。
- 只标记一次；后续快照不再重复。

#### R5 分级（P0 / P2）

| 模式 | 覆盖场景 | 默认 | 成本 |
| --- | --- | --- | --- |
| `memory` | 插件重载、侧栏重开、标签重挂 | 是 | S |
| `disk` | 以上 + DSH 重启 | 否（推迟，见 §11 #5） | M |
| `off` | 不恢复 | — | 零 |

`disk` 把 `{v:1, sessions:{[sessionId]:{tabs,at}}}` 写到插件数据目录的 `resume.json`：TTL 24h、最多 8 会话×5 标签、启动时清理过期项、关闭会话即删；文件权限尽量 600（Windows 用默认 ACL）。**本期不实现，设计先留在这里。**

#### R6 隐私与清理（P0）

只存 URL、标题、时间、active 标志；不存 Cookie、表单值、请求体、截图。设置页提供「清除恢复记录」按钮（磁盘模式下删文件，内存模式下清 map），文案写明「只影响下次重载后打开哪一页」。

### 4.3 跨切面（X）

| # | 要求 | 说明 |
| --- | --- | --- |
| X1 | 不新增错误码 | 恢复失败走 `details.resume_failed`；摘要降级不影响 ok |
| X2 | 配置三处同步 | `plugin/config.js` DEFAULTS + 校验、`plugin/index.js` schema、`plugin/apply.js` 设置页分组与 reload 分类（本组可热生效） |
| X3 | 可观测 | timeline 新增 `handoff` / `resume` 两类条目；usage 不计内部快照 |
| X4 | 相位与审批不变 | 恢复不触发首次写确认；摘要不改变相位，也不解除 `needs_human` |
| X5 | 旧版兼容 | 面板同时发 `digest`（字符串）与 `digestData`（对象）：旧宿主只读字符串，新宿主优先对象；不需要版本协商 |

配置形态：

```yaml
handoff:
  enabled: true
  maxChars: 600
resume:
  mode: memory   # memory | disk | off
  ttlHours: 24
```

## 5. 判定与流程

```
agent ──墙/人点接管──► needs_human ──人处理──► taken_over ──交还──► agent
                          │                      │
                          └─ 基线快照(私下) ──────┴─ 交还快照 + diff ─► digest v2 ─► timeline + 下一条结果

面板挂载 ──GET /resume──► 有目标 ──loadURL──► idle（快照头标记 restored）
                              └─无目标────► idle（空白，不报错）
```

判定表（摘要内容）：

| 条件 | 结论 |
| --- | --- |
| URL 或标题变化 | 必定包含，`URL changed →` 或 `title changed →` |
| 元素多重集有差异 | 列前 8 条增删；无差异且无 URL 变化 → `no visible change` |
| 有 pointer 事件 | 列前 5 次点击（角色+名称+坐标）与 ≤3 个被输入的元素 |
| console errors > 0 | 只列数量 + 最后一条首行（≤120 字符） |
| network failed > 0 | 只列数量 + 最后一条 URL |
| 以上全部为空 | 只输出 `no visible change`，hint 为 `continue` |

## 6. 桥协议

### 6.1 `POST /phase`（扩展）

```json
{
  "sessionId": "…",
  "phase": "agent",
  "reason": "user handed back",
  "since": 1764556000000,
  "digest": "While you were away (2m13s): URL changed → https://example.com/app; +5/−2 refs …",
  "digestData": { "v": 2, "…": "见 H1" }
}
```

宿主侧：`digest` 仍是字符串（旧宿主照旧存 `#states.digest`）；`digestData` 存在且形状合法时，宿主改存对象 `{v:2, text: digest, data}`，`takeDigest()` 返回对象，`tools.js` 用 `text` 渲染，`timeline` 记完整对象。

### 6.2 `POST /target`（新增，面板→宿主）

```json
{ "sessionId": "…", "at": 1764556000000, "tabs": [ { "id": "…", "url": "https://…", "title": "…", "active": true } ] }
```

校验：仅 http/https、单会话 ≤5 标签、URL ≤2048 字符；非法项静默丢弃（不报错，恢复是尽力而为）。

### 6.3 `GET /resume?session=<id>`（新增，面板→宿主）

```json
{ "mode": "memory", "at": 1764556000000, "tabs": [ { "id": "…", "url": "https://…", "title": "…", "active": true } ] }
```

无记录时 `{"mode":"memory","tabs":[]}`。

## 7. 面板 UI 规格

| 位置 | 内容 | 时机 |
| --- | --- | --- |
| toast | `已交还 · 页面变了 N 处` / `已交还 · 页面没有可见变化` | 交还后 3s |
| 地址栏 chip | `已恢复`（hover：表单值和滚动位置未恢复） | 恢复后的页面 |
| timeline 条目 | 展开显示完整摘要（五类 + 时间） | 常驻 200 条环 |
| 设置页 | 「接管摘要」开关与字数、「重载恢复」三档与「清除恢复记录」 | 随配置 |

## 8. 安全与隐私

- 人操作轨迹只记「角色 + 无障碍名称 + 视口坐标」，不记输入值、不记密码框、不记按键序列；事件缓冲上限 32 条，交还即清。
- 摘要与恢复记录都不进模型上下文之外的持久层（磁盘恢复只存 URL/标题）。
- 恢复目标必须重过 scheme 策略；恢复后的页面与普通打开一样受审批与策略约束。
- 不因为「已恢复」就跳过验证墙检测：恢复后的第一次 `open`/`snapshot` 仍按 cases/006 §4 判定。

## 9. 兼容与回滚

| 场景 | 行为 |
| --- | --- |
| 旧面板 + 新宿主 | 宿主收字符串 digest，按 v1 包装，渲染原样 |
| 新面板 + 旧宿主 | 旧宿主只认 `digest` 字符串，摘要退化为一行；`digestData` 被忽略，不报错 |
| `handoff.enabled=false` | 一行摘要，digest 字符串上报，timeline 仍记 `handoff` |
| `resume.mode=off` | 不拉 `/resume`，行为等于 2.3.1 |
| 回滚整包 | 降级到 2.3.1 无数据迁移；`resume.json` 可留可删，旧版不读 |

## 10. 批次与工期

| 批次 | 内容 | 工期 | 出口条件 |
| --- | --- | --- | --- |
| M1 | digest v2 数据结构 + 桥协议 + 兼容包装 + 单测 | 2 天 | 旧路径零回归；新增 12 例通过 |
| M2 | 基线快照 + 交还 diff + 人操作轨迹（主框架） | 3 天 | 真机 Cloudflare 案例出摘要 |
| M3 | 渲染与预算 + timeline 深读 + toast | 1.5 天 | V1/V2/V3 通过 |
| M4 | 目标上报 + memory 恢复 + 标记/失败文案 | 2 天 | V4/V5 通过 |
| M5 | 磁盘恢复与设置页清理（推迟到 2.4.2，不在本期） | — | 后续再起 |
| M6 | 真机验收 V1–V5/V7/V8 + 文档 + 演示脚本 | 2 天 | 全绿，audit 通过 |

合计约 10.5 个工作日（M1–M4 + M6），不含推迟的磁盘恢复。

## 11. 未验证与待决策

| # | 问题 | 状态 |
| --- | --- | --- |
| 1 | 基线快照在慢页上可能拖慢接管（800ms 超时是否够） | 待真机测；不够则改为「交还时才拍一次」 |
| 2 | 摘要上限够不够（中文站点名很长） | 已拍板（2026-12-01）：默认 600，分项上限先于总上限；实测再微调 |
| 3 | 跨域 iframe 内的人操作没有证据 | 本期只做主框架，摘要里不承诺 iframe |
| 4 | 人接管期间面板关闭/崩溃，基线丢失 | 降级为「只报 URL 与人操作」，不阻塞交还 |
| 5 | disk 恢复要不要做（涉及 URL 落盘） | 已拍板：**暂不做**（2026-12-01），2.4.2 之后再起；本期默认 memory |
| 6 | 恢复后是否重放 zoom | 本期不做，zoom 归呈现状态 |

## 12. 验收标准（真机）

| # | 场景 | 通过标准 |
| --- | --- | --- |
| V1 | 墙 → 接管 30s（点页面 + 悬停）→ 交还 | 下一条 snapshot 文本含 `While you were away`，增量 ≤600 字符，含 URL/增删/点击；timeline 有完整 digest |
| V2 | 只滚动不点击 | 摘要不出现 `clicked`；页面没变时输出 `no visible change` |
| V3 | 基线快照注入超时 | 摘要降级为 URL+人操作，交还 <1500ms，不报错 |
| V4 | 改插件后重载面板 | 3s 内回到原 URL；首条 snapshot 带恢复标记；表单值丢失被明说 |
| V5 | 恢复目标不可达 | 空白页 + `could not be restored`，不静默 |
| V6 | DSH 重启（disk 模式，推迟到 2.4.2） | 回到原 URL；`resume.json` 有 TTL 清理；关闭会话即删（本期不验收） |
| V7 | 两个开关都关 | 行为逐字节等于 2.3.1（一行摘要、空白页） |
| V8 | 同一「过墙」任务的 token 账 | 前后各跑一遍，工具结果字符数下降 ≥60%，`usage` 记录可复查 |

## 13. 风险

| 风险 | 缓解 |
| --- | --- |
| 摘要误导（人改了 URL 又点回） | 以最终状态为准，附 `at` 时间；只说可观察事实 |
| diff 噪音（广告/轮播） | 只比 (role,name)，上限 8 条，超出写 `(+N more)` |
| 恢复让用户误以为「登录态也回来了」 | 文案固定「表单值和滚动位置没有恢复」，且不自动重放动作 |
| 磁盘文件成为隐私面 | 本期不落盘（memory only）；将来开 disk 时只存 URL/标题、显式开启、一键清除 |
| 基线快照与用户首次点击竞争 | 事件监听与快照都在页面空闲时执行，快照失败不影响接管 |

## 14. 关联 ticket（已建）

| ticket | 内容 | 批次 |
| --- | --- | --- |
| [075-handoff-digest.md](../tickets/075-handoff-digest.md) | digest v2、基线/交还 diff、人操作轨迹、渲染预算 | M1–M3 |
| [076-session-resume.md](../tickets/076-session-resume.md) | 目标上报、/resume、标记与失败文案、memory 模式（磁盘部分后续） | M4 |
