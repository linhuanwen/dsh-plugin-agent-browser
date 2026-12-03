/**
 * Tests for the panel's remembered tabs (TICKET-076, M4).
 *
 * When the panel remounts, the host still knows which tabs were open. Those
 * tabs are listed immediately (`browser_tabs { action: "list" }`) but only
 * created when someone actually switches to them: a background tab that is
 * never looked at should not pay for a webview.
 *
 * The class is extracted verbatim from `plugin/client.js` between the
 * `tab-store` markers and built with fake `Guest`, `MAX_TABS`, `reportPage`
 * and `document` bindings, the same way `png.test.mjs` tests its encoders.
 *
 * Run with: node --test plugin/test/tab-store.test.mjs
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

/** A guest that records what it was asked to load. */
class FakeGuest {
  constructor() {
    this.current = 'about:blank'
    this.loaded = []
    this.destroyed = false
    this.failLoad = false
  }

  async mount() {}

  url() {
    return this.current
  }

  title() {
    return this.current === 'about:blank' ? '' : this.current
  }

  async load(url) {
    if (this.failLoad) throw new Error('navigation failed')
    this.loaded.push(url)
    this.current = url
  }

  destroy() {
    this.destroyed = true
  }

  historyState() {
    return { back: false, forward: false }
  }
}

/** A minimal document/container just big enough for one tab slot. */
function fakeDocument() {
  return {
    createElement() {
      return {
        style: {},
        attrs: {},
        setAttribute(name, value) {
          this.attrs[name] = value
        },
        remove() {},
      }
    },
  }
}

function makeStore(limit = 6) {
  const guests = []
  class TrackedGuest extends FakeGuest {
    constructor() {
      super()
      guests.push(this)
    }
  }
  const TabStore = new Function(
    'Guest',
    'MAX_TABS',
    'reportPage',
    'document',
    `${region('tab-store')}\nreturn TabStore`,
  )(TrackedGuest, limit, async () => {}, fakeDocument())
  const container = {
    children: [],
    appendChild(node) {
      this.children.push(node)
    },
  }
  const changes = []
  const store = new TabStore('s1', container, { onChange: (view) => changes.push(view) })
  return { store, guests, changes }
}

test('a tab remembered for a remount is listed but not created yet', () => {
  const { store } = makeStore()
  store.addPending({ id: 't1', url: 'https://example.com/a', title: 'A' })

  assert.deepEqual(store.snapshot().tabs, [
    { id: 't1', title: 'A', url: 'https://example.com/a', active: false, restored: false },
  ])
  assert.equal(store.tabs.length, 0, 'nothing should be mounted before anyone looks')
})

test('switching to a remembered tab opens it and keeps its id', async () => {
  const { store, guests } = makeStore()
  store.addPending({ id: 't1', url: 'https://example.com/a', title: 'A' })

  const tab = await store.activate('t1')

  assert.equal(tab.id, 't1')
  assert.deepEqual(guests[0].loaded, ['https://example.com/a'])
  assert.equal(store.pending.length, 0)
  assert.deepEqual(
    store.snapshot().tabs.map((entry) => [entry.id, entry.active]),
    [['t1', true]],
  )
})

test('a remembered tab that cannot load stays remembered', async () => {
  const { store } = makeStore()
  store.addPending({ id: 't1', url: 'https://example.com/a', title: 'A' })
  // The guest is only built during activate(), so arm the failure lazily.
  const original = store.create.bind(store)
  store.create = async (id) => {
    const tab = await original(id)
    tab.guest.failLoad = true
    return tab
  }

  await assert.rejects(store.activate('t1'), /tab_not_found: .*navigation failed/)
  assert.equal(store.pending.length, 1, 'the tab must stay in the list for a retry')
  assert.equal(store.tabs.length, 0, 'a half-open tab must not stay behind')
})

test('remembered tabs count toward the tab limit', async () => {
  const { store } = makeStore(3)
  for (let index = 1; index <= 3; index += 1) {
    store.addPending({ id: `t${index}`, url: `https://example.com/${index}`, title: `T${index}` })
  }
  assert.equal(store.pending.length, 3)

  store.addPending({ id: 't4', url: 'https://example.com/4', title: 'T4' })
  assert.equal(store.pending.length, 3, 'overflow is dropped, not an error')
  await assert.rejects(store.create(), /tab_limit/)
})

test('a pending tab shows its URL when it has no title', () => {
  const { store } = makeStore()
  store.addPending({ url: 'https://example.com/x' })
  assert.equal(store.snapshot().tabs[0].title, 'https://example.com/x')
})

test('closing a remembered tab removes it without opening a webview', async () => {
  const { store, guests } = makeStore()
  store.addPending({ id: 't1', url: 'https://example.com/a', title: 'A' })
  store.addPending({ id: 't2', url: 'https://example.com/b', title: 'B' })

  const closed = await store.close('t2')

  assert.deepEqual(closed, { id: 't2', url: 'https://example.com/b', title: 'B' })
  assert.equal(guests.length, 0, 'a remembered tab must not mount just to be closed')
  assert.deepEqual(store.snapshot().tabs.map((tab) => tab.id), ['t1'])
})

test('destroying the store forgets the remembered tabs too', () => {
  const { store } = makeStore()
  store.addPending({ id: 't1', url: 'https://example.com/a', title: 'A' })

  store.destroyAll()

  assert.equal(store.pending.length, 0)
  assert.deepEqual(store.snapshot().tabs, [])
})

test('a duplicate remembered id gets a fresh one instead of shadowing the first', () => {
  const { store } = makeStore()
  store.addPending({ id: 't1', url: 'https://example.com/a', title: 'A' })
  store.addPending({ id: 't1', url: 'https://example.com/b', title: 'B' })

  const ids = store.snapshot().tabs.map((tab) => tab.id)
  assert.equal(ids.length, 2)
  assert.equal(ids[0], 't1')
  assert.notEqual(ids[1], 't1')
  assert.deepEqual(store.snapshot().tabs.map((tab) => tab.url), [
    'https://example.com/a',
    'https://example.com/b',
  ])
})
