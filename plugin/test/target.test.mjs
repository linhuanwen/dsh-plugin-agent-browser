/**
 * Tests for the panel's target report (TICKET-076, M4).
 *
 * A remounting panel tells the host which tabs are open. The tab structs carry
 * a cached address that is stale right after a navigation, so the collector
 * must refresh first or the host remembers an empty strip and restores nothing.
 * The collector is pure, so it is extracted verbatim from `plugin/client.js`
 * between the `target-report` markers, the same way `resume.test.mjs` is.
 *
 * Run with: node --test plugin/test/target.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

/** One marked region of client.js, verbatim. */
function region(name) {
  const begin = `// --- ${name}-begin`
  const end = `// --- ${name}-end`
  const from = source.indexOf(begin)
  const to = source.indexOf(end)
  assert.ok(from >= 0 && to > from, `client.js must carry the ${name} region`)
  return source.slice(source.indexOf('\n', from) + 1, to)
}

const { targetTabs } = new Function(`${region('target-report')}\nreturn { targetTabs }`)()

function fakeStore({ refresh = async () => {} } = {}) {
  const tabs = [{ id: 't1', url: '', title: 'M6', active: true }]
  return {
    destroyed: false,
    async refreshUrls() {
      await refresh()
      tabs[0].url = 'https://example.com/restored'
      tabs[0].title = 'M6'
    },
    snapshot() {
      return { tabs, active: 't1' }
    },
    tabs,
  }
}

test('a tab opened by a navigation is reported with its real address', async () => {
  const store = fakeStore()
  const tabs = await targetTabs(store)
  assert.deepEqual(tabs, [
    { id: 't1', url: 'https://example.com/restored', title: 'M6', active: true },
  ])
})

test('a store that cannot refresh still reports the addresses it already has', async () => {
  const store = fakeStore()
  store.tabs[0].url = 'https://example.com/cached'
  store.refreshUrls = async () => {
    throw new Error('the guest went away')
  }
  const tabs = await targetTabs(store)
  assert.deepEqual(tabs.map((tab) => tab.url), ['https://example.com/cached'])
})

test('a destroyed store reports nothing rather than a half-dead strip', async () => {
  const store = fakeStore()
  store.destroyed = true
  assert.deepEqual(await targetTabs(store), [])
})
