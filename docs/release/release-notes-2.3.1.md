# 2.3.1 发布说明

2.3.1 只补一件事：**设置页「后台联网规则 → 必须开浏览器的站点」那一行的右下角，多一个「完整判定规则 ↗」**，点开是仓库里那份 15 KB 的规则文档。没有新增工具（仍 20 个），没有新增配置键（仍 28 个），没有行为变化。

为什么是 2.3.1 而不是 2.4.0：这是把 2.3.0 明确推迟的一个小入口补上，不是新能力。2.3.0 的发布说明里写着「等仓库推送之后再考虑加一个『完整判定规则』的链接」——仓库已在 2026-11-30 推送，前提消失了。

## 1. 发布物

| 项 | 值 |
| --- | --- |
| 包 | `dsh-plugin-agent-browser` @ **2.3.1** |
| 版本 | **2.3.1** |
| 产物 | `dist/dsh-plugin-agent-browser/dsh-plugin-agent-browser-2.3.1.tgz`，450,668 B / 37 文件；sha256 `76a10f2e417823cfb1920c36d8b5194a4a86d738710c6760821b7f716521082b` |
| 单测 | **587 / 587** |
| 单测文件 | 53 |
| 配置字段 | 28（未变） |
| 工具 | 20（未变） |
| 错误码 | 21（未变） |

改动的源文件：

- `plugin/apply.js` —— 新增 `DOCS_REPO` / `TRIGGER_RULES_DOC` / `TRIGGER_RULES_URL` 三个导出；`createConfigChannel` 的读/写响应多一个 `links` 键（`{ 'trigger.sites': TRIGGER_RULES_URL }`），与 `builtin` 同类：不是配置、不进 `fields`、`write()` 也返回。`HOST_REV` 43 → 44。
- `plugin/client.js` —— `control()` 的 `multiline` 分支多读 `doc.links`，有值才渲染 `<a target="_blank" rel="noopener noreferrer">`；`SET_S` 多一个 `docLink` 样式（与页面内按钮的 `link` 样式分开，避免被当成按钮）。`CLIENT_REV` 77 → 78。
- `plugin/test/settings.test.mjs`、`plugin/test/settings-coverage.test.mjs` —— 见 §4。
- `dist/dsh-plugin-agent-browser/README.md` —— 后台联网小节、设置页分组表两处同步。

两个刻意的决定：

- **URL 由宿主下发**，不写进 `client.js`。文档在仓库里改名时，页面里那份 URL 会安静地指向 404 而没有任何机制提醒；宿主里它是可断言的常量，还有一条单测读那份文件。
- **`links` 缺省时渲染 `null`**，不是 `href="#"`。点了没反应的链接比没有链接更坏，而「宿主没给」在 2.3.0 的装机副本里是真实存在的。

## 2. 安装 / 升级

1. `plugin_manager remove_bundle target="dsh-plugin-agent-browser"`（同版本号重装会报 `already-installed`）。
2. `plugin_manager install_bundle target="…/dsh-plugin-agent-browser-2.3.1.tgz"`。
3. **刷新 DSH 页面**：`CLIENT_REV` 77 → 78，旧 bundle 被浏览器缓存时设置页不会出现这枚链接。

升级不需要改 YAML：没有新键，`links` 由宿主下发。

## 3. 行为变化

| 之前 | 现在 |
| --- | --- |
| 设置页那一行只有「查看内置清单」「填入内置清单」两个按钮 | 同一行右端多一个「完整判定规则 ↗」 |
| 用户 README 只写「见仓库内 `docs/design/browser-trigger-rules.md`」 | 同一句话后面说明设置页里就有点开的入口 |
| `GET /config` 返回 `values` / `fields` / `liveSubfields` / `builtin` | 多一个 `links`（`POST /config` 同样返回） |
| `HOST_REV` 43、`CLIENT_REV` 77 | `HOST_REV` 44、`CLIENT_REV` 78 |
| 单测 584 / 53 个文件 | 587 / 53 个文件 |

## 4. 新增的测试

- `GET /config carries the rule-document link without making it a field` —— `links` 有值、`'links' in fields === false`、写配置的响应也带同一份。
- `the rule document the link names actually exists` —— 断言 URL 走 `/blob/main/`（不是会消失的 commit sha），并且**读仓库里那份文件**确认它存在且有标题。文档被移动或改名时，这条会先失败，而不是等用户点出 404。
- `the site list links to the full rule, using the URL the host hands down` —— 真渲染页面：`href` 等于宿主喂的值、`target="_blank"`、`rel="noopener noreferrer"`；宿主不给 `links` 时页面上没有这枚链接。

## 5. 已知限制

1. **链接读的是 `main` 分支的最新版**。插件与文档可能短暂不同步（文档改了、插件没发版）；规则正文本来就不属于插件产物，这是刻意的取舍。
2. **`main` 上的路径是契约**。改名 `docs/design/browser-trigger-rules.md` 会让已发布的旧版本插件指向 404——单测只能挡住「本仓库自己改名后忘了改常量」，挡不住「用户装着旧版插件、仓库改了名」。真要改名，应当保留一个跳转页或保留旧路径。
3. 其余同 2.3.0（面板隐藏时的真机项、`trigger` 清单是 2026-11-29 的实测快照等）。

## 6. 验收

| 项 | 结果 |
| --- | --- |
| 单测 | 587 / 587（53 个文件） |
| `check-docs` / `audit` | 七项 / 19 项全绿 |
| 装机副本渲染 | 2.3.0 无此链接、2.3.1 有（`href` 指向仓库文档，`target="_blank"`、`rel="noopener noreferrer"`） |
| 链接目标 | `raw.githubusercontent.com/.../browser-trigger-rules.md` → HTTP 200，15,787 字节 |
| 真机目视 | 待确认：设置页里看到并点开「完整判定规则 ↗」 |

## 7. 回滚

回到 2.3.0：`plugin_manager remove_bundle` 后安装 `dsh-plugin-agent-browser-2.3.0.tgz`（`449,818 B / 37 文件`，sha256 `5a5b38231200c85860e854c646043aec6b63f4cef5a716993edfdee7c490368b`）。2.3.1 没有写任何新配置键，回滚不需要改 YAML。

更远的回滚基线：2.2.0（`448,496 B / 37 文件`，sha256 `5c4af436…`）、2.0.0（`435,782 B / 36 文件`，sha256 `85db78a9…`）、1.5.33（`414,635 B / 34 文件`，sha256 `d407b646…`）。
