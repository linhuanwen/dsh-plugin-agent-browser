# 2.4.1 发布说明

2.4.1 只做一件事：**跟随 DSH 0.4 的兼容性修复**。DSH 升级到 `0.4.0-rc.1` 后，`dsh-plugin-agent-browser` 2.4.0 的 `engines.dsh` 仍写着 `<0.3.0`，被插件管理器判为 `incompatible-version`，结果插件虽然装着、`enabled: true`，但 `rows: []`、工具和面板全部不加载。这一版把兼容范围放宽到 `<0.5.0`，并顺手修掉 `routing: auto` 在 0.4 上读不到工具清单的问题。

没有新增工具（仍 20 个），没有新增配置键（仍 32 个），没有错误码变化（仍 21 个）。

## 1. 发布物

| 项 | 值 |
| --- | --- |
| 包 | `dsh-plugin-agent-browser` @ **2.4.1** |
| 版本 | **2.4.1** |
| 产物 | `dist/dsh-plugin-agent-browser/dsh-plugin-agent-browser-2.4.1.tgz`，466,035 B / 37 文件；sha256 `ef1dd817616b2a63b0b33c31467dec77f71fb0ebfef1b366cc8e69c4254d5096` |
| 单测 | **637 / 637** |
| 单测文件 | 57 |
| 配置字段 | 32（未变） |
| 工具 | 20（未变） |
| 错误码 | 21（未变） |

改动的文件：

- `dist/dsh-plugin-agent-browser/package.json` —— `version` 2.4.0 → 2.4.1；`engines.dsh` `>=0.2.2-rc.3 <0.3.0` → `>=0.2.2-rc.3 <0.5.0`。
- `plugin/apply.js` —— `listOtherBrowser()` 优先读 `ctx.tools.getAll()`（0.4 的 API），没有时回退到 `ctx.tools.definitions()`（0.2/0.3 的 API）；两者都没有时按“没有竞争后端”处理。`HOST_REV` 45 未变，`CLIENT_REV` 79 未变（客户端没有改动）。
- `plugin/test/routing.test.mjs` —— 新增 2 条用例，覆盖 0.4 只暴露 `getAll()` 时仍能检测竞争后端、0.2/0.3 的 `definitions()` 回退仍可用、以及宿主完全没有工具清单时返回空列表。
- `README.md` / `README.en.md` / `dist/dsh-plugin-agent-browser/README.md` —— 版本 badge、DSH 兼容范围、安装示例、单测数 635 → 637。

为什么是 `<0.5.0` 而不是 `<0.4.0`：DSH 的兼容性检查用 `semver.satisfies(runtimeVersion, range, { includePrerelease: true })`，写 `<0.4.0` 会把当前运行中的 `0.4.0-rc.1` 排除在外（`0.4.0-rc.1` 是 0.4 的预发布，按 semver 小于 `0.4.0`，但在排他上界处容易写错），所以上界留一个 minor 到 `0.5.0`。

## 2. 安装 / 升级

1. `plugin_manager remove_bundle target="dsh-plugin-agent-browser"`（同版本号重装会报 `already-installed`）。
2. `plugin_manager install_bundle target="…/dsh-plugin-agent-browser-2.4.1.tgz"`。
3. **刷新 DSH 页面**。

YAML 不需要改：没有新键，`config` 原样保留。

## 3. 行为变化

| 之前 | 现在 |
| --- | --- |
| DSH 0.4 下判为 `incompatible-version`：插件 `enabled: true` 但 `rows: []`，20 个 `browser_*` 工具和右侧栏面板都不加载 | 兼容范围 `>=0.2.2-rc.3 <0.5.0`，0.4 下正常加载 |
| `routing: auto` 调用 `ctx.tools.definitions()`，0.4 上该方法不存在，永远返回空列表，注入段落不会出现 | 优先 `ctx.tools.getAll()`，检测到竞争后端时照常注入 |
| 单测 635 / 57 个文件 | 637 / 57 个文件 |

## 4. 新增的测试

- `a 0.4 host exposing only getAll() still detects a competing backend` —— 假宿主只提供 `getAll()`：单一后端不加段落、存在 `pilot_navigate` 时加 `ROUTING_TEXT`；同时保留 `definitions()` 回退的断言。
- `a host without any tool inventory is treated as having no competitor` —— 宿主既没有 `getAll()` 也没有 `definitions()` 时不抛错、不加段落。

## 5. 已知限制

1. **DSH 0.4 上只做到了「加载并暴露下一层故障」**。2.4.1 装机到 DSH Desktop 0.4.0-rc.1 后，`incompatible-version` 消失、插件启用且面板可打开；随后发现 discovery 路由带有效登录凭据返回**空 400**，工具仍 `bridge_timeout`——根因在 `registerDiscovery` 的 `admit` 注入作用域，已由 2.4.2 修复并在 2.4.2 真机确认。`routing: auto` 在 0.4 上的 `ctx.tools.getAll()` 兼容由单测覆盖，未单独在真机打印提示词段。
2. 其余同 2.4.0（磁盘恢复推迟、跨域 iframe 手势不记录等）。

## 6. 验收

| 项 | 结果 |
| --- | --- |
| 单测 | 637 / 637（57 个文件） |
| `check-docs` / `audit` | 全绿 |
| 兼容矩阵 | `semver.satisfies('>=0.2.2-rc.3 <0.5.0', { includePrerelease: true })`：`0.2.2-rc.5`、`0.4.0-rc.1` 通过，`0.3.0`、`0.5.0` 不通过 |
| 真机 | 2.4.0 在 0.4.0-rc.1 上复现 `incompatible-version`；2.4.1 装机后插件正常加载、面板可打开，但 discovery 返回空 400 / `bridge_timeout`（由 2.4.2 修复） |

## 7. 回滚

回到 2.4.0：`plugin_manager remove_bundle` 后安装 `dist/dsh-plugin-agent-browser/dsh-plugin-agent-browser-2.4.0.tgz`（`465,963 B / 37 文件`，sha256 `d86d2147348e1277321d13c44a0aef053d0a8792eec2429f186e55562a0bab20`）。回滚只适用于 DSH 0.2.x/0.3.x；0.4 上回滚会再次因 `incompatible-version` 不加载。

更远的回滚基线：2.3.1（`450,668 B / 37 文件`，sha256 `76a10f2e417823cfb1920c36d8b5194a4a86d738710c6760821b7f716521082b`）、2.3.0（`449,818 B / 37 文件`，sha256 `5a5b38231200c85860e854c646043aec6b63f4cef5a716993edfdee7c490368b`）、2.2.0（`448,496 B / 37 文件`，sha256 `5c4af436…`）。
