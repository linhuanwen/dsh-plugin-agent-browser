# 2.1.0 发布说明

2.1.0 只做一件事：**让设置页与插件实际支持的配置面对齐，并把「即时生效 / 需要重载」说成真话**。没有新增工具（仍 20 个），没有新增错误码（仍 21 个），没有改变任何默认行为——`trigger.mode` 仍是 `hard`，`approvals.mode` 仍是 `first-touch`。

为什么是 2.1 而不是 2.0.1：2.0.0 引入了 `trigger` 这个会拒绝工具调用的开关，却**没有把它放进设置页**。使用者只能靠手改 YAML 关掉它，而 README 已经写了有这个开关。这属于「承诺了但没兑现」，按 semver 记为新增功能（补上界面），而不是修补。

## 1. 发布物

| 项 | 值 |
| --- | --- |
| 包 | `dsh-plugin-agent-browser` @ **2.1.0** |
| 版本 | **2.1.0** |
| 产物 | `dist/dsh-plugin-agent-browser/dsh-plugin-agent-browser-2.1.0.tgz`，439,600 B / 36 文件；sha256 `c5976f16f8293d8bee9ac4e945d927296f7b57d3c6b5c8e125083f5fca6fb295` |
| 单测 | **565 / 565** |
| 单测文件 | 52 |
| 配置字段 | 28（未变） |
| 工具 | 20（未变） |
| 错误码 | 21（未变） |

改动的源文件：

- `plugin/apply.js` —— `snapshotConfig` 补 `trigger` 组；`CONFIG_FIELDS` 增加 `'field'` 第三档；新增 `VOLATILE_SUBFIELDS` 与 `restartKeysFor()`；`createConfigChannel` 的回执增加 `liveSubfields` / `restarting`；`HOST_REV` 40 → 41。
- `plugin/client.js` —— `SETTINGS_GROUPS` 7 组 → 11 组；新增 `restarting()` 与 `invalidateConfigCaches()`；状态行改为列出混合组的即时子字段；`CLIENT_REV` 74 → 75。
- `plugin/index.js` —— 文件头注释纠正 `searchFallback.maxResults` 的分级描述。
- `plugin/test/settings-coverage.test.mjs`（新）、`plugin/test/settings.test.mjs` —— 见 §4。
- `dist/dsh-plugin-agent-browser/README.md` —— 设置页分组表与「标即时的字段」句子改成真实语义。

## 2. 安装 / 升级

```text
plugin_manager remove_bundle  target: dsh-plugin-agent-browser
plugin_manager install_bundle target: <repo>/dist/dsh-plugin-agent-browser/dsh-plugin-agent-browser-2.1.0.tgz
```

同版本号重装会报 `already-installed`，所以要先移除。装完**刷新页面**（`CLIENT_REV` 74 → 75，不刷新看不到新的设置页分组）。宿主一半（`HOST_REV` 40 → 41）由插件重载自动生效，不需要重启 DSH。

本次没有新的默认值，升级后行为与 2.0.0 完全一致。

## 3. 行为变化

| 方面 | 2.0.0 | 2.1.0 |
| --- | --- | --- |
| 设置页分组 | 7 组 | **11 组**（补 后台联网规则 / 写动作确认 / 页面弹窗 / 多标签与取消） |
| `trigger.mode` 在设置页 | 找不到 | 可改，且**只改它不触发重载** |
| `trigger.sites` 在设置页 | 找不到 | 可改，改它会重载（提示明确） |
| 「即时字段」提示 | 只列整组易变的顶层键 | 连 `trigger.mode` / `approvals.mode` / `searchFallback.enabled` 一并列出 |
| 保存回执 | `restart: true/false` | 增加 `restarting: [...]`，说清是哪几个键触发了重载 |
| 保存后面板行为 | 可能继续用缓存里的旧策略 | 保存即清缓存，下一条命令按新值走 |
| 「预算」组提示 | 误称与「桥端口」有关 | 只说单工具默认上限 |
| `bridge.*` | 不在界面 | 仍不在界面（有意，见 §5） |

## 4. 新增的测试

- **settings-coverage.test.mjs（5 例）**：快照带全每组；混合组按子字段判定；渲染后除 `bridge` 外每个配置键都有控件；`bridge` 不暴露；真点一次保存并检查状态行。
- **settings.test.mjs（+3 例）**：`trigger.mode` 不触发重载 / 改 `sites` 才触发；`GET /config` 的 `liveSubfields` 与三值 `fields`；`restartKeysFor` 对四种输入的返回值。

负向验证过：把 `trigger` 从 `snapshotConfig` 里删掉，前三个断言立即失败——这套测试确实能抓住 2.0.0 的那个缺口。

## 5. 已知限制（与 2.0.0 相同，另有两条新的）

- 联网形态（`route` / `watch`）只活在当前宿主进程，重启回 `route`（`docs/decisions/012`）。
- 「人一碰就让位」只对注入了 `guards.js` 的页面有效。
- **新增**：`dialogs.mode`、`feedback.*`、`tabs.parallel`、`cancel.pageWork` 被面板缓存，改动后仍需重载插件——设置页会如实提示「插件重新加载一次」，不再谎称即时。
- **新增**：`bridge.port` / `bridge.requestTimeoutMs` 有意不出现在设置页，只能改 YAML。

## 6. 回滚

回到 2.0.0：`plugin_manager remove_bundle` 后安装 `dsh-plugin-agent-browser-2.0.0.tgz`（`435,782 B / 36 文件`，sha256 `85db78a94d5a000bb2dc05681d51657a6f83d60fc2a67181ef21352ecd7a0265`）。2.1.0 没有写任何新配置键，回滚不需要改 YAML。
