/**
 * The two ways a conversation may reach the web (TICKET-070).
 *
 * `route` is the 1.5.x behaviour and the default: cheap text first
 * (`web_fetch`/`web_search`), the panel only for the exceptions TICKET-069
 * lists. `watch` is collaboration: the panel is the primary instrument, it
 * stays open, and the agent narrates what is on screen.
 *
 * Why a conversation-level switch and not two agent presets: a preset is the
 * list of *plugins* an agent loads, and both modes load exactly the same
 * plugins and expose exactly the same twenty tools. What differs is one
 * paragraph of policy. `AgentPresetRegistry.select()` also refuses to change a
 * preset once a session has started (`agent-preset/locked`), so a preset cannot
 * express a switch that is meant to be flipped mid-conversation.
 *
 * What the switch actually changes, and nothing else:
 *
 * 1. which paragraph the system prompt carries (mutually exclusive: the
 *    collaboration paragraph, or the TICKET-069 background rules);
 * 2. whether `web_fetch` against a listed site is refused (the background rule
 *    is background-only, so it stands down in `watch`);
 * 3. how much the panel is allowed to disturb the layout (see `stickyShow`).
 *
 * It deliberately does *not* change the tool list, the phase machine, or the
 * approval policy: those answer different questions, and a session-level toggle
 * must not be able to break a per-action guarantee.
 */

import { DEFAULT_BROWSE_MODE, BROWSE_MODES } from './bridge.js'
import { showFor } from './activation.js'

export { BROWSE_MODES, DEFAULT_BROWSE_MODE }

/** Name and slot of the paragraph that carries the mode. */
export const BROWSE_SECTION = 'agent-browser-mode'

/**
 * Sorts one slot before the background-rules paragraph (3050) so the two read in
 * order when both are present — which is normal, because the *routing* paragraph
 * (which backend to use) is not mode-dependent and stays in both modes.
 */
export const BROWSE_ORDER = 3049

/** Accepted spellings on the command line, mapped to a mode. */
const ALIASES = new Map([
  ['', 'watch'],
  ['on', 'watch'],
  ['watch', 'watch'],
  ['browse', 'watch'],
  ['off', 'route'],
  ['route', 'route'],
  ['back', 'route'],
  ['background', 'route'],
])

/**
 * Coerce anything into a known mode.
 * @param {unknown} value - a config value, a request body, or a log entry.
 * @returns {'route'|'watch'} a usable mode; unknown input is `route`.
 */
export function normalizeBrowseMode(value) {
  if (typeof value !== 'string') return DEFAULT_BROWSE_MODE
  const mode = value.trim().toLowerCase()
  return BROWSE_MODES.includes(mode) ? mode : DEFAULT_BROWSE_MODE
}

/**
 * Read the `/browse` argument.
 *
 * Deliberately small: the command has two states, so a typo must not silently
 * mean "on". An empty argument means *enter* (the `/plan` precedent: the bare
 * command is the thing itself, `off` leaves).
 * @param {unknown} rawInput - everything after the command name.
 * @returns {{ mode: 'route'|'watch', explicit: boolean } | { error: string }} what was asked.
 */
export function parseBrowseInput(rawInput) {
  const text = typeof rawInput === 'string' ? rawInput.trim().toLowerCase() : ''
  if (ALIASES.has(text)) return { mode: ALIASES.get(text), explicit: text !== '' }
  return { error: `unknown argument "${text}": use /browse, /browse watch, or /browse off` }
}

/**
 * How much this command may disturb the layout, given the mode.
 *
 * `watch` exists so a fifty-step task does not yank the sidebar fifty times:
 * `activation: always` means "bring the panel forward for every command", which
 * is right for a single visible action and wrong as a collaboration default. In
 * watch mode it is demoted to `once` — open if the panel is not already there,
 * never re-open over the user's current view.
 * @param {string} activation - `auto`, `always`, or `manual`.
 * @param {string} mode - `route` or `watch`.
 * @returns {'once'|'always'|'never'} the show policy to send.
 */
export function stickyShow(activation, mode) {
  const show = showFor(activation)
  if (normalizeBrowseMode(mode) !== 'watch') return show
  return show === 'always' ? 'once' : show
}

/**
 * The collaboration paragraph.
 *
 * Kept short on purpose: it has to change a habit (reach for the panel, keep it
 * visible, show the result) without restating what every tool description
 * already says. The one rule that is *not* obvious from a description is the
 * division of labour between the panel and `web_fetch` — reading a document is
 * still cheaper as text even while the panel is open.
 * @returns {string} the paragraph.
 */
export function watchText() {
  return 'Web access, collaboration mode. The browser panel is the primary instrument in this conversation: '
    + 'reach for `browser_open` rather than `web_fetch` when the page is something the user may want to look at, '
    + 'and say what you are opening before you open it. Keep the panel on screen while you work instead of opening '
    + 'and closing it; when a page needs waiting, clicking, scrolling, typing, a download, or a login, do it in the '
    + 'panel and then report what is on screen. Show the result: `browser_screenshot` when a picture answers the '
    + 'question better than a paragraph. The user can take the panel over at any time — if a call comes back as '
    + '"taken over", stop touching the page and wait for them to hand it back; do not try to work around it. '
    + '`web_fetch` is still the cheap way to read a long document you are quoting from, and `web_search` is still '
    + 'how you find a URL you do not know; the background-only site rules do not apply in this mode.'
}

/**
 * What this step's paragraph says, and what `/health` reports about it.
 * @param {string} mode - the session's mode.
 * @returns {{ mode: 'route'|'watch', injected: boolean, order: number, text: string }} decision.
 */
export function browseState(mode) {
  const resolved = normalizeBrowseMode(mode)
  // `route` contributes nothing: the TICKET-069 paragraph is already the
  // background policy, so adding a second one would only spend tokens restating
  // it. "Mutually exclusive" therefore means the watch paragraph replaces the
  // background rules rather than filing in beside them.
  const text = resolved === 'watch' ? watchText() : ''
  return { mode: resolved, injected: text !== '', order: BROWSE_ORDER, text }
}

/**
 * Register the mode paragraph.
 *
 * The provider runs once per assembly and is told the agent through its
 * argument, so the paragraph follows the session that is being assembled rather
 * than whatever session last ran a tool.
 * @param {object} ctx - plugin context (needs `systemPrompt`).
 * @param {(sessionId: string) => string} readMode - the session's mode.
 * @param {(message: string) => void} log - logger.
 * @param {(state: object) => void} [publish] - receives each change of the decision.
 * @returns {() => void} disposer; a no-op when the host has no prompt registry.
 */
export function registerBrowsePrompt(ctx, readMode, log, publish = () => {}) {
  const service = ctx?.systemPrompt ?? ctx?.get?.('systemPrompt')
  if (service === undefined || service === null || typeof service.section !== 'function') {
    log('no systemPrompt service: the browse-mode paragraph is skipped')
    return () => {}
  }
  let last = ''
  const decisionFor = (context) => {
    let sessionId = ''
    try {
      sessionId = typeof context?.agent?.id === 'string' ? context.agent.id : ''
    } catch {
      sessionId = ''
    }
    let mode = DEFAULT_BROWSE_MODE
    try {
      mode = readMode(sessionId)
    } catch {
      mode = DEFAULT_BROWSE_MODE
    }
    const current = browseState(mode)
    // Publish on change only: the provider runs every step, and a bridge note
    // per step would drown the log a screenshot is debugged from.
    const key = `${sessionId}|${current.mode}|${current.injected}`
    if (key !== last) {
      last = key
      try {
        publish({ ...current, text: undefined, session: sessionId })
      } catch {
        // Diagnostics are best-effort: /health must never break a step.
      }
    }
    return current
  }
  try {
    const dispose = service.section({
      name: BROWSE_SECTION,
      order: BROWSE_ORDER,
      text: (context) => decisionFor(context).text,
    })
    log(`browse-mode paragraph registered (default: ${DEFAULT_BROWSE_MODE})`)
    return () => dispose?.()
  } catch (error) {
    log(`could not register the browse-mode paragraph: ${error?.message ?? error}`)
    return () => {}
  }
}

/**
 * Register the `/browse` command.
 *
 * A command and not a tool: the handler runs in the UI command plane and never
 * enters model history as an instruction, so flipping the switch costs no
 * tokens and cannot be mistaken for a user message. It is registered on the
 * *global* command layer on purpose — the receiving agent is passed to the
 * handler, so one registration serves every session, and the mode it writes is
 * per session.
 * @param {object} ctx - plugin context; `commands` is injected lazily.
 * @param {{
 *   setMode: (sessionId: string, mode: string, detail?: object) => object,
 *   modeOf: (sessionId: string) => { mode: string },
 * }} bridge - the host half, which owns the per-session map.
 * @param {(message: string) => void} log - logger.
 * @returns {() => void} disposer; a no-op when the host has no command registry.
 */
export function registerBrowseCommand(ctx, bridge, log) {
  const registrations = []
  const describe = (mode) => (mode === 'watch'
    ? 'Collaboration mode on: the panel is the primary instrument for this conversation. `/browse off` returns to background mode.'
    : 'Background mode: cheap text first, the panel only when a page needs a browser. `/browse` switches back to collaboration.')
  const register = (commandCtx) => {
    const commands = commandCtx?.commands ?? commandCtx?.get?.('commands')
    if (commands === undefined || commands === null || typeof commands.register !== 'function') {
      log('no commands service: /browse is not registered')
      return
    }
    try {
      registrations.push(commands.register({
        definitionId: 'dsh-plugin-agent-browser/browse',
        name: 'browse',
        description: 'Switch this conversation between collaboration mode (browser panel) and background mode',
        input: { hint: '[watch|off]' },
        handler: ({ agent, rawInput }) => {
          const asked = parseBrowseInput(rawInput)
          if (asked.error !== undefined) return { kind: 'error', text: asked.error }
          const sessionId = typeof agent?.id === 'string' ? agent.id : ''
          if (sessionId === '') return { kind: 'error', text: 'this command needs a conversation to switch' }
          const before = bridge.modeOf(sessionId).mode
          bridge.setMode(sessionId, asked.mode, { source: 'command' })
          if (before === asked.mode) return { kind: 'success', text: `Already in ${asked.mode} mode.` }
          return { kind: 'success', text: describe(asked.mode) }
        },
      }))
      log('command registered: /browse')
    } catch (error) {
      log(`could not register /browse: ${error?.message ?? error}`)
    }
  }
  // `inject` instead of a hard dependency: a composition without a command
  // adapter (demo spines, ACP automation) must still load this plugin.
  if (typeof ctx?.inject === 'function') {
    try {
      ctx.inject(['commands'], register)
    } catch (error) {
      log(`could not inject the commands service: ${error?.message ?? error}`)
    }
  } else if (typeof ctx?.get === 'function') {
    // A context that cannot inject (tests) may still have the service mounted.
    try {
      if (ctx.get('commands') !== undefined) register(ctx)
    } catch {
      // No service: the command is simply absent.
    }
  }
  return () => {
    for (const dispose of registrations.splice(0)) {
      try {
        dispose?.()
      } catch {
        // Disposal failures are the host's problem, not a tool's.
      }
    }
  }
}
