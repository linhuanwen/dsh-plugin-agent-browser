/**
 * Tests for the panel's resume plan (TICKET-076, M4).
 *
 * `GET /resume` answers with the tabs the host remembered. The panel only acts
 * on http(s) addresses and opens exactly one of them now; the rest are listed
 * lazily. This plan is pure, so it is extracted verbatim from `plugin/client.js`
 * between the `resume-plan` markers, the same way `tab-store.test.mjs` is.
 *
 * Run with: node --test plugin/test/resume.test.mjs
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

const { planResume } = new Function(`${region('resume-plan')}\nreturn { planResume }`)()

test('the remembered active tab is chosen even when it is listed last', () => {
  const plan = planResume([
    { id: 't1', url: 'https://example.com/a', title: 'A', active: false },
    { id: 't2', url: 'https://example.com/b', title: 'B', active: true },
  ])
  assert.equal(plan.active?.id, 't2')
  assert.deepEqual(plan.others.map((tab) => tab.id), ['t1'])
})

test('addresses a guest must not load are dropped instead of failing the plan', () => {
  const plan = planResume([
    { id: 't1', url: 'javascript:alert(1)', active: true },
    { id: 't2', url: '', active: false },
    { id: 't3', url: 'not a url' },
    { id: 't4', url: 'https://example.com/ok', title: 'OK' },
    { id: 't5', url: null },
    null,
    'https://example.com/string',
  ])
  assert.equal(plan.active?.id, 't4')
  assert.deepEqual(plan.others, [])
  assert.equal(plan.active?.url, 'https://example.com/ok')
})

test('nothing usable is a plan to open a blank tab, not a crash', () => {
  assert.deepEqual(planResume([]), { active: null, others: [] })
  assert.deepEqual(planResume(undefined), { active: null, others: [] })
  assert.deepEqual(planResume([{ url: 'file:///etc/passwd' }]), { active: null, others: [] })
})
