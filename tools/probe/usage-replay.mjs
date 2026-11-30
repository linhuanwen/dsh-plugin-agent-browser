// Replay a session log through the real usage meter (TICKET-072).
//
// Why this exists: the settings page's figures come from a meter that folds live
// `session/event` deliveries, and the only way to check the arithmetic against
// reality is to feed it a log that already happened. This reads a session's
// `*.jsonl.zstd` (multi-frame zstd: every frame must be decompressed on its
// own), replays every event through `createUsageMeter`, and also cross-checks
// the "fixed cost" figure against the tool schemas that were literally sent on
// the wire in `request/header` — so a drifted `schemaChars` would show up here.
//
// Usage:
//   node tools/probe/usage-replay.mjs <session.v4.jsonl.zstd>
//
// The file lives at:
//   %USERPROFILE%\.dsh\sessions\<workspace-slug>\<session-uuid>\session.v4.jsonl.zstd
import { readFileSync } from 'node:fs'
import { zstdDecompressSync } from 'node:zlib'

import { createUsageMeter, schemaChars, toolFamily } from '../../plugin/usage.js'

const MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])

/** Decompress a multi-frame zstd log into its JSONL text. */
function readFrames(file) {
  const buffer = readFileSync(file)
  const offsets = []
  let at = buffer.indexOf(MAGIC, 0)
  while (at >= 0) {
    offsets.push(at)
    at = buffer.indexOf(MAGIC, at + 4)
  }
  const parts = []
  let failed = 0
  for (let index = 0; index < offsets.length; index += 1) {
    const start = offsets[index]
    const end = index + 1 < offsets.length ? offsets[index + 1] : buffer.length
    try {
      parts.push(zstdDecompressSync(buffer.subarray(start, end)).toString('utf8'))
    } catch {
      // A truncated tail frame is normal for a live session; skip it.
      failed += 1
    }
  }
  return { text: parts.join(''), frames: offsets.length, failed }
}

const file = process.argv[2]
if (typeof file !== 'string' || file === '') {
  console.error('usage: node tools/probe/usage-replay.mjs <session.v4.jsonl.zstd>')
  process.exit(2)
}

const { text, frames, failed } = readFrames(file)
const events = []
let bad = 0
for (const line of text.split('\n')) {
  if (line.trim() === '') continue
  try {
    events.push(JSON.parse(line))
  } catch {
    bad += 1
  }
}

// The wire payload of the newest request header is the ground truth for what
// every request actually carried, so the fixed cost is checked against it
// rather than against the registry.
const header = [...events].reverse().find((event) => event.type === 'request/header')
const wireTools = header?.data?.header?.tools ?? []
const sum = (list) => list.reduce((total, tool) => total + schemaChars(tool), 0)
const browserTools = wireTools.filter((tool) => toolFamily(tool.name) === 'browser')
const webTools = wireTools.filter((tool) => toolFamily(tool.name) === 'web')
const wireChars = sum(wireTools)
const browserChars = sum(browserTools)

const meter = createUsageMeter()
meter.setTools(wireTools)
for (const event of events) meter.observe(header?.data?.header?.id ?? 'replay', event)
const snap = meter.snapshot()

const share = wireChars === 0 ? 0 : (100 * browserChars) / wireChars

console.log(`log              ${file}`)
console.log(`frames           ${frames} (skipped ${failed}), events ${events.length}, unparsable ${bad}`)
console.log('--- fixed cost, measured from the wire ---')
console.log(`all tools        ${wireTools.length} tools, ${wireChars} chars`)
console.log(`browser_*        ${browserTools.length} tools, ${browserChars} chars = ${share.toFixed(1)}% of all tool text`)
console.log(`web_*            ${webTools.length} tools, ${sum(webTools)} chars`)
console.log(`meter agrees     ${snap.schema.chars === browserChars + sum(webTools) ? 'yes' : 'NO — schemaChars drifted'}`)
console.log('--- folded events ---')
console.log(`steps            ${snap.total.steps} (schemas sent ~${snap.schema.charsSent} chars)`)
console.log(`calls            browser ${snap.total.calls.browser}, web ${snap.total.calls.web}`)
console.log(`result text      browser ${snap.total.chars.browser} chars, web ${snap.total.chars.web} chars`)
for (const slot of ['browser', 'web', 'both']) {
  const value = snap.total.usage[slot]
  console.log(`${slot.padEnd(8)}         steps ${value.steps}, fresh ${value.fresh}, cacheRead ${value.cacheRead}, output ${value.output}`)
}
console.log('--- top tools by definition size ---')
for (const tool of [...snap.schema.byTool].sort((a, b) => b.chars - a.chars).slice(0, 5)) {
  console.log(`${tool.name.padEnd(18)} ${tool.chars} chars`)
}
