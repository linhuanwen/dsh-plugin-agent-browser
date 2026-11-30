/**
 * The usage meter (TICKET-072).
 *
 * What is worth pinning here is not "the numbers go up" but the three claims the
 * settings page makes to a user:
 *
 * - the fixed cost is measured from the definitions we actually register, not
 *   from a constant that can drift away from `tools.js`;
 * - a tool result is attributed to the tool that produced it, and only to a
 *   matching family — an unrelated tool must not be charged to the browser;
 * - step usage lands in the slot the tools justify (`browser`, `web`, or both),
 *   and a step with no counted tool is not charged at all.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  CHARS_PER_TOKEN,
  createUsageMeter,
  estimateTokens,
  resultChars,
  schemaChars,
  toolFamily,
} from '../usage.js'

test('toolFamily separates the two families and ignores everything else', () => {
  assert.equal(toolFamily('browser_open'), 'browser')
  assert.equal(toolFamily('browser_screenshot'), 'browser')
  assert.equal(toolFamily('web_fetch'), 'web')
  assert.equal(toolFamily('web_search'), 'web')
  assert.equal(toolFamily('web_something_new'), 'web')
  assert.equal(toolFamily('read_file'), null)
  assert.equal(toolFamily(''), null)
  assert.equal(toolFamily(undefined), null)
})

test('schemaChars serializes the same three keys the provider is sent', () => {
  const tool = { name: 'browser_open', description: 'Open a page.', parameters: { url: { type: 'string' } } }
  const expected = JSON.stringify({ name: tool.name, description: tool.description, parameters: tool.parameters }).length
  assert.equal(schemaChars(tool), expected)
  // Absent pieces serialize as empty rather than throwing: a definition under
  // construction must not be able to break the meter.
  assert.equal(schemaChars({ name: 'x' }), JSON.stringify({ name: 'x', description: '', parameters: {} }).length)
  assert.equal(schemaChars(undefined), JSON.stringify({ name: '', description: '', parameters: {} }).length)
})

test('resultChars reads flat text and the nested tool-result wrapper alike', () => {
  assert.equal(resultChars({ message: { content: [{ type: 'text', text: 'abc' }] } }), 3)
  // `browser_*` results arrive as a wrapper whose inner content holds the text.
  assert.equal(resultChars({ message: { content: [{ type: 'tool-result', content: [{ type: 'text', text: '12345' }] }] } }), 5)
  assert.equal(resultChars({ message: { content: [{ type: 'text', text: 'ab' }, { type: 'text', text: 'cd' }] } }), 4)
  assert.equal(resultChars({}), 0)
  assert.equal(resultChars(undefined), 0)
  assert.equal(resultChars({ message: { content: [null, 5, { type: 'text' }] } }), 0)
})

test('estimateTokens rounds and refuses nonsense', () => {
  assert.equal(estimateTokens(0), 0)
  assert.equal(estimateTokens(undefined), 0)
  assert.equal(estimateTokens(-5), 0)
  assert.equal(estimateTokens(CHARS_PER_TOKEN * 10), 10)
  assert.equal(estimateTokens(1), 0)
})

/** One step's worth of events, in the order the host appends them. */
function step(meter, sessionId, { turn = 1, step = 1, tools = [], usage = undefined, chars = 0 } = {}) {
  meter.observe(sessionId, { type: 'step/start', data: { turn, step } })
  if (usage !== undefined) meter.observe(sessionId, { type: 'assistant/message', data: { turn, step, usage } })
  for (const [index, name] of tools.entries()) {
    const callId = `call-${turn}-${step}-${index}`
    meter.observe(sessionId, { type: 'tool/call', data: { turn, step, callId, name, arguments: '{}' } })
    meter.observe(sessionId, {
      type: 'tool/result',
      data: { turn, step, message: { role: 'tool', toolCallId: callId, content: [{ type: 'text', text: 'x'.repeat(chars) }] } },
    })
  }
  meter.observe(sessionId, { type: 'step/end', data: { turn, step } })
}

test('a browser step is charged to the browser slot, not to search', () => {
  const meter = createUsageMeter()
  step(meter, 's1', {
    tools: ['browser_open'],
    usage: { inputTokens: 100, cacheReadTokens: 1000, cacheWriteTokens: 7, outputTokens: 20 },
    chars: 12,
  })
  const snap = meter.snapshot()
  assert.equal(snap.sessions, 1)
  assert.equal(snap.total.steps, 1)
  assert.equal(snap.total.calls.browser, 1)
  assert.equal(snap.total.calls.web, 0)
  assert.equal(snap.total.chars.browser, 12)
  assert.equal(snap.rows[0].maxChars.browser, 12)
  assert.deepEqual(snap.total.usage.browser, { fresh: 100, cacheRead: 1000, cacheWrite: 7, output: 20, steps: 1 })
  assert.deepEqual(snap.total.usage.web, { fresh: 0, cacheRead: 0, cacheWrite: 0, output: 0, steps: 0 })
  assert.deepEqual(snap.total.usage.both, { fresh: 0, cacheRead: 0, cacheWrite: 0, output: 0, steps: 0 })
})

test('a step that used both families lands in `both`, so nothing is double counted', () => {
  const meter = createUsageMeter()
  step(meter, 's1', {
    tools: ['browser_open', 'web_fetch'],
    usage: { inputTokens: 50, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 5 },
    chars: 4,
  })
  const snap = meter.snapshot()
  assert.equal(snap.total.calls.browser, 1)
  assert.equal(snap.total.calls.web, 1)
  assert.equal(snap.total.chars.browser, 4)
  assert.equal(snap.total.chars.web, 4)
  assert.deepEqual(snap.total.usage.both, { fresh: 50, cacheRead: 0, cacheWrite: 0, output: 5, steps: 1 })
  assert.equal(snap.total.usage.browser.steps, 0)
  assert.equal(snap.total.usage.web.steps, 0)
})

test('a step that called no counted tool is counted as a step but charged nothing', () => {
  const meter = createUsageMeter()
  step(meter, 's1', { tools: ['read_file'], usage: { inputTokens: 999, outputTokens: 999 } })
  const snap = meter.snapshot()
  assert.equal(snap.total.steps, 1)
  assert.equal(snap.total.calls.browser, 0)
  assert.equal(snap.total.calls.web, 0)
  for (const slot of ['browser', 'web', 'both']) {
    assert.equal(snap.total.usage[slot].fresh, 0)
    assert.equal(snap.total.usage[slot].steps, 0)
  }
})

test('a result with no matching call id is not attributed', () => {
  const meter = createUsageMeter()
  meter.observe('s1', {
    type: 'tool/result',
    data: { message: { role: 'tool', toolCallId: 'never-called', content: [{ type: 'text', text: 'abc' }] } },
  })
  assert.equal(meter.snapshot().total.calls.browser, 0)
  assert.equal(meter.snapshot().total.calls.web, 0)
})

test('the older source.callId shape still joins', () => {
  const meter = createUsageMeter()
  meter.observe('s1', { type: 'tool/call', data: { turn: 1, step: 1, callId: 'c1', name: 'web_search', arguments: '{}' } })
  meter.observe('s1', {
    type: 'tool/result',
    data: { turn: 1, step: 1, message: { role: 'tool', source: { callId: 'c1' }, content: [{ type: 'text', text: 'abcd' }] } },
  })
  assert.equal(meter.snapshot().total.calls.web, 1)
  assert.equal(meter.snapshot().total.chars.web, 4)
})

test('the fixed cost is measured from the tools handed in, per request', () => {
  const meter = createUsageMeter()
  meter.setTools([
    { name: 'browser_open', description: 'aa', parameters: {} },
    { name: 'browser_click', description: 'bb', parameters: {} },
    { name: 'read_file', description: 'not ours', parameters: {} },
  ])
  // Two steps = two requests, so the schema cost is paid twice.
  step(meter, 's1', { turn: 1, step: 1 })
  step(meter, 's1', { turn: 1, step: 2 })
  const snap = meter.snapshot()
  assert.equal(snap.schema.tools, 2, 'only this plugin\'s tools are measured')
  assert.equal(snap.schema.byTool.length, 2)
  assert.equal(snap.schema.requests, 2)
  assert.equal(snap.schema.charsSent, snap.schema.chars * 2)
  assert.ok(snap.schema.chars > 0)
})

test('sessions are kept apart and totals sum them', () => {
  const meter = createUsageMeter()
  step(meter, 's1', { tools: ['browser_open'], usage: { inputTokens: 10, outputTokens: 1 }, chars: 3 })
  step(meter, 's2', { tools: ['web_fetch'], usage: { inputTokens: 20, outputTokens: 2 }, chars: 5 })
  const snap = meter.snapshot()
  assert.equal(snap.sessions, 2)
  assert.equal(snap.total.calls.browser, 1)
  assert.equal(snap.total.calls.web, 1)
  assert.equal(snap.total.chars.browser, 3)
  assert.equal(snap.total.chars.web, 5)
  assert.equal(snap.total.usage.browser.fresh, 10)
  assert.equal(snap.total.usage.web.fresh, 20)
})

test('the table is capped and the overflow is reported', () => {
  const meter = createUsageMeter({ limit: 2 })
  step(meter, 'a', { tools: ['browser_open'] })
  step(meter, 'b', { tools: ['browser_open'] })
  step(meter, 'c', { tools: ['browser_open'] })
  const snap = meter.snapshot()
  assert.equal(snap.sessions, 2)
  assert.equal(snap.dropped, 1)
  assert.equal(meter.size, 2)
  assert.ok(snap.rows.every((row) => row.id !== 'a'), 'the oldest row is the one dropped')
})

test('junk input is ignored instead of throwing', () => {
  const meter = createUsageMeter()
  assert.doesNotThrow(() => meter.observe('', { type: 'step/end', data: {} }))
  assert.doesNotThrow(() => meter.observe('s1', null))
  assert.doesNotThrow(() => meter.observe('s1', { type: 'turn/start', data: {} }))
  assert.doesNotThrow(() => meter.observe('s1', { type: 'tool/call', data: {} }))
  assert.doesNotThrow(() => meter.observe('s1', { type: 'tool/result', data: {} }))
  assert.equal(meter.snapshot().total.calls.browser, 0)
})

test('the snapshot carries the labels the page depends on', () => {
  const meter = createUsageMeter()
  step(meter, 's1', { tools: ['browser_open'], usage: { inputTokens: 1, outputTokens: 1 } })
  const snap = meter.snapshot()
  assert.equal(snap.since, 'host-start', 'the page must be able to say "since this host started"')
  assert.equal(typeof snap.events, 'number')
  assert.equal(typeof snap.dropped, 'number')
  assert.equal(snap.rows[0].id, 's1')
  for (const field of ['steps', 'calls', 'chars', 'maxChars', 'usage', 'at']) {
    assert.ok(field in snap.rows[0], `row is missing ${field}`)
  }
})
