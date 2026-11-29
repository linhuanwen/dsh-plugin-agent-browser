# TICKET-065 带页面登录态的下载：`browser_download { withPageSession: true }`

状态：✅ 已实现并真机通过（2026-11-29，1.5.30）· 阶段 B3（高风险，SPEC-004 要求单独开关 + 用户可见确认）
依据：`docs/spec/004-capability-admission-spec.md` §7 U7；`docs/research/2026-11-28-cookie-download-probe.md`（GO：页面会话 fetch，带约束）；用户 m12063 批准按顺序实现。

## 1. 缺口

1. `browser_download` 一直走宿主侧 `fetch`，**不带页面 Cookie**：需要登录态才能下的附件会拿回登录页（HTML），而不是文件。TICKET-063 探针证明页面内 `fetch(credentials:"include")` 对同源文件能带上 Cookie 并读到 200。
2. 探针同时证明 `browser_eval` 结果上限 30,000 字符（≈22 KB 解码），装不下真实文件——字节必须走桥的专用命令通道，**模型不参与搬运**。
3. 宿主没有 `session.fromPartition(...)` 暴露（`DesktopBrowserGuests` 只有 acquire/release/bind），所以「带 Cookie 的读取」只能借面板里的页面做。

## 2. 准入四问

| 问题 | 回答 |
| --- | --- |
| 这是页内动作还是面板/宿主控制？ | 混合：页面只做**一次只读的 `fetch`**（带自己的 Cookie），宿主负责校验与写盘。页面没有可见变化，也不读 `document.cookie`（HttpOnly 值对页面脚本本来就不可见）。 |
| 可逆吗？ | 写盘可逆（文件可删；重名不覆盖，`reserveTarget` 加序号）；页面状态不变，可反复重试。 |
| 失败能确定"没执行"吗？ | 能：URL 预检、配置开关、策略钩子、页面 stage、字节数与 sha 校验都在写盘前/中判定；失败回 `download_failed` 并说明"没保存任何东西"，成功才落文件。 |
| 会不会抢人的控制权？ | 需要一次逐站点确认（`actionClass:"download"`，页面会话模式文案明确写「用当前页面的登录态…读取并保存」）；**默认关闭**，用户先在设置里开 `downloads.pageSession`；该命令是读类型，人工相位（接管/验证）下不抢相位；只借当前标签的登录态，Cookie 值不经过模型、不落到宿主。 |

## 3. 设计

### 3.1 页面侧（`plugin/inject/pagedownload.js`）

- 单函数 `async function dshPageDownload(input)`（与 `wait.js` 同风格：注入体只有一个顶层声明，避免 SyntaxError），返回值一律 `JSON.stringify`。
- `fetch(url, { credentials:"include", redirect:"follow", cache:"no-store", headers:{accept:"*/*"} })`；成功读 `content-type` / `content-disposition` / `arrayBuffer()`。
- **先判大小再编码**：字节数超过 `maxBytes` 直接回 `too_large`（避免 8 MB 文件先变成 11 MB base64）。
- 分块 0x8000 拼 binary → `btoa`；成功回 `{ok:true,status,finalUrl,mime,disposition,bytes,base64}`。
- **不在页面侧算 sha**：http 页面不是安全上下文，`crypto.subtle` 不可靠；sha256 由宿主对收到的字节重算。
- 失败分三类：`http`（带 status/finalUrl）、`too_large`、`page_fetch`（CORS/CSP/网络在页面里不可区分，文案如实说"页面读不到"）。

### 3.2 桥与面板

- 新命令类型 `pageDownload`，加入 `READ_TYPES`：读类型，命令丢失按 `bridge_timeout`（可重试），不会误报 `action_unknown`（不产生不可逆副作用）。
- 源码通过 `pageDownloadSource()` 随命令 `params.source` 下发；`plugin/apply.js` 的 `sources` 同时注册 `/source?name=pageDownload`。
- `plugin/client.js`：`CLIENT_REV` 68 → 69；`runCommand` 在 `eval` 分支后处理 `pageDownload`，`withTimeout(..., 60s)` 包裹 `guest.evaluate("(<source>)(<params>)")`；`tab` 参数复用 TICKET-064 的定向路由（读目标标签的会话）。
- `plugin/tools.js`：`browser_download` 新增 `withPageSession`（boolean，默认 false）与 `tab`；`pageDownloadOne()` 负责发命令并把页面 stage 翻译成可操作文案（401/403 → "去面板里登录再试"；`page_fetch` → "同源或 CORS，CSP 也可能拦"；超限两个数字都写）。

### 3.3 宿主写盘（`plugin/downloads.js` 的 `savePageSessionBytes`）

- URL 仍过 `assertDownloadable`（只 http/https、默认拒本机地址）。
- 上限：`min(downloads.maxBytes, PAGE_SESSION_MAX_BYTES = 8 MiB)`——base64 约 1.34×，留在桥 32 MiB body 限制内。
- 校验顺序：Buffer → 非空 body → 页面自称字节数与实际一致 → 超限 → HTML 冒充文档（登录墙最常见；`text/html` 且 URL 扩展名是文档类 → 拒绝并说明"拿到的是登录页不是文件"）→ `checkDownload` 策略钩子 → 文件名清洗 + 重名加序号 → 写盘 → **宿主重算 sha256**。
- 回执带 `via:"page-session"`、`finalUrl`、字节数、sha256；批量逐项继续并如实汇报失败项，全失败回 `download_failed`。

### 3.4 配置（用户可见开关）

```yaml
    downloads:
      pageSession: false
```

- `downloads.pageSession`（boolean，默认 `false`）：允许 `browser_download({ withPageSession: true })` 借当前面板页面的登录态读文件。**默认关**：借 Cookie 是用户决定，不是工具的默认行为。
- 生效方式：改后重载。
- 关着时传 `withPageSession:true` 直接回 `download_rejected` / stage `disabled`，**零审批、零请求**。
- 配置叶子字段 24 → 25；YAML 顶层仍 15；`plugin/config.js`、`plugin/index.js`、`plugin/apply.js`、两份 README 与设置页表格同步。

### 3.5 已知边界

- 只对**同源**文件有效；跨源必须站点返回精确 `Access-Control-Allow-Origin: <页面源>` + `Access-Control-Allow-Credentials: true`。302 到 CDN 的下载多半读不到。
- 页面 CSP `connect-src` 可以封路；错误文案会提示 CORS/CSP 两种可能。
- 信任边界变成「页面给什么字节就存什么字节」：页面脚本可以伪造响应，所以仍要用户确认、宿主重算 sha，并把它当"页面说的文件"，不当作比页面更可信的来源。
- 原文件 8 MiB 上限（base64 经桥传一次，不进模型上下文）。
- 人工相位仍按会话判定（不 per-tab）。

## 4. 证据

- 单测：`plugin/test/page-download.test.mjs` **23 例**（成功/审批/配置关/本机地址/401/403/page_fetch/too_large/谎报字节/HTML 冒充/空 body/桥错/批量部分失败/上限截断/tab 透传/普通下载不碰页面路径；页面脚本在假 `fetch` 下验证 credentials、分块 base64、404、throw、超限、空 url、MIME 归一）。
- 其它单测：`approvals.test.mjs` 加 page-session 文案 3 例；`config.test.mjs` 加默认值/开启/reader/null 与类型错误 2 例；`multitab.test.mjs` 把 `browser_download` 列入页面工具。
- 全量：477 → **501/501**。
- 门禁：`node tools/check-docs.mjs` 七项（配置叶子 25、工具 20、YAML 15、打包清单 9 个 inject + 16 个宿主模块）。
- 真机：`docs/cases/038-page-session-download-cases.md`（登录态下载成功带 `via`、普通下载 401 对照、未登录文件文案、关闭开关的拒绝）。
- 版本：1.5.30；工具仍 20（只加参数）、错误码仍 21（复用 `download_rejected` / `download_failed`）。1.5.30 已装机（406,867 B / 34 文件 / sha256 `DAF24265…`），真机 M0–M6 全部通过（`docs/cases/038`）。

### 4.1 验收期发现

1. **开关关着时是真正的「零动作」**：M0 在执行前就拒绝（`stage:"disabled"`），不弹确认条、不发任何请求（夹具日志无该 URL）；单测断言 `approvals === 0`、`pageDownload === 0`。
2. **`downloads` 属于 `restart` 类配置**：真机验收前重启了两次 DSH——先换 `CLIENT_REV 69` 的客户端 bundle，再让 `downloads.pageSession: true` 生效；只重装 tgz 或只切插件启停都不行。
3. **审批沿用 `download` 类**：页面会话下载与普通下载共享「每站点首次写动作确认」的授予；`target.pageSession:true` 只影响确认条文案，回执 `via:"page-session"` 是两种通道的唯一区分。
4. **页面侧读失败无法细分 CORS / CSP / 网络**（探针 Q3/Q4 已证实浏览器不给区分信息）：统一 `page_fetch` + 一句同时提示同源/CORS 与 CSP 的引导文案。
5. **单 URL 全失败沿用批量文案**：`Nothing was downloaded: the batch was refused before any transfer (1 url(s)).` 是 1.5.27 批量路径的既有措辞，单文件读起来略怪但不影响语义；本 ticket 刻意不改，避免把发布改动扩到下载文案。

## 5. 不做

- 不做宿主原生 `session.fetch` 通道（需要 DSH 上游开口；探针已记录为 NO-GO）。
- 不把文件字节交给模型搬运（不新增"读成 base64 返回"的工具形状）。
- 不做跨源 CORS 伪装、不绕 CSP、不重放页面自己的下载行为。
- 不做自动登录、不管理凭据、不读取 Cookie 值。
- 不改普通下载（默认仍不带 Cookie）的语义与文案。

## 6. 验收清单

- [x] 页面侧单函数读文件（credentials include、编码前限流、分块 base64、不依赖 crypto.subtle）
- [x] 桥新增 `pageDownload` 读命令 + 客户端分支（`CLIENT_REV` 69）
- [x] 宿主 `savePageSessionBytes` 全量校验 + 策略钩子 + 重算 sha256 + `via` 回执
- [x] 配置 `downloads.pageSession` 默认关，关闭时零审批零请求
- [x] 单测 501/501、check-docs 七项全绿
- [x] 1.5.30 打包装机 + 真机证据（case 038）
- [x] 发布（commit 4f843e / tag v1.5.30 / Release 462015222 / 仓库简介）
