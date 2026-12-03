# 2.4.0 发布说明

2.4.0 是两个功能工单的正式发布：**交接摘要 v2（TICKET-075）** 与 **面板内存恢复（TICKET-076）**。前者让「用户把浏览器交还」不再只留一行现状，而是留下一次可继续的交接：变化了什么、人做了什么、停在哪一页；后者让面板重挂载后能回到原来的页面，而不是把 agent 留在空白页前面。

这一版新增 4 个配置键（共 32 个），工具仍 20 个，错误码仍 21 个。恢复只做内存模式，磁盘模式按约定推迟到 2.4.2。

## 1. 发布物

| 项 | 值 |
| --- | --- |
| 包 | `dsh-plugin-agent-browser` @ **2.4.0** |
| 版本 | **2.4.0** |
| 产物 | `dist/dsh-plugin-agent-browser/dsh-plugin-agent-browser-2.4.0.tgz`，465,963 B / 37 文件；sha256 `d86d2147348e1277321d13c44a0aef053d0a8792eec2429f186e55562a0bab20` |
| 单测 | **635 / 635** |
| 单测文件 | 57 |
| 配置字段 | 32（新增 `handoff.enabled`、`handoff.maxChars`、`resume.mode`、`resume.ttlHours`） |
| 工具 | 20（未变） |
| 错误码 | 21（未变） |

改动的源文件：

- `plugin/client.js` —— `buildHandoffDigest()`（差异、人类动作、渲染预算）、基线采集与操作采集、`handBack()` 走 v2、`TabStore.pending`、`planResume()`、面板 `boot()` 恢复与 `ready` 队列、`/target` 上报、恢复标记、设置页新增「交还与恢复」组与「清除恢复记录」按钮；`CLIENT_REV` 78 → 79。
- `plugin/bridge.js` —— `#targets` 存储、`/target`、`/resume`、清除路由、`setPhase` 接受 `digestData` 并保存联合形状；`HOST_REV` 44 → 45。
- `plugin/tools.js` —— `browser_snapshot` 输出 `digest` 保持字符串并新增可选 `digestData`，追加恢复提示行；时间线写入 `handoff` / `resume` 条目。
- `plugin/timeline.js` —— 条目保留 `data` 对象。
- `plugin/config.js`、`plugin/index.js`、`plugin/apply.js` —— `handoff` / `resume` 默认值、校验、schema 与设置页字段映射。
- 新增测试文件：`plugin/test/handoff.test.mjs`、`plugin/test/tab-store.test.mjs`、`plugin/test/resume.test.mjs`、`plugin/test/target.test.mjs`；另补 `bridge` / `config` / `settings-coverage` / `timeline` 用例。
- `dist/dsh-plugin-agent-browser/README.md` —— 新增「交还摘要与面板恢复」一节，补 YAML 示例、配置表、设置页分组与隐私说明。

两个关键取舍：

- **兼容靠数据形状，不靠版本协商**。`/health` 不带插件版本，面板和宿主可以是先后加载的两份字节；宿主只认 `digestData.v === 2`，否则退回旧字符串。旧面板配新宿主、新面板配旧宿主都不需要握手。
- **恢复记录只存内存**。面板重挂载、插件重载是真实痛点；跨宿主重启的磁盘恢复需要 TTL、清理与隐私边界，单独在 2.4.2 做，而不是在这版夹带。

## 2. 安装 / 升级

1. `plugin_manager remove_bundle target="dsh-plugin-agent-browser"`（同版本号重装会报 `already-installed`；从 2.3.2-m6.0 测试包升级也必须先移除）。
2. `plugin_manager install_bundle target="…/dsh-plugin-agent-browser-2.4.0.tgz"`。
3. **刷新 DSH 页面**：`CLIENT_REV` 78 → 79，旧 bundle 被浏览器缓存时设置页不会出现新分组，面板也不会走恢复流程。

YAML 不需要改：四个新键都有默认值。显式写出的最小示例：

```yaml
handoff:
  enabled: true
  maxChars: 600
resume:
  mode: memory   # memory | disk | off（disk 目前等同 memory，2.4.2 才落盘）
  ttlHours: 24
```

## 3. 行为变化

| 之前 | 现在 |
| --- | --- |
| 交还摘要只有一行现状（标题 · URL · refs · 首行） | 基线快照 + 交还快照做 diff，列出新增/消失的控件、人类点击与输入（不存输入值）、console/network 尾巴；默认 600 字符，超预算按 network → console → typed → clicks → changed 的顺序丢弃，并提示 `(+N more in browser_timeline)` |
| 没有基线时摘要为空或只有现状 | 明确写 `baseline unavailable`，保留 URL 与人类动作，`hint: continue` |
| 页面没有可见变化时可能只剩 `hint: continue` | 统一输出 `no visible change` |
| 摘要经过 `POST /phase` 只能是字符串 | 可同时携带 `digestData` v2；宿主存 `{v,text,data}`，`takeDigest()` 原样返回，工具层再拆成字符串 + `digestData` |
| 面板重挂载后是空白页，宿主相位却仍是 agent | 内存恢复：重开活动标签，其余标签以 `pending` 出现在 `browser_tabs list`，按需加载；首条结果带 `resumed` / `resume_failed` 标记；恢复后地址栏显示「已恢复」chip（hover 说明表单值和滚动位置未恢复） |
| 设置页没有交还/恢复项 | 新增「交还与恢复」组（4 个字段）与「清除恢复记录」按钮 |
| 配置字段 28 | 32 |
| `CLIENT_REV` 78、`HOST_REV` 44 | `CLIENT_REV` 79、`HOST_REV` 45 |

## 4. 新增的测试

套件从 587 例 / 53 文件增至 **635 例 / 57 文件**（新增 48 例）。四个新文件分工：

- `handoff.test.mjs`（13 例）—— v2 差异、人类动作去值/密码丢弃、预算丢弃顺序、两个 120 字符极限、缺失基线、快照失败降级、`no visible change`、时间线与控制台/网络尾巴。
- `tab-store.test.mjs`（8 例）—— pending 列表、按需激活、导航失败保留 pending、上限计入 pending、关闭/销毁、重复 id。
- `resume.test.mjs`（3 例）—— 优先恢复 active 标签、非 http(s)/空/垃圾项丢弃、无可恢复项返回空计划。
- `target.test.mjs`（3 例）—— 上报前刷新地址、刷新失败保留缓存地址、销毁的 store 不上报。

另补：`bridge.test.mjs` 的 `/target` 校验/五标签上限/空记录/off 模式/清除/跨 `Bridge` 实例保留标签条、`timeline.test.mjs` 的 v2 摘要与恢复条目的顺序和 `data`、`config.test.mjs` 的默认值/夹取/非法值/实时加载 getter、`settings-coverage.test.mjs` 的新分组与清除按钮。

## 5. 已知限制

1. **只恢复内存记录**：面板重挂载、侧栏重开、禁用再启用插件都可恢复（记录挂在宿主进程的模块级 Map 上，不随 `Bridge` 实例重建）；DSH 主进程重启后记录消失。`resume.mode: disk` 目前按 `memory` 处理，`ttlHours` 暂不生效，2.4.2 实现。
2. **不恢复页面内部状态**：滚动位置、表单值、POST 结果、history 都不在范围内；恢复提示行会明确写出这一点。
3. **恢复的是重挂载，不是刷新页面**。普通 Ctrl+R 是否重挂载面板取决于宿主；验收按「关闭并重新打开侧栏浏览器」执行。
4. **最多 5 个标签**进入恢复记录；超出部分静默丢弃。pending 标签也计入 `MAX_TABS`。
5. **`#targets` 与 `#states` 同生命周期**，没有单独的会话删除钩子；这是当前宿主接口的限制，长期运行会累积到进程结束。
6. 交还采集只覆盖主 frame 的 capture 阶段 `pointerdown` / `input`；跨域 iframe 内的动作不记录，输入值、按键、密码一律不记录。

## 6. 验收

| 项 | 结果 |
| --- | --- |
| 单测 | 635 / 635（57 个文件） |
| `check-docs` / `audit` | 七项 / 18 项全绿 |
| 真机 V1 | 通过：交还后摘要列出新增文本、4 次点击（含坐标）、输入控件、console 尾巴与 `hint`，未泄露输入值 |
| 真机 V2 | 修复后通过单测：无变化 + `hint: continue` 输出 `no visible change`；真机目视待下次 |
| 真机 V3 | 单测覆盖 30ms 基线超时（<1000ms 完成）；真机未单独计时 |
| 真机 V4 | 通过：两个标签重挂载后活动页恢复，pending 标签出现在 `browser_tabs list`；关闭/重开侧栏与禁用再启用插件（共享目标表）均恢复。插件自带的临时静态服务会随插件停止，此时按设计显示 `navigation_failed`；换独立服务器后恢复通过 |
| 地址栏 chip | 通过：恢复成功后地址栏显示绿色「已恢复」，hover 说明表单值和滚动位置未恢复；导航/刷新/新标签后清除。真机目视确认 |
| 真机 V5 | 部分：空目标时面板空白且无错误；禁用插件导致页面地址不可达时，构造出真实的 `navigation_failed`（面板空白 + 快照头提示）；超时/非法 URL 未单独真机造 |
| 真机 V7 | 通过：`resume.mode: off` 后重挂载不发 `GET /resume`，面板空白 |
| 装机副本 | 通过：官方 2.4.0 安装后完成恢复、chip 与插件禁用/启用冒烟；`/health` 不暴露插件版本，兼容靠数据形状 |

## 7. 回滚

回到 2.3.1：`plugin_manager remove_bundle` 后安装 `dist/dsh-plugin-agent-browser/dsh-plugin-agent-browser-2.3.1.tgz`（`450,668 B / 37 文件`，sha256 `76a10f2e417823cfb1920c36d8b5194a4a86d738710c6760821b7f716521082b`）。建议同时从 YAML 删除 `handoff` / `resume` 两段，避免旧版 schema 对未知顶层字段的处理差异。

更远的回滚基线：2.3.0（`449,818 B / 37 文件`，sha256 `5a5b38231200c85860e854c646043aec6b63f4cef5a716993edfdee7c490368b`）、2.2.0（`448,496 B / 37 文件`，sha256 `5c4af436…`）、2.0.0（`435,782 B / 36 文件`，sha256 `85db78a9…`）、1.5.33（`414,635 B / 34 文件`，sha256 `d407b646…`）。
