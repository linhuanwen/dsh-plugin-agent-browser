/**
 * Tests for the Settings page's channel (TICKET-036).
 *
 * Run with: node --test plugin/test/settings.test.mjs
 *
 * The page lives in the client half, but everything that can be wrong lives on
 * this side: what the page may read, what a save hands to the config editor, and
 * what happens in a profile that has no editor at all (the page must be told,
 * not shown a button that cannot work).
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { Bridge, BRIDGE_PREFIX } from '../bridge.js'
import {
  CONFIG_FIELDS,
  createConfigChannel,
  restartKeysFor,
  snapshotConfig,
  TRIGGER_RULES_DOC,
  TRIGGER_RULES_URL,
} from '../apply.js'
import { normalizeConfig } from '../config.js'
import { BUILTIN_TRIGGER_SITES } from '../trigger.js'

/** A bridge whose config channel is the one under test. */
function bridgeWith(config) {
  return new Bridge({ port: 0, logger: () => {}, timeoutMs: 5_000, config })
}

/** Start it and return the base URL plus the header a panel would send. */
async function start(bridge) {
  await bridge.start()
  return {
    base: `http://127.0.0.1:${bridge.port}${BRIDGE_PREFIX}`,
    auth: { authorization: `Bearer ${bridge.token}` },
  }
}

/** A config editor stand-in that records what it was asked to write. */
function fakeEditor() {
  const calls = []
  return {
    calls,
    async edit(entry, change) {
      const next = change({ activation: 'auto', limits: { snapshotMaxChars: 8_000 }, routing: 'off' })
      calls.push({ entry, next })
      return next
    },
  }
}

/** The ctx subset `createConfigChannel` reads. */
function fakeCtx(editor) {
  return {
    get: (name) => (name === 'configEditor' ? editor : undefined),
    fiber: { entry: { rowId: 'agent-browser-panel' } },
  }
}

test('a bridge without an adapter answers 501 instead of pretending', async () => {
  const bridge = bridgeWith(null)
  const { base, auth } = await start(bridge)
  try {
    const read = await fetch(`${base}/config`, { headers: auth })
    assert.equal(read.status, 501)
    assert.match((await read.json()).error, /cannot save plugin configuration/)
    const write = await fetch(`${base}/config`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ patch: { routing: 'on' } }),
    })
    assert.equal(write.status, 501)
  } finally {
    await bridge.close()
  }
})

test('GET /config answers the resolved values and the restart semantics', async () => {
  const config = { routing: 'auto' }
  const channel = createConfigChannel(fakeCtx(fakeEditor()), config, normalizeConfig(config))
  const bridge = bridgeWith(channel)
  const { base, auth } = await start(bridge)
  try {
    const response = await fetch(`${base}/config`, { headers: auth })
    assert.equal(response.status, 200)
    const body = await response.json()
    assert.equal(body.ok, true)
    assert.equal(body.mark, 'dsh-plugin-agent-browser/1')
    assert.equal(body.values.routing, 'auto')
    assert.deepEqual(body.values.downloads.extraBlockedExtensions, [])
    assert.deepEqual(body.values.sessions.allowlist, [])
    assert.equal(body.fields.routing, 'volatile')
    assert.equal(body.fields.limits, 'restart')
    assert.deepEqual(Object.keys(body.fields).sort(), Object.keys(CONFIG_FIELDS).sort())
  } finally {
    await bridge.close()
  }
})

test('POST /config hands a shallow patch to the editor and says whether it restarts', async () => {
  const editor = fakeEditor()
  const config = {}
  const channel = createConfigChannel(fakeCtx(editor), config, normalizeConfig(config))
  const bridge = bridgeWith(channel)
  const { base, auth } = await start(bridge)
  try {
    const live = await fetch(`${base}/config`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ patch: { routing: 'on' } }),
    })
    assert.equal(live.status, 200)
    const liveBody = await live.json()
    assert.equal(liveBody.restart, false, 'routing is volatile, so nothing reloads')
    assert.equal(editor.calls.length, 1)
    assert.deepEqual(editor.calls[0].entry, { rowId: 'agent-browser-panel' })
    assert.equal(editor.calls[0].next.routing, 'on')
    assert.equal(editor.calls[0].next.activation, 'auto', 'the rest of the row survives the patch')

    const restart = await fetch(`${base}/config`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ patch: { limits: { snapshotMaxChars: 3_000, navigationTimeoutMs: 45_000, evalMaxChars: 8_000 } } }),
    })
    assert.equal(restart.status, 200)
    assert.equal((await restart.json()).restart, true, 'limits is not volatile, so the plugin reloads')
  } finally {
    await bridge.close()
  }
})

test('POST /config refuses an empty patch and an unknown field', async () => {
  const editor = fakeEditor()
  const config = {}
  const channel = createConfigChannel(fakeCtx(editor), config, normalizeConfig(config))
  const bridge = bridgeWith(channel)
  const { base, auth } = await start(bridge)
  try {
    const empty = await fetch(`${base}/config`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ patch: {} }),
    })
    assert.equal(empty.status, 400)
    assert.match((await empty.json()).error, /non-empty object/)

    const unknown = await fetch(`${base}/config`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ patch: { telemetry: true } }),
    })
    assert.equal(unknown.status, 400)
    assert.match((await unknown.json()).error, /unknown config fields: telemetry/)
    assert.equal(editor.calls.length, 0, 'nothing may reach the editor when the patch is refused')
  } finally {
    await bridge.close()
  }
})

test('no config editor means no channel at all', () => {
  const config = {}
  const settings = normalizeConfig(config)
  assert.equal(createConfigChannel({ get: () => undefined, fiber: { entry: {} } }, config, settings), null)
  assert.equal(createConfigChannel({ get: () => ({ edit: () => {} }) }, config, settings), null, 'a row without an entry cannot be edited')
  assert.equal(createConfigChannel({}, config, settings), null)
})

test('snapshotConfig unwraps volatile readers and copies the nested groups', () => {
  const config = {
    routing: { get: () => 'auto' },
    fitWidth: { get: () => false },
    limits: { snapshotMaxChars: 2_000 },
  }
  const values = snapshotConfig(config, normalizeConfig(config))
  assert.equal(values.routing, 'auto')
  assert.equal(values.fitWidth, false)
  assert.equal(values.limits.snapshotMaxChars, 2_000)
  assert.equal(values.limits.navigationTimeoutMs, 45_000, 'an unset field keeps its default')
  const copy = snapshotConfig(config, normalizeConfig(config))
  copy.limits.snapshotMaxChars = 1
  assert.equal(values.limits.snapshotMaxChars, 2_000, 'each snapshot is its own object')
})

/**
 * TICKET-071: a mixed group must not be reported as a whole-group reload.
 *
 * Before this, `trigger` was declared `'restart'`, so saving a change to
 * `trigger.mode` told the user the plugin was reloading when the loader had
 * actually committed the value in place (the field is `.volatile()`). The
 * inverse mistake is worse: calling something instant that the plugin only
 * reads at apply time leaves the old behaviour running with no hint.
 */
test('a volatile subfield of a mixed group saves without a reload', async () => {
  const editor = fakeEditor()
  const config = {}
  const settings = normalizeConfig(config)
  const channel = createConfigChannel(fakeCtx(editor), config, settings)
  const bridge = bridgeWith(channel)
  const { base, auth } = await start(bridge)
  try {
    const post = (patch) => fetch(`${base}/config`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ patch }),
    })
    const mode = await post({ trigger: { mode: 'off', sites: [] } })
    assert.equal(mode.status, 200)
    const modeBody = await mode.json()
    assert.equal(modeBody.restart, false, 'trigger.mode is read per call, so nothing reloads')
    assert.deepEqual(modeBody.restarting, [])

    const sites = await post({ trigger: { mode: 'off', sites: ['example.com'] } })
    const sitesBody = await sites.json()
    assert.equal(sitesBody.restart, true, 'trigger.sites is read when the plugin is built')
    assert.deepEqual(sitesBody.restarting, ['trigger'])
  } finally {
    await bridge.close()
  }
})

test('the config channel reports which subfields apply live', async () => {
  const config = {}
  const channel = createConfigChannel(fakeCtx(fakeEditor()), config, normalizeConfig(config))
  const bridge = bridgeWith(channel)
  const { base, auth } = await start(bridge)
  try {
    const body = await (await fetch(`${base}/config`, { headers: auth })).json()
    assert.deepEqual(body.liveSubfields.trigger, ['mode'])
    assert.deepEqual(body.liveSubfields.approvals, ['mode'])
    assert.deepEqual(body.liveSubfields.searchFallback, ['enabled'])
    assert.equal(body.fields.trigger, 'field', 'a mixed group is not a plain restart')
    assert.equal(body.fields.limits, 'restart')
    assert.equal(body.fields.routing, 'volatile')
  } finally {
    await bridge.close()
  }
})

/**
 * TICKET-073: the built-in trigger list is suggested by the host, not hardcoded
 * in the page.
 *
 * The page needs it to offer "start from the built-in list", and copying it into
 * `client.js` would let the suggestion drift from the list the guard actually
 * enforces - the failure mode being a user who keeps an entry the plugin no
 * longer ships, or loses one it still does. `builtin` is deliberately not part
 * of `fields`: it is not configuration and must not be saved or validated.
 */
test('GET /config carries the built-in trigger list without making it a field', async () => {
  const config = {}
  const channel = createConfigChannel(fakeCtx(fakeEditor()), config, normalizeConfig(config))
  const bridge = bridgeWith(channel)
  const { base, auth } = await start(bridge)
  try {
    const body = await (await fetch(`${base}/config`, { headers: auth })).json()
    assert.deepEqual(body.builtin['trigger.sites'], BUILTIN_TRIGGER_SITES, 'the page must be told the real built-in list')
    assert.equal(body.builtin['trigger.sites'].length, 17)
    assert.equal('builtin' in body.fields, false, 'a suggestion is not a config field')
    // A write answers the same suggestion bag, so the button keeps working after
    // a save that reloads the plugin.
    const saved = await fetch(`${base}/config`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ patch: { routing: 'on' } }),
    })
    assert.deepEqual((await saved.json()).builtin['trigger.sites'], BUILTIN_TRIGGER_SITES)
  } finally {
    await bridge.close()
  }
})

/**
 * TICKET-074: the "full rule" link is handed down by the host, and the file it
 * points at exists in this repository.
 *
 * The second half is the part that only a test can hold: the URL names a path
 * on the published branch, so renaming or moving the document turns the link
 * into a 404 that nobody sees until a user clicks it. Before the repository was
 * pushed, *every* such URL answered 404 — which is why 2.3.0 shipped without one.
 */
test('GET /config carries the rule-document link without making it a field', async () => {
  const config = {}
  const channel = createConfigChannel(fakeCtx(fakeEditor()), config, normalizeConfig(config))
  const bridge = bridgeWith(channel)
  const { base, auth } = await start(bridge)
  try {
    const body = await (await fetch(`${base}/config`, { headers: auth })).json()
    assert.equal(body.links['trigger.sites'], TRIGGER_RULES_URL, 'the page must be told where the rule lives')
    assert.equal('links' in body.fields, false, 'a link is not a config field')
    const saved = await fetch(`${base}/config`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ patch: { routing: 'on' } }),
    })
    assert.equal((await saved.json()).links['trigger.sites'], TRIGGER_RULES_URL)
  } finally {
    await bridge.close()
  }
})

test('the rule document the link names actually exists', async () => {
  assert.match(TRIGGER_RULES_URL, /\/blob\/main\//, 'the link must name a branch, not a commit that can vanish')
  assert.equal(TRIGGER_RULES_URL.endsWith(`/${TRIGGER_RULES_DOC}`), true)
  const file = fileURLToPath(new URL(`../../${TRIGGER_RULES_DOC}`, import.meta.url))
  const text = await readFile(file, 'utf8')
  assert.match(text, /^# /m, 'a renamed document would leave this link pointing at nothing')
})

test('restartKeysFor names only the keys that need the plugin rebuilt', () => {
  const previous = snapshotConfig({}, normalizeConfig({}))
  assert.deepEqual(restartKeysFor({ routing: 'on' }, previous), [], 'volatile fields never restart')
  assert.deepEqual(restartKeysFor({ limits: { ...previous.limits } }, previous), ['limits'])
  assert.deepEqual(restartKeysFor({ trigger: { ...previous.trigger, mode: 'hint' } }, previous), [], 'mode alone is live')
  assert.deepEqual(
    restartKeysFor({ trigger: { ...previous.trigger, sites: ['example.com'] } }, previous),
    ['trigger'],
    'the list itself reloads',
  )
  assert.deepEqual(
    restartKeysFor({ trigger: { mode: 'hint', sites: ['example.com'] } }, previous),
    ['trigger'],
    'one reload covers both when only the non-live half changed the outcome',
  )
})

/**
 * TICKET-072: the spend readout's channel.
 *
 * Two claims are worth pinning: the route answers even when no meter was handed
 * in (an older host must not leave the page with a broken section), and it
 * fails visibly rather than silently when the meter throws.
 */
test('GET /usage answers an empty ledger when no meter was handed in', async () => {
  const bridge = bridgeWith(null)
  const { base, auth } = await start(bridge)
  try {
    const response = await fetch(`${base}/usage`, { headers: auth })
    assert.equal(response.status, 200)
    const body = await response.json()
    assert.equal(body.ok, true)
    assert.equal(body.mark, 'dsh-plugin-agent-browser/1')
    assert.equal(body.since, 'host-start')
    assert.deepEqual(body.rows, [])
    assert.equal(body.schema.tools, 0)
  } finally {
    await bridge.close()
  }
})

test('GET /usage serves the meter snapshot, and a throwing meter is a 500', async () => {
  const bridge = bridgeWith(null)
  bridge.setUsageReader(() => ({
    since: 'host-start',
    events: 3,
    dropped: 0,
    sessions: 1,
    total: { steps: 2, calls: { browser: 1, web: 0 }, chars: { browser: 9, web: 0 }, usage: { browser: {}, web: {}, both: {} } },
    schema: { tools: 20, chars: 100, requests: 2, charsSent: 200, byTool: [] },
    rows: [{ id: 's1' }],
  }))
  const { base, auth } = await start(bridge)
  try {
    const body = await (await fetch(`${base}/usage`, { headers: auth })).json()
    assert.equal(body.rows.length, 1)
    assert.equal(body.schema.tools, 20)
    bridge.setUsageReader(() => { throw new Error('meter exploded') })
    const failed = await fetch(`${base}/usage`, { headers: auth })
    assert.equal(failed.status, 500)
    assert.match((await failed.json()).error, /meter exploded/)
  } finally {
    await bridge.close()
  }
})
