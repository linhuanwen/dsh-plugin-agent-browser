# 带 Cookie 的下载通道：可行性探针（2026-11-28）

- 对应工单：TICKET-063
- 目的：只回答「能不能让下载带上页面会话的登录态、同时 Cookie 值不离开浏览器会话」，不实现产品能力
- 环境：DeepSeek Harness Desktop（宿主 `0.2.2-rc.5`）、右侧栏浏览器面板、1.5.28
- 方法：本地探针服务（`tmp/probe-cookie-server.mjs`，两个临时端口 = 两个源），用 `browser_open` 种 Cookie、`browser_eval` 在页面上下文执行 `fetch`；宿主暴露面用 `app.asar` 静态检查

## 结论摘要

| # | 问题 | 结论 |
|---|---|---|
| Q1 | 页面上下文 `fetch(...,{credentials:'include'})` 能否读到需要登录的同源文件 | ✅ 能：带 Cookie `200 + 1024 B`；不带 Cookie `401`；`document.cookie` 为空（HttpOnly） |
| Q2 | 字节能否回到宿主、大文件代价 | ⚠️ 页面内 fetch 很快（1 MB：fetch 6ms、`btoa` 3ms、base64 1,398,104 字符），但 **`browser_eval` 结果上限 30000 字符**（≈22 KB 解码），100 KB 文件会被截断；真实下载必须走桥的专用命令通道（模型不参与传输） |
| Q3 | 跨源边界 | ⚠️ 仅当站点明确返回 `Access-Control-Allow-Origin: <页面源>` + `Access-Control-Allow-Credentials: true` 时可读；否则请求会带上 Cookie（服务端日志可见）但响应不可读（`TypeError: Failed to fetch`） |
| Q4 | CSP 会不会挡 | ⚠️ 会。页面 `Content-Security-Policy: connect-src 'none'` 下同一个 fetch 直接 `Failed to fetch` |
| Q5 | 宿主是否有更干净的原生通道 | ❌ 当前宿主没有：`DesktopBrowserGuests` 只暴露 `acquire`/`release`（IPC `browserAcquire`/`browserRelease`）与 `bind`，guest partition 的 `session` 留在主进程；插件宿主只有 `configEditor`/`hmr`/`tools`/`slots`，拿不到 `session.fromPartition(...).fetch` |
| Q6 | 安全语义 | ✅「Cookie 值不离开浏览器会话」成立；⚠️ 信任边界变成「页面给什么字节就存什么字节」，需要文案与开关 |

**判定：GO（页面会话 fetch 路径可行，但必须带约束实现）；宿主原生通道 NO-GO（等 DSH 宿主开口）。**

## 证据原文

### Q1 同源 + 登录态

```text
browser_open {url:"http://127.0.0.1:2468/login"}
→ Opened … — 探针登录页            # 响应 Set-Cookie: probe_session=ok; Path=/; SameSite=Lax; HttpOnly

browser_eval {script:"fetch('/protected.bin?size=1024',{credentials:'include'}).then(…arrayBuffer…)"}
→ {"status":200,"len":1024,"first":[7,38,69,100]}

browser_eval {script:"Promise.all([fetch('/protected.bin?size=1024',{credentials:'omit'}),document.cookie])"}
→ {"omit":{"status":401},"cookieVisibleToScript":""}
```

探针服务日志（`tmp/probe-cookie-server.mjs`）：

```text
GET /protected.bin?size=1024 cookie=probe_session=ok origin=-   → 200
GET /protected.bin?size=1024 cookie=-                          → 401
```

要点：带不带 Cookie 的结果差异来自浏览器会话本身；`document.cookie` 为空说明 HttpOnly Cookie 对页面脚本也不可见——插件注入的 `fetch` 用的是浏览器 Cookie 罐，**Cookie 值不经过页面脚本、更不经过宿主或模型**。

### Q2 传输代价与 eval 上限

```text
1 MB：fetchMs 6、base64Ms 3、base64Length 1,398,104
100 KB：页面返回 SHA-256 = 65c5a086be2f3e33d9c7e7e58d6f909f47ebbf0cdc1edb4665c1c2d95d745252
        本机 Node 对同一 payload 计算 = 65c5a086…d745252（一致，字节无损坏）
browser_eval {maxChars:500, script:"…100KB → base64…"}
→ "…" （result cut at the character budget）
```

`browser_eval` 的结果预算：默认 `limits.evalMaxChars`（8000），工具夹到 200–30000 字符。因此：

- **不能用 eval 搬文件**（22 KB 上限 + 全部进模型上下文）；
- 走桥的专用命令即可绕开模型：`browser_upload` 已经在反方向一次性传过最多 4 MiB 的 base64（宿主 → 面板），同一 HTTP 通道对称，面板 → 宿主同样可以分块传，模型只看到「保存成功 + 路径/sha/大小」。

### Q3 跨源（页面在 A 源，文件在 B 源）

```text
A = http://127.0.0.1:2468, B = http://127.0.0.1:2469（同 127.0.0.1 cookie 罐）

fetch('http://127.0.0.1:2469/cross.bin',{credentials:'include'})            → TypeError: Failed to fetch
fetch('http://127.0.0.1:2469/cross.bin?cors=1',{credentials:'include'})     → {"ok":true,"status":200,"len":2048}
```

服务端日志显示两次请求都到达了 B，且都带了 `probe_session=ok`；差别只在 B 是否返回：

```text
Access-Control-Allow-Origin: http://127.0.0.1:2468
Access-Control-Allow-Credentials: true
```

含义：跨源可读的前提是站点**自己**允许（精确回显源，不能用 `*` 配 credentials）。大多数「导出报表」是同源接口（可以），但 302 跳到 CDN 的下载会因最终响应跨源而不可读（除非 CDN 允许 CORS）。

### Q4 CSP

```text
browser_open {url:"http://127.0.0.1:2468/csp-page"}   # Content-Security-Policy: connect-src 'none'
browser_eval {script:"fetch('/protected.bin?size=1024',{credentials:'include'})…"}
→ {"ok":false,"name":"TypeError","message":"Failed to fetch"}
```

站点 CSP 可随时关掉这条路，必须在错误文案里区分「被 CSP 拦」与「登录态不足」。

### Q5 宿主侧通道

`app.asar` 静态检查：

```text
DesktopBrowserGuests: acquire(owner, workspace) / release(owner, id) / bind(window, attachInput)
IPC: browserAcquire / browserRelease
configureSession(): session.fromPartition(partition) → webRequest 钩子 + will-download 阻止
插件宿主 ctx：configEditor / hmr / tools / slots（无 Electron session）
```

结论：guest partition 的 Cookie 罐留在主进程，插件拿不到 `session.fetch`。若 DSH 暴露一个 `browserGuests.fetch(owner, workspace, url)`（内部 `session.fromPartition(partition).fetch`），就能**原生**带 Cookie 下载且完全绕开页面 JS/CORS/CSP、也无需碰 Cookie 值——这是更干净的长线方案，但需要宿主改。

### Q6 安全语义

成立的部分：

- Cookie 值不出浏览器会话（HttpOnly 对页面脚本也不可见；我们只读响应字节）；
- 不安装任何页面钩子、不改 DOM、不新增可见窗口；
- 失败可解释（401 / CORS / CSP / 大小超限可区分）。

需要写进产品边界：

- 信任边界从「插件保证内容真实」变成「页面给什么就存什么」——页面脚本可以覆盖 `window.fetch` 返回伪造字节，或把别人的内容冒充成文件；确认文案必须写「用当前页面的登录态读取并保存」；
- 跨源只在站点允许 CORS 时可用；CSP 可封路；
- 只能在面板真在跑的时候用（需要页面上下文），面板关闭就失败；
- 大文件必须分块 + 上限，且要有「什么都没保存」的失败语义；
- 需要独立的用户可见开关（默认关闭）+ 首次触站确认，符合 SPEC-004 B3「高风险能力必须单独规格 + 开关」。

## 建议（供下一步决策）

1. **另开实现 ticket（暂记 TICKET-065）**：`browser_download { withPageSession: true, … }`（或独立 `browser_fetch`），默认关闭、配置开关 `downloads.pageSession`，走「面板内 fetch + 分块回传 + 宿主写盘」；成功回执带 `via:'page-session'`、`finalUrl`、字节与 sha256；错误细分 `page_session_*`。
2. **同时向上游要宿主能力**：`session.fromPartition(partition).fetch` 暴露成 host 调用，做成「无 JS / 无 CORS / 无 CSP」的原生下载通道，再评估是否替换页面路径。
3. 在实现之前，`browser_download` 的现有文案保持「没有页面 Cookie」不变，避免误以为已支持登录态下载。

## 已知边界（探针本身）

- 只测了 `GET`；没有测 POST 表单导出、带 `Content-Disposition` 的复杂跳转、超大文件流式读取；
- 只测了 127.0.0.1 上的自建服务，未在真实登录站点取样；
- Cookie 罐里同时出现宿主自身的 `ab=…` Cookie（DSH 注入），不影响结论，但说明 guest session 确实持有额外 Cookie；
- `browser_eval` 的 30000 字符上限是工具层设计，不是桥的传输上限。
