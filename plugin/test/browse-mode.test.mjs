/**
 * Tests for the conversation-level web-reach mode (TICKET-070).
 *
 * Run with: node --test plugin/test/browse-mode.test.mjs
 *
 * The switch has to do three things and nothing else: pick which paragraph the
 * prompt carries, decide whether the TICKET-069 background rule still applies,
 * and stop `activation: always` from yanking the sidebar on every step. It must
 * not touch the tool list or the phase machine, so those are asserted to stay
 * put rather than merely spot-checked.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  BROWSE_MODES,
  BROWSE_ORDER,
  BROWSE_SECTION,
  DEFAULT_BROWSE_MODE,
  browseState,
  normalizeBrowseMode,
  parseBrowseInput,
  registerBrowseCommand,
  registerBrowsePrompt,
  stickyShow,
  watchText,
} from '../browse.js'
import { applyAgentBrowser, createTriggerGuard, ROUTING_SECTION, TRIGGER_ORDER, TRIGGER_SECTION } from '../apply.js'
import { Bridge, BRIDGE_PREFIX } from '../bridge.js'
import { createGate } from '../tools.js'

const TOOL_NAMES = ['browser_open', 'browser_snapshot']

test('the two modes are the whole vocabulary, and route is the default', () => {
  assert.deepEqual([...BROWSE_MODES], ['route', 'watch'])
  assert.equal(DEFAULT_BROWSE_MODE, 'route')
  assert.equal(normalizeBrowseMode('watch'), 'watch')
  assert.equal(normalizeBrowseMode('WATCH'), 'watch')
  assert.equal(normalizeBrowseMode(' watch '), 'watch')
  assert.equal(normalizeBrowseMode('nonsense'), 'route')
  assert.equal(normalizeBrowseMode(undefined), 'route')
  assert.equal(normalizeBrowseMode(null), 'route')
  assert.equal(normalizeBrowseMode(7), 'route')
})

test('the command accepts the short spellings and rejects a typo', () => {
  assert.deepEqual(parseBrowseInput(''), { mode: 'watch', explicit: false })
  assert.deepEqual(parseBrowseInput('on'), { mode: 'watch', explicit: true })
  assert.deepEqual(parseBrowseInput('watch'), { mode: 'watch', explicit: true })
  assert.deepEqual(parseBrowseInput('off'), { mode: 'route', explicit: true })
  assert.deepEqual(parseBrowseInput('background'), { mode: 'route', explicit: true })
  const typo = parseBrowseInput('wotch')
  assert.match(typo.error, /unknown argument "wotch"/)
  assert.match(typo.error, /\/browse off/)
})

test('sticky: watch demotes always to once and leaves the other two alone', () => {
  assert.equal(stickyShow('always', 'watch'), 'once', 'a collaboration default must not steal focus per step')
  assert.equal(stickyShow('auto', 'watch'), 'once')
  assert.equal(stickyShow('manual', 'watch'), 'never')
  // Background mode is untouched: the config value means exactly what it did.
  assert.equal(stickyShow('always', 'route'), 'always')
  assert.equal(stickyShow('auto', 'route'), 'once')
  assert.equal(stickyShow('manual', 'route'), 'never')
})

test('the paragraphs are mutually exclusive: route adds nothing', () => {
  const watch = browseState('watch')
  assert.equal(watch.injected, true)
  assert.equal(watch.text, watchText())
  assert.equal(watch.order, BROWSE_ORDER)
  // Ordering: the mode paragraph reads before the background rules it replaces.
  assert.ok(BROWSE_ORDER < 3050, 'the mode paragraph sorts before the trigger rules')

  const route = browseState('route')
  assert.equal(route.injected, false)
  assert.equal(route.text, '', 'the TICKET-069 paragraph already is the background policy')
  for (const needle of ['browser_open', 'web_fetch', 'web_search', 'taken over']) {
    assert.ok(watchText().includes(needle), `the collaboration paragraph must mention ${needle}`)
  }
})

test('the paragraph is resolved per session, not per process', () => {
  const sections = []
  const ctx = {
    systemPrompt: {
      section(spec) {
        sections.push(spec)
        return () => {}
      },
    },
  }
  const modes = new Map([['s1', 'route'], ['s2', 'watch']])
  registerBrowsePrompt(ctx, (sessionId) => modes.get(sessionId) ?? 'route', () => {})
  assert.equal(sections.length, 1)
  const section = sections[0]
  assert.equal(section.name, BROWSE_SECTION)
  assert.equal(section.order, BROWSE_ORDER)

  // A step for s1 gets nothing; a step for s2 gets the paragraph. Both from the
  // same registration, which is the point of a provider instead of two sections.
  assert.equal(section.text({ agent: { id: 's1' } }), '')
  assert.equal(section.text({ agent: { id: 's2' } }), watchText())
  assert.equal(section.text({ agent: { id: 's1' } }), '')
  // A context without an agent (a global assembly) must not crash.
  assert.equal(section.text({}), '')
})

test('the paragraph provider publishes on change only', () => {
  const published = []
  const sections = []
  const ctx = { systemPrompt: { section: (spec) => { sections.push(spec); return () => {} } } }
  const modes = new Map()
  registerBrowsePrompt(ctx, (sessionId) => modes.get(sessionId) ?? 'route', () => {}, (state) => published.push(state))
  const text = sections[0].text
  const agent = { agent: { id: 's1' } }
  text(agent)
  text(agent)
  text(agent)
  assert.equal(published.length, 1, 'a note per step would drown the log')
  modes.set('s1', 'watch')
  text(agent)
  text(agent)
  assert.equal(published.length, 2)
  assert.equal(published.at(-1).mode, 'watch')
  assert.equal(published.at(-1).session, 's1')
  assert.equal(published.at(-1).text, undefined, 'the paragraph itself is not copied into diagnostics')
})

test('a host without the prompt service degrades instead of throwing', () => {
  const logged = []
  const dispose = registerBrowsePrompt({}, () => 'watch', (message) => logged.push(message))
  assert.equal(typeof dispose, 'function')
  assert.doesNotThrow(dispose)
  assert.ok(logged.some((line) => /no systemPrompt service/.test(line)))
})

test('/browse is registered lazily and writes the same table the panel reads', () => {
  const mode = new Map()
  const bridge = {
    modeOf: (sessionId) => ({ mode: mode.get(sessionId) ?? 'route', since: 0, source: '' }),
    setMode: (sessionId, next, detail) => {
      mode.set(sessionId, next)
      return { mode: next, since: 1, source: detail?.source ?? '' }
    },
  }
  let definition = null
  const ctx = {
    inject(deps, callback) {
      assert.deepEqual(deps, ['commands'])
      callback({ commands: { register: (spec) => { definition = spec; return () => {} } } })
    },
  }
  const dispose = registerBrowseCommand(ctx, bridge, () => {})
  assert.equal(definition.name, 'browse')
  assert.equal(definition.input.hint, '[watch|off]')

  const run = (rawInput) => definition.handler({ agent: { id: 's1' }, rawInput })
  const on = run('')
  assert.equal(on.kind, 'success')
  assert.match(on.text, /Collaboration mode on/)
  assert.equal(mode.get('s1'), 'watch')
  const again = run('watch')
  assert.match(again.text, /Already in watch mode/)
  const off = run('off')
  assert.match(off.text, /Background mode/)
  assert.equal(mode.get('s1'), 'route')
  const bad = run('wotch')
  assert.equal(bad.kind, 'error')
  assert.equal(mode.get('s1'), 'route', 'a typo must not flip the switch')
  assert.doesNotThrow(dispose)
})

test('/browse without a command adapter or a session says so', () => {
  const logged = []
  const bridge = { modeOf: () => ({ mode: 'route' }), setMode: () => ({ mode: 'watch' }) }
  const bare = registerBrowseCommand({}, bridge, (message) => logged.push(message))
  assert.equal(typeof bare, 'function')
  assert.ok(logged.length === 0, 'no inject and no get: nothing to complain about')

  let definition = null
  const ctx = { inject(deps, callback) { callback({ commands: { register: (spec) => { definition = spec; return () => {} } } }) } }
  registerBrowseCommand(ctx, bridge, () => {})
  const noSession = definition.handler({ agent: {}, rawInput: 'watch' })
  assert.equal(noSession.kind, 'error')
  assert.match(noSession.text, /needs a conversation/)
})

test('the host keeps one mode per session, idempotently', async () => {
  const bridge = new Bridge({ port: 0, logger: () => {}, timeoutMs: 30_000 })
  assert.deepEqual(bridge.modeOf('s1'), { mode: 'route', since: 0, source: '' })
  const first = bridge.setMode('s1', 'watch', { source: 'command' })
  assert.equal(first.mode, 'watch')
  assert.equal(first.source, 'command')
  assert.ok(first.since > 0)
  // Clicking an already-lit button must not reset the clock the panel renders.
  const again = bridge.setMode('s1', 'watch', { source: 'header' })
  assert.equal(again.since, first.since)
  assert.equal(again.source, 'command')
  // An unknown mode falls back rather than inventing a third state.
  assert.equal(bridge.setMode('s1', 'sideways', {}).mode, 'route')
  // Sessions are independent.
  assert.equal(bridge.modeOf('s2').mode, 'route')
  await bridge.close()
})

test('/mode round-trips over HTTP and /pending carries it', async () => {
  const bridge = new Bridge({ port: 0, logger: () => {}, timeoutMs: 30_000 })
  await bridge.start()
  const base = `http://127.0.0.1:${bridge.port}${BRIDGE_PREFIX}`
  const auth = { authorization: `Bearer ${bridge.token}`, 'content-type': 'application/json' }
  try {
    const empty = await fetch(`${base}/mode?session=`, { headers: auth })
    assert.equal(empty.status, 400)
    const missing = await fetch(`${base}/mode`, { headers: auth })
    assert.equal(missing.status, 400)

    const set = await fetch(`${base}/mode`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ session: 's1', mode: 'watch', source: 'header' }),
    })
    assert.equal(set.status, 200)
    const setBody = await set.json()
    assert.equal(setBody.mode.mode, 'watch')

    const read = await fetch(`${base}/mode?session=s1`, { headers: auth })
    assert.equal(read.status, 200)
    assert.equal((await read.json()).mode.mode, 'watch')

    const bad = await fetch(`${base}/mode`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ session: 's1', mode: 'sideways' }),
    })
    assert.equal(bad.status, 400)
    assert.match((await bad.json()).error, /mode must be one of route, watch/)

    const pending = await fetch(`${base}/pending?session=s1&wait=0`, { headers: auth })
    assert.equal(pending.status, 200)
    const pendingBody = await pending.json()
    assert.equal(pendingBody.modes.s1.mode, 'watch', 'the panel learns the mode without a command')

    // `states` carries the mode too, but only for sessions the panel has
    // reported a phase for — a switched conversation that never ran a command
    // has no phase yet, which is exactly why `modes` travels separately.
    await fetch(`${base}/phase`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ session: 's1', phase: 'idle', reason: 'test' }),
    })
    const after = await fetch(`${base}/pending?session=s1&wait=0`, { headers: auth })
    assert.equal((await after.json()).states.s1.mode, 'watch')
  } finally {
    await bridge.close()
  }
})

test('the background rule stands down in watch mode', () => {
  const mapSites = ['map.baidu.com']
  const guard = createTriggerGuard(
    { trigger: { mode: 'hard', sites: mapSites } },
    { activation: () => 'auto', hasClient: () => true, modeOf: () => 'watch' },
  )
  const exec = { name: 'web_fetch', arguments: { url: 'https://map.baidu.com/@1,2,3z' }, agent: { id: 's1' } }
  assert.equal(guard(exec), undefined, 'collaboration mode must be able to try a fetch before the panel')

  const routeGuard = createTriggerGuard(
    { trigger: { mode: 'hard', sites: mapSites } },
    { activation: () => 'auto', hasClient: () => true, modeOf: () => 'route' },
  )
  assert.match(String(routeGuard(exec)), /browser-only list/)
})

test('the gate asks for sticky visibility, and only for browser tools', async () => {
  const seen = []
  const bridge = {
    modeOf: () => ({ mode: 'watch', since: 1, source: 'command' }),
    request: async (sessionId, type, params, timeoutMs, options) => {
      seen.push({ type, options })
      return { ok: true }
    },
    takeDigest: () => '',
    hasClient: () => true,
    pageOf: () => null,
  }
  const gate = createGate(bridge, { activation: 'always', fitWidth: true })
  assert.equal(typeof gate.send, 'undefined', 'the gate exposes `request`, not the internal send')
  await gate.request('s1', 'snapshot', {}, 5_000)
  assert.equal(seen.length, 1)
  // `always` is what the user configured; watch mode demotes it so a fifty-step
  // task does not yank the sidebar fifty times.
  assert.equal(seen[0].options.show, 'once')
  assert.equal(seen[0].options.fit, 'width')

  // Background mode leaves the configured value alone.
  const routeSeen = []
  const routeBridge = {
    ...bridge,
    modeOf: () => ({ mode: 'route', since: 1, source: '' }),
    request: async (sessionId, type, params, timeoutMs, options) => {
      routeSeen.push({ type, options })
      return { ok: true }
    },
  }
  const routeGate = createGate(routeBridge, { activation: 'always', fitWidth: true })
  await routeGate.request('s1', 'snapshot', {}, 5_000)
  assert.equal(routeSeen[0].options.show, 'always')

  // A bridge with no mode plumbing (an older host, or a bare test double) must
  // keep working: `route` is the honest fallback.
  const bare = createGate(
    { request: async () => ({ ok: true }), takeDigest: () => '', hasClient: () => true, pageOf: () => null },
    { activation: 'always' },
  )
  await assert.doesNotReject(bare.request('s1', 'snapshot', {}, 5_000))
})

test('the plugin wires the mode paragraph, the command and the guard together', () => {
  const sections = []
  const injected = []
  const registered = []
  const ctx = {
    logger: { debug() {} },
    get: () => undefined,
    effect(callback) {
      callback()
    },
    inject(deps, callback) {
      injected.push(deps)
      if (deps.includes('commands')) callback({ commands: { register: () => () => {} } })
    },
    tools: {
      definitions: () => TOOL_NAMES.map((name) => ({ name })),
      register(tool) {
        registered.push(tool.name)
        return () => {}
      },
      guard() {
        return () => {}
      },
    },
    systemPrompt: {
      section(spec) {
        sections.push(spec)
        return () => {}
      },
    },
  }
  const bridge = class {
    async start() {
      return 8792
    }
    note() {}
    setDiagnostics() {}
    modeOf() {
      return { mode: 'route', since: 0, source: '' }
    }
    setMode() {
      return { mode: 'watch', since: 1, source: 'command' }
    }
    hasClient() {
      return true
    }
    takeDigest() {
      return ''
    }
    async close() {}
    async request() {
      throw new Error('a test must not send commands')
    }
  }
  const sites = class {
    async dispose() {}
  }
  applyAgentBrowser(
    ctx,
    { trigger: { mode: 'hard' }, routing: 'off' },
    { Bridge: bridge, StaticSites: sites, createTools: () => TOOL_NAMES.map((name) => ({ name })), logger: () => {} },
  )
  const names = sections.map((section) => section.name)
  assert.ok(names.includes(BROWSE_SECTION), 'the mode paragraph is registered')
  assert.ok(names.includes(ROUTING_SECTION), 'the backend paragraph survives')
  assert.ok(names.includes(TRIGGER_SECTION), 'the background rule is still there')
  const browse = sections.find((section) => section.name === BROWSE_SECTION)
  assert.equal(browse.text({ agent: { id: 's1' } }), '', 'a fresh conversation is in route mode')
  assert.ok(injected.some((deps) => deps.includes('commands')), '/browse is registered through inject')
  assert.deepEqual(registered, TOOL_NAMES, 'the switch must not change the tool list')
})

test('/health shows the trigger rule switching off when a session enters watch mode', () => {
  // TICKET-069 acceptance: "the rule can be observed turning off and on from
  // outside the model". `/health` is the only place that answers it, and the
  // answer has to be per session: two conversations in one process can disagree.
  const sections = []
  const diagnostics = []
  const mode = new Map()
  const ctx = {
    logger: { debug() {} },
    get: () => undefined,
    effect(callback) {
      callback()
    },
    inject(deps, callback) {
      if (deps.includes('commands')) callback({ commands: { register: () => () => {} } })
    },
    tools: {
      definitions: () => TOOL_NAMES.map((name) => ({ name })),
      register() {
        return () => {}
      },
      guard() {
        return () => {}
      },
    },
    systemPrompt: {
      section(spec) {
        sections.push(spec)
        return () => {}
      },
    },
  }
  const bridge = class {
    async start() {
      return 8792
    }
    note() {}
    setDiagnostics(fields) {
      diagnostics.push(fields)
    }
    modeOf(sessionId) {
      return { mode: mode.get(sessionId) ?? 'route', since: 0, source: '' }
    }
    setMode(sessionId, next) {
      mode.set(sessionId, next)
      return { mode: next, since: 1, source: 'command' }
    }
    hasClient() {
      return true
    }
    takeDigest() {
      return ''
    }
    async close() {}
    async request() {
      throw new Error('a test must not send commands')
    }
  }
  const sites = class {
    async dispose() {}
  }
  applyAgentBrowser(
    ctx,
    { trigger: { mode: 'hard' }, routing: 'off' },
    { Bridge: bridge, StaticSites: sites, createTools: () => TOOL_NAMES.map((name) => ({ name })), logger: () => {} },
  )
  const trigger = sections.find((section) => section.name === TRIGGER_SECTION)
  assert.ok(trigger, 'the trigger paragraph must be registered')

  const lastTrigger = () => diagnostics.map((fields) => fields.trigger).filter(Boolean).at(-1)

  // Background mode: the rule is in the prompt and `/health` says so.
  assert.match(trigger.text({ agent: { id: 's1' } }), /browser_open/)
  assert.deepEqual(lastTrigger(), {
    mode: 'hard',
    sites: 17,
    source: 'builtin',
    injected: true,
    order: TRIGGER_ORDER,
  })

  // The same session in watch mode: the collaboration paragraph replaces it, and
  // the diagnostics must not keep claiming a rule that is no longer in the prompt.
  mode.set('s1', 'watch')
  assert.equal(trigger.text({ agent: { id: 's1' } }), '')
  assert.equal(lastTrigger().injected, false)
  assert.equal(lastTrigger().mode, 'hard', 'the configured mode did not change, only its effect')

  // A different session in the same process still gets the rule.
  assert.match(trigger.text({ agent: { id: 's2' } }), /browser_open/)
  assert.equal(lastTrigger().injected, true)
})

test('guards.js reports trusted human input and stands down for agent input', () => {
  const source = readFileSync(new URL('../inject/guards.js', import.meta.url), 'utf8')
  assert.match(source, /var REV = 6/, 'the injection revision must be bumped with the listener set')
  assert.match(source, /__dshAgentInputUntil/, 'agent input needs its own time window')
  assert.match(source, /__dshPick/, 'a pick gesture must not read as a takeover')
  assert.match(source, /isTrusted !== true/, 'only trusted input counts as human')
  const events = ['pointerdown', 'keydown', 'paste', 'dragstart']
  for (const type of events) {
    assert.ok(source.includes(`installHumanInput('${type}'`), `${type} must be watched`)
  }
  assert.ok(source.includes('HUMAN_INPUT_EVENT'), 'the page reports through console.warn')
})
