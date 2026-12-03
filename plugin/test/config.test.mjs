/**
 * Tests for the config resolution rules (TICKET-016).
 *
 * Run with: node --test plugin/test/config.test.mjs
 *
 * The schema itself cannot be tested here: `@deepseek-ai/schemastery` only
 * resolves inside the DSH host (it is a peer dependency of the bundle, and the
 * copy under app.asar pulls `@deepseek-ai/cosmokit` with it). What a plain
 * `node` test *can* pin is the second half — what the host half does with the
 * validated row: fill every default, keep a partial group partial, and refuse a
 * value of the wrong shape instead of coercing it.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULTS, normalizeConfig, readField } from '../config.js'

test('an empty row resolves to the 1.1.x behaviour', () => {
  const settings = normalizeConfig()
  assert.deepEqual(settings, {
    bridge: { port: 0, requestTimeoutMs: 20_000 },
    limits: { navigationTimeoutMs: 45_000, snapshotMaxChars: 8000, evalMaxChars: 8000 },
    downloads: { dir: 'downloads', maxBytes: 50 * 1024 * 1024, extraBlockedExtensions: [], pageSession: false },
    static: { maxBytes: 32 * 1024 * 1024 },
    // TICKET-069: background mode ships hard, with the built-in site list
    // selected by an empty array rather than copied into the row.
    trigger: { mode: 'hard', sites: [] },
    sessions: { allowlist: [] },
    // TICKET-027: the search fallback ships off; a row without the group must
    // not turn it on.
    searchFallback: { enabled: false, maxResults: 5 },
    // SPEC-003: a row without the group asks on the first write per site.
    approvals: { mode: 'first-touch', timeoutMs: 30_000, sensitiveSites: [] },
    // TICKET-041: JS dialogs are intercepted and recorded by the guards.
    dialogs: { mode: 'record' },
    // TICKET-055: in-page marks are drawn for agent actions unless turned off.
    feedback: { enabled: true, durationMs: 900 },
    // TICKET-064: commands aimed at different tabs may overlap unless the switch is off.
    tabs: { parallel: true },
    // TICKET-066: a cancellation reaches the page's running job unless turned off.
    cancel: { pageWork: true },
    // TICKET-075/076: handoff digests and in-memory resume both ship on.
    handoff: { enabled: true, maxChars: 600 },
    resume: { mode: 'memory', ttlHours: 24 },
  })
  assert.deepEqual(settings.bridge, DEFAULTS.bridge)
})

test('TICKET-066 group: cancellation reaches page work by default and can stop at the result', () => {
  assert.deepEqual(normalizeConfig().cancel, { pageWork: true })
  assert.deepEqual(normalizeConfig({ cancel: { pageWork: false } }).cancel, { pageWork: false })
  assert.deepEqual(normalizeConfig({ cancel: null }).cancel, { pageWork: true })
})

test('TICKET-064 group: multi-tab reads default to parallel and can be serialized', () => {
  assert.deepEqual(normalizeConfig().tabs, { parallel: true })
  assert.deepEqual(normalizeConfig({ tabs: { parallel: false } }).tabs, { parallel: false })
  assert.deepEqual(normalizeConfig({ tabs: null }).tabs, { parallel: true })
})

test('TICKET-075 group: the handoff digest ships on at 600 characters', () => {
  assert.deepEqual(normalizeConfig().handoff, { enabled: true, maxChars: 600 })
  assert.deepEqual(normalizeConfig({ handoff: { enabled: false } }).handoff, { enabled: false, maxChars: 600 })
  assert.equal(normalizeConfig({ handoff: { maxChars: 100 } }).handoff.maxChars, 120)
  assert.equal(normalizeConfig({ handoff: { maxChars: 9_000 } }).handoff.maxChars, 1_500)
  assert.throws(() => normalizeConfig({ handoff: { maxChars: 'long' } }), /handoff\.maxChars/)
})

test('TICKET-075 group: volatile fields arrive as getters in the live loader', () => {
  // The host hands `handoff.enabled` / `handoff.maxChars` over as volatile
  // getters, exactly like `trigger.mode`; normalizing the wrapper object as a
  // number rejected the plugin on load (the `{}` incident).
  const settings = normalizeConfig({
    handoff: { enabled: { get: () => false }, maxChars: { get: () => 900 } },
  })
  assert.deepEqual(settings.handoff, { enabled: false, maxChars: 900 })
})

test('TICKET-076 group: resume is memory-only by default and refuses an unknown mode', () => {
  assert.deepEqual(normalizeConfig().resume, { mode: 'memory', ttlHours: 24 })
  assert.deepEqual(normalizeConfig({ resume: { mode: 'off' } }).resume, { mode: 'off', ttlHours: 24 })
  // `disk` is accepted by the schema as a future placeholder; this release
  // stores targets in memory either way.
  assert.equal(normalizeConfig({ resume: { mode: 'disk' } }).resume.mode, 'disk')
  assert.throws(() => normalizeConfig({ resume: { mode: 'always' } }), /resume\.mode/)
  assert.throws(() => normalizeConfig({ resume: { ttlHours: 0 } }), /resume\.ttlHours/)
  assert.throws(() => normalizeConfig({ resume: { ttlHours: 200 } }), /resume\.ttlHours/)
})

test('a missing or null group falls back to its defaults', () => {
  for (const row of [{ bridge: undefined }, { limits: null }, null, undefined]) {
    assert.deepEqual(normalizeConfig(row).bridge, DEFAULTS.bridge, `row ${JSON.stringify(row)}`)
  }
})

test('a partial group keeps the defaults for untouched keys', () => {
  const settings = normalizeConfig({
    bridge: { port: 9001 },
    limits: { snapshotMaxChars: 3000 },
    downloads: { dir: 'files' },
    static: { maxBytes: 1024 },
  })
  assert.deepEqual(settings.bridge, { port: 9001, requestTimeoutMs: 20_000 })
  assert.deepEqual(settings.limits, { navigationTimeoutMs: 45_000, snapshotMaxChars: 3000, evalMaxChars: 8000 })
  assert.deepEqual(settings.downloads, { dir: 'files', maxBytes: 50 * 1024 * 1024, extraBlockedExtensions: [], pageSession: false })
  assert.equal(settings.static.maxBytes, 1024)
  assert.deepEqual(settings.sessions, { allowlist: [] })
  assert.deepEqual(settings.searchFallback, { enabled: false, maxResults: 5 })
  assert.deepEqual(settings.approvals, { mode: 'first-touch', timeoutMs: 30_000, sensitiveSites: [] })
  assert.deepEqual(settings.dialogs, { mode: 'record' })
})

test('TICKET-041 group: the dialog policy can be switched to native', () => {
  const settings = normalizeConfig({ dialogs: { mode: 'off' } })
  assert.deepEqual(settings.dialogs, { mode: 'off' })
  assert.throws(() => normalizeConfig({ dialogs: { mode: 'auto' } }), /dialogs\.mode/)
})

test('SPEC-003 group: the approval stance can be switched off and pinned per site', () => {
  const settings = normalizeConfig({
    approvals: { mode: 'off', timeoutMs: 5000, sensitiveSites: ['example.com', ' https://mail.example.com/inbox '] },
  })
  assert.deepEqual(settings.approvals, {
    mode: 'off',
    timeoutMs: 5000,
    sensitiveSites: ['example.com', 'https://mail.example.com/inbox'],
  })
})

test('SPEC-003 group: an unknown mode is refused instead of silently asking', () => {
  assert.throws(() => normalizeConfig({ approvals: { mode: 'auto' } }), /approvals\.mode/)
  assert.throws(() => normalizeConfig({ approvals: { timeoutMs: 1.5 } }), /approvals\.timeoutMs/)
  assert.throws(() => normalizeConfig({ approvals: { sensitiveSites: [42] } }), /approvals\.sensitiveSites/)
})

test('TICKET-027 group: the fallback can be enabled and capped', () => {
  const settings = normalizeConfig({ searchFallback: { enabled: true, maxResults: 3 } })
  assert.deepEqual(settings.searchFallback, { enabled: true, maxResults: 3 })
})

test('a volatile reader for searchFallback.enabled is resolved, not refused', () => {
  // The schema wraps `.volatile()` fields into readers; the loader hands those to
  // `apply()`. A reader is a valid value here — only its *content* must be boolean.
  const settings = normalizeConfig({ searchFallback: { enabled: { get: () => true } } })
  assert.deepEqual(settings.searchFallback, { enabled: true, maxResults: 5 })
  const empty = normalizeConfig({ searchFallback: { enabled: { get: () => undefined } } })
  assert.equal(empty.searchFallback.enabled, false)
})

test('TICKET-024 groups: extension denials and the session allow list', () => {
  const settings = normalizeConfig({
    downloads: { extraBlockedExtensions: ['iso', '.img'] },
    sessions: { allowlist: ['session-a', 'session-b'] },
  })
  assert.deepEqual(settings.downloads.extraBlockedExtensions, ['iso', '.img'])
  assert.deepEqual(settings.sessions.allowlist, ['session-a', 'session-b'])
})

test('a value of the wrong shape is refused, not coerced', () => {
  const cases = [
    [{ bridge: { port: -1 } }, /bridge\.port/],
    [{ bridge: { port: 1.5 } }, /bridge\.port/],
    [{ bridge: { port: '8792' } }, /bridge\.port/],
    [{ limits: { snapshotMaxChars: 0.5 } }, /limits\.snapshotMaxChars/],
    [{ downloads: { dir: '' } }, /downloads\.dir/],
    [{ downloads: { dir: 42 } }, /downloads\.dir/],
    [{ downloads: { extraBlockedExtensions: 'exe' } }, /extraBlockedExtensions/],
    [{ downloads: { extraBlockedExtensions: [42] } }, /extraBlockedExtensions/],
    [{ sessions: { allowlist: 'session-a' } }, /allowlist/],
    [{ sessions: { allowlist: [''] } }, /allowlist/],
    [{ searchFallback: { enabled: 'yes' } }, /searchFallback\.enabled/],
    [{ searchFallback: { maxResults: -1 } }, /searchFallback\.maxResults/],
    [{ searchFallback: { maxResults: 2.5 } }, /searchFallback\.maxResults/],
    [{ static: { maxBytes: null } }, undefined],
    [{ feedback: { enabled: 'yes' } }, /feedback\.enabled/],
    [{ feedback: { durationMs: -1 } }, /feedback\.durationMs/],
    [{ downloads: { pageSession: 'yes' } }, /downloads\.pageSession/],
    [{ tabs: { parallel: 'yes' } }, /tabs\.parallel/],
    [{ cancel: { pageWork: 'yes' } }, /cancel\.pageWork/],
    [{ feedback: { durationMs: 2.5 } }, /feedback\.durationMs/],
  ]
  for (const [row, pattern] of cases) {
    if (pattern === undefined) {
      assert.doesNotThrow(() => normalizeConfig(row), `row ${JSON.stringify(row)}`)
      continue
    }
    assert.throws(() => normalizeConfig(row), pattern, `row ${JSON.stringify(row)}`)
  }
})

test('TICKET-065 group: page-session downloads ship off and can be switched on', () => {
  assert.equal(normalizeConfig().downloads.pageSession, false)
  assert.equal(normalizeConfig({ downloads: { pageSession: true } }).downloads.pageSession, true)
  assert.equal(normalizeConfig({ downloads: { pageSession: { get: () => true } } }).downloads.pageSession, true)
  assert.equal(normalizeConfig({ downloads: null }).downloads.pageSession, false)
})

test('TICKET-055 group: in-page feedback defaults on and clamps its duration', () => {
  const defaults = normalizeConfig({})
  assert.deepEqual(defaults.feedback, { enabled: true, durationMs: 900 })
  assert.equal(normalizeConfig({ feedback: { enabled: false } }).feedback.enabled, false)
  assert.equal(normalizeConfig({ feedback: { durationMs: 5000 } }).feedback.durationMs, 5000)
  assert.equal(normalizeConfig({ feedback: { durationMs: 6000 } }).feedback.durationMs, 5000)
  assert.equal(normalizeConfig({ feedback: { durationMs: 10 } }).feedback.durationMs, 100)
})

test('readField unwraps a volatile reader and falls back when empty', () => {
  assert.equal(readField('manual', 'auto'), 'manual')
  assert.equal(readField({ get: () => 'always' }, 'auto'), 'always')
  assert.equal(readField({ get: () => undefined }, 'auto'), 'auto')
  assert.equal(readField(undefined, true), true)
  assert.equal(readField(null, 8000), 8000)
  assert.equal(readField(false, true), false)
})
