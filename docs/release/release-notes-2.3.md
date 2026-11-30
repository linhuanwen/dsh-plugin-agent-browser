# 2.3.0 发布说明

2.3.0 只做一件事：**让「必须开浏览器的站点」这一栏在设置页里真的能改**。2.0.0 给了这份清单，但页面只提供一个「逗号分隔」的单行框——看不见内置的 17 条，也没法在它们基础上删改（`trigger.sites` 非空即整表替换，删一条就得把剩下 16 条全部重敲）。现在这一栏是每行一条的多行框，旁边可以直接查看内置清单、一键把它填进来当起点。没有新增工具（仍 20 个），没有新增配置键（仍 28 个），没有任何默认行为变化。

为什么是 2.3 而不是 2.2.1：这是新增的可见能力（宿主下发建议清单 + 页面多行编辑），不是修补。

## 1. 发布物

| 项 | 值 |
| --- | --- |
| 包 | `dsh-plugin-agent-browser` @ **2.3.0** |
| 版本 | **2.3.0** |
| 产物 | `dist/dsh-plugin-agent-browser/dsh-plugin-agent-browser-2.3.0.tgz`，449,818 B / 37 文件；sha256 `5a5b38231200c85860e854c646043aec6b63f4cef5a716993edfdee7c490368b` |
| 单测 | **584 / 584** |
| 单测文件 | 53 |
| 配置字段 | 28（未变） |
| 工具 | 20（未变） |
| 错误码 | 21（未变） |

改动的源文件：

- `plugin/apply.js` —— `createConfigChannel` 的读/写响应多一个 `builtin` 键（`{ 'trigger.sites': [...] }`，来自 `BUILTIN_TRIGGER_SITES`）。它**不进 `fields`**：那是「哪些键可以保存」的白名单，而建议值不是配置。`HOST_REV` 42 → 43。
- `plugin/client.js` —— `control()` 的 `list` 分支新增 `multiline` 一档（`textarea` + 查看/填入两个按钮 + 行内条数状态）；`trigger.sites` 标为 `multiline`；`SET_S` 多三个样式键。`CLIENT_REV` 76 → 77。
- `plugin/test/settings-coverage.test.mjs`、`plugin/test/settings.test.mjs` —— 见 §4。
- `dist/dsh-plugin-agent-browser/README.md` —— 字段表、后台联网小节、设置页分组表三处同步。

为什么内置清单由宿主给而不是页面硬编码：抄一份到 `client.js` 就会与 `decideFetch` 实际执行的清单漂移——用户基于旧清单保留了一条已经删掉的站，或丢掉一条新增的站，两种都是静默错误。`write()` 也返回它，否则只改 `sites` 触发重载后，「填入内置清单」那个按钮就哑了。

## 2. 安装 / 升级

```text
plugin_manager remove_bundle  target: dsh-plugin-agent-browser
plugin_manager install_bundle target: <repo>/dist/dsh-plugin-agent-browser/dsh-plugin-agent-browser-2.3.0.tgz
```

同版本号重装会报 `already-installed`，所以要先移除。装完**刷新页面**（`CLIENT_REV` 76 → 77，不刷新还是旧表单）。宿主一半（`HOST_REV` 42 → 43）由插件重载自动生效。

**注意**：2.3.0 之前 `dist/` 里的 `dsh-plugin-agent-browser-2.1.0.tgz` 被 2.2.0 的产物覆盖过（同名文件留了 2.2.0 的内容），已删除；`docs/release/release-notes-2.1.md` §6 里那个 `c5976f16…` 的 sha256 与文件数（36）都不再对应仓库里的任何文件。要回滚请直接回 2.0.0（见 §6）。

## 3. 行为变化

| 方面 | 2.2.0 | 2.3.0 |
| --- | --- | --- |
| 站点清单的编辑 | 单行、逗号分隔、看不到内置 17 条 | 多行、每行一条、可查看内置清单并一键填入 |
| `GET /config` 响应 | `values` / `fields` / `liveSubfields` | 多一个 `builtin`（建议值，不可保存） |
| 宿主 rev / 客户端 rev | 42 / 76 | **43 / 77** |
| 单测 | 582 / 53 文件 | **584 / 53 文件** |
| 配置键 / 工具 / 错误码 / 默认值 | — | 全未变 |

其它 `list` 字段（`downloads.extraBlockedExtensions`、`sessions.allowlist`、`approvals.sensitiveSites`）保持单行逗号框——它们通常 0–3 项，多行反而更慢。

## 4. 新增的测试

- **settings-coverage.test.mjs（+1 例）**：`the site list is a multi-line editor with the built-in list one click away`。用 4 条 stub 清单渲染，断言：①`textarea` 存在且初值为空（空 = 用内置）；②placeholder 明写「每行一个」；③点「填入」后 `textarea.props.value === BUILTIN.join('\n')`——**证明写进的是草稿而非 DOM**（只改显示值的实现会在下次重渲染时丢掉改动）；④按钮文案带条数；⑤展开后逐条渲染；⑥行内文字含「4 条，保存后整表替换」。
- **settings.test.mjs（+1 例）**：`GET /config carries the built-in trigger list without making it a field`。`builtin['trigger.sites']` 深等于 `BUILTIN_TRIGGER_SITES`、长度 17、`'builtin' in fields === false`；`POST /config` 的响应里也带同一份（重载后按钮仍可用）。

## 5. 已知限制

- **内置清单不随页面更新**。它由宿主在 `GET /config` 时给出，所以插件升级后刷新页面即可拿到新清单；页面不会缓存它。
- **页面不校验条目**。校验仍在宿主侧（`normalizeSitePattern`：拒 `*`、空格、非 http(s)；path 去尾斜杠）。页面重复一份必然漂移，写错了保存时会报错而不是静默吞掉。
- **没有勾选式编辑器**。勾选框与「整表替换」的语义会打架（取消勾选 = 删一条，那新增一条怎么办？），自由文本是这两个需求的最小交集。
- 其余同 2.2.0：花费只统计本进程、三个口径不能相加、搜索接口内部调用未统计、联网形态只活在当前进程。

## 6. 验收

| 项 | 结果 |
| --- | --- |
| 单测 | 584 / 584（53 个文件） |
| `check-docs` / `audit` | 七项 / 19 项全绿 |
| 装机副本无头渲染 | `textarea` 1 个、两个按钮都在、11 组齐全（见 `docs/tickets/073` §4.2） |
| 真机 | 用户在设置页看到多行框与内置清单（2026-11-30） |
| 2.2.0 的「花费」区块 | 同一轮里一并确认真机可见，且数字随浏览器操作增长 |

## 7. 回滚

回到 2.2.0：`plugin_manager remove_bundle` 后安装 `dsh-plugin-agent-browser-2.2.0.tgz`（`448,496 B / 37 文件`，sha256 `5c4af436e71c21b24e44e94c764bfb0c324a9fb9c0f5b1759479562f2358cb95`）。2.3.0 没有写任何新配置键，回滚不需要改 YAML。

更远的回滚基线：2.0.0（`435,782 B / 36 文件`，sha256 `85db78a9…`）、1.5.33（`414,635 B / 34 文件`，sha256 `d407b646…`）。
