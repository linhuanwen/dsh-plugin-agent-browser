/**
 * TICKET-064: page tools accept a `tab` id and the bridge stamps it onto the
 * command so the panel can route it to that tab's webview.
 *
 * The interesting seam is the wrapper `createTools` installs: every page tool
 * gets a `tab` property in its schema, the id is trimmed, and the bridge sees it
 * in the command params (that is what the panel reads). Non-page tools must not
 * grow the parameter.
 *
 * Run with: node --test plugin/test/multitab.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createTools } from '../tools.js'

function buildTools() {
  const calls = []
  const bridge = {
    async request(_sessionId, type, params) {
      calls.push({ type, params })
      if (type === 'inspect') {
        return { ok: true, known: true, isSubmit: false, url: 'https://example.com/', info: { tag: 'button', role: 'button', name: 'Go' } }
      }
      if (type === 'snapshot') {
        return { ok: true, gen: 1, url: 'https://example.com/', title: 'Example', text: '- page "Example" url=https://example.com/', refCount: 0, truncated: false, totalLines: 1, from: 0, nextOffset: 1, nodes: 1, visited: 1, ms: 1 }
      }
      if (type === 'pick') return { ok: true, picked: false, timedOut: true, waitedMs: 5 }
      if (type === 'click') return { ok: true, x: 10, y: 20, info: { tag: 'button', role: 'button', name: 'Go' }, matched: true }
      return { ok: true, url: 'https://example.com/' }
    },
    takeDigest() {
      return ''
    },
  }
  const sites = {
    async ensure() {
      return { url: 'http://127.0.0.1:1', root: '.', port: 1, token: 't' }
    },
  }
  const tools = createTools({}, bridge, sites, { activation: 'auto', limits: {}, downloads: {} })
  const byName = new Map(tools.map((tool) => [tool.name, tool]))
  return { tools, byName, calls }
}

const EXEC = { agent: { id: 's1' } }

const PAGE_TOOLS = [
  'browser_snapshot', 'browser_read', 'browser_pick', 'browser_wait',
  'browser_click', 'browser_drag', 'browser_fill', 'browser_scroll',
  'browser_hover', 'browser_zoom', 'browser_screenshot', 'browser_type',
  'browser_press', 'browser_upload', 'browser_eval',
  // TICKET-065: `browser_download` names a tab too, because `withPageSession`
  // reads the file with that tab's page session.
  'browser_download',
]

test('every page tool grows a `tab` parameter and non-page tools do not', () => {
  const { byName } = buildTools()
  for (const name of PAGE_TOOLS) {
    const tool = byName.get(name)
    assert.ok(tool !== undefined, `${name} must exist`)
    const tab = tool.parameters.properties?.tab
    assert.equal(tab?.type, 'string', `${name} must accept a tab id`)
    assert.match(String(tab?.description ?? ''), /tab/i)
  }
  // browser_tabs has had its own `tab` parameter since 1.5.12 (switch/close);
  // the tools that have no business naming a webview must stay clean.
  for (const name of ['browser_open', 'browser_timeline', 'browser_files']) {
    assert.equal(byName.get(name).parameters.properties?.tab, undefined, `${name} is not a page tool`)
  }
})

test('reads that are safe to overlap are marked concurrent; writes are not', () => {
  const { byName } = buildTools()
  assert.equal(byName.get('browser_snapshot').isConcurrencySafe(), true)
  assert.equal(byName.get('browser_read').isConcurrencySafe(), true)
  for (const name of ['browser_click', 'browser_type', 'browser_pick', 'browser_fill', 'browser_drag', 'browser_upload']) {
    assert.equal(byName.get(name).isConcurrencySafe(), false, `${name} must stay serialized`)
  }
})

test('a tab id reaches the bridge params for a click, trimmed', async () => {
  const { byName, calls } = buildTools()
  const result = await byName.get('browser_click').execute({ loc: 'css:#go', tab: '  t2  ' }, EXEC)
  const click = calls.find((call) => call.type === 'click')
  assert.equal(click.params.tab, 't2')
  assert.equal(result.effect, 'committed')
})

test('a tab id reaches the bridge params for a snapshot together with raw', async () => {
  const { byName, calls } = buildTools()
  await byName.get('browser_snapshot').execute({ tab: 't1', includeImage: false }, EXEC)
  const snapshot = calls.find((call) => call.type === 'snapshot')
  assert.equal(snapshot.params.tab, 't1')
  assert.equal(snapshot.params.raw, true)
})

test('omitting the tab leaves the old command shape alone', async () => {
  const { byName, calls } = buildTools()
  await byName.get('browser_click').execute({ loc: 'css:#go' }, EXEC)
  const click = calls.find((call) => call.type === 'click')
  assert.equal(Object.hasOwn(click.params, 'tab'), false)
})

test('the tab id works for pick too (the panel switches that tab to the front)', async () => {
  const { byName, calls } = buildTools()
  await byName.get('browser_pick').execute({ timeoutMs: 4000, tab: 't3' }, EXEC)
  const pick = calls.find((call) => call.type === 'pick')
  assert.equal(pick.params.tab, 't3')
  assert.equal(pick.params.timeoutMs, 4000)
})
