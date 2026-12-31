# 2.4.4 发布说明

2.4.4 修一个从 1.x 起就潜伏、在真实页面操作里才暴露的客户端缺陷：**地址栏、标签页标题、批准弹窗的站点归属，以及桥的 `/state` 页面信息全部变成 `[object Promise]`**。

根因是 `plugin/client.js` 里的 `class Guest` 定义了**两个同名 `url()`**：2383 行的同步访问器返回缓存的 `lastAddress`，2942 行的 `async url()` 从页面读 `location.href`。类里后定义的方法覆盖先定义的，于是所有不带 `await` 的调用点（`reportPageNow()`、`did-navigate` 里的 `setState({ url: this.url() })`、`navigate()` 的 `from`/`to`、`TabStore` 的 `tab.url = guest.url()`、`setAddress(...)`）拿到的都是 Promise；`reportPage` 的 `String(page?.url ?? '')` 把它序列化成 `[object Promise]` 上报给桥，`/state` 的 `page.url` 与审批弹窗的 origin 随之失真，而带 `await` 的点击/填写导航判定又被同步版本覆盖成「永远拿缓存值」。两个方法自 60747ba 起就同时存在，因此 2.4.3 装机副本同样中招。

## 1. 发布产物

| 项 | 值 |
| --- | --- |
| 包 | `dsh-plugin-agent-browser` @ **2.4.4** |
| 版本 | **2.4.4** |
| 产物 | `dist/dsh-plugin-agent-browser/dsh-plugin-agent-browser-2.4.4.tgz`，470,015 B / 37 文件；sha256 `2460c6f20a05d78311bab529825e9aad36690498b3e2a79f4413530176d2a8c7` |
| 单测 | **650 / 650** |
| 单测文件 | 58 |
| 配置字段 | 32（未变） |
| 工具 | 20（未变） |
| 错误码 | 21（未变） |

改动的文件：

- `plugin/client.js` —— `CLIENT_REV` 79 → 80；`Guest` 只保留同步 `url()`（读 `lastAddress`，并在注释里写明「不要在同名类上再定义第二个 `url()`」）；原异步实现改名为 `currentUrl()`，只读取字符串并保留异常兜底；`click()` 2 处、`fill()` 2 处、`pick()` 3 处共 7 个 `await this.url()` 调用改为 `await this.currentUrl()`；`reportPage`、地址栏、标签条、历史导航的同步调用保持 `this.url()`。全仓库静态扫描确认 `Guest` 已无重复方法名。
- `plugin/test/page-url.test.mjs` —— 新增 5 例：`Guest.url()` 返回同步字符串且空值/非字符串不污染缓存；`reportPageNow()` 上报的 `page.url` 是字符串、不含 `Promise`；`currentUrl()` 从页面读地址并在页面无响应/返回非字符串时退回 `''`；`Guest` 内 `url()` 定义恰好一处且不是 `async`；7 个实时读取点全部走 `currentUrl()`、没有任何 `await this.url()`，同时同步的 `reportPage(this.sessionId, { url: this.url() })` 仍在。
- `dist/dsh-plugin-agent-browser/package.json` —— `version` 2.4.3 → 2.4.4。
- `README.md` / `README.en.md` / `dist/dsh-plugin-agent-browser/README.md` —— 版本 badge、安装示例、单测数 645 → 650、测试文件 57 → 58、发布说明链接指向 2.4.4；排障表新增一条 `[object Promise]` 地址栏 / `/state` 的说明。
- `docs/README.md` —— 收录本发布说明。
- `PROGRESS.md` —— 追加 2.4.4 进度。

## 2. 安装 / 升级

1. `plugin_manager remove_bundle target="dsh-plugin-agent-browser"`（同版本号重装会报 `already-installed`；当前装机是 2.4.3）。
2. `plugin_manager install_bundle target="…/dsh-plugin-agent-browser-2.4.4.tgz"`。
3. **刷新页面或重启 DSH**：本次只改了客户端半（`CLIENT_REV` 79 → 80，`HOST_REV` 仍为 47），刷新后浏览器面板重新加载 `client.js` 即可生效。

YAML 不需要改：没有新键，`config` 原样保留。

## 3. 行为变化

| 之前 | 现在 |
| --- | --- |
| 地址栏、标签页、`/state.page.url`、审批弹窗站点归属收到 `[object Promise]` | 都是真实的当前地址字符串 |
| `click()` 改写链接后的 `navigated` 判定与 `fill()` 提交后的导航判定总是比较缓存值 | 比较页面实时地址（`currentUrl()`） |
| `pick()` 取消/超时分支 `await` 一个被覆盖的同步方法，`url` 字段恒为 `undefined` | 返回页面实时地址或 `''` |
| `navigate()` 的 `from`/`to` 字段是 Promise（JSON 化后为空对象/被丢弃） | 字符串 |

## 4. 新增的测试

- `Guest.url() is the synchronous last-address string` —— 同步返回 `lastAddress`，空串/`null`/`undefined` 不覆盖已有地址。
- `the page report carries the string, never a Promise` —— 直接调 `reportPageNow()`，断言上报 `page.url` 是真实字符串且不含 `Promise`。
- `currentUrl() reads the live address from the page and survives a mute page` —— 正常返回、非字符串与抛错都退回 `''`。
- `Guest defines exactly one url() and it stays synchronous` —— 类体内 `url()` 定义计数为 1 且非 `async`；`currentUrl()` 恰好 1 处。
- `the awaited click/fill/pick checks use currentUrl(), not url()` —— 源码中 `await this.currentUrl()` 恰好 7 处、无 `await this.url()`，同步 `reportPage` 仍在。

## 5. 已知限制

1. 真机复验在 DSH Desktop 0.4.0-rc.1（GUI `127.0.0.1:3484`）上完成：装入 2.4.4 后刷新面板，桥继续自动分到安全端口 3485，`/health` `clients: 2`，`/state?session=session-1ddb7410-…` 的 `page.url` 不再是 `[object Promise]`；`browser_open https://example.com` + `browser_snapshot` 正常返回。用户会话里原先打开 `docs.qq.com` 表格页的标签条与地址栏在刷新后显示真实地址，可继续用。
2. 本次修复的是「两个同名方法在类体里相互覆盖」这一类缺陷中的这一处；同类静态扫描（`plugin/*.js` 每个类的方法名重复检查）已确认当前只有这一个，但扫描本身没有做成单测门禁（`page-url.test.mjs` 钉的是 `Guest` 的 `url()`）。
3. 其余同 2.4.3：禁止端口表是 Chromium 源码的静态快照；显式 `bridge.port: 6668` 不会被自动改端口；`panel_not_open` 分支按设计报错、不自动抢窗。

## 6. 验收

| 项 | 结果 |
| --- | --- |
| 单测 | 650 / 650（58 个文件） |
| `check-docs` / `audit` | 全绿 |
| 兼容矩阵 | `engines.dsh` `>=0.2.2-rc.3 <0.5.0` 未变；无配置/工具/错误码变化 |
| 真机 | 2.4.4 装入 profile `desktop` 后刷新 GUI：discovery 200、桥监听 `127.0.0.1:3485`、`/health` `clients: 2`；`/state?session=session-1ddb7410-dd44-4b13-92ee-9cd8f616219f` 的 `page.url` 为真实地址（不再是 `[object Promise]`）；`browser_open` / `browser_snapshot` 正常 |

## 7. 回滚

回到 2.4.3：`plugin_manager remove_bundle` 后安装 `dist/dsh-plugin-agent-browser/dsh-plugin-agent-browser-2.4.3.tgz`（`469,640 B / 37 文件`，sha256 `3cc2557e333ffc33fbffbaa41d196ad594519f5fda97e08f1705d61e9b187830`）。注意 2.4.3 仍带本缺陷，回滚只适用于排查其他变量。

更远的回滚基线：2.4.2（`467,728 B / 37 文件`，sha256 `c988897494e5798296cec35e366e035c6644ad8e92620272f314581a5577fba9`）、2.4.1（`466,035 B / 37 文件`，sha256 `ef1dd817616b2a63b0b33c31467dec77f71fb0ebfef1b366cc8e69c4254d5096`）、2.4.0（`465,963 B / 37 文件`，sha256 `d86d2147348e1277321d13c44a0aef053d0a8792eec2429f186e55562a0bab20`）。
