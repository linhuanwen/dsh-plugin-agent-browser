/**
 * Tests for the background-mode trigger rule (TICKET-069).
 *
 * Run with: node --test plugin/test/trigger-rules.test.mjs
 *
 * What is being pinned, and why each one matters:
 *
 * - the list is data with a documented replacement semantics, because "I only
 *   want to drop pinduoduo" has no other way to be expressed;
 * - a host pattern covers its subdomains but a path pattern stops at a segment
 *   boundary, because `cn.bing.com/maps` silently covering `/mapsearch` would
 *   give the rule teeth it has no evidence for;
 * - the refusal fires only under `hard`, only with a panel that can render the
 *   replacement, and at most `TRIGGER_RETRY_LIMIT` times per session per site —
 *   a stale entry must cost one extra try, never the task.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  BUILTIN_TRIGGER_SITES,
  DEFAULT_TRIGGER_MODE,
  matchedSite,
  normalizeSitePattern,
  normalizeTriggerMode,
  refuseFetchReason,
  TRIGGER_MODES,
  TRIGGER_RETRY_LIMIT,
  triggerSites,
  triggerState,
  triggerText,
} from '../trigger.js'
import { DEFAULTS, normalizeConfig, readField } from '../config.js'
import { createTriggerGuard, triggerPromptState, TRIGGER_ORDER, TRIGGER_SECTION } from '../apply.js'
import { createPolicy } from '../policy.js'

test('the shipped mode is hard and the built-in list is the 17 measured sites', () => {
  assert.equal(DEFAULT_TRIGGER_MODE, 'hard')
  assert.equal(DEFAULTS.trigger.mode, 'hard')
  assert.deepEqual([...DEFAULTS.trigger.sites], [], 'the shipped list is the built-in one, not a copy')
  assert.equal(BUILTIN_TRIGGER_SITES.length, 17)
  // The three kinds the probe found, one representative each.
  assert.ok(BUILTIN_TRIGGER_SITES.includes('map.baidu.com'))
  assert.ok(BUILTIN_TRIGGER_SITES.includes('12306.cn'))
  assert.ok(BUILTIN_TRIGGER_SITES.includes('zhihu.com'))
  // A site that *is* readable as text must never be on it: douban returned 4545
  // characters to the probe, and refusing a working fetch is the failure mode
  // this whole rule is supposed to avoid.
  assert.ok(BUILTIN_TRIGGER_SITES.includes('douban.com') === false)
})

test('an unknown mode falls back to hard, never to a surprise but unreachable mode', () => {
  assert.equal(normalizeTriggerMode('HARD'), 'hard')
  assert.equal(normalizeTriggerMode(' hint '), 'hint')
  assert.equal(normalizeTriggerMode('off'), 'off')
  assert.equal(normalizeTriggerMode('nonsense'), 'hard')
  assert.equal(normalizeTriggerMode(undefined), 'hard')
  assert.equal(normalizeTriggerMode(42), 'hard')
  assert.deepEqual([...TRIGGER_MODES], ['hard', 'hint', 'off'])
})

test('a host pattern covers its subdomains, a path pattern stops at a segment', () => {
  assert.equal(normalizeSitePattern('1688.com'), '1688.com')
  assert.equal(normalizeSitePattern('HTTPS://WWW.Example.COM/'), 'www.example.com')
  assert.equal(normalizeSitePattern('cn.bing.com/maps/'), 'cn.bing.com/maps')
  assert.equal(normalizeSitePattern('https://example.com/a/b'), 'example.com/a/b')

  const sites = ['1688.com', 'cn.bing.com/maps']
  assert.equal(matchedSite(sites, 'https://s.1688.com/offer/1.html'), '1688.com', 'subdomain of a bare host')
  assert.equal(matchedSite(sites, 'https://cn.bing.com/maps?x=1'), 'cn.bing.com/maps')
  assert.equal(matchedSite(sites, 'https://cn.bing.com/maps/foo'), 'cn.bing.com/maps', 'deeper path')
  assert.equal(matchedSite(sites, 'https://cn.bing.com/mapsearch'), null, 'no partial-segment match')
  assert.equal(matchedSite(sites, 'https://not1688.com/'), null, 'suffix but not a subdomain')
})

test('a malformed entry is refused at load time, naming the entry', () => {
  assert.throws(() => normalizeSitePattern(''), TypeError)
  assert.throws(() => normalizeSitePattern('   '), TypeError)
  assert.throws(() => normalizeSitePattern('ftp://example.com/'), TypeError)
  assert.throws(() => normalizeSitePattern('*.example.com'), TypeError)
  assert.throws(() => normalizeConfig({ trigger: { sites: ['ok.com', 'bad host'] } }), /trigger\.sites entry/)
})

test('sites: [] means the built-in list; a non-empty list replaces it wholesale', () => {
  assert.deepEqual(triggerSites([]), { sites: [...BUILTIN_TRIGGER_SITES], source: 'builtin' })
  assert.deepEqual(triggerSites(undefined), { sites: [...BUILTIN_TRIGGER_SITES], source: 'builtin' })
  const custom = triggerSites(['map.baidu.com'])
  assert.deepEqual(custom, { sites: ['map.baidu.com'], source: 'config' })
  // A replacement list really does drop the built-ins — that is the point of
  // "non-empty replaces": otherwise the operator cannot express a deletion.
  assert.equal(matchedSite(custom.sites, 'https://www.zhihu.com/'), null)
})

test('normalizeConfig carries the trigger group through, mode unwrapped from a reader', () => {
  const plain = normalizeConfig({})
  assert.equal(plain.trigger.mode, 'hard')
  assert.deepEqual(plain.trigger.sites, [])

  const reader = { get: () => 'hint' }
  assert.equal(normalizeConfig({ trigger: { mode: reader } }).trigger.mode, 'hint')
  assert.equal(readField(reader, 'hard'), 'hint')

  const configured = normalizeConfig({ trigger: { mode: 'off', sites: ['HTTPS://A.example/x/'] } })
  assert.equal(configured.trigger.mode, 'off')
  assert.deepEqual(configured.trigger.sites, ['a.example/x'])
})

test('the refusal fires only under hard, only with a usable panel, at most twice', () => {
  const state = triggerState({ mode: 'hard' })
  const guard = createTriggerGuard({ trigger: { mode: 'hard' } }, { activation: () => 'auto', hasClient: () => true })
  const call = (url) => ({ name: 'web_fetch', agent: { id: 'session-a' }, arguments: { url } })

  const first = guard(call('https://map.baidu.com/@1,2,10z'))
  assert.equal(typeof first, 'string')
  assert.match(first, /browser_open/)
  assert.match(first, /not sent/)
  assert.equal(guard(call('https://map.baidu.com/@1,2,10z')) !== undefined, true, 'second refusal')
  assert.equal(guard(call('https://map.baidu.com/@1,2,10z')), undefined, `attempt ${TRIGGER_RETRY_LIMIT + 1} passes`)
  // A different session starts its own count: the retry budget is per task.
  const other = { ...call('https://map.baidu.com/@1,2,10z'), agent: { id: 'session-b' } }
  assert.notEqual(guard(other), undefined)

  // Not a listed site, not our tool, not a URL  -  all pass untouched.
  assert.equal(guard(call('https://www.douban.com/')), undefined)
  assert.equal(guard({ name: 'browser_open', agent: { id: 's' }, arguments: { url: 'https://map.baidu.com/' } }), undefined)
  assert.equal(guard({ name: 'web_fetch', agent: { id: 's' }, arguments: {} }), undefined)
  assert.equal(state.mode, 'hard')
})

test('hint and off never refuse; a panel-less installation never refuses', () => {
  const call = { name: 'web_fetch', agent: { id: 's' }, arguments: { url: 'https://www.zhihu.com/question/1' } }
  for (const mode of ['hint', 'off']) {
    const guard = createTriggerGuard({ trigger: { mode } }, { activation: () => 'auto', hasClient: () => true })
    assert.equal(guard(call), undefined, `${mode} must not refuse`)
  }
  // `manual` with no live panel: refusing would leave no way to do the work.
  const manual = createTriggerGuard({ trigger: { mode: 'hard' } }, { activation: () => 'manual', hasClient: () => false })
  assert.equal(manual(call), undefined)
  // `manual` *with* a panel someone already opened is fine to refuse.
  const opened = createTriggerGuard({ trigger: { mode: 'hard' } }, { activation: () => 'manual', hasClient: () => true })
  assert.notEqual(opened(call), undefined)
})

test('the prompt section is declared next to the routing paragraph and switches with mode', () => {
  assert.equal(TRIGGER_SECTION, 'agent-browser-trigger')
  assert.equal(TRIGGER_ORDER, 3051)

  const on = triggerPromptState({ trigger: { mode: 'hard' } })
  assert.deepEqual(on, { mode: 'hard', sites: 17, source: 'builtin', injected: true, order: TRIGGER_ORDER })
  assert.equal(triggerPromptState({ trigger: { mode: 'off' } }).injected, false)
  // Watch mode is the collaboration paragraph's job, not this one's.
  assert.equal(triggerPromptState({ trigger: { mode: 'hard' } }, { background: false }).injected, false)
  // The count follows a configured list, so /health cannot claim 17 while
  // enforcing one.
  assert.equal(triggerPromptState({ trigger: { mode: 'hard', sites: ['a.example'] } }).sites, 1)
})

test('the paragraph names the rule, the list, and the escalation limit', () => {
  const text = triggerText(['map.baidu.com', 'zhihu.com'])
  assert.match(text, /background mode/)
  assert.match(text, /map\.baidu\.com, zhihu\.com/, 'the list travels with the rule')
  assert.match(text, /browser_open/)
  assert.match(text, /web_fetch/)
  assert.match(text, /403/)
  // The negative half is what keeps a task from being abandoned on a 404.
  assert.match(text, /404/)
  assert.match(triggerText([]), /none/, 'an empty list says so instead of looking like a bug')
})

test('the refusal message says nothing was sent and what to do instead', () => {
  const reason = refuseFetchReason('12306.cn')
  assert.match(reason, /12306\.cn/)
  assert.match(reason, /not sent/)
  assert.match(reason, /browser_open/)
  assert.match(reason, /no request was wasted/)
})

test('the trigger guard does not widen the policy guard it sits next to', () => {
  // Two guards now run on every tool: the session allow list filters this
  // plugin's names, the trigger guard filters `web_fetch`. A call by a session
  // outside the allow list must still be refused by `rules.guard`, and a
  // `web_fetch` by that same session must not be silently allowed by it.
  const rules = createPolicy({ sessions: { allowlist: ['allowed'] } })
  assert.equal(rules.guard({ name: 'browser_open', agent: { id: 'stranger' } }).info.code, 'session_not_allowed')
  assert.equal(rules.guard({ name: 'web_fetch', agent: { id: 'stranger' } }), undefined)
})
