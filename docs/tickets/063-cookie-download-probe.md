# TICKET-063 带 Cookie 的下载通道：可行性探针

状态：✅ 探针完成（2026-11-28）· 阶段 B3「高风险」，结论与证据见 `docs/research/2026-11-28-cookie-download-probe.md`
日期：2026-11-28
相关：SPEC-004 §6 B3「带 Cookie 的下载通道（必须单独规格 + 用户可见的关闭开关）」；TICKET-061 批量下载

## 1. 问题

现在的 `browser_download` 走**宿主侧 fetch**：没有页面 Cookie，下载不了「登录后才可见」的文件（导出报表、我的发票、后台附件）。但登录态是用户自己的资产，不能为了让 agent 下载就把 Cookie 搬出浏览器会话。

本探针只回答一个问题：**在下面的硬约束下，能不能让下载带上页面会话的登录态，同时 Cookie 值永远不离开浏览器会话？**

硬约束（来自 ADR 与 SPEC-004）：

1. Cookie 值不进入插件宿主、不进入模型上下文、不落盘；
2. 不改页面、不新开可见窗口、不绕过站点自身的访问控制；
3. 失败时能明确说「什么都没保存」；
4. 一旦做成能力，必须有用户可见的关闭开关与「用你的登录态」的确认文案。

## 2. 探针问题

| # | 问题 | 判定标准 |
|---|---|---|
| Q1 | 页面上下文里 `fetch(url, {credentials:'include'})` 能否读到同源、需要登录的文件？ | 带 Cookie 200 + 字节完整；不带 Cookie 401（证明差异来自会话） |
| Q2 | 能读到的字节能否从页面回到宿主（`browser_eval` 返回值），大文件会怎样？ | 测 100 KB / 1 MB 的 base64 长度、往返耗时、是否被 `eval` 上限截断 |
| Q3 | 跨源（页面在 A 源、文件在 B 源）时，Cookie 与 CORS 的边界是什么？ | 无 CORS 头 → 不可读（明确报错）；有 CORS + `Access-Control-Allow-Credentials` → 可读且 Cookie 随请求发送 |
| Q4 | 站点 CSP `connect-src` 会不会挡住这条路径？ | 有 `connect-src 'none'` 时明确失败；失败信息可解释 |
| Q5 | 宿主侧有没有更干净的通道（Electron `session.fetch` 带 guest partition 的 Cookie）？ | 检查 DSH 宿主暴露面；若插件拿不到 guest session/partition，则此路当前不可行，需宿主改 |
| Q6 | 安全语义是否站得住？ | Cookie 值不出页面；但页面伪造字节是本路径的信任边界，需要确认文案与开关 |

## 3. 决策标准

- **GO（探针通过）**：Q1 通过 + Q2 证明可控（分块或大小上限）+ Q3/Q4 边界可明确报错 → 另开实现 ticket，设计成 `browser_download` 的新参数（`withPageSession: true`）或独立 `browser_fetch`，默认关闭、确认条写「用你的登录态读取并保存」。
- **NO-GO / 需宿主支持**：若 Q5 是唯一可行路径且插件拿不到 guest session，则记录为「等宿主开口子」，不做产品能力。
- 任何情况下不在本 ticket 里加用户可见工具或配置；探针只用现有 `browser_eval` 与本地测试服务。

## 4. 探针方法

1. 本地测试服务（`tmp/probe-cookie-server.mjs`，仅 127.0.0.1）：
   - `GET /login`：`Set-Cookie: probe_session=ok; Path=/; SameSite=Lax`；
   - `GET /protected.bin`：有 Cookie → 200 + 固定字节（含 Content-Disposition）；无 → 401；
   - `GET /cors-page`：从另一个源（第二端口）提供页面，便于跨源测试；
   - `GET /csp-page`：带 `Content-Security-Policy: connect-src 'none'`。
2. 用 `browser_open` 打开 `/login`（浏览器会话里种下 Cookie），再用 `browser_eval`：
   - `await fetch('/protected.bin',{credentials:'include'}).then(async r=>({status:r.status,len:(await r.arrayBuffer()).byteLength}))`；
   - 不带 `credentials` 对照；
   - 100 KB / 1 MB 文件的 base64 长度与耗时；
   - 跨源（A 页面 fetch B）、CSP 页面。
3. 检查宿主：`app.asar` 中 `DesktopBrowserGuests` 的公开方法（acquire/release/bind）与 `will-download` 拦截；确认插件拿不到 guest partition / `session.fetch`。
4. 记录回执原文与结论，写 `docs/research/2026-11-28-cookie-download-probe.md`。

## 5. 不做

- 不加 `browser_*` 工具、不加配置、不改 `browser_download` 行为；
- 不导出 Cookie、不写 Cookie 到文件、不让 Cookie 进模型上下文；
- 不试图绕过 CORS / CSP / 站点访问控制；
- 不评估「带 Cookie 的跨站 POST」等写风险场景。

## 6. 验收清单

- [x] 探针服务与 6 个问题的回执证据（含失败路径）——`docs/research/2026-11-28-cookie-download-probe.md`
- [x] 宿主暴露面结论：`DesktopBrowserGuests` 只有 `acquire`/`release`/`bind`，插件拿不到 guest `session.fetch`（需宿主改）
- [x] GO / NO-GO：**GO（页面会话 fetch，带约束）**；宿主原生通道 NO-GO（等宿主开口）
- [x] 报告、ticket 状态、PROGRESS / docs 索引更新

## 7. 结论（2026-11-28）

- **可行路径**：面板内 `fetch(url,{credentials:'include'})` → 分块回传宿主 → 写盘。Cookie 值不离开浏览器会话；同源用得好，跨源需站点 CORS（精确源 + credentials），CSP `connect-src` 可封路。
- **不可行/需等待**：宿主原生 `session.fromPartition(partition).fetch` 未暴露给插件；这是更干净的长线方案。
- **实现前提**：新 ticket；`browser_download` 增可选 `withPageSession`（默认关闭）+ 配置开关 `downloads.pageSession` + 确认文案「用当前页面的登录态读取并保存」；错误细分登录态不足 / CORS / CSP / 超限；失败必须能说「什么都没保存」。
- **信任边界**：页面可伪造字节（覆盖 `window.fetch`），产品文案必须写明内容来自页面会话，不是插件担保。
- 探针未改任何产品行为：无新工具、无新配置、无版本变更。
