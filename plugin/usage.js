/**
 * What this plugin costs a conversation, measured from the session log itself.
 *
 * Three numbers, deliberately kept apart (TICKET-072):
 *
 * 1. **Fixed presence.** The tool schemas ride on every request whether or not
 *    the model calls anything. `browser_*` is 20 of this profile's 60 tools and
 *    about 45% of the tool payload, so it is the cost a user who "barely used
 *    the browser" still pays. Measured from the definitions we register, which
 *    are exactly `{ name, description, parameters }` — the wire shape.
 * 2. **Injected output.** Every `tool/result` body lands in the context and is
 *    re-read by every later step. We count the characters once; the caller
 *    decides how to explain the compounding.
 * 3. **Step usage, as a reference.** A step's provider-reported `usage` covers
 *    the whole prompt, not our contribution, so attributing it to a tool name
 *    overstates us. It is still the only figure the provider actually billed,
 *    so it is reported separately and labelled as a reference.
 *
 * Neither `web_search` nor `web_fetch` reports its own LLM spend: the host
 * records the request (`web/deepseek-search-llm-request`) but drops the
 * response usage. That number is therefore *not* counted, and the UI says so
 * rather than inventing it.
 *
 * Counting is live: `session/event` is the append firehose, so the meter sees
 * each event once, as it is committed. Events that entered through replay,
 * fork, or resume are constructor seeds and never fire, which is why the
 * readout is labelled "since this host started" — restarting DSH clears it.
 *
 * @module plugin/usage
 */

/** Approximate characters per token for mixed English/Chinese tool output. */
export const CHARS_PER_TOKEN = 3.6

/** Session rows kept in the table; the rest are folded into `dropped`. */
const DEFAULT_LIMIT = 40

/** Call ids remembered for name lookup while their results are still arriving. */
const CALL_MEMORY = 4000

/** Usage counters carried by one slot. */
const USAGE_FIELDS = ['fresh', 'cacheRead', 'cacheWrite', 'output', 'steps']

/**
 * Which family a tool name belongs to.
 * @param {string} name - tool name as recorded on `tool/call`.
 * @returns {'browser'|'web'|null} family, or null for a tool we do not count.
 */
export function toolFamily(name) {
  const value = String(name ?? '')
  if (value.startsWith('browser_')) return 'browser'
  if (value === 'web_fetch' || value === 'web_search' || value.startsWith('web_')) return 'web'
  return null
}

/**
 * Characters the wire schema of one tool costs.
 *
 * The wire `ToolSchema` is `{ name, description, parameters }`; serializing
 * exactly those keys reproduces what the provider is sent, which is why this is
 * a measurement and not a guess.
 * @param {{ name?: string, description?: string, parameters?: unknown }} tool - a registered definition.
 * @returns {number} serialized characters.
 */
export function schemaChars(tool) {
  try {
    return JSON.stringify({
      name: tool?.name ?? '',
      description: tool?.description ?? '',
      parameters: tool?.parameters ?? {},
    }).length
  } catch {
    return 0
  }
}

/**
 * Text characters a tool result injects into the context.
 *
 * Tool results are stored as one or more content blocks; a nested block (the
 * `tool-result` wrapper) is descended into as well, because `browser_*` results
 * arrive wrapped while `web_fetch` results arrive flat.
 * @param {{ message?: { content?: unknown[] } }} data - the `tool/result` payload.
 * @returns {number} characters of text.
 */
export function resultChars(data) {
  let total = 0
  const walk = (blocks) => {
    if (!Array.isArray(blocks)) return
    for (const block of blocks) {
      if (block === null || typeof block !== 'object') continue
      if (typeof block.text === 'string') total += block.text.length
      if (Array.isArray(block.content)) walk(block.content)
    }
  }
  walk(data?.message?.content)
  return total
}

/**
 * Characters-per-token estimate, kept in one place so the UI and the tests agree.
 * @param {number} chars - characters.
 * @returns {number} rounded token estimate.
 */
export function estimateTokens(chars) {
  const value = Number.isFinite(chars) && chars > 0 ? chars : 0
  return Math.round(value / CHARS_PER_TOKEN)
}

/** One counter slot: the usage a step is charged to. */
function emptySlot() {
  return { fresh: 0, cacheRead: 0, cacheWrite: 0, output: 0, steps: 0 }
}

/** One empty ledger row. */
function emptyRow(id) {
  return {
    id,
    steps: 0,
    calls: { browser: 0, web: 0 },
    chars: { browser: 0, web: 0 },
    maxChars: { browser: 0, web: 0 },
    usage: { browser: emptySlot(), web: emptySlot(), both: emptySlot() },
    at: 0,
  }
}

/** Read one positive usage number, tolerating absent fields. */
function counted(usage, key) {
  const value = usage?.[key]
  return Number.isFinite(value) && value > 0 ? value : 0
}

/**
 * The meter itself: subscribes to the session firehose and folds events in.
 *
 * Pure bookkeeping — it never touches the page, never talks to a model, and
 * never throws into the host (a broken counter must not break a tool call).
 * @param {{ limit?: number }} [options] - `limit` caps the session table.
 * @returns {{ setTools: Function, observe: Function, snapshot: Function, size: number }} the meter.
 */
export function createUsageMeter(options = {}) {
  const limit = Number.isInteger(options.limit) && options.limit > 0 ? options.limit : DEFAULT_LIMIT
  /** @type {Map<string, ReturnType<typeof emptyRow>>} */
  const rows = new Map()
  /** callId -> tool name, so a result can be attributed. */
  const names = new Map()
  /** `${turn}:${step}` -> { usage?, tools } while the step is open. */
  const pending = new Map()
  const schemas = { chars: 0, count: 0, tools: [] }
  let dropped = 0
  let events = 0

  /**
   * Record the registered tool definitions, so the fixed cost is measured from
   * what this build actually sends rather than from a hardcoded number.
   * @param {{ name: string }[]} tools - the definitions returned by `makeTools`.
   */
  const setTools = (tools) => {
    const ours = Array.isArray(tools) ? tools.filter((tool) => toolFamily(tool?.name) !== null) : []
    schemas.tools = ours.map((tool) => ({ name: tool.name, chars: schemaChars(tool) }))
    schemas.chars = schemas.tools.reduce((sum, entry) => sum + entry.chars, 0)
    schemas.count = schemas.tools.length
  }

  /** The row for one session, created or refreshed on use. */
  const row = (id) => {
    let existing = rows.get(id)
    if (existing === undefined) {
      if (rows.size >= limit) {
        // Oldest first: a session that has gone quiet is the safe one to drop.
        let oldest = null
        for (const [key, value] of rows) {
          if (oldest === null || value.at < rows.get(oldest).at) oldest = key
        }
        if (oldest !== null) {
          rows.delete(oldest)
          dropped += 1
        }
      }
      existing = emptyRow(id)
      rows.set(id, existing)
    }
    existing.at = Date.now()
    return existing
  }

  const stepKey = (data) => `${data?.turn}:${data?.step}`

  /**
   * Fold one session event in.
   * @param {string} sessionId - the session this event belongs to.
   * @param {{ type?: string, data?: object }} event - the committed event.
   */
  const observe = (sessionId, event) => {
    if (typeof sessionId !== 'string' || sessionId === '') return
    if (event === null || typeof event !== 'object') return
    events += 1
    const data = event.data ?? {}
    if (event.type === 'tool/call') {
      const name = String(data.name ?? '')
      const callId = data.callId
      if (typeof callId === 'string' && callId !== '') {
        names.set(callId, name)
        if (names.size > CALL_MEMORY) {
          // Map preserves insertion order, so the first key is the oldest.
          names.delete(names.keys().next().value)
        }
      }
      const open = pending.get(stepKey(data))
      if (open !== undefined) open.tools.push(name)
      return
    }
    if (event.type === 'assistant/message') {
      if (data.usage === undefined || data.usage === null) return
      const key = stepKey(data)
      let open = pending.get(key)
      if (open === undefined) {
        open = { tools: [] }
        pending.set(key, open)
      }
      open.usage = data.usage
      return
    }
    if (event.type === 'tool/result') {
      // `ToolResultMessage.toolCallId` is the join key; the older `source.callId`
      // is kept as a fallback so a log written before the field existed still counts.
      const callId = data.message?.toolCallId ?? data.message?.source?.callId
      const family = toolFamily(typeof callId === 'string' ? names.get(callId) : undefined)
      if (family === null) return
      const chars = resultChars(data)
      const target = row(sessionId)
      target.calls[family] += 1
      target.chars[family] += chars
      if (chars > target.maxChars[family]) target.maxChars[family] = chars
      return
    }
    if (event.type === 'step/end') {
      const key = stepKey(data)
      const open = pending.get(key)
      pending.delete(key)
      const target = row(sessionId)
      target.steps += 1
      if (open === undefined || open.usage === undefined) return
      const families = new Set(open.tools.map(toolFamily).filter((family) => family !== null))
      if (families.size === 0) return
      const slot = target.usage[families.size > 1 ? 'both' : [...families][0]]
      slot.fresh += counted(open.usage, 'inputTokens')
      slot.cacheRead += counted(open.usage, 'cacheReadTokens')
      slot.cacheWrite += counted(open.usage, 'cacheWriteTokens')
      slot.output += counted(open.usage, 'outputTokens')
      slot.steps += 1
    }
  }

  /**
   * Snapshot for the settings page and `GET /usage`.
   * @returns {object} totals, per-session rows, and the fixed-cost measurement.
   */
  const snapshot = () => {
    const list = [...rows.values()].sort((a, b) => b.at - a.at)
    const sum = emptyRow('*')
    for (const entry of list) {
      sum.steps += entry.steps
      sum.calls.browser += entry.calls.browser
      sum.calls.web += entry.calls.web
      sum.chars.browser += entry.chars.browser
      sum.chars.web += entry.chars.web
      for (const name of ['browser', 'web', 'both']) {
        const from = entry.usage[name]
        const to = sum.usage[name]
        for (const field of USAGE_FIELDS) to[field] += from[field]
      }
    }
    // Every step is one request, so the schemas were sent `sum.steps` times.
    return {
      since: 'host-start',
      events,
      dropped,
      sessions: list.length,
      total: {
        steps: sum.steps,
        calls: sum.calls,
        chars: sum.chars,
        usage: sum.usage,
      },
      schema: {
        tools: schemas.count,
        chars: schemas.chars,
        requests: sum.steps,
        charsSent: schemas.chars * sum.steps,
        byTool: schemas.tools,
      },
      rows: list.map((entry) => ({
        id: entry.id,
        steps: entry.steps,
        calls: { ...entry.calls },
        chars: { ...entry.chars },
        maxChars: { ...entry.maxChars },
        usage: entry.usage,
        at: entry.at,
      })),
    }
  }

  return {
    setTools,
    observe,
    snapshot,
    get size() { return rows.size },
  }
}
