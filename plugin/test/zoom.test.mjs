import assert from 'node:assert/strict'
import test from 'node:test'
import { browserZoomTool } from '../tools.js'

// TICKET-068: the zoom command used to update the panel's idea of the zoom
// before the guest applied it, so clicks right after a zoom were scaled by the
// wrong factor. The arithmetic fix lives in plugin/client.js (out of reach for
// node tests); these cover the user-visible contract that makes a mismatch
// honest: the receipt carries the factor the guest actually uses, and the
// rendered text calls out a drift instead of quietly pretending.

const exec = { agent: { id: 's1' } }

function zoomTool(answer) {
  const calls = []
  const bridge = {
    hasClient: () => true,
    request(sessionId, type, params) {
      calls.push({ sessionId, type, params })
      return Promise.resolve(answer)
    },
  }
  return { tool: browserZoomTool(bridge), calls }
}

test('browser_zoom returns the requested factor and the actual one', async () => {
  const { tool, calls } = zoomTool({
    ok: true,
    zoom: 0.87,
    actual: 0.87,
    mode: 'native',
    width: 661,
    height: 953,
  })
  const value = await tool.execute({ factor: 0.87 }, exec)
  assert.equal(value.zoom, 0.87)
  assert.equal(value.actual, 0.87)
  assert.equal(value.mode, 'native')
  assert.equal(value.width, 661)
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].params, { factor: 0.87, delta: undefined, reset: undefined })
})

test('a drifted zoom keeps both numbers and says which one clicks use', () => {
  const { tool } = zoomTool({
    ok: true,
    zoom: 1,
    actual: 0.87,
    mode: 'native',
    width: 661,
    height: 953,
  })
  const text = tool.output.render({}, { zoom: 1, actual: 0.87, mode: 'native', width: 661, height: 953 })
  assert.match(text[0].text, /really at 87%/)
  assert.match(text[0].text, /clicks use that factor/)
  assert.match(text[0].text, /661 × 953/)
})

test('a host that cannot read the real factor renders exactly like before', async () => {
  const { tool } = zoomTool({ ok: true, zoom: 0.5, mode: 'transform', width: 1200, height: 800 })
  const value = await tool.execute({ reset: true }, exec)
  assert.equal(value.zoom, 0.5)
  assert.equal(value.actual, undefined)
  const text = tool.output.render({}, value)
  assert.doesNotMatch(text[0].text, /really at/)
  assert.match(text[0].text, /Zoom set to 50%\./)
})

test('zoom rejects nothing to do and out-of-range factors before touching the bridge', async () => {
  const { tool, calls } = zoomTool({ ok: true, zoom: 1 })
  await assert.rejects(tool.execute({}, exec), /pass factor, delta or reset/)
  await assert.rejects(tool.execute({ factor: 0.1 }, exec), /between 0.25 and 3/)
  await assert.rejects(tool.execute({ delta: 2 }, exec), /within ±1/)
  assert.equal(calls.length, 0)
})
