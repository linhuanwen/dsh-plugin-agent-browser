# 工单 074：「完整判定规则」外链——2.3.0 里被推迟的那一件事

**状态**：✅ 已实现（单测 3 例新增，全量 587 / 587；装机副本渲染确认链接在位）；真机目视待确认（§4.3）·**来源**：用户 m03560「修复这个问题吧」·**报告**：2.3.0 发布说明里写着「外链暂不做」，理由是远端仓库还没有这些文档；用户看完推送结果后要求把这个缺口补上。

## 1. 缺口

2.3.0 把 `trigger.sites` 做成了多行编辑，但**没有提供通往规则全文的入口**。当时的否决理由是具体的：`origin/main` 停在 `ebd2583`，`docs/design/browser-trigger-rules.md` 在远端根本不存在，任何 `github.com/.../blob/main/docs/...` 链接对所有下载插件的人都是 404（TICKET-073 §3.3 记了这条）。

推送之后前提消失了——`raw.githubusercontent.com` 那份文件返回 200、15,787 字节。于是留下三个真实的不便：

1. **判定规则只有压缩版可见**。设置页那行的 `hint` 只有一句话，完整六步判定、失败升级表、四条禁止都在 15 KB 的文档里；想知道「为什么 `cn.bing.com/maps` 要单独一条」的用户在页面里找不到去处。
2. **插件文档里指向它，但只有文字路径**。`dist/.../README.md` 写的是「见仓库内 `docs/design/browser-trigger-rules.md`」——一个装完插件的人手里只有 `node_modules` 里那份 README，那串路径对他没有解析入口。
3. **URL 会随文档改名而腐烂**。这是加链接本身带来的新风险：外部链接一旦失效，没人会收到通知。

## 2. 准入四问

| 问题 | 回答 |
|---|---|
| 谁会做 | 读过 hint 仍不确定「为什么这站必须开浏览器」的人，以及想知道 17 条怎么来的、失败后怎么升级的人 |
| 可逆吗 | 完全可逆。它只是一个 `<a>`，不写配置、不改草稿、不参与保存；`links` 为空时这一行不渲染 |
| 失败可判吗 | 可判。URL 由宿主下发，宿主里 `TRIGGER_RULES_DOC` 是可断言的常量，并且有一条单测读仓库里的那份文件——文档改名会先让测试失败 |
| 会放大副作用吗 | 不会。`target="_blank"` + `rel="noopener noreferrer"`，不劫持应用内路由，也不把面板页面导航走 |

## 3. 根因与修法

### 3.1 宿主侧：URL 与环境一起定义（`plugin/apply.js`）

```js
export const DOCS_REPO = 'https://github.com/linhuanwen/dsh-plugin-agent-browser/blob/main'
export const TRIGGER_RULES_DOC = 'docs/design/browser-trigger-rules.md'
export const TRIGGER_RULES_URL = `${DOCS_REPO}/${TRIGGER_RULES_DOC}`
```

三件事刻意分开：仓库前缀、仓库内的路径、拼出来的 URL。**路径单独留一个常量**，是为了让测试能拿它去读真实文件——只知道一个 URL 的话，测试只能断言「这个字符串长得像 URL」，那等于什么都没断言。

`createConfigChannel` 多返回一个 `links`：

```js
const links = Object.freeze({ 'trigger.sites': TRIGGER_RULES_URL })
const readState = () => ({ values: values(), fields: CONFIG_FIELDS, liveSubfields: VOLATILE_SUBFIELDS, builtin, links })
```

`links` 与 `builtin` 同一类东西：不是配置、不进 `fields`、`write()` 也返回它（重载之后链接仍可用）。**为什么不由页面硬编码**：`client.js` 是装到用户机器上的字节，文档一旦在仓库里改名，页面里那份 URL 会安静地指向 404，而没有任何机制会提醒——这与 TICKET-073 里「内置清单必须由宿主下发」是同一个理由。

用 `main` 而不是某个 commit sha：文档是随版本演进的说明，钉 sha 会让用户读到与他们手上版本不符的旧规则。代价是「文档改了、插件没发版」时两者不同步，这是可接受的——规则正文本来就不属于插件产物。

`HOST_REV` 43 → 44。

### 3.2 页面侧：真实链接，缺值就不渲染（`plugin/client.js`）

`control()` 的 `multiline` 分支多读一个 `reference`：

```js
const reference = doc?.links?.[field.path.join('.')] ?? ''
…
reference === '' ? null : h('a', {
  href: reference,
  target: '_blank',
  rel: 'noopener noreferrer',
  style: SET_S.docLink,
  title: reference,
}, '完整判定规则 ↗')
```

它挂在原来那行工具按钮的最右（`SET_S.docLink` 带 `marginLeft: 'auto'`），视觉上与「查看内置清单」这类**动作按钮**分开——`SET_S.link` 是本页按钮的无边框样式，链接若沿用会被当成又一个按钮。

没有 URL 时渲染 `null`，**不是**渲染一个 `href="#"` 的空链接：一个点了没反应的链接比没有链接更坏，而「宿主没给」这件事在 2.3.0 的装机副本里是真实存在的（那一版没有 `links` 字段）。

`CLIENT_REV` 77 → 78。

### 3.3 一条测试去读文件（`plugin/test/settings.test.mjs`）

```js
test('the rule document the link names actually exists', async () => {
  assert.match(TRIGGER_RULES_URL, /\/blob\/main\//, 'the link must name a branch, not a commit that can vanish')
  assert.equal(TRIGGER_RULES_URL.endsWith(`/${TRIGGER_RULES_DOC}`), true)
  const file = fileURLToPath(new URL(`../../${TRIGGER_RULES_DOC}`, import.meta.url))
  const text = await readFile(file, 'utf8')
  assert.match(text, /^# /m, 'a renamed document would leave this link pointing at nothing')
})
```

这条不看网络（测试不能依赖 GitHub 可达），看的是「URL 里那个路径在这个仓库里确实是个有标题的 Markdown」。文档被移动或改名时，它先失败，而不是等用户点出一个 404。

## 4. 证据

### 4.1 单测

- `plugin/test/settings.test.mjs` 新增 2 例（该文件 14 例）：
  - `GET /config carries the rule-document link without making it a field`——`body.links['trigger.sites'] === TRIGGER_RULES_URL`、`'links' in body.fields === false`、`POST /config` 的响应里也带同一份；
  - `the rule document the link names actually exists`——见 §3.3。
- `plugin/test/settings-coverage.test.mjs` 新增 1 例（该文件 8 例）：`the site list links to the full rule, using the URL the host hands down`——真渲染页面后断言 `a` 的 `href` 等于宿主喂进去的 URL（不是页面常量）、`target === '_blank'`、`rel === 'noopener noreferrer'`；第二段换成不带 `links` 的宿主响应，断言页面上**没有**这个链接。
- 全量：**587 例 / 587 通过**（53 个测试文件）。

### 4.2 装机副本的渲染对照

2.3.0 与 2.3.1 各渲染一次，同一个探针、同一份假响应：

```text
2.3.0（rev 77）  ruleDocLink false   linkHref null
2.3.1（rev 78）  ruleDocLink true    href    https://github.com/linhuanwen/dsh-plugin-agent-browser/blob/main/docs/design/browser-trigger-rules.md
                                     target  _blank
                                     rel     noopener noreferrer
```

安装前后各测一遍的价值在于：它同时排除了「测试通过但装机副本是旧的」这一种失败——`CLIENT_REV` 从 77 变 78 是 `client half applied` 日志里可见的（`{"rev":78,…,"settings":true}`）。

链接目标本身也核过：`https://raw.githubusercontent.com/linhuanwen/dsh-plugin-agent-browser/main/docs/design/browser-trigger-rules.md` → HTTP 200、15,787 字节、首行 `# 后台模式下的浏览器触发规则`。

### 4.3 真机

待人在设置页「后台联网规则 → 必须开浏览器的站点」那行右下角看一眼、点一下。此前同类目视项（2.3.0 的多行框）由用户 m03517 确认。

## 5. 不做

1. **不做版本化的文档站**。规则正文留在仓库里，用 `blob/main` 读最新。做站点意味着新增一套构建与部署，收益是「读旧版规则」——而读旧版规则恰恰是错的。
2. **不在面板里内嵌渲染这份文档**。它会带来 Markdown 渲染依赖和一份要跟着改的样式，而目标只是「让人读一读」。
3. **不给其它配置组加外链**。其余各组的说明在用户 README 里已经完整，一两句话就能讲完；只有触发规则长到必须外置。
4. **不在 `hint` 里塞 URL**。文本里的 URL 不可点击，等于把 404 风险换成「复制粘贴」的麻烦。

## 6. 验收清单

- [x] `plugin/apply.js` 导出 `DOCS_REPO` / `TRIGGER_RULES_DOC` / `TRIGGER_RULES_URL`
- [x] `GET /config` 与 `POST /config` 都下发 `links['trigger.sites']`，且不进入 `fields`
- [x] 页面渲染真实 `<a>`（`target="_blank"`、`rel="noopener noreferrer"`），`links` 缺省时不渲染
- [x] 单测断言 URL 指向的文件在仓库里真实存在
- [x] `HOST_REV` 43→44、`CLIENT_REV` 77→78
- [x] 用户 README 两处同步（后台联网小节、设置页分组表）
- [x] 单测 3 例新增，全量 587/587
- [x] 装机副本渲染对照：2.3.0 无、2.3.1 有（§4.2）
- [ ] 真机：在设置页里看到并点开（§4.3）
