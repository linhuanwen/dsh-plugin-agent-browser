# 工单 073：让「必须开浏览器的站点」这一栏在页面里能改

**状态**：✅ 已实现并通过真机验收（单测 2 例新增，全量 584 / 584；53 个测试文件；用户 m03517 确认设置页里能看到多行框与内置清单）·**来源**：用户 m02638 ·**报告**：`trigger.sites` 是 2.0.0 的主开关之一，但它在设置页里是一个「逗号分隔」的单行输入框，而清单有 17 条、条目形如 `cn.bing.com/maps`。用户原话是「因为我们是写入配置文件的，最好是搞一个文档链接，可以直接由用户打开，然后直接录入，方便一点」。

## 1. 缺口

1. **看不到清单**。README 里写着「内置 17 条」，但页面不显示是哪 17 条。用户想知道「这个站到底在不在清单里」，只能去翻仓库文档。
2. **改不了清单**。`trigger.sites` 非空即**整表替换**，所以最常见的真实需求——「保留 16 条，只删掉一个」——必须把 17 条全部重敲一遍，且敲错一个字符就等于那条静默失效。
3. **单行框与清单形状不匹配**。逗号分隔适合 3–5 项，不适合 17 项带路径的 host；`cn.bing.com/maps` 里的 `/` 与逗号混排后极难校对。

外链文档的方案当时被否掉：本地 `main` 领先 `origin/main` 12 个提交，`docs/design/browser-trigger-rules.md` 在远端并不存在，任何 `github.com/.../blob/main/docs/...` 链接对所有下载者都是 404（用户 m03224 已批准改为「在页面里解决」）。

## 2. 准入四问

| 问题 | 回答 |
|---|---|
| 谁会做 | 任何想调整清单的人，不需要读源码、不需要联网 |
| 可逆吗 | 完全可逆。填入内置清单只改草稿，不点保存就不落盘；点「还原」即回到已保存值 |
| 失败可判吗 | 可判。空框 = 用内置清单（页面明写）；填入后右侧显示「N 条，保存后整表替换」 |
| 会放大副作用吗 | 不会。清单本身的校验仍在宿主侧（`normalizeSitePattern`），页面只是提供了一份宿主给的建议值 |

## 3. 根因与修法

### 3.1 宿主侧下发内置清单（`plugin/apply.js`）

`createConfigChannel` 的返回值多一个 `builtin`：

```js
const builtin = Object.freeze({ 'trigger.sites': Object.freeze([...BUILTIN_TRIGGER_SITES]) })
const readState = () => ({ values: values(), fields: CONFIG_FIELDS, liveSubfields: VOLATILE_SUBFIELDS, builtin })
return { read: readState, write: async (patch) => ({ ...readState(), restart, restarting }) }
```

三点刻意为之：

- **不放进 `fields`**。`fields` 是「哪些键可以保存」的白名单，`builtin` 不是配置——放进去会让 `GET /config` 的键集合变化，也会让保存路径去校验一个建议值。
- **由宿主给，不由页面硬编码**。抄一份到 `client.js` 就会与 `decideFetch` 实际执行的清单漂移：用户基于旧清单保留了一条已经删除的站，或丢掉一条新增的站。
- **`write()` 也返回它**。只改 `trigger.sites` 会触发重载，重载后页面若不重新拿到建议值，那个按钮就哑了。

`HOST_REV` 42 → 43。

### 3.2 页面侧多行编辑（`plugin/client.js`）

`control()` 的 `list` 分支新增 `field.multiline === true` 这一档（其余 list 字段——`downloads.extraBlockedExtensions`、`sessions.allowlist`、`approvals.sensitiveSites`——保持单行逗号框，它们本来就是 1–3 项）：

- `textarea` 每行一条，`onChange` 按 `\n` 切分并 trim 过滤空行；
- 工具行三件事：「查看内置清单（N 条）」/「收起内置清单」、「把内置清单填进来当起点」（已有内容时文案变「用内置清单覆盖」）、右侧状态「空 = 用内置清单」或「N 条，保存后整表替换」；
- 展开时按等宽字体逐条列出，`maxHeight: 160` 可滚。

一个容易写错的地方：填入按钮必须走 `set(field.path, …)` 写进**草稿**，而不是只改 textarea 的显示值——否则下一次重渲染会把改动抹掉，而用户会以为已经改好了。

展开状态 `openLists` 是组件内 `useState`：不进草稿、不脏表单、保存后重置。它纯粹是视图开关。

`CLIENT_REV` 76 → 77。

### 3.3 为什么不挂文档链接

外链在插件里只有一种已验证写法（`browser_open` 工具卡的 `h('a', { href, target: '_blank', rel: 'noopener noreferrer' })`），技术上可用。但文档在推送前不存在于远端，且设置页的核心诉求是「把 17 条弄进来」，跳一个网页再让人复制粘贴反而更绕。等仓库推送之后再考虑加一个「完整判定规则」的链接。

## 4. 证据

### 4.1 单测

`plugin/test/settings-coverage.test.mjs` 新增 1 例 `the site list is a multi-line editor with the built-in list one click away`（该文件 7 例）：用 4 条 stub 清单渲染，断言 ①存在 `textarea` 且初值为空（空 = 用内置）；②placeholder 明写「每行一个」；③点「把内置清单填进来当起点」后 textarea 的 `value === BUILTIN.join('\n')`——**证明写进的是草稿而非 DOM**；④按钮文案带条数；⑤点开后逐条渲染出这 4 条；⑥整页文字含「4 条，保存后整表替换」。

`plugin/test/settings.test.mjs` 新增 1 例 `GET /config carries the built-in trigger list without making it a field`（该文件 12 例）：`body.builtin['trigger.sites']` 深等于 `BUILTIN_TRIGGER_SITES`、长度 17、`'builtin' in body.fields === false`；`POST /config` 的响应里也带同一份（重载后按钮仍可用）。

全量：**584 例 / 584 通过**（53 个测试文件）。

### 4.2 装机副本的无头渲染

界面项照例没法由 agent 在面板里点（面板隐藏时 `browser_eval` 报 `approval_required`、桥的 token 每进程随机且只经 discovery 下发给面板）。退一步做了一件比单测更硬的事：**把 profile 里真正装着的 `client.js`（2.3.0）** 用与单测同样的极简 React 替身跑起来，喂一份 discovery/`/config`/`/usage` 的假响应，然后读它渲染出来的节点树。`audit` 说 `plugin/` 与 `dist/` 逐字节一致，但那是断言；这个是测量。

结果：

```text
settingsLabel        浏览器面板
textarea             1
showsBuiltinCount    true      （「查看内置清单（3 条）」，用的是喂进去的 3 条 stub 清单）
offersSeed           true      （「把内置清单填进来当起点」）
saysEmptyMeansBuiltin true
groups               行为 / 后台联网规则 / 写动作确认 / 页面弹窗 / 预算 / 下载 /
                     搜索兜底 / 会话白名单 / 可见反馈 / 多标签与取消 / 本地文件服务
```

11 组齐全、`trigger.sites` 是 `textarea`、两个按钮都在，且按钮上的条数来自宿主下发而不是页面常量——这三条合起来说明装进去的字节确实是新行为。

同一支探针里 `spendSection` 为 `false`，原因是「花费」区块读的是 `/usage`，而这份探针的渲染轮次只够 `/config` 落地，不是 2.2.0 的回归（`CostSection` 由 `settings-coverage.test.mjs` 的 `the spend section explains the three figures and the gap` 单独钉住）。

顺手记一个探针自身的坑：假 React 必须**只用一份** hook 单元（模块与渲染共用），否则组件的 `useState` 与渲染器的索引各走一套，页面永远停在「正在读取配置…」；假 `setTimeout` 也不能同步回调，页面的轮询会从回调里重新排期，一同步就是死循环。

真机仍待人在面板里看一眼（见 §6 最后一条）。

## 5. 不做

1. **不做勾选式清单编辑器**。勾选框与「整表替换」的语义会打架（取消勾选 = 删一条，那新增一条怎么办？），而自由文本能让用户写任意 host/path。多行框是这两个需求的最小交集。
2. **不做文档外链**。见 §3.3。
3. **不给 `sessions.allowlist` 等其它 list 字段上多行框**。它们通常 0–3 项，单行更快。
4. **不在页面里做站点校验**。校验在宿主侧（`normalizeSitePattern`：拒 `*`、空格、非 http(s)），页面重复一份必然漂移。

## 6. 验收清单

- [x] `GET /config` 下发 `builtin['trigger.sites']`，且不进入 `fields`
- [x] 写配置的响应同样带 `builtin`（重载后按钮可用）
- [x] `trigger.sites` 在页面里是每行一条的多行框
- [x] 「查看内置清单（N 条）」可展开/收起
- [x] 「填入内置清单」写进草稿（有内容时文案改为「覆盖」）
- [x] 行内状态显示「空 = 用内置清单」或「N 条，保存后整表替换」
- [x] `HOST_REV` 42→43、`CLIENT_REV` 76→77
- [x] 单测 2 例，全量 584/584
- [x] 装机副本无头渲染：`textarea` 1 个、两个按钮都在、11 组齐全（见 §4.2）
- [x] 用户 README 三处（字段表、后台联网小节、设置页分组表）同步
- [x] 真机：在设置页看到多行框、能查看并一键填入内置 17 条（用户 m03517 确认「看到了，有了」）
