# 071 设置页与配置面不一致：一半的开关在界面上找不到，还有一句说错的话

**状态**：✅ 已实现（单测 5 + 3 例新增，全量 565 全绿）·**来源**：用户提问（「设置栏里的『浏览器面板』有需要修改的地方吗」）·**报告**：`docs/release/release-notes-2.1.md`

## 1. 缺口

2.0.0 把 `trigger`（后台联网硬规则）做成了主开关，用户在设置页里找不到它：

1. **整组缺席**。`SETTINGS_GROUPS` 有 7 组 17 个控件，`CONFIG_FIELDS` 有 12 组 28 项。没有界面的是 `trigger.mode`、`trigger.sites`、`approvals.*`（3 项）、`dialogs.mode`、`tabs.parallel`、`cancel.pageWork`、`downloads.pageSession`。
2. **失踪是静默的**。渲染器对每一行做 `at(draft, field.path) !== undefined` 过滤，而 `snapshotConfig` 忘了带 `trigger`，于是整组连标题都不出现——不是报错，是「看起来本来就该这样」。
3. **有一句话是错的**。「预算」组的提示写「保存后插件会重新加载一次：桥端口变了，面板会自动重连」，可这组只有 `limits.*`，`bridge` 根本不在界面里。
4. **「即时」在说谎**。`trigger` 在 `CONFIG_FIELDS` 里是整组 `'restart'`，而 `plugin/index.js` 给 `trigger.mode` 标了 `.volatile()`、注释写着「下一条命令就按新值走」。设置页底部按顶层键列「即时字段」，于是它要么不列 `trigger.mode`（用户以为要重启），要么列了而保存时仍按整组重载（重载是真的，代价白付）。
5. **保存后没生效也说不清**。面板把 `dialogs.mode`、`feedback.*`、`tabs.parallel`、`cancel.pageWork` 各缓存一次；设置页保存成功后写「已保存，立即生效」，而运行中的面板继续按旧缓存走，用户只能靠重启发现。
6. **没有门禁**。`check-docs` 只比对 README 字段表 ↔ `Config` 键，`settings-section.test.mjs` 只断言注册了 `settings.section`——两边都看不见「配了但没界面」。

## 2. 准入四问

| 问题 | 回答 |
| --- | --- |
| 谁会做 | 任何装了本插件的人。2.0.0 的默认 `trigger.mode: hard` 会开始拒绝 `web_fetch`，而关闭它必须先找到那个开关 |
| 可逆吗 | 可逆。纯前端表单与配置分级，改回即恢复；不动 `cordis.patch.yml` |
| 失败可判吗 | 可判。缺组＝表单里没有该 `section`；分级错＝回执的 `restart`/`restarting` 与底部提示对不上 |
| 会放大副作用吗 | 会。把 `bridge.port` 摆进表单是净损失（写死会与第二实例撞车），所以本轮明确**不**加，并用测试钉住 |

## 3. 根因与修法

### 3.1 让快照带全每一组

`plugin/apply.js` 的 `snapshotConfig` 补 `trigger: { mode, sites }`，并用 `readField` 读 `mode`——它可能是 loader 给的 reader（`.volatile()`）。注释里写明渲染器的静默跳过机制，避免下次再犯。

### 3.2 一组可以一半即时、一半重载

`CONFIG_FIELDS` 从「volatile | restart」扩成三值：`'volatile'`（整组即时）、`'restart'`（整组重载）、`'field'`（逐字段看）。新增两个导出：

```js
export const VOLATILE_SUBFIELDS = Object.freeze({
  trigger: Object.freeze(['mode']),
  approvals: Object.freeze(['mode']),
  searchFallback: Object.freeze(['enabled']),
})
export function restartKeysFor(patch, previous = {}) { /* … */ }
```

`VOLATILE_SUBFIELDS` 的收录标准是**宿主真的每次现读**：只认 `readField()` 的字段。客户端建工具时缓存一次的那些（`dialogs.mode`、`feedback.*`、`tabs.parallel`、`cancel.pageWork`）一律不列——把它们标「即时」就是换个说法的谎。

`write(patch)` 改成 `restarting = restartKeysFor(patch, before)`，回执多两个字段 `restart`（布尔）与 `restarting`（哪几个键），日志也带上。

### 3.3 界面按组补齐，并说清代价

`SETTINGS_GROUPS` 从 7 组扩到 11 组，新增：

- **后台联网规则**：`trigger.mode`（三档，选项自带解释）、`trigger.sites`（逗号分隔，提示「留空 = 内置 17 条；填了就整表替换」）。
- **写动作确认**：`approvals.mode`、`approvals.timeoutMs`、`approvals.sensitiveSites`。
- **页面弹窗**：`dialogs.mode`。
- **多标签与取消**：`tabs.parallel`、`cancel.pageWork`；下载组补 `downloads.pageSession`。

每组的提示只说自己管内的事；「预算」组里那句提到 `bridge` 的错误提示删掉，换成「只影响单个工具的默认上限」。底部状态行改为把 `liveSubfields` 也展开进「即时」清单，于是 `trigger.mode` 会被点名，而 `trigger.sites` 不会。

### 3.4 保存之后，让运行中的面板也知道

新增 `invalidateConfigCaches()`，在保存成功与重载确认两处各调一次，清掉四个策略缓存。否则「已保存，立即生效」和面板的实际行为会短暂矛盾，而这种矛盾只能靠重启发现，测试也抓不到。

## 4. 证据

### 4.1 单测

`plugin/test/settings-coverage.test.mjs`（新文件，5 例）—— 在 `vm` 里跑真 `client.js`：

1. `snapshotConfig carries every group the page renders`：遍历 `CONFIG_FIELDS` 的每个键，断言快照里有值。
2. `resolves a live trigger reader and copies the site list`：`{ get: () => 'hint' }` 解析成 `'hint'`，`sites` 是拷贝而非引用。
3. `the rendered page has a control for every configurable group`：真渲染两遍后收集所有 `label` 的 `path`，断言除 `bridge` 外每个顶层键都有对应控件。
4. `bridge stays out of the page on purpose`：反向钉住「不暴露 bridge」这个决定。
5. `saving from the page succeeds and reports the outcome`：改 `trigger.mode` → 点保存 → 无错误行、状态行以「已保存」开头。

**负向验证**：临时把 `trigger` 组从 `snapshotConfig` 删掉，前三例立刻失败——说明这套断言真的能抓住报告的那个 bug，而不是复述实现。

`plugin/test/settings.test.mjs`（+3 例）：混合组的 volatile 子字段不触发重载（`restart === false`、`restarting === []`），改 `sites` 则触发（`restart === true`、`restarting === ['trigger']`）；`GET /config` 的 `liveSubfields` 与 `fields` 三值正确；`restartKeysFor` 四种输入的返回值。

全量：**565 / 565**（原 557 + 5 + 3 − 1 处合并重排）。

### 4.2 真机

刷新页面（`CLIENT_REV` 74 → 75）后：

- 设置 → 浏览器面板，左栏分组应出现 11 组，含「后台联网规则 / 写动作确认 / 页面弹窗 / 多标签与取消」。
- 底部应显示「保存后立即生效的字段：`activation`、…、`trigger.mode`、`approvals.mode`、`searchFallback.enabled`」。
- 只改「后台联网规则」的强度（不碰清单）并保存，提示应为「已保存，立即生效」，**不应**出现「插件正在重新加载」。
- 再在清单里加一条站点保存，此时应提示「插件正在重新加载」，并给出等待重连。

## 5. 不做

- **不加 `bridge.*`**。端口 `0` 是刻意的（双实例不冲突），超时是排障旋钮；摆进表单只会制造误配。测试 4 钉住这条。
- **不给设置页做 i18n**。`locale/*.json` 只有 `meta.*`，界面文案一直是中文硬编码（与徽章一致）。要改的是整个客户端的语言策略，不属于本工单。
- **不把 `feedback`、`dialogs`、`tabs`、`cancel` 改成即时**。它们被缓存是为了避开热路径上每条命令都走一次配置读取；让它们「即时」需要先移除缓存，那是另一件事，且会把「保存即生效」的承诺扩大到每条命令。

## 6. 验收清单

- [x] `snapshotConfig` 带上 `trigger`，`settings-coverage.test.mjs` 用例 1 钉住
- [x] 设置页 11 组，`bridge` 之外每个配置键都有控件（用例 3、4）
- [x] 混合组按子字段判定重载（`restartKeysFor` + `VOLATILE_SUBFIELDS`）
- [x] `GET /config` 暴露 `liveSubfields`，底部状态行据此列出即时字段
- [x] 保存成功后清掉面板的四个策略缓存
- [x] 「预算」组不再提 `bridge`
- [x] `CLIENT_REV` 75 / `HOST_REV` 41
- [x] 用户手册的分组表与「标即时的字段」句子改成真实语义
- [x] 全量单测 565 / 565
- [ ] 真机四项（§4.2）
