/**
 * Tests for TICKET-066: how far a cancellation actually propagates.
 *
 * Three places used to keep working after their caller gave up:
 *
 * 1. the panel's own command queue (a command pulled into a per-tab chain ran
 *    even though its `cancel` frame had already arrived) — covered live, because
 *    the queue lives in the panel effect;
 * 2. the permission prompt (`bridge.approve` had no signal: the agent vanished,
 *    the bar stayed up, and the session counted as "another confirmation is
 *    waiting" until the 30 s budget ran out);
 * 3. the page itself (a page-session download kept transferring after the call
 *    was rejected, because only the *result* was dropped).
 *
 * Run with: node --test plugin/test/cancel-propagation.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { Bridge, BRIDGE_PREFIX } from '../bridge.js'
import { createTools, pageDownloadSource } from '../tools.js'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Start a bridge and return the base URL plus the auth header its panel would send. */
async function listening() {
  const bridge = new Bridge({ port: 0, logger: () => {}, timeoutMs: 30_000 })
  await bridge.start()
  return {
    bridge,
    base: `http://127.0.0.1:${bridge.port}${BRIDGE_PREFIX}`,
    auth: { authorization: `Bearer ${bridge.token}` },
  }
}

/** One panel poll; also refreshes the bridge's "a panel is looking" timestamp. */
async function poll(base, auth) {
  return (await fetch(`${base}/pending?session=s1&wait=0`, { headers: auth })).json()
}

// ------------------------------------------------------------- the prompt

test('aborting while the prompt waits withdraws it and rejects as cancelled', async () => {
  const { bridge, base, auth } = await listening()
  try {
    await poll(base, auth) // the panel has looked at least once
    const controller = new AbortController()
    const pending = bridge.approve('s1', {
      origin: 'https://example.com',
      actionClass: 'type',
      summary: '向 example.com 输入文字',
      signal: controller.signal,
    })
    await sleep(30)
    const shown = await poll(base, auth)
    assert.equal(shown.approvals.length, 1, 'the prompt reached the panel')
    assert.equal(getEventListeners(controller.signal, 'abort').length, 1)
    controller.abort()
    await assert.rejects(pending, /cancelled:/)
    assert.equal(getEventListeners(controller.signal, 'abort').length, 0, 'the aborted prompt left no listener')
    const after = await poll(base, auth)
    assert.equal(after.approvals.length, 0, 'the withdrawn prompt is no longer offered to the panel')
  } finally {
    await bridge.close()
  }
})

test('a prompt whose session already gave up is withdrawn for the next prompt', async () => {
  const { bridge, base, auth } = await listening()
  try {
    await poll(base, auth)
    const first = new AbortController()
    const cancelled = bridge.approve('s1', { origin: 'https://a.example', actionClass: 'click', signal: first.signal })
    await sleep(20)
    first.abort()
    await assert.rejects(cancelled, /cancelled:/)
    // The old bug: the session kept the dead prompt and refused the next ask
    // with approval_required ("another confirmation is waiting").
    const second = await poll(base, auth)
    assert.equal(second.approvals.length, 0)
    const next = bridge.approve('s1', { origin: 'https://b.example', actionClass: 'click' })
    await sleep(20)
    const offered = await poll(base, auth)
    assert.equal(offered.approvals.length, 1, 'the next prompt is offered normally')
    assert.equal(offered.approvals[0].origin, 'https://b.example')
    const decided = await fetch(`${base}/decision`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ session: 's1', id: offered.approvals[0].id, decision: 'once' }),
    })
    assert.equal(decided.status, 200)
    const answer = await next
    assert.equal(answer.decision, 'once')
  } finally {
    await bridge.close()
  }
})

test('an already-aborted signal never asks the human at all', async () => {
  const { bridge, base, auth } = await listening()
  try {
    await poll(base, auth)
    const controller = new AbortController()
    controller.abort()
    await assert.rejects(
      bridge.approve('s1', { origin: 'https://example.com', actionClass: 'type', signal: controller.signal }),
      /cancelled:/,
    )
    const frames = await poll(base, auth)
    assert.equal(frames.approvals.length, 0)
  } finally {
    await bridge.close()
  }
})

/** Build the twenty tools against a bridge that records what the gate asks. */
function buildTools(bridge) {
  const sites = {
    async ensure() {
      return { url: 'http://127.0.0.1:1', root: '.', port: 1, token: 't' }
    },
  }
  const policy = {
    activation: 'auto',
    fitWidth: true,
    evalEnabled: true,
    limits: {},
    downloads: {},
    approvals: { mode: 'first-touch', timeoutMs: undefined, sensitiveSites: [] },
  }
  return createTools({}, bridge, sites, policy)
}

/** A bridge whose approve() behaves like the real one when its signal aborts. */
function toolBridge() {
  const calls = []
  const approvals = []
  return {
    calls,
    approvals,
    hasClient: () => true,
    pageOf: () => ({ url: 'http://127.0.0.1:7789/t/x.html', title: 'x' }),
    approve: (sessionId, request) => new Promise((resolve, reject) => {
      approvals.push({ sessionId, ...request })
      if (request?.signal === undefined) return resolve({ decision: 'once' })
      request.signal.addEventListener('abort', () => {
        const error = new Error('cancelled: the caller stopped while the user was deciding')
        error.code = 'cancelled'
        reject(error)
      }, { once: true })
    }),
    takeDigest: () => '',
    request: async (sessionId, type, params) => {
      calls.push({ sessionId, type, params })
      if (type === 'inspect') {
        return { ok: true, info: { tag: 'input', role: 'textbox', name: '普通文本框' }, isSubmit: false, url: 'http://127.0.0.1:7789/t/x.html' }
      }
      return { ok: true }
    },
  }
}

test('the tool gate forwards exec.signal into the confirmation prompt', async () => {
  const bridge = toolBridge()
  const type = buildTools(bridge).find((tool) => tool.name === 'browser_type')
  const controller = new AbortController()
  const pending = type.execute({ ref: 'e2', text: 'hello' }, { agent: { id: 's1' }, signal: controller.signal })
  await sleep(20)
  assert.equal(bridge.approvals.length, 1, 'the type asked for confirmation')
  assert.equal(bridge.approvals[0].signal, controller.signal, 'the call signal reached bridge.approve')
  controller.abort()
  // The cancelled prompt fails the call and never reaches the page: only the
  // classification inspect happened.
  await assert.rejects(pending, /cancelled/)
  assert.deepEqual(bridge.calls.map((call) => call.type), ['inspect'])
})

// -------------------------------------------------------------- the page

/** Evaluate `pagedownload.js` as the panel does, with a controllable window. */
function pageDownload(window) {
  const source = pageDownloadSource()
  // eslint-disable-next-line no-new-func
  const factory = new Function('window', 'fetch', 'btoa', 'AbortController', `${source}\nreturn dshPageDownload`)
  return factory(window, window.fetch, (value) => Buffer.from(value, 'binary').toString('base64'), AbortController)
}

function fakeHeaders(values) {
  return { get: (name) => values[String(name).toLowerCase()] ?? '' }
}

function fakeFile(bytes, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    url: 'http://127.0.0.1:24680/files/report.pdf',
    headers: fakeHeaders({ 'content-type': 'application/pdf', 'content-disposition': 'attachment; filename="report.pdf"' }),
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  }
}

test('a page-session download registers its id and removes it when done', async () => {
  const window = {}
  window.fetch = async () => fakeFile(new Uint8Array([1, 2, 3, 4]))
  const run = pageDownload(window)
  const answer = JSON.parse(await run({ url: 'http://127.0.0.1:24680/files/report.pdf', token: 'c7' }))
  assert.equal(answer.ok, true)
  assert.equal(answer.bytes, 4)
  assert.equal('c7' in (window.__dshPageCancels ?? {}), false, 'the registry entry is cleaned up')
})

test('aborting the registered controller while the file loads ends the transfer as cancelled', async () => {
  const window = {}
  window.fetch = async (url, options) => new Promise((resolve, reject) => {
    // A real page fetch rejects with an AbortError when its signal aborts.
    options.signal.addEventListener('abort', () => {
      const error = new Error('The operation was aborted.')
      error.name = 'AbortError'
      reject(error)
    }, { once: true })
  })
  const run = pageDownload(window)
  const pending = run({ url: 'http://127.0.0.1:24680/files/slow.pdf', token: 'c8' })
  await sleep(10)
  const controller = window.__dshPageCancels?.c8
  assert.ok(controller !== undefined, 'the in-flight download is registered under its command id')
  controller.abort()
  const answer = JSON.parse(await pending)
  assert.equal(answer.ok, false)
  assert.equal(answer.stage, 'cancelled')
  assert.match(answer.message, /cancelled/)
  assert.equal('c8' in (window.__dshPageCancels ?? {}), false, 'the registry entry is cleaned up')
})

test('an abort that lands while the bytes are being encoded stops before the answer is built', async () => {
  const window = {}
  const bytes = new Uint8Array(70_000)
  window.fetch = async () => ({
    ...fakeFile(bytes),
    arrayBuffer: async () => {
      // Abort from inside the read: the next checkpoint in the script must catch it.
      window.__dshPageCancels.enc.abort()
      return bytes.buffer.slice(0)
    },
  })
  const run = pageDownload(window)
  const answer = JSON.parse(await run({ url: 'http://127.0.0.1:24680/files/big.pdf', token: 'enc' }))
  assert.equal(answer.ok, false)
  assert.equal(answer.stage, 'cancelled')
  assert.equal(answer.base64, undefined, 'no encoded payload is built for a cancelled job')
})

test('a download without a token behaves exactly as before', async () => {
  const window = {}
  window.fetch = async () => fakeFile(new Uint8Array([9]))
  const answer = JSON.parse(await pageDownload(window)({ url: 'http://127.0.0.1:24680/files/report.pdf' }))
  assert.equal(answer.ok, true)
  assert.equal(answer.bytes, 1)
  assert.equal(window.__dshPageCancels, undefined, 'no registry is created without an id to cancel')
})
