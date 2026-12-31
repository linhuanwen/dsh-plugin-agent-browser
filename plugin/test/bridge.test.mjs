/**
 * Tests for `Bridge.close()` (TICKET-017) and the settle-body cap (TICKET-034).
 *
 * Run with: node --test plugin/test/bridge.test.mjs
 *
 * Unloading the plugin used to call a synchronous `dispose()`: it rejected the
 * waiting commands but returned before the socket stopped listening, and the
 * panel keeps a long-poll parked on that socket. `close()` is the replacement:
 * reject everything waiting, wake the parked poll, and bound the wait so an
 * unload can never hang.
 *
 * The settle-body tests cover a 4 MiB cap that sat just under a real map
 * screenshot (4,239,798 characters): the reply was refused, the panel's settle
 * never landed, and the tool waited out its whole budget before reporting
 * `bridge_timeout`.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer as createNetServer } from 'node:net'
import {
  Bridge,
  BRIDGE_PREFIX,
  CHROMIUM_BLOCKED_PORTS,
  MAX_BODY_BYTES,
  isChromiumBlockedPort,
} from '../bridge.js'

function silent() {
  return new Bridge({ port: 0, logger: () => {}, timeoutMs: 30_000 })
}

test('close() rejects a command that is still waiting', async () => {
  const bridge = silent()
  const pending = bridge.request('s1', 'open', { url: 'https://example.com' }, 30_000)
  // Let the first listen settle so the command really is queued, not racing it.
  await new Promise((resolve) => setTimeout(resolve, 50))
  const started = Date.now()
  await bridge.close()
  await assert.rejects(pending, /bridge_closed:/)
  assert.ok(Date.now() - started < 2_000, 'a waiting command must not sit out its timeout')
})

test('a request after close() fails immediately', async () => {
  const bridge = silent()
  await bridge.close()
  await assert.rejects(bridge.request('s1', 'click', {}), /bridge_closed:/)
})

test('close() is idempotent and safe before the socket ever listened', async () => {
  const bridge = silent()
  await bridge.close()
  await bridge.close()
  assert.equal(bridge.port, 0)
})

/** Start a bridge and return the base URL plus the auth header its panel would send. */
async function listening() {
  const bridge = silent()
  await bridge.start()
  return {
    bridge,
    base: `http://127.0.0.1:${bridge.port}${BRIDGE_PREFIX}`,
    auth: { authorization: `Bearer ${bridge.token}` },
  }
}

/** Queue one command and pull it, so a test has a real id to settle. */
async function pulledCommand(bridge, base, auth, type, params) {
  const pending = bridge.request('s1', type, params, 30_000)
  await new Promise((resolve) => setTimeout(resolve, 50))
  const answer = await (await fetch(`${base}/pending?wait=1000`, { headers: auth })).json()
  const id = answer.sessions?.s1?.[0]?.id
  assert.ok(typeof id === 'string', 'the command should have been handed to the panel')
  return { pending, id }
}

test('a settle body over the old 4 MiB cap is accepted (TICKET-034)', async () => {
  const { bridge, base, auth } = await listening()
  try {
    const { pending, id } = await pulledCommand(bridge, base, auth, 'screenshot', { mode: 'viewport' })
    // 4,239,798 characters is what a tile-heavy map page really produced.
    const dataUrl = `data:image/png;base64,${'A'.repeat(4_239_798)}`
    const body = JSON.stringify({ id, ok: true, result: { dataUrl } })
    assert.ok(body.length > 4 * 1024 * 1024, 'this body has to be over the old cap to prove anything')
    const res = await fetch(`${base}/settle`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body,
    })
    assert.equal(res.status, 200, 'a 4.24 M-character reply must be delivered, not refused')
    const value = await pending
    assert.equal(value.dataUrl.length, dataUrl.length)
  } finally {
    await bridge.close()
  }
})

test('a body over MAX_BODY_BYTES is refused with 413 and a readable code (TICKET-034)', async () => {
  const { bridge, base, auth } = await listening()
  try {
    const body = JSON.stringify({ id: 'nobody', ok: true, result: { pad: 'A'.repeat(MAX_BODY_BYTES) } })
    const res = await fetch(`${base}/settle`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body,
    })
    assert.equal(res.status, 413)
    const payload = await res.json()
    assert.equal(payload.ok, false)
    assert.equal(payload.error.code, 'budget_exceeded')
    assert.equal(payload.limit, MAX_BODY_BYTES)
  } finally {
    await bridge.close()
  }
})

// --- first-touch permissions (SPEC-003, TICKET-037) -------------------------

/** Let the bridge see a panel for a session, so `approve()` does not fail as "never connected". */
async function panelSeen(base, auth, session = 's1') {
  await (await fetch(`${base}/pending?wait=0&session=${session}`, { headers: auth })).json()
}

/** Pull the approval frame the panel would render, if the bridge handed one out. */
async function pullApproval(base, auth, session = 's1') {
  const answer = await (await fetch(`${base}/pending?wait=1000&session=${session}`, { headers: auth })).json()
  return (answer.approvals ?? []).find((frame) => frame.session === session) ?? null
}

test('approve(): the prompt reaches the panel and "site" resolves the gate', async () => {
  const { bridge, base, auth } = await listening()
  try {
    await panelSeen(base, auth)
    const pending = bridge.approve('s1', {
      origin: 'https://example.com',
      actionClass: 'submit',
      summary: '在 example.com 点击「提交」提交表单',
      timeoutMs: 5_000,
    })
    const frame = await pullApproval(base, auth)
    assert.ok(frame !== null, 'the panel must be handed the prompt')
    assert.equal(frame.origin, 'https://example.com')
    assert.equal(frame.actionClass, 'submit')
    assert.equal(frame.summary, '在 example.com 点击「提交」提交表单')
    assert.ok(frame.issuedAt > 0 && frame.timeoutMs === 5_000)
    const res = await fetch(`${base}/decision`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ id: frame.id, session: 's1', decision: 'site', clientVisible: true }),
    })
    assert.equal(res.status, 200)
    assert.deepEqual(await pending, { decision: 'site' })
  } finally {
    await bridge.close()
  }
})

test('approve(): a refusal becomes approval_denied, not a timeout', async () => {
  const { bridge, base, auth } = await listening()
  try {
    await panelSeen(base, auth)
    const pending = bridge.approve('s1', { origin: 'https://example.com', actionClass: 'type', timeoutMs: 5_000 })
    // Attach the assertion before answering, or the rejection lands as unhandled.
    const refused = assert.rejects(pending, /approval_denied:/)
    const frame = await pullApproval(base, auth)
    await fetch(`${base}/decision`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ id: frame.id, session: 's1', decision: 'deny', clientVisible: true }),
    })
    await refused
  } finally {
    await bridge.close()
  }
})

test('approve(): an invisible panel can only answer unavailable', async () => {
  const { bridge, base, auth } = await listening()
  try {
    await panelSeen(base, auth)
    const pending = bridge.approve('s1', { origin: 'https://example.com', actionClass: 'eval', timeoutMs: 5_000 })
    const refused = assert.rejects(pending, /approval_required:/)
    const frame = await pullApproval(base, auth)
    // A hidden panel cannot claim a human read the prompt, so the host turns any
    // answer from it into "unavailable" rather than consent.
    await fetch(`${base}/decision`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ id: frame.id, session: 's1', decision: 'once', clientVisible: false }),
    })
    await refused
  } finally {
    await bridge.close()
  }
})

test('approve(): no answer inside the budget fails as approval_timeout', async () => {
  const { bridge, base, auth } = await listening()
  try {
    await panelSeen(base, auth)
    const pending = bridge.approve('s1', { origin: 'https://example.com', actionClass: 'download', timeoutMs: 120 })
    const timedOut = assert.rejects(pending, /approval_timeout:/)
    assert.ok(await pullApproval(base, auth), 'prompt delivered, then ignored')
    await timedOut
  } finally {
    await bridge.close()
  }
})

test('approve(): a panel that never connected fails immediately as approval_required', async () => {
  const bridge = silent()
  bridge.start()
  try {
    const started = Date.now()
    await assert.rejects(bridge.approve('s1', { origin: 'https://example.com', actionClass: 'type' }), /approval_required:/)
    assert.ok(Date.now() - started < 1_000, 'a closed panel must not burn the write budget')
  } finally {
    await bridge.close()
  }
})

test('approve(): a second prompt in the same session is refused', async () => {
  const { bridge, base, auth } = await listening()
  try {
    await panelSeen(base, auth)
    const first = bridge.approve('s1', { origin: 'https://example.com', actionClass: 'type', timeoutMs: 5_000 })
    await pullApproval(base, auth)
    await assert.rejects(bridge.approve('s1', { origin: 'https://example.com', actionClass: 'submit' }), /approval_required:/)
    const frame = await pullApproval(base, auth)
    await fetch(`${base}/decision`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ id: frame.id, session: 's1', decision: 'once', clientVisible: true }),
    })
    assert.deepEqual(await first, { decision: 'once' })
  } finally {
    await bridge.close()
  }
})

test('a decision for an unknown or expired prompt is answered, not crashed', async () => {
  const { bridge, base, auth } = await listening()
  try {
    const res = await fetch(`${base}/decision`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ id: 'a999', session: 's1', decision: 'once', clientVisible: true }),
    })
    assert.equal(res.status, 200)
    const payload = await res.json()
    assert.equal(payload.ok, false)
    assert.match(payload.error, /unknown or expired/)
  } finally {
    await bridge.close()
  }
})

test('taking over denies a pending prompt instead of leaving it to time out', async () => {
  const { bridge, base, auth } = await listening()
  try {
    await panelSeen(base, auth)
    const pending = bridge.approve('s1', { origin: 'https://example.com', actionClass: 'submit', timeoutMs: 30_000 })
    const refused = assert.rejects(pending, /approval_denied:/)
    await pullApproval(base, auth)
    bridge.setPhase('s1', 'taken_over', { reason: 'test' })
    await refused
  } finally {
    await bridge.close()
  }
})

test('the page address a panel reports is scoped back into /state', async () => {
  const { bridge, base, auth } = await listening()
  try {
    const res = await fetch(`${base}/page`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ session: 's1', url: 'https://example.com/inbox?q=1', title: 'Inbox' }),
    })
    assert.equal(res.status, 200)
    const payload = await res.json()
    assert.equal(payload.ok, true)
    assert.equal(payload.page.url, 'https://example.com/inbox?q=1')
    const state = await (await fetch(`${base}/state?session=s1`, { headers: auth })).json()
    assert.equal(state.page.url, 'https://example.com/inbox?q=1')
  } finally {
    await bridge.close()
  }
})

test('approve(): a verification wall outranks the prompt', async () => {
  const { bridge, base, auth } = await listening()
  try {
    await panelSeen(base, auth)
    bridge.setPhase('s1', 'needs_human', { reason: 'human verification on screen' })
    await assert.rejects(
      bridge.approve('s1', { origin: 'https://example.com', actionClass: 'type', timeoutMs: 1_000 }),
      /needs_human:/,
    )
  } finally {
    await bridge.close()
  }
})

test('approve(): a takeover refuses the prompt', async () => {
  const { bridge, base, auth } = await listening()
  try {
    await panelSeen(base, auth)
    bridge.setPhase('s1', 'taken_over', { reason: 'user took over' })
    await assert.rejects(
      bridge.approve('s1', { origin: 'https://example.com', actionClass: 'type', timeoutMs: 1_000 }),
      /panel_taken_over:/,
    )
  } finally {
    await bridge.close()
  }
})

test('a read never takes the wheel back from the human', async () => {
  const { bridge } = await listening()
  try {
    bridge.setPhase('s1', 'needs_human', { reason: 'human verification on screen' })
    await assert.rejects(bridge.request('s1', 'inspect', { ref: 'e1' }, 150), /bridge_timeout:/)
    assert.equal(bridge.stateOf('s1').phase, 'needs_human', 'inspect is a read: it must not flip the phase')
  } finally {
    await bridge.close()
  }
})

// --- TICKET-048: `scroll` stays an input-ish read (SPEC-004 B1) ---------------

test('a scroll is refused on a verification wall and leaves the phase alone', async () => {
  const { bridge } = await listening()
  try {
    bridge.setPhase('s1', 'needs_human', { reason: 'human verification on screen' })
    await assert.rejects(bridge.request('s1', 'scroll', { loc: 'css:#deep' }, 150), /needs_human:/)
    assert.equal(bridge.stateOf('s1').phase, 'needs_human', 'a refused scroll must not take the wheel')
  } finally {
    await bridge.close()
  }
})

// --- TICKET-044: `wait` is a read (SPEC-004 B5) ------------------------------

test('a wait runs under needs_human and does not flip the phase', async () => {
  const { bridge } = await listening()
  try {
    bridge.setPhase('s1', 'needs_human', { reason: 'human verification on screen' })
    await assert.rejects(bridge.request('s1', 'wait', { selector: '#done' }, 150), /bridge_timeout:/)
    assert.equal(bridge.stateOf('s1').phase, 'needs_human', 'wait is a read: it must not take the wheel')
  } finally {
    await bridge.close()
  }
})

test('a wait still runs while the user has taken over', async () => {
  const { bridge } = await listening()
  try {
    bridge.setPhase('s1', 'taken_over', { reason: 'user took over' })
    await assert.rejects(bridge.request('s1', 'wait', { text: 'Saved' }, 150), /bridge_timeout:/)
    assert.equal(bridge.stateOf('s1').phase, 'taken_over')
  } finally {
    await bridge.close()
  }
})

// --- TICKET-075: the handoff digest is string-or-object (SPEC-006 §6.1) ------

test('a digest without data is still a plain string', async () => {
  const bridge = silent()
  try {
    bridge.setPhase('s1', 'agent', { reason: 'user handed back', digest: '列表 · https://example.com · 3 refs' })
    assert.equal(bridge.stateOf('s1').digest, '列表 · https://example.com · 3 refs')
    assert.equal(bridge.takeDigest('s1'), '列表 · https://example.com · 3 refs')
    assert.equal(bridge.takeDigest('s1'), '', 'the digest is consumed once')
  } finally {
    await bridge.close()
  }
})

test('a v2 digest keeps its data next to the text', async () => {
  const bridge = silent()
  const data = {
    v: 2,
    at: 1_700_000_000_000,
    url: { from: 'https://example.com/a', to: 'https://example.com/b', changed: true },
    title: { from: 'A', to: 'B', changed: true },
    changed: { added: [{ role: 'heading', name: 'B' }], removed: [], total: 1 },
    user: { clicks: [], typed: [] },
    console: { count: 0, last: '' },
    network: { count: 0, last: '' },
    hint: 'continue',
  }
  try {
    bridge.setPhase('s1', 'agent', { reason: 'user handed back', digest: 'B · https://example.com/b', digestData: data })
    const stored = bridge.takeDigest('s1')
    assert.equal(stored.text, 'B · https://example.com/b')
    assert.deepEqual(stored.data, data)
    assert.equal(stored.v, 2)
    assert.equal(bridge.takeDigest('s1'), '', 'the digest is consumed once')
  } finally {
    await bridge.close()
  }
})

test('malformed digest data is dropped, not trusted', async () => {
  const bridge = silent()
  try {
    bridge.setPhase('s1', 'agent', { digest: 'plain', digestData: { v: 2, url: 'not an object' } })
    assert.equal(bridge.takeDigest('s1'), 'plain')
  } finally {
    await bridge.close()
  }
})

test('POST /phase carries digest data to the host', async () => {
  const { bridge, base, auth } = await listening()
  try {
    const data = { v: 2, at: 5, changed: { added: [], removed: [], total: 0 }, hint: '' }
    const res = await fetch(`${base}/phase`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ session: 's1', phase: 'agent', reason: 'user handed back', digest: 'plain', digestData: data }),
    })
    assert.equal(res.status, 200)
    const stored = bridge.takeDigest('s1')
    assert.equal(stored.text, 'plain')
    assert.equal(stored.data.v, 2)
  } finally {
    await bridge.close()
  }
})

test('POST /phase without digest data keeps the old string contract', async () => {
  const { bridge, base, auth } = await listening()
  try {
    const res = await fetch(`${base}/phase`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ session: 's1', phase: 'agent', digest: 'plain' }),
    })
    assert.equal(res.status, 200)
    assert.equal(bridge.takeDigest('s1'), 'plain')
  } finally {
    await bridge.close()
  }
})

// --- TICKET-076: what the panel was showing, kept across a remount ----------

/** POST JSON with the panel's token. */
async function postJson(base, auth, route, body) {
  const res = await fetch(`${base}${route}`, {
    method: 'POST',
    headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  return res.json()
}

test('POST /target keeps http(s) tabs and drops everything else', async () => {
  const { bridge, base, auth } = await listening()
  try {
    const at = 1_700_000_000_000
    const long = `https://example.com/${'a'.repeat(2_100)}`
    const saved = await postJson(base, auth, '/target', {
      session: 's1',
      at,
      tabs: [
        { id: 't1', url: 'https://example.com/a', title: 'A', active: true },
        { id: 't2', url: 'http://example.com/b', title: 'B' },
        { id: 't3', url: 'javascript:alert(1)', title: 'nope' },
        { id: 't4', url: 'ftp://example.com/x' },
        { id: 't5', url: '' },
        { id: 't6', url: long },
        { id: 't7', url: 'file:///C:/secret.txt' },
      ],
    })
    assert.equal(saved.ok, true)

    const answer = await (await fetch(`${base}/resume?session=s1`, { headers: auth })).json()
    assert.equal(answer.ok, true)
    assert.equal(answer.mode, 'memory')
    assert.equal(answer.at, at)
    assert.deepEqual(answer.tabs.map((tab) => tab.id), ['t1', 't2'])
    assert.equal(answer.tabs[0].active, true)
    assert.equal(answer.tabs[1].active, false)
    assert.equal(answer.tabs[1].title, 'B')
  } finally {
    await bridge.close()
  }
})

test('POST /target stops at five tabs per session', async () => {
  const { bridge, base, auth } = await listening()
  try {
    const tabs = Array.from({ length: 7 }, (_, index) => ({
      id: `t${index + 1}`,
      url: `https://example.com/${index + 1}`,
      title: `T${index + 1}`,
    }))
    await postJson(base, auth, '/target', { session: 's1', at: 5, tabs })
    const answer = await (await fetch(`${base}/resume?session=s1`, { headers: auth })).json()
    assert.deepEqual(answer.tabs.map((tab) => tab.id), ['t1', 't2', 't3', 't4', 't5'])
  } finally {
    await bridge.close()
  }
})

test('GET /resume answers an empty memory record when nothing was saved', async () => {
  const { bridge, base, auth } = await listening()
  try {
    const answer = await (await fetch(`${base}/resume?session=unknown`, { headers: auth })).json()
    assert.deepEqual(answer, { ok: true, mark: answer.mark, mode: 'memory', at: 0, tabs: [] })
  } finally {
    await bridge.close()
  }
})

test('resume.mode=off returns no tabs, and clear reports how many records it removed', async () => {
  const bridge = new Bridge({
    port: 0,
    logger: () => {},
    config: { read: () => ({ values: { resume: { mode: 'off' } } }) },
  })
  await bridge.start()
  const base = `http://127.0.0.1:${bridge.port}${BRIDGE_PREFIX}`
  const auth = { authorization: `Bearer ${bridge.token}` }
  try {
    await postJson(base, auth, '/target', {
      session: 's1',
      at: 9,
      tabs: [{ id: 't1', url: 'https://example.com/a', title: 'A', active: true }],
    })
    const off = await (await fetch(`${base}/resume?session=s1`, { headers: auth })).json()
    assert.equal(off.mode, 'off')
    assert.deepEqual(off.tabs, [])

    const cleared = await postJson(base, auth, '/resume', { clear: true })
    assert.equal(cleared.ok, true)
    assert.equal(cleared.cleared, 1)

    const empty = await (await fetch(`${base}/resume?session=s1`, { headers: auth })).json()
    assert.deepEqual(empty.tabs, [])
  } finally {
    await bridge.close()
  }
})

test('target and resume requests without the required pieces are refused', async () => {
  const { bridge, base, auth } = await listening()
  try {
    const noSession = await fetch(`${base}/target`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ tabs: [] }),
    })
    assert.equal(noSession.status, 400)
    assert.match((await noSession.json()).error, /session is required/)

    const noQuery = await fetch(`${base}/resume`, { headers: auth })
    assert.equal(noQuery.status, 400)
    assert.match((await noQuery.json()).error, /session is required/)

    await postJson(base, auth, '/target', {
      session: 's1',
      at: 3,
      tabs: [{ id: 't1', url: 'https://example.com/a', title: 'A', active: true }],
    })
    const notClear = await fetch(`${base}/resume`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({}),
    })
    assert.equal(notClear.status, 400)
    assert.match((await notClear.json()).error, /clear must be true/)

    const kept = await (await fetch(`${base}/resume?session=s1`, { headers: auth })).json()
    assert.equal(kept.tabs.length, 1, 'a refused clear must not wipe the record')
  } finally {
    await bridge.close()
  }
})

test('a garbage tab list saves an empty record instead of failing the report', async () => {
  const { bridge, base, auth } = await listening()
  try {
    const garbage = await postJson(base, auth, '/target', { session: 's1', tabs: 'nope' })
    assert.equal(garbage.ok, true)
    assert.equal(garbage.tabs, 0)
    const empty = await (await fetch(`${base}/resume?session=s1`, { headers: auth })).json()
    assert.deepEqual(empty.tabs, [])

    const trimmed = await postJson(base, auth, '/target', {
      session: 's1',
      at: 'later',
      tabs: [
        { url: 'https://example.com/x', title: 'T'.repeat(250) },
        { url: 'https://example.com/y' },
      ],
    })
    assert.equal(trimmed.tabs, 2)
    const answer = await (await fetch(`${base}/resume?session=s1`, { headers: auth })).json()
    assert.match(answer.tabs[0].id, /^t\d+$/, 'a missing id is filled in')
    assert.equal(answer.tabs[0].title.length, 200, 'an over-long title is clipped')
    assert.equal(answer.tabs[1].title, '')
    assert.ok(answer.at > 0, 'a non-numeric timestamp falls back to now')
  } finally {
    await bridge.close()
  }
})

test('clear reports every session whose targets were forgotten', async () => {
  const { bridge, base, auth } = await listening()
  try {
    for (const session of ['s1', 's2']) {
      await postJson(base, auth, '/target', {
        session,
        tabs: [{ url: 'https://example.com/a', active: true }],
      })
    }
    const cleared = await postJson(base, auth, '/resume', { clear: true })
    assert.equal(cleared.cleared, 2)
    assert.equal((await postJson(base, auth, '/resume', { clear: true })).cleared, 0)
  } finally {
    await bridge.close()
  }
})

test('Chromium blocked ports cover the port that broke DSH 0.4 (6668)', () => {
  // Chromium refuses to fetch from these even though Node can bind them; a
  // panel pointed at one fails with net::ERR_UNSAFE_PORT and all tools time out.
  assert.equal(isChromiumBlockedPort(6668), true)
  for (const port of [6000, 6665, 6666, 6667, 6669, 6697, 10080]) {
    assert.equal(isChromiumBlockedPort(port), true, `port ${port} should be blocked`)
  }
  for (const port of [5258, 9001, 4321, 18443]) {
    assert.equal(isChromiumBlockedPort(port), false, `port ${port} should be allowed`)
  }
  assert.ok(Array.isArray(CHROMIUM_BLOCKED_PORTS))
})

test('an OS-picked bridge port is never on Chromium\'s blocked list', async () => {
  const bridge = silent()
  try {
    await bridge.start()
    assert.ok(bridge.port > 0)
    assert.equal(isChromiumBlockedPort(bridge.port), false, `bridge landed on blocked port ${bridge.port}`)
    assert.equal(bridge.origin, `http://127.0.0.1:${bridge.port}`)
  } finally {
    await bridge.close()
  }
})

test('a blocked auto-picked port is closed and re-picked', async () => {
  // Deterministic seam: treat the first two picks as blocked and let the third
  // through, so the retry path is exercised without hoping the OS lands on 6668.
  const seen = []
  const blocked = { has: (port) => { seen.push(port); return seen.length <= 2 } }
  const logs = []
  const bridge = new Bridge({ port: 0, logger: (line) => logs.push(line), blockedPorts: blocked })
  try {
    await bridge.start()
    assert.equal(seen.length, 3, 'two blocked picks must be retried, then the third accepted')
    assert.equal(bridge.port, seen[2], 'the final port is the first one not blocked')
    assert.equal(bridge.origin, `http://127.0.0.1:${bridge.port}`)
    assert.equal(logs.filter((line) => line.includes('blocked by Chromium')).length, 2)
  } finally {
    await bridge.close()
  }
})

test('an explicitly configured port is kept even if it is on Chromium\'s list', async () => {
  // The retry is for OS-picked ports only. A fixed port is the operator's
  // explicit choice, and silently moving it would break their firewall rules.
  const listener = createNetServer()
  await new Promise((resolve) => listener.listen(0, '127.0.0.1', resolve))
  const chosen = listener.address().port
  await new Promise((resolve) => listener.close(resolve))

  const bridge = new Bridge({ port: chosen, logger: () => {}, blockedPorts: new Set([chosen]) })
  try {
    await bridge.start()
    assert.equal(bridge.port, chosen)
  } finally {
    await bridge.close()
  }
})

test('a reloaded host still remembers the tab strip', async () => {
  const first = await listening()
  try {
    await postJson(first.base, first.auth, '/target', {
      session: 'reload-session',
      tabs: [{ id: 't1', url: 'https://example.com/kept', title: 'Kept', active: true }],
    })
  } finally {
    await first.bridge.close()
  }

  // A plugin reload builds a new Bridge in the same process. The strip has to
  // survive that, or TICKET-076 V4 ("reload the panel after changing config")
  // restores nothing.
  const second = await listening()
  try {
    const answer = await (await fetch(`${second.base}/resume?session=reload-session`, { headers: second.auth })).json()
    assert.equal(answer.tabs.length, 1)
    assert.equal(answer.tabs[0].url, 'https://example.com/kept')
    await postJson(second.base, second.auth, '/resume', { clear: true })
  } finally {
    await second.bridge.close()
  }
})
