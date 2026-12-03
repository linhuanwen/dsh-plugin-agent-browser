/**
 * TICKET-071: every configurable field must reach the Settings page.
 *
 * Why this is a test and not a review habit: 2.0.0 shipped a whole config group
 * (`trigger`) that existed in the schema, was documented in the README, and had
 * no control in Settings at all - the only way to turn the background rule off
 * was to hand-edit `cordis.patch.yml`. Nothing failed. The page rendered, it
 * just rendered less than the plugin accepts, and a missing row is invisible by
 * construction.
 *
 * Two independent things can drop a field, and this file pins both separately:
 *
 *  1. `snapshotConfig` in `plugin/apply.js` decides what the page is told. The
 *     renderer skips a row whose value is `undefined` (`at(draft, path) !==
 *     undefined`), so a group missing from the snapshot disappears silently.
 *  2. `SETTINGS_GROUPS` in `plugin/client.js` decides what has a control.
 *
 * The first is covered against the real host function; the second by rendering
 * the real page in a `vm` sandbox and collecting the row keys it produced.
 * `bridge` is the one deliberate omission (see the assertion at the bottom).
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import { CONFIG_FIELDS, snapshotConfig } from '../apply.js'
import { normalizeConfig } from '../config.js'

const CLIENT = fileURLToPath(new URL('../client.js', import.meta.url))

/** Groups the Settings page deliberately does not show. */
const HIDDEN = new Set(['bridge'])

function createReact() {
  const cells = []
  let index = 0
  const effects = []
  return {
    effects,
    createElement(type, props, ...children) {
      return { type, props: props ?? {}, children: children.length <= 1 ? children[0] : children }
    },
    useState(initial) {
      const at = index++
      if (!(at in cells)) cells[at] = typeof initial === 'function' ? initial() : initial
      return [cells[at], (next) => { cells[at] = typeof next === 'function' ? next(cells[at]) : next }]
    },
    useEffect(fn) { effects.push(fn) },
    useCallback(fn) { return fn },
    render(Component) {
      index = 0
      return Component({})
    },
    /** Render one nested component with its own props and a fresh hook index. */
    renderWith(Component, props) {
      index = 0
      return Component(props ?? {})
    },
    /** Run the effects queued by the last render, once. */
    flush() {
      const queued = effects.splice(0)
      for (const fn of queued) fn()
    },
  }
}

/** Let pending promises inside the page resolve. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

/**
 * Evaluate the bundle with a fetch stand-in that answers discovery and /config.
 * @param {{ values: object, fields: object, liveSubfields?: object }} config - what the host would answer.
 */
async function loadPage(config) {
  const React = createReact()
  const source = await readFile(CLIENT, 'utf8')
  let registration
  const calls = []
  const json = (body) => ({ ok: true, status: 200, json: async () => body })
  const sandbox = {
    window: {
      __ModuleLoader__: { load(next) { registration = next } },
      open() {},
      location: { href: 'http://127.0.0.1:0/' },
    },
    console,
    fetch: async (url, init = {}) => {
      const target = String(url)
      calls.push({ target, init })
      if (target.startsWith('/agent-browser/discovery') || target.includes('/agent-browser/discovery')) {
        return json({ ok: true, mark: 'dsh-plugin-agent-browser/1', port: 4321, token: 'test-token', origin: 'http://127.0.0.1:4321' })
      }
      if (target.includes('/usage')) {
        return json({
          ok: true,
          mark: 'dsh-plugin-agent-browser/1',
          since: 'host-start',
          events: 120,
          dropped: 3,
          sessions: 1,
          total: {
            steps: 40,
            calls: { browser: 7, web: 2 },
            chars: { browser: 500, web: 900 },
            usage: { browser: { fresh: 1000, cacheRead: 20, cacheWrite: 0, output: 30, steps: 7 }, web: {}, both: {} },
          },
          schema: {
            tools: 20,
            chars: 32637,
            requests: 40,
            charsSent: 1305480,
            byTool: [
              { name: 'browser_open', chars: 4000 },
              { name: 'browser_snapshot', chars: 3600 },
              { name: 'browser_click', chars: 2000 },
            ],
          },
          rows: [{ id: 'session-abcdef123456', steps: 40, calls: { browser: 7, web: 2 }, chars: { browser: 500, web: 900 }, maxChars: {}, usage: {}, at: 1 }],
        })
      }
      if (target.includes('/config')) {
        return json({ ok: true, mark: 'dsh-plugin-agent-browser/1', ...config })
      }
      if (target.includes('/health') || target.includes('/source') || target.includes('/timeline')) {
        return json({ ok: true, mark: 'dsh-plugin-agent-browser/1', clients: 0, diagnostics: {} })
      }
      return json({ ok: true, mark: 'dsh-plugin-agent-browser/1' })
    },
    setTimeout: (fn) => { if (typeof fn === 'function') return 0; return 0 },
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    AbortController,
    Promise,
  }
  sandbox.globalThis = sandbox
  vm.runInNewContext(source, sandbox, { filename: 'plugin/client.js' })
  const plugin = registration.factory((specifier) => {
    if (specifier === 'react') return React
    throw new Error(`settings coverage: unexpected require(${JSON.stringify(specifier)})`)
  })
  const slots = []
  plugin.apply({
    effect(fn) { return fn() },
    slots: {
      inject(name, fn) { return fn() },
      register(spec, Component) { slots.push({ spec, Component }); return () => {} },
    },
    sidebarRightTabs: { register: () => () => {} },
    sidebarRight: { openTab() {}, openTabIn() {}, openResource() {} },
    layout: {},
  })
  const page = slots.find(({ spec }) => spec.name === 'settings.section')
  assert.notEqual(page, undefined, 'no settings.section registration')
  return { React, page, calls }
}

/** Collect every row key (`label` elements carry the field path) and group title. */
function rowsOf(tree) {
  const keys = new Set()
  const titles = new Set()
  const walk = (node) => {
    if (node === null || typeof node !== 'object') return
    if (Array.isArray(node)) { for (const item of node) walk(item); return }
    if (node.type === 'label' && typeof node.props?.key === 'string') keys.add(node.props.key)
    if (typeof node.children === 'string' && node.children.length > 0 && node.children.length < 24) titles.add(node.children)
    walk(node.children)
  }
  walk(tree)
  return { keys, titles }
}

/** Render the page far enough that `doc` is loaded and the form is drawn. */
async function renderLoaded(React, page) {
  React.render(page.Component)
  React.flush()
  await settle()
  await settle()
  const tree = React.render(page.Component)
  return { tree, ...rowsOf(tree) }
}

test('snapshotConfig carries every group the page renders', () => {
  const config = {}
  const values = snapshotConfig(config, normalizeConfig(config))
  for (const key of Object.keys(CONFIG_FIELDS)) {
    assert.notEqual(values[key], undefined, `snapshotConfig has no \`${key}\`, so the page would skip that group silently`)
  }
})

test('snapshotConfig resolves a live trigger reader and copies the site list', () => {
  const config = {
    trigger: {
      mode: { get: () => 'hint' },
      sites: ['example.com/docs'],
    },
  }
  const values = snapshotConfig(config, normalizeConfig(config))
  assert.equal(values.trigger.mode, 'hint', 'a volatile reader must be unwrapped for the form')
  assert.deepEqual(values.trigger.sites, ['example.com/docs'])
  assert.deepEqual(values.trigger.sites, ['example.com/docs'], 'the list is a copy')
  assert.notEqual(values.trigger.sites, config.trigger.sites)
})

test('the rendered page has a control for every configurable group', async () => {
  const config = {}
  const settings = normalizeConfig(config)
  const values = snapshotConfig(config, settings)
  const { React, page } = await loadPage({ values, fields: CONFIG_FIELDS })
  const { keys } = await renderLoaded(React, page)
  assert.ok(keys.size > 20, `expected a full form, got ${keys.size} rows`)
  for (const key of Object.keys(CONFIG_FIELDS)) {
    if (HIDDEN.has(key)) continue
    const covered = [...keys].some((path) => path === key || path.startsWith(`${key}.`))
    assert.ok(covered, `\`${key}\` is accepted by the plugin but has no control in Settings`)
  }
})

test('bridge stays out of the page on purpose', async () => {
  const config = {}
  const settings = normalizeConfig(config)
  const values = snapshotConfig(config, settings)
  const { React, page } = await loadPage({ values, fields: CONFIG_FIELDS })
  const { keys } = await renderLoaded(React, page)
  // Port 0 means "let the OS pick" and a fixed value collides with a second
  // instance; the timeout is a debugging knob. Neither belongs in a form that
  // an ordinary user is invited to change.
  assert.equal([...keys].some((path) => path.startsWith('bridge.')), false, 'bridge must not be offered in Settings')
})

/** Walk the element tree and return the first node matching a predicate. */
function find(tree, predicate) {
  let hit = null
  const walk = (node) => {
    if (hit !== null || node === null || typeof node !== 'object') return
    if (Array.isArray(node)) { for (const item of node) walk(item); return }
    if (predicate(node)) { hit = node; return }
    walk(node.children)
  }
  walk(tree)
  return hit
}

/**
 * TICKET-071: saving from the page must not leave the running panel on a stale
 * cached policy.
 *
 * The panel caches `dialogs.mode`, the feedback pair, `tabs.parallel` and
 * `cancel.pageWork` because each sits on a hot path. A save that reports
 * "已保存，立即生效" while those four keep obeying the old value is a bug the user
 * would only find by restarting. Driving a real save also proves the page's save
 * path is wired end to end - a `ReferenceError` inside it would be swallowed
 * into the error line, which this test would then see.
 */
test('saving from the page succeeds and reports the outcome', async () => {
  const config = {}
  const settings = normalizeConfig(config)
  const values = snapshotConfig(config, settings)
  const { React, page } = await loadPage({ values, fields: CONFIG_FIELDS })
  React.render(page.Component)
  React.flush()
  await settle()
  await settle()
  let tree = React.render(page.Component)

  const select = find(tree, (node) => node.type === 'select' && node.props?.value === 'hard')
  assert.notEqual(select, undefined, 'the trigger strength control should start at hard')
  select.props.onChange({ target: { value: 'off' } })
  tree = React.render(page.Component)

  const save = find(tree, (node) => node.type === 'button' && node.children === '保存')
  assert.notEqual(save, undefined, 'no save button after an edit')
  assert.notEqual(save.props.disabled, true, 'the save button must unlock once something changed')
  await save.props.onClick()
  await settle()

  tree = React.render(page.Component)
  const errorLine = find(tree, (node) => node.type === 'div' && node.props?.style?.color === '#d92d20')
  assert.equal(errorLine, null, `saving reported an error: ${errorLine === null ? '' : JSON.stringify(errorLine.children)}`)
  const note = find(tree, (node) => node.type === 'span' && typeof node.children === 'string' && node.children.startsWith('已保存'))
  assert.notEqual(note, undefined, 'a successful save must say so in the status line')
})

/**
 * TICKET-076: the one destructive control on the resume group has to reach the
 * host's clear route, not just render.
 */
test('the settings page clears resume records through POST /resume', async () => {
  const config = {}
  const settings = normalizeConfig(config)
  const values = snapshotConfig(config, settings)
  const { React, page, calls } = await loadPage({ values, fields: CONFIG_FIELDS })
  React.render(page.Component)
  React.flush()
  await settle()
  await settle()
  let tree = React.render(page.Component)

  const clear = find(tree, (node) => node.type === 'button' && node.children === '清除恢复记录')
  assert.notEqual(clear, undefined, 'the resume group must offer 清除恢复记录')
  await clear.props.onClick()
  await settle()

  const call = calls.find((entry) => entry.target.includes('/resume') && entry.init?.method === 'POST')
  assert.notEqual(call, undefined, 'clicking the button must POST /resume')
  assert.deepEqual(JSON.parse(call.init.body), { clear: true })
  tree = React.render(page.Component)
  const note = find(tree, (node) => node.type === 'span' && typeof node.children === 'string' && node.children.startsWith('已清除'))
  assert.notEqual(note, undefined, 'the page must report how many records were cleared')
})

/**
 * TICKET-073: the site list is edited one entry per line, with the built-in list
 * offered as a starting point.
 *
 * Why it matters beyond convenience: `trigger.sites` replaces the whole built-in
 * list, so the realistic edit is "keep 16 of the 17 and drop one". Before this
 * the only way to do it was to retype all 17 from the README into a
 * comma-separated box that also misreads `cn.bing.com/maps` as a typo. The
 * built-in list therefore has to be reachable from the page itself, not from a
 * GitHub URL that only resolves after a push.
 */
test('the site list is a multi-line editor with the built-in list one click away', async () => {
  const BUILTIN = ['map.baidu.com', 'amap.com', 'cn.bing.com/maps', 'zhihu.com']
  const config = {}
  const settings = normalizeConfig(config)
  const values = snapshotConfig(config, settings)
  const { React, page } = await loadPage({ values, fields: CONFIG_FIELDS, builtin: { 'trigger.sites': BUILTIN } })
  React.render(page.Component)
  React.flush()
  await settle()
  await settle()
  let tree = React.render(page.Component)

  const area = find(tree, (node) => node.type === 'textarea')
  assert.notEqual(area, null, 'trigger.sites must be a textarea, not a comma-separated input')
  assert.equal(area.props.value, '', 'an empty list means "use the built-in list"')
  assert.match(String(area.props.placeholder), /每行一个/, 'the placeholder must say one entry per line')

  // Filling from the built-in list must go through the draft, so the ordinary
  // save path picks it up - a button that only wrote the textarea would lose the
  // edit on the next render.
  const fill = find(tree, (node) => node.type === 'button' && typeof node.children === 'string' && node.children.includes('内置清单填进来'))
  assert.notEqual(fill, null, 'the page must offer to seed the list from the built-in one')
  fill.props.onClick()
  tree = React.render(page.Component)
  const filled = find(tree, (node) => node.type === 'textarea')
  assert.equal(filled.props.value, BUILTIN.join('\n'), 'the draft must hold the entries one per line')

  // And the list itself must be viewable, or "start from it" is a leap of faith.
  const show = find(tree, (node) => node.type === 'button' && typeof node.children === 'string' && node.children.startsWith('查看内置清单'))
  assert.notEqual(show, null, 'the page must be able to show the built-in list')
  assert.match(show.children, /4 条/, 'the button says how many entries there are')
  show.props.onClick()
  tree = React.render(page.Component)
  const listed = find(tree, (node) => node.type === 'div' && node.props?.style?.maxHeight === 160)
  assert.notEqual(listed, null, 'the built-in list must render after clicking')
  assert.deepEqual(listed.children.map((row) => row.children), BUILTIN)
  assert.match(words(tree), /4 条，保存后整表替换/, 'the row must say how many entries are staged')
})

/**
 * TICKET-074: the rule behind this list is one click away, and the URL comes from
 * the host.
 *
 * Two separate failure modes this pins: a link that the page hardcodes (so a
 * renamed document 404s silently for every downloader), and a link that renders
 * as a dead `#` when the host has nothing to say. The second is why the control
 * is absent rather than empty.
 */
test('the site list links to the full rule, using the URL the host hands down', async () => {
  const url = 'https://example.invalid/blob/main/docs/design/browser-trigger-rules.md'
  const config = {}
  const settings = normalizeConfig(config)
  const values = snapshotConfig(config, settings)

  const withLink = await loadPage({ values, fields: CONFIG_FIELDS, builtin: { 'trigger.sites': ['amap.com'] }, links: { 'trigger.sites': url } })
  withLink.React.render(withLink.page.Component)
  withLink.React.flush()
  await settle()
  await settle()
  const tree = withLink.React.render(withLink.page.Component)
  const anchor = find(tree, (node) => node.type === 'a' && typeof node.children === 'string' && node.children.includes('判定规则'))
  assert.notEqual(anchor, null, 'the site row must link to the full rule')
  assert.equal(anchor.props.href, url, 'the href must be what the host sent, not a copy in the page')
  assert.equal(anchor.props.target, '_blank', 'it opens beside the app, not in place of it')
  assert.equal(anchor.props.rel, 'noopener noreferrer')

  // No link from the host means no link on the page - not a button that goes nowhere.
  const withoutLink = await loadPage({ values, fields: CONFIG_FIELDS, builtin: { 'trigger.sites': ['amap.com'] } })
  withoutLink.React.render(withoutLink.page.Component)
  withoutLink.React.flush()
  await settle()
  await settle()
  const bare = withoutLink.React.render(withoutLink.page.Component)
  assert.equal(find(bare, (node) => node.type === 'a' && typeof node.children === 'string' && node.children.includes('判定规则')), null)
})

/** Every string a node tree renders, flattened. */
function words(tree) {
  const out = []
  const walk = (node) => {
    if (node === null || node === undefined || node === false) return
    if (typeof node === 'string') { out.push(node); return }
    if (typeof node === 'number') { out.push(String(node)); return }
    if (Array.isArray(node)) { for (const item of node) walk(item); return }
    if (typeof node !== 'object') return
    walk(node.children)
  }
  walk(tree)
  return out.join(' ')
}

/**
 * TICKET-072: the spend section reads `/usage` and says what each figure means.
 *
 * The point of the copy is that the three numbers are *not* interchangeable, so
 * the test pins the words that stop a user from adding them up and from
 * expecting the search API's own model call to be in there.
 */
test('the spend section explains the three figures and the gap', async () => {
  const config = {}
  const settings = normalizeConfig(config)
  const values = snapshotConfig(config, settings)
  const { React, page } = await loadPage({ values, fields: CONFIG_FIELDS })
  React.render(page.Component)
  React.flush()
  await settle()
  await settle()
  const tree = React.render(page.Component)
  // The page renders `h(CostSection, ...)`, which a one-level fake React leaves
  // as an unexpanded element; expand it by hand, then let its own effect run.
  const section = find(tree, (node) => typeof node.type === 'function' && node.type.name === 'CostSection')
  assert.notEqual(section, null, 'the page must render the spend section')
  React.renderWith(section.type, section.props)
  React.flush()
  await settle()
  await settle()
  const text = words(React.renderWith(section.type, section.props))
  assert.ok(text.includes('花费'), 'the section must be titled 花费')
  assert.ok(text.includes('固定在场'), 'figure 1 is missing')
  assert.ok(text.includes('调用产出'), 'figure 2 is missing')
  assert.ok(text.includes('整步用量（参考）'), 'figure 3 is missing')
  assert.ok(text.includes('未统计'), 'the search API gap must be stated, not silently omitted')
  assert.ok(text.includes('本进程启动以来'), 'the readout must say what window it covers')
  // The measurement from the fetch stand-in has to reach the page, or the
  // section would be a static paragraph pretending to be a statistic.
  assert.ok(text.includes('20 个工具'), `the tool count did not render: ${text.slice(0, 200)}`)
})
