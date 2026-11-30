# 2.2.0 发布说明

2.2.0 只做一件事：**把「这个插件到底花了你多少 token」算给使用者看**。设置页最下面多了一节只读的「花费」，分三个口径分别报数，并把拿不到的那部分如实标为「未统计」。没有新增工具（仍 20 个），没有新增错误码（仍 21 个），没有任何默认行为变化。

为什么是 2.2 而不是 2.1.1：这是新增的可见功能（一节新的界面 + 一个新的只读接口 `GET /usage` + 一个新的宿主订阅），不是修补。

## 1. 发布物

| 项 | 值 |
| --- | --- |
| 包 | `dsh-plugin-agent-browser` @ **2.2.0** |
| 版本 | **2.2.0** |
| 产物 | `dist/dsh-plugin-agent-browser/dsh-plugin-agent-browser-2.2.0.tgz`，448,496 B / 37 文件；sha256 `5c4af436e71c21b24e44e94c764bfb0c324a9fb9c0f5b1759479562f2358cb95` |
| 单测 | **582 / 582** |
| 单测文件 | 53 |
| 配置字段 | 28（未变） |
| 工具 | 20（未变） |
| 错误码 | 21（未变） |

改动的源文件：

- `plugin/usage.js`（新）—— 计量器。`toolFamily()` 按前缀把工具分成 `browser` / `web` 两族；`schemaChars()` 按 wire `ToolSchema` 的三键量定义成本；`resultChars()` 递归量结果文本；`createUsageMeter()` 折叠 `tool/call`、`assistant/message`、`tool/result`、`step/end` 四类事件，按步结算且 `both` 不双计。
- `plugin/apply.js` —— 新增 `ctx.on('session/event')` 订阅（disposer 最后 push，拆卸时最先拆）；`meter.setTools(tools)`；`bridge.setUsageReader()`；`HOST_REV` 41 → 42。
- `plugin/bridge.js` —— 新增 `#usage` 与 `setUsageReader()`，路由 `GET /usage`（无读数时返回 200 空账本，不报错）。
- `plugin/client.js` —— 新增 `CostSection` 组件与四张卡片；`SET_S` 多九个样式键；`CLIENT_REV` 75 → 76。
- `tools/pack.mjs`、`dist/dsh-plugin-agent-browser/package.json` —— `usage.js` 进入打包清单（宿主模块 18 → 19）。
- `plugin/test/usage.test.mjs`（新）、`plugin/test/settings.test.mjs`、`plugin/test/settings-coverage.test.mjs`、`plugin/test/lifecycle.test.mjs` —— 见 §4。

## 2. 安装 / 升级

```text
plugin_manager remove_bundle  target: dsh-plugin-agent-browser
plugin_manager install_bundle target: <repo>/dist/dsh-plugin-agent-browser/dsh-plugin-agent-browser-2.2.0.tgz
```

同版本号重装会报 `already-installed`，所以要先移除。装完**刷新页面**（`CLIENT_REV` 75 → 76，不刷新看不到「花费」这一节）。宿主一半（`HOST_REV` 41 → 42）由插件重载自动生效。

升级后行为与 2.1.0 完全一致；「花费」区块只在打开设置页时读一次，不轮询、不打扰。

## 3. 行为变化

| 方面 | 2.1.0 | 2.2.0 |
| --- | --- | --- |
| 设置页 | 11 组配置 | 11 组 + 一节只读「花费」 |
| 新增只读接口 | 无 | `GET /usage`（需 discovery 下发的 token） |
| 新增宿主订阅 | 无 | `session/event`（只读折叠，异常全吞） |
| 打包宿主模块 | 18 | **19**（多 `usage.js`） |
| 单测 | 565 / 52 文件 | **582 / 53 文件** |
| 工具 / 错误码 / 默认值 | — | 全未变 |

## 4. 新增的测试

- **usage.test.mjs（14 例）**：`toolFamily` 分类与忽略；`schemaChars` 与 wire 同形；`resultChars` 平铺 / 嵌套 / 垃圾输入；`estimateTokens` 边界；单族步归 `browser` 槽且 `web`/`both` 全 0；混合步归 `both` 且 `browser.steps === 0`（证明不双计）；无相关工具的步只计步；callId 对不上不归因；旧 `source.callId` 仍能 join；固定成本只量本插件工具且 `charsSent` 随步数累乘；多会话分账；`limit` 淘汰最旧行并累加 `dropped`；快照字段完整。
- **settings.test.mjs（+2 例）**：无 meter 时 `GET /usage` 返回空账本 200；reader 抛错时 500 且错误原文透出。
- **settings-coverage.test.mjs（+1 例）**：页面真的渲染出「花费 / 固定在场 / 调用产出 / 整步用量（参考）/ 未统计 / 本进程启动以来」。
- **lifecycle.test.mjs（+3 处修正）**：`capturingContext` 提供 `on()`；拆卸顺序断言改为 `session/event` 的 disposer 最先执行；两个 conflict 用例因 `ctx.on` 缺失而报错的问题随之消失。

## 5. 已知限制

- **联网搜索接口内部那次模型调用不在账内**。宿主只记请求（`web/deepseek-search-llm-request`），响应里的 usage 被丢弃。要拿到它只能嗅探 HTTPS 流量，本插件不做这种耦合，界面如实标为「未统计」。
- **统计只覆盖本进程启动以来**。订阅的是会话实时事件流，构造函数 seed 不发事件，所以重启 DSH 后从零开始。页面常驻「本进程启动以来」一行，且不写持久化账本——同样的数据在会话日志里一直都有。
- **三个数字不能相加**。固定在场 / 调用产出 / 整步参考回答的是三个不同的问题，谁更重要取决于你在乎钱还是在乎上下文长度。
- 其余同 2.1.0：联网形态只活在当前进程、人一碰就让位只对注入 `guards.js` 的页面有效、`bridge.*` 不暴露在设置页。

## 6. 回滚

回到 2.1.0：`plugin_manager remove_bundle` 后安装 `dsh-plugin-agent-browser-2.1.0.tgz`（`439,600 B / 36 文件`，sha256 `c5976f16f8293d8bee9ac4e945d927296f7b57d3c6b5c8e125083f5fca6fb295`）。2.2.0 没有写任何新配置键，回滚不需要改 YAML。
