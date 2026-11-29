/**
 * Tests for the panel-injected click guards.
 *
 * Run with: node --test plugin/test/guards.test.mjs
 *
 * `inject/guards.js` ships to the guest as source text and touches only
 * `document` and `window`, so a stub of those two objects is enough — no
 * browser, no jsdom. The behaviour under test is exactly the TICKET-032 bug:
 * a document nobody has driven yet must already rewrite `target="_blank"` and
 * turn a human's `window.open` into a same-view navigation.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const SOURCE = readFileSync(new URL('../inject/guards.js', import.meta.url), 'utf8')
const dshGuards = new Function(`return (${SOURCE}\n)`)()

/** A stub element with the surface `guards.js` touches. */
function element(init = {}) {
  const attrs = { ...(init.attrs ?? {}) }
  return {
    tagName: init.tagName ?? 'A',
    parentElement: init.parent ?? null,
    getAttribute: (name) => (name in attrs ? attrs[name] : null),
    setAttribute: (name, value) => { attrs[name] = String(value) },
    closest: init.closest ?? function closest(selector) {
      if (this.tagName === 'A' && selector.includes('a[')) return this
      return null
    },
    attrs,
  }
}

/** Build the stub document/window pair guards.js expects, plus its listeners. */
function dom(init = {}) {
  const listeners = new Map()
  const winListeners = new Map()
  const assigned = []
  const calls = []
  const consoleStub = {
    log: (...args) => calls.push(['log', ...args]),
    info: (...args) => calls.push(['info', ...args]),
    warn: (...args) => calls.push(['warn', ...args]),
    error: (...args) => calls.push(['error', ...args]),
    debug: (...args) => calls.push(['debug', ...args]),
  }
  const doc = {
    addEventListener: (type, handler) => {
      const list = listeners.get(type) ?? []
      list.push(handler)
      listeners.set(type, list)
    },
  }
  /** A fetch/XHR stand-in: the guards wrap both but call through (TICKET-051). */
  class FakeXhr {
    constructor() {
      this.listeners = new Map()
      this.status = 0
      this.method = ''
      this.url = ''
    }

    open(method, url) {
      this.method = method
      this.url = url
    }

    send() {}

    addEventListener(type, handler) {
      const list = this.listeners.get(type) ?? []
      list.push(handler)
      this.listeners.set(type, list)
    }

    fire(type) {
      for (const handler of this.listeners.get(type) ?? []) handler({ type, target: this })
    }
  }
  const win = {
    location: init.location ?? {
      href: 'https://app.example.com/page',
      origin: 'https://app.example.com',
      assign: (url) => assigned.push(url),
    },
    open: init.open ?? (() => 'popup'),
    console: init.console ?? consoleStub,
    fetch: init.fetch ?? (async () => ({ ok: true, status: 200, type: 'basic' })),
    XMLHttpRequest: init.XMLHttpRequest ?? FakeXhr,
    addEventListener: (type, handler) => {
      const list = winListeners.get(type) ?? []
      list.push(handler)
      winListeners.set(type, list)
    },
  }
  return { doc, win, listeners, winListeners, assigned, consoleCalls: calls, FakeXhr }
}

/** Fire every window listener of one type with a stub event. */
function fireWindow(stub, type, event) {
  for (const handler of stub.winListeners.get(type) ?? []) handler(event)
}

/** Install the guards with the stubs in place; returns the result object. */
function install(stub, driver, options) {
  const previousDocument = globalThis.document
  const previousWindow = globalThis.window
  globalThis.document = stub.doc
  globalThis.window = stub.win
  try {
    return dshGuards(driver, options)
  } finally {
    globalThis.document = previousDocument
    globalThis.window = previousWindow
  }
}

/** Fire every listener of one type with a stub event. */
function fire(stub, type, event) {
  for (const handler of stub.listeners.get(type) ?? []) handler(event)
}

/**
 * Run `fn` with the stub globals in place.
 *
 * The guard closures read `window` at call time (that is the point), so a
 * `window.open` call has to happen while the stub is installed.
 */
function withGlobals(stub, fn) {
  const previousDocument = globalThis.document
  const previousWindow = globalThis.window
  globalThis.document = stub.doc
  globalThis.window = stub.win
  try {
    return fn()
  } finally {
    globalThis.document = previousDocument
    globalThis.window = previousWindow
  }
}

/** Await a promise while the stub globals stay installed (fetch is async). */
async function withGlobalsAsync(stub, fn) {
  const previousDocument = globalThis.document
  const previousWindow = globalThis.window
  globalThis.document = stub.doc
  globalThis.window = stub.win
  try {
    return await fn()
  } finally {
    globalThis.document = previousDocument
    globalThis.window = previousWindow
  }
}

test('install: one set of listeners, revision stamped, driver recorded', () => {
  const stub = dom()
  const result = install(stub, 'human')
  assert.deepEqual(result, { rev: 6, driver: 'human' })
  assert.equal(stub.win.__dshGuardRev, 6)
  assert.equal(stub.win.__dshGuardInstalled, true)
  assert.equal(stub.listeners.get('click').length, 1)
  assert.equal(stub.listeners.get('submit').length, 1)
  // TICKET-070: the four input events that mean "a person is driving now".
  for (const type of ['pointerdown', 'keydown', 'paste', 'dragstart']) {
    assert.equal(stub.listeners.get(type)?.length, 1, `${type} must be watched once`)
  }
})

test('install: a second call does not wire another set (no double window.open)', () => {
  const stub = dom()
  install(stub, 'agent')
  const firstOpen = stub.win.open
  install(stub, 'human')
  assert.equal(stub.listeners.get('click').length, 1)
  assert.equal(stub.win.open, firstOpen)
  assert.equal(stub.win.__dshDriver, 'human')
})

test('click: target="_blank" becomes _self before the default action', () => {
  const stub = dom()
  install(stub, 'human')
  const anchor = element({ tagName: 'A', attrs: { href: 'https://detail.1688.com/offer/1.html', target: '_blank' } })
  fire(stub, 'click', { target: anchor })
  assert.equal(anchor.attrs.target, '_self')
})

test('click: a nested node reaches its anchor through closest()', () => {
  const stub = dom()
  install(stub, 'human')
  const anchor = element({ tagName: 'A', attrs: { href: 'https://s.1688.com/x', target: '_blank' } })
  const span = { tagName: 'SPAN', parentElement: anchor, closest: () => anchor }
  fire(stub, 'click', { target: span })
  assert.equal(anchor.attrs.target, '_self')
})

test('click: named targets and forms are rewritten too', () => {
  const stub = dom()
  install(stub, 'human')
  const named = element({ tagName: 'A', attrs: { href: 'https://example.com/', target: 'newtab' } })
  fire(stub, 'click', { target: named })
  assert.equal(named.attrs.target, '_self')
  const form = element({ tagName: 'FORM', attrs: { target: '_blank' } })
  fire(stub, 'submit', { target: form })
  assert.equal(form.attrs.target, '_self')
})

test('agent window.open: refused and recorded, nothing navigates', () => {
  const stub = dom()
  install(stub, 'agent')
  const returned = withGlobals(stub, () => stub.win.open('https://detail.1688.com/offer/2.html'))
  assert.equal(returned, null)
  assert.deepEqual(stub.win.__dshBlocked, ['https://detail.1688.com/offer/2.html'])
  assert.deepEqual(stub.assigned, [])
})

test('human window.open: same-view navigation instead of a popup', () => {
  const stub = dom()
  install(stub, 'human')
  const returned = withGlobals(stub, () => stub.win.open('https://detail.1688.com/offer/3.html'))
  assert.equal(returned, null)
  assert.deepEqual(stub.assigned, ['https://detail.1688.com/offer/3.html'])
  assert.deepEqual(stub.win.__dshBlocked ?? [], [])
})

test('dialogs: alert is recorded and answers undefined (the page keeps running)', () => {
  const stub = dom()
  install(stub, 'agent')
  const returned = withGlobals(stub, () => stub.win.alert('saved'))
  assert.equal(returned, undefined)
  assert.equal(stub.win.__dshDialogs.length, 1)
  assert.equal(stub.win.__dshDialogs[0].kind, 'alert')
  assert.equal(stub.win.__dshDialogs[0].message, 'saved')
})

test('dialogs: confirm answers false and is recorded', () => {
  const stub = dom()
  install(stub, 'agent')
  const returned = withGlobals(stub, () => stub.win.confirm('delete this?'))
  assert.equal(returned, false)
  assert.equal(stub.win.__dshDialogs[0].kind, 'confirm')
  assert.equal(stub.win.__dshDialogs[0].message, 'delete this?')
})

test('dialogs: prompt answers null and is recorded', () => {
  const stub = dom()
  install(stub, 'agent')
  const returned = withGlobals(stub, () => stub.win.prompt('name?', 'default'))
  assert.equal(returned, null)
  assert.equal(stub.win.__dshDialogs[0].kind, 'prompt')
  assert.equal(stub.win.__dshDialogs[0].message, 'name?')
})

test('dialogs: off calls the native functions instead of recording', () => {
  const stub = dom()
  stub.win.alert = (message) => `native:${message}`
  stub.win.confirm = () => true
  stub.win.prompt = (message, defaultValue) => `${message}/${defaultValue}`
  install(stub, 'agent', { dialogs: 'off' })
  const results = withGlobals(stub, () => [
    stub.win.alert('a'),
    stub.win.confirm('b'),
    stub.win.prompt('c', 'd'),
  ])
  assert.deepEqual(results, ['native:a', true, 'c/d'])
  assert.deepEqual(stub.win.__dshDialogs, [])
})

test('dialogs: the record keeps only the last 20 entries and caps the message', () => {
  const stub = dom()
  install(stub, 'agent')
  withGlobals(stub, () => {
    for (let i = 0; i < 25; i += 1) stub.win.alert(`m${i}`)
  })
  assert.equal(stub.win.__dshDialogs.length, 20)
  assert.equal(stub.win.__dshDialogs[0].message, 'm5')
  const long = withGlobals(stub, () => {
    stub.win.alert('x'.repeat(400))
    return stub.win.__dshDialogs[stub.win.__dshDialogs.length - 1].message
  })
  assert.equal(long.length, 300)
})


test('console: log/info/warn/error are recorded and the page still logs', () => {
  const stub = dom()
  install(stub, 'agent')
  withGlobals(stub, () => {
    stub.win.console.log('hello', 'world')
    stub.win.console.error(new TypeError('boom'))
    stub.win.console.warn('careful')
  })
  const entries = stub.win.__dshConsole
  assert.equal(entries.length, 3)
  assert.deepEqual(
    entries.map((entry) => entry.level),
    ['log', 'error', 'warn'],
  )
  assert.equal(entries[0].text, 'hello world')
  assert.equal(entries[1].text, 'TypeError: boom')
  // The page's own logging still happens: the wrapper calls through.
  assert.deepEqual(stub.consoleCalls.map((call) => call[0]), ['log', 'error', 'warn'])
})

test('console: the buffer is capped and long lines are trimmed', () => {
  const stub = dom()
  install(stub, 'agent')
  withGlobals(stub, () => {
    for (let index = 0; index < 45; index += 1) stub.win.console.log('line ' + index)
    stub.win.console.log('x'.repeat(500))
  })
  const entries = stub.win.__dshConsole
  assert.equal(entries.length, 40, 'oldest entries are dropped')
  assert.equal(entries[39].text.length, 240, 'one entry is capped')
  assert.equal(entries[38].text, 'line 44')
})

test('console: uncaught errors and unhandled rejections are recorded', () => {
  const stub = dom()
  install(stub, 'agent')
  withGlobals(stub, () => {
    fireWindow(stub, 'error', { message: 'kaboom', filename: 'https://example.com/app.js', lineno: 12 })
    fireWindow(stub, 'unhandledrejection', { reason: new Error('late') })
    fireWindow(stub, 'unhandledrejection', { reason: 'plain text' })
  })
  const levels = stub.win.__dshConsole.map((entry) => entry.level)
  assert.deepEqual(levels, ['pageerror', 'unhandled', 'unhandled'])
  assert.match(stub.win.__dshConsole[0].text, /^kaboom \(https:\/\/example\.com\/app\.js:12\)$/)
  assert.equal(stub.win.__dshConsole[1].text, 'Error: late')
  assert.equal(stub.win.__dshConsole[2].text, 'plain text')
})

test('console: a page that replaced the buffer still gets a working one', () => {
  const stub = dom()
  install(stub, 'agent')
  withGlobals(stub, () => {
    stub.win.__dshConsole = 'not an array'
    fireWindow(stub, 'error', { message: 'still works' })
  })
  assert.ok(Array.isArray(stub.win.__dshConsole))
  assert.equal(stub.win.__dshConsole.length, 1)
  assert.equal(stub.win.__dshConsole[0].text, 'still works')
})

test('network: a successful fetch is only counted, never recorded', async () => {
  const stub = dom({ fetch: async () => ({ ok: true, status: 204, type: 'basic' }) })
  install(stub, 'agent')
  const response = await withGlobalsAsync(stub, () => stub.win.fetch('/api/ok'))
  assert.equal(response.status, 204)
  assert.equal(stub.win.__dshNetCount, 1)
  assert.deepEqual(stub.win.__dshNetwork, [])
})

test('network: an HTTP error is recorded with method, url and status', async () => {
  const stub = dom({ fetch: async () => ({ ok: false, status: 500, type: 'basic' }) })
  install(stub, 'agent')
  await withGlobalsAsync(stub, () => stub.win.fetch('/api/items?page=2', { method: 'post' }))
  const entry = stub.win.__dshNetwork[0]
  assert.equal(entry.kind, 'fetch')
  assert.equal(entry.method, 'POST')
  assert.equal(entry.url, '/api/items?page=2')
  assert.equal(entry.status, 500)
  assert.ok(typeof entry.ms === 'number' && entry.ms >= 0)
})

test('network: a transport failure is recorded and still rejects', async () => {
  const stub = dom({
    fetch: async () => {
      throw new TypeError('Failed to fetch')
    },
  })
  install(stub, 'agent')
  await assert.rejects(
    withGlobalsAsync(stub, () => stub.win.fetch('https://down.example.com/x')),
    /Failed to fetch/,
  )
  const entry = stub.win.__dshNetwork[0]
  assert.equal(entry.status, 0)
  assert.equal(entry.url, 'https://down.example.com/x')
  assert.equal(entry.error, 'TypeError: Failed to fetch')
})

test('network: an opaque no-cors response is not a failure', async () => {
  const stub = dom({ fetch: async () => ({ ok: false, status: 0, type: 'opaque' }) })
  install(stub, 'agent')
  await withGlobalsAsync(stub, () => stub.win.fetch('https://cdn.example.com/pixel'))
  assert.equal(stub.win.__dshNetCount, 1)
  assert.deepEqual(stub.win.__dshNetwork, [])
})

test('network: XHR records HTTP errors and transport failures', () => {
  const stub = dom()
  install(stub, 'agent')
  withGlobals(stub, () => {
    const failed = new stub.win.XMLHttpRequest()
    failed.open('POST', '/api/xhr')
    failed.send()
    failed.status = 500
    failed.fire('loadend')
    const dead = new stub.win.XMLHttpRequest()
    dead.open('GET', '/api/gone')
    dead.send()
    dead.status = 0
    dead.fire('loadend')
  })
  assert.equal(stub.win.__dshNetCount, 2)
  assert.deepEqual(stub.win.__dshNetwork.map((entry) => [entry.kind, entry.method, entry.status]), [
    ['xhr', 'POST', 500],
    ['xhr', 'GET', 0],
  ])
  assert.equal(stub.win.__dshNetwork[1].error, 'request failed or aborted')
})

// --- TICKET-070: a human touching the page is a takeover --------------------

/** The `dsh-human-input` lines the guard wrote through `console.warn`. */
function humanReports(stub) {
  return stub.consoleCalls
    .filter(([level, message]) => level === 'warn' && typeof message === 'string' && message.startsWith('dsh-human-input '))
    .map(([, message]) => JSON.parse(message.slice('dsh-human-input '.length)))
}

/**
 * Fire one input event with the stub globals installed.
 *
 * The human-input listeners read `window` when they run (that is the point: the
 * panel writes the marker after the document was injected), so plain `fire()`
 * is not enough for them. `console` is swapped as well: `guards.js` calls the
 * bare global `console` — which in a page *is* `window.console` — so a stub only
 * on `window` would let its reports leak to the test runner's own console.
 */
function fireIn(stub, type, event) {
  const previousDocument = globalThis.document
  const previousWindow = globalThis.window
  const previousConsole = globalThis.console
  globalThis.document = stub.doc
  globalThis.window = stub.win
  globalThis.console = stub.win.console
  try {
    fire(stub, type, event)
  } finally {
    globalThis.document = previousDocument
    globalThis.window = previousWindow
    globalThis.console = previousConsole
  }
}

test('human input: a trusted pointerdown is reported once, with its target', () => {
  const stub = dom()
  install(stub, 'agent')
  const anchor = element({ tagName: 'A' })
  fireIn(stub, 'pointerdown', { isTrusted: true, target: anchor })
  const reports = humanReports(stub)
  assert.equal(reports.length, 1)
  assert.equal(reports[0].kind, 'pointer')
  assert.equal(reports[0].target, 'a')
  assert.deepEqual(stub.win.__dshHumanInput, { kind: 'pointer', count: 1, target: 'a' })
})

test('human input: the four kinds are watched, scroll and hover are not', () => {
  const stub = dom()
  install(stub, 'agent')
  assert.deepEqual(
    ['pointerdown', 'keydown', 'paste', 'dragstart'].filter((type) => (stub.listeners.get(type)?.length ?? 0) > 0),
    ['pointerdown', 'keydown', 'paste', 'dragstart'],
  )
  // Reading a page the agent is driving is not a takeover: no listener at all.
  assert.equal(stub.listeners.get('scroll'), undefined)
  assert.equal(stub.listeners.get('mouseover'), undefined)
  assert.equal(stub.listeners.get('wheel'), undefined)
})

test('human input: script-synthesised events and the agent\'s own input are ignored', () => {
  const stub = dom()
  install(stub, 'agent')
  // A page's own `element.click()` is untrusted; so is anything a script makes.
  fireIn(stub, 'pointerdown', { isTrusted: false, target: element() })
  assert.deepEqual(humanReports(stub), [], 'untrusted events are not the human')

  // `sendInputEvent` produces trusted events, so the panel stamps a window.
  stub.win.__dshAgentInputUntil = Date.now() + 5_000
  fireIn(stub, 'keydown', { isTrusted: true, target: element() })
  assert.deepEqual(humanReports(stub), [], 'the agent\'s own keys must not read as a takeover')

  // Once the window closes, the next real click counts again.
  stub.win.__dshAgentInputUntil = Date.now() - 1
  fireIn(stub, 'pointerdown', { isTrusted: true, target: element() })
  assert.equal(humanReports(stub).length, 1)
})

test('human input: a pick gesture is exempt, and the count is capped', () => {
  const stub = dom()
  install(stub, 'agent')
  stub.win.__dshPick = { cleaned: false }
  fireIn(stub, 'pointerdown', { isTrusted: true, target: element() })
  assert.deepEqual(humanReports(stub), [], 'the click that picks an element is not a takeover')

  stub.win.__dshPick = { cleaned: true }
  for (let index = 0; index < 30; index += 1) {
    fireIn(stub, 'pointerdown', { isTrusted: true, target: element() })
  }
  const reports = humanReports(stub)
  assert.equal(reports.length, 20, 'a scripted flood cannot drown the panel log')
  assert.equal(reports.at(-1).count, 20)
})

test('network: the buffer keeps the last 40 and trims long URLs', async () => {
  const stub = dom({ fetch: async () => ({ ok: false, status: 500, type: 'basic' }) })
  install(stub, 'agent')
  await withGlobalsAsync(stub, async () => {
    for (let index = 0; index < 45; index += 1) {
      await stub.win.fetch('/api/' + 'x'.repeat(300) + '/' + index)
    }
  })
  const entries = stub.win.__dshNetwork
  assert.equal(entries.length, 40)
  assert.equal(entries[0].url.length, 200)
  assert.equal(stub.win.__dshNetCount, 45)
})
