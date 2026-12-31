# 工单 076：面板重载后回到空白页——目标上报与内存恢复

**状态**：✅ `memory` 部分已实现并发布（2.4.0，2026-12-03，提交 `18aa489`；正式版真机复验通过，见 §5 真机记录；`disk` 模式仍按约定推迟）· **来源**：用户 m00621「按照现在这个写tickets」· **规格**：[006-handoff-and-resume-spec.md](../spec/006-handoff-and-resume-spec.md) §4.2 / §6.2 / §6.3 / §7

## 1. 缺口

面板是 `keepMounted` 的（`client.js:5113`），但这只保证不在切换对话时销毁。以下任一情况仍会重挂：

1. 改插件配置后 DSH 重载插件；
2. 关掉侧栏再打开；
3. 标签被 `keepMounted` 重挂；
4. DSH 重启（本期不覆盖，见 §4）。

重挂的结果是 `new TabStore(...)`（`client.js:3800`）从零开始：**一个标签都没有**，人得重新输入地址。宿主侧的 `#states`（`bridge.js:179`）明明还记着「谁在开车」，面板却不知道车停在哪——相位说 `agent`，页面是空白，下一次 `browser_snapshot` 拍的是 `about:blank`。

人的 Cookie 和登录态没有丢（还在 profile 里），丢的只是「在哪一页」。这与 TICKET-070 的模式表要跨重挂保留是同一类问题：**宿主有的状态，面板重挂后要拿得回来**。

## 2. 准入四问

| 问题 | 回答 |
|---|---|
| 谁会做 | 改完配置重载插件的人、关开侧栏的人、多标签并行且被人接管过的人 |
| 可逆吗 | `resume.mode=off` 与 2.3.1 完全一致；记录只在内存，进程退出即无；设置页有「清除恢复记录」 |
| 失败可判吗 | URL 非法/超时/无记录 → 空白页 + `details.resume_failed`，不报错、不新增错误码 |
| 会放大副作用吗 | 只存 URL/标题/active；不存 Cookie、表单值、请求体、截图；恢复后仍重过 scheme 策略与审批，不自动执行动作 |

## 3. 根因与修法

### 3.1 宿主：`POST /target` 与 `GET /resume`（`plugin/bridge.js`）

新增一张与 `#states` 同生命周期的表：

```js
/** @type {Map<string, { at: number, tabs: Array<{id,url,title,active}> }>} */
#targets = new Map()
```

- `POST /target`（面板→宿主）：body `{sessionId, at, tabs}`。校验：只收 `http:`/`https:`（与 `plugin/policy.js` 的 scheme 策略同口径），单会话 ≤5 个标签，URL ≤2048 字符；非法项**静默丢弃**，不报错——恢复是尽力而为。写表后 `#wake()` 不需要，这不是命令。
- `GET /resume?session=<id>`：返回 `{mode, at, tabs}`；无记录 `{mode: 'memory', tabs: []}`；`mode` 来自配置 `resume.mode`。`off` 时也返回空表。
- `POST /resume` 带 `{clear: true}`：清空整张表，返回 `{cleared: n}`；设置页「清除恢复记录」复用这个路由，面板不用关心。
- 清理：会话结束/关闭时随 `#states` 一起删（`bridge.js` 里已有按 session 清理的位置，加一行即可）。

为什么不用 `/state`：`/state`（`bridge.js` 的 `/state` 路由）是给工具调用问「谁在开车」的读接口，返回的是相位与模式；目标列表是「上次停在哪」，更新频率高（每次导航都可能变），放一起会让那条读路径变重。分路由也方便将来 disk 模式只替换存储层。

### 3.2 面板：上报（`plugin/client.js`）

`TabStore.snapshot()`（`client.js:3125`）已经给出 `{tabs:[{id,title,url,active}], active}`，只差上报：

- `activate()`、`create()`、`drop()`、导航提交（`loadURL` resolve 处）各调一次 `reportTarget()`；
- `reportTarget()` 内部 500ms 节流（尾触发，保证最后一次一定发出），body 用 `snapshot().tabs` 去掉空 URL；
- 失败静默（`report('target failed', …)` 只进面板日志，不打扰人）。

### 3.3 面板：恢复（`plugin/client.js`）

在 `client.js:3806` `tabsRef.current = store` 之后、命令循环开始之前：

1. `resume.mode === 'off'` → 跳过；
2. `GET /resume?session=`，1500ms 超时；
3. 无记录/超时 → 什么都不做（空白页，与 2.3.1 一致）；
4. 有记录 → 取 `active: true` 的那条，`store.create()` 后 `tab.guest.loadURL(url)`；`loadURL` 前用 `plugin/policy.js` 重新校验 scheme（宿主已经过滤过一次，面板不信任宿主之外的输入）；
5. 失败：保留空白页，记 `state.resumeFailure = 'navigation_failed'`，等第一条快照时上报 `details.resume_failed = true`；
6. 成功：记 `state.resumed = true`，**只标记一次**。

### 3.4 惰性标签

spec 允许「其他标签首次切换时才 `loadURL`」。实现上不给未激活的标签建 guest（`create()` 会 `guest.mount()`，代价是整棵 WebView）：

- `TabStore` 增加 `pending: Array<{id,url,title}>`；
- `snapshot()` 把 pending 合进 `tabs`（`active: false`，`restored: false`），`browser_tabs list` 因此仍能看到它们；
- `activate(id)` 命中 pending 时：先 `create()` 再 `loadURL`，成功后才从 pending 删除并激活；失败保留 pending 并报 `tab_not_found` 同款错误；
- `MAX_TABS` 计入 pending，恢复超过上限的部分直接丢弃（不报错）。

### 3.5 标记与渲染

- 命令结果里新增 `resumed: true` / `resume_failed: true`（只出现在恢复后的第一条 `snapshot` 上）；
- `tools.js:557` 的头部按现有 `warned` / `dialogs` 同一位置追加一行：`Page restored after the panel reloaded; form values, scroll position and POST state were not restored.` 或 `Page could not be restored (navigation_failed); the panel is blank.`；
- `browser_timeline` 记 `resume` 条目（`loaded` / `skipped` / `failed`），与 TICKET-075 的 `handoff` 条目并列。

### 3.6 配置与设置页（X2）

`plugin/config.js` DEFAULTS 增加：

```js
resume: { mode: 'memory', ttlHours: 24 }
```

`plugin/index.js` 的 schema 加 `resume.mode` 枚举（`memory|disk|off`）与 `ttlHours`（1–168；本期只对将来的 disk 生效，README 里写明）；`plugin/apply.js` 设置页加「重载恢复」三档单选与「清除恢复记录」按钮（调 `POST /resume {clear:true}`），归类为可热生效。

## 4. 不做

1. **不做 `disk` 恢复**（用户 m00571 拍板）：DSH 重启回到空白页；`resume.json` 的设计留在 spec §4.2 R5，2.4.2 再起。
2. **不恢复滚动位置、表单值、POST 跳转、历史栈**；`back/forward` 恢复后为空。
3. **不恢复后自动执行任何动作**（不自动 snapshot、不自动补输入）。
4. **不做跨会话恢复**：一个 session 只认自己的目标表。
5. **不新增错误码**，失败一律 `details.resume_failed`。

## 5. 验收清单

- [x] V4：改插件后重载面板，3s 内活动标签回到原 URL；`browser_tabs list` 能看到未激活的 pending 标签
- [ ] V5：目标表为空/URL 非法/超时，面板空白且无报错；第一条 snapshot 带 `resume_failed`
- [x] V7：`resume.mode=off` 时不发 `GET /resume`，行为逐字节等于 2.3.1
- [x] `/target` 校验：`file:`/`about:`/`data:` 被丢弃、第 6 个标签被丢弃、2048 字符截断
- [x] 单测：`/target` 写入与清理、`/resume` 三种返回、pending 激活、`resume.mode=off`
- [x] 配置三处同步；`node tools/audit.mjs`、`node tools/check-docs.mjs`、全量单测全绿
- [x] README（用户侧）补「重载恢复」一段：能恢复什么、不能恢复什么

> 真机记录（2026-12-03，临时 2.3.2-m6.0 包）：V4 通过——关掉并重开右侧「浏览器」页签后，活动标签在 3s 内回到原 URL，`browser_tabs list` 同时列出 2 个标签（t1 未激活、t2 活动）。V7 通过——恢复模式改 `off` 后重开面板，bridge 日志没有新的 `GET /resume`，面板空白。V5 的空目标路径观察到「空白且不报错」；非法/超时与 `resume_failed` 头由 bridge/timeline 单测覆盖，未单独做真机断网。临时安装包已移除，DSH 配置里的恢复模式已改回 `memory`。
>
> 正式版复验（2026-12-03，官方 2.4.0）：侧栏重开通过，快照头出现 `Page restored after the panel reloaded…`，地址栏出现「已恢复」chip（hover：表单值和滚动位置未恢复）。禁用再启用插件后发现目标表随旧 `Bridge` 一起丢失，已把目标表改为宿主进程级共享 Map，并补「a reloaded host still remembers the tab strip」回归测试；复验时插件禁用/启用后重开面板，测试页恢复成功。注意插件自带的临时静态服务会随插件停止，用它测恢复会得到 `navigation_failed`；换独立服务器即可验证。
