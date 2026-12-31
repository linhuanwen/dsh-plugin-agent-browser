/**
 * Regression: the address bar and page report must receive strings, never Promise.
 *
 * `Guest` once defined two `url()` methods: a synchronous accessor returning
 * `lastAddress`, and a later `async url()` reading `location.href`. The later
 * definition silently replaced the first, so every synchronous caller (address
 * bar, tab strip, `reportPageNow`, `navigate`) received a Promise and
 * `String(page.url)` became `[object Promise]` on the bridge. The class is
 * extracted by brace-safe slice so both the frame-shape and the absence of a
 * second definition are pinned.
 *
 * Run with: node --test plugin/test/page-url.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

/** The `class Guest { ... }` block, verbatim. */
function guestSource() {
  const start = source.indexOf('    class Guest {')
  assert.ok(start >= 0, 'client.js must carry `class Guest {`')
  const end = source.indexOf('\n    }\n', start)
  assert.ok(end > start, 'class Guest must close at four-space indentation')
  return source.slice(start, end + '\n    }'.length)
}

/** Build the real Guest class with only the bindings its constructor and URL methods touch. */
function guestClass(reportPage = async () => {}) {
  const { Guest } = new Function('guestsBySession', 'reportPage', `
${guestSource()}
return { Guest }
`)(new Map(), reportPage)
  return Guest
}

test('Guest.url() is the synchronous last-address string', () => {
  const Guest = guestClass()
  const guest = new Guest('s1')
  assert.equal(typeof guest.url(), 'string')
  assert.equal(guest.url(), '')
  guest.remember('https://example.com/a')
  assert.equal(guest.url(), 'https://example.com/a')
  // Non-strings and empty values never poison the remembered address.
  guest.remember('')
  guest.remember(null)
  guest.remember(undefined)
  assert.equal(guest.url(), 'https://example.com/a')
})

test('the page report carries the string, never a Promise', async () => {
  const reported = []
  const Guest = guestClass(async (session, page) => { reported.push({ session, page }) })
  const guest = new Guest('session-1')
  guest.remember('https://docs.qq.com/sheet/abc')
  guest.reportPageNow()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(reported.length, 1)
  assert.equal(reported[0].session, 'session-1')
  assert.equal(reported[0].page.url, 'https://docs.qq.com/sheet/abc')
  assert.equal(typeof reported[0].page.url, 'string')
  assert.ok(!reported[0].page.url.includes('Promise'))
})

test('currentUrl() reads the live address from the page and survives a mute page', async () => {
  const Guest = guestClass()
  const guest = new Guest('s1')
  guest.element = { executeJavaScript: async () => 'https://example.com/live' }
  assert.equal(await guest.currentUrl(), 'https://example.com/live')
  guest.element = { executeJavaScript: async () => ({ not: 'a string' }) }
  assert.equal(await guest.currentUrl(), '')
  guest.element = { executeJavaScript: async () => { throw new Error('guest gone') } }
  assert.equal(await guest.currentUrl(), '')
})

test('Guest defines exactly one url() and it stays synchronous', () => {
  const body = guestSource()
  const definitions = [...body.matchAll(/^ {6}(async\s+)?url\s*\(/gm)]
  assert.equal(definitions.length, 1, 'Guest must define url() exactly once')
  assert.equal(definitions[0][1], undefined, 'url() must not be async')
  assert.equal([...body.matchAll(/^ {6}async\s+currentUrl\s*\(/gm)].length, 1, 'currentUrl() is the single awaited reader')
  // No synchronous accessor may be awaited anywhere in the bundle: an async
  // caller that expects a live read must use currentUrl().
  assert.ok(!/await\s+(?:this|\w+)\.url\(\)/.test(source), 'no call site may await the synchronous url()')
})

test('the awaited click/fill/pick checks use currentUrl(), not url()', () => {
  // A static pin: the four navigation checks in click/fill and the three pick
  // returns are the only places that must await a live address read.
  assert.equal([...source.matchAll(/await this\.currentUrl\(\)/g)].length, 7)
  assert.ok(!/await this\.url\(\)/.test(source))
  // The synchronous accessor is still what the chrome and page report call.
  assert.ok(/reportPage\(this\.sessionId, \{ url: this\.url\(\) \}\)/.test(source))
})
