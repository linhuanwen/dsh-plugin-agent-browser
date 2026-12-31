/**
 * The host half's lifecycle, kept out of `index.js`.
 *
 * Two reasons for the split. First, unit-testable: `index.js` has to import
 * `@deepseek-ai/schemastery`, which only resolves inside the DSH host, so a test
 * that touches it cannot run under plain `node`. Second, TICKET-017 asks for one
 * `ctx.effect` with a defined teardown order  - that is easier to see, and to
 * test, when the wiring is a plain function over injected collaborators.
 *
 * Teardown order matters: the tools go first (a tool call must not reach a
 * closed bridge), then the bridge (queued commands fail with `bridge_closed:`),
 * then the static servers. Each step is attempted even if an earlier one throws;
 * the collected failures surface as one `AggregateError`.
 */
import { DEFAULT_ACTIVATION } from './activation.js'
import { registerBrowseCommand, registerBrowsePrompt } from './browse.js'
import { BRIDGE_MARK, BRIDGE_PREFIX, Bridge } from './bridge.js'
import { normalizeConfig, readField } from './config.js'
import { DEFAULT_ROUTING } from './config.js'
import { ERROR_CODES, HARNESS_ERROR_BASE } from './errors.js'
import { createPolicy } from './policy.js'
import { StaticSites } from './static.js'
import { DEFAULT_TRIGGER_MODE, BUILTIN_TRIGGER_SITES, decideFetch, TRIGGER_RETRY_LIMIT, triggerState, triggerText } from './trigger.js'
import { createTools, feedbackSource, guardsSource, pageDownloadSource, snapshotSource } from './tools.js'
import { createUsageMeter } from './usage.js'

/** Bumped whenever the host half changes, so a reload can be told apart from a cache. */
export const HOST_REV = 47

/**
 * Fields the settings page may edit, and whether saving one reloads the plugin.
 *
 * Three values, because a group is not always uniform (TICKET-071):
 * - `volatile`  - every subfield is read through `.get()` on each use; saving
 *   applies immediately and the loader does not remount the plugin.
 * - `restart`   - at least one subfield is plain data the plugin reads once at
 *   apply time, so the loader rebuilds the plugin (new bridge port, the panel
 *   reconnects).
 * - `field`     - the group mixes both. `VOLATILE_SUBFIELDS` names the members
 *   that apply live; saving any of the others reloads. Before TICKET-071 the
 *   whole group was reported as `restart`, which made the page claim a reload
 *   the loader never performed.
 *
 * Mirrors the schema in `plugin/index.js`. Kept as a plain map so tests can
 * assert it without the host.
 */
export const CONFIG_FIELDS = Object.freeze({
  activation: 'volatile',
  fitWidth: 'volatile',
  evalEnabled: 'volatile',
  claimBrowserUse: 'volatile',
  routing: 'volatile',
  // TICKET-069: `mode` is read per call (flipping it applies to the next step);
  // `sites` is data and reloads the plugin, like `approvals.sensitiveSites`.
  trigger: 'field',
  bridge: 'restart',
  limits: 'restart',
  downloads: 'restart',
  sessions: 'restart',
  // `enabled` is a reader (one failed open can be retried after turning it off);
  // `maxResults` is read when the tools are built.
  searchFallback: 'field',
  static: 'restart',
  // `mode` is read per write by the approval gate; the timeout and the site
  // list are read when the tools are built.
  approvals: 'field',
  dialogs: 'restart',
  feedback: 'restart',
  tabs: 'restart',
  cancel: 'restart',
  // TICKET-075/076: both are read at use time (the next handback, the next
  // panel mount), so a save applies without a reload.
  handoff: 'field',
  resume: 'field',
})

/**
 * Subfields inside a `field`-class group that apply without a reload.
 *
 * Only list a subfield here when the host half reads it through `readField()`
 * at the moment of use. Anything the **client** half caches once (dialogs mode,
 * feedback policy, tab parallelism, cancellation depth are all fetched from
 * `GET /config` and remembered) must not be listed: a live change would never
 * reach the panel, so reporting it as instant would be a lie about behaviour
 * rather than a wording preference.
 */
export const VOLATILE_SUBFIELDS = Object.freeze({
  trigger: Object.freeze(['mode']),
  approvals: Object.freeze(['mode']),
  searchFallback: Object.freeze(['enabled']),
  // Every handoff field is read when the next digest is built; resume.mode is
  // read when the panel mounts. `resume.ttlHours` only matters to a future disk
  // mode, so changing it still reloads (nothing reads it live yet).
  handoff: Object.freeze(['enabled', 'maxChars']),
  resume: Object.freeze(['mode']),
})

/**
 * Which top-level keys in a patch force a reload.
 *
 * Granularity matters in both directions: reloading for a field that applies
 * live makes the page show a pointless "reloading…" spinner, and *not*
 * reloading for one that does not silently keeps the old behaviour.
 * @param {object} patch - shallow patch of top-level fields.
 * @param {object} [previous] - values before the write, from `snapshotConfig`.
 * @returns {string[]} the keys that need the plugin rebuilt.
 */
export function restartKeysFor(patch, previous = {}) {
  const keys = []
  for (const key of Object.keys(patch)) {
    const kind = CONFIG_FIELDS[key]
    if (kind === 'volatile') continue
    if (kind === 'restart') { keys.push(key); continue }
    // `field`: only the subfields that are not live force the rebuild.
    const live = VOLATILE_SUBFIELDS[key] ?? []
    const before = previous?.[key] ?? {}
    const after = patch[key] ?? {}
    const changed = typeof after === 'object' && after !== null && typeof before === 'object' && before !== null
      ? new Set([...Object.keys(before), ...Object.keys(after)])
      : null
    if (changed === null) { keys.push(key); continue }
    for (const sub of changed) {
      if (live.includes(sub)) continue
      if (JSON.stringify(before[sub]) !== JSON.stringify(after[sub])) { keys.push(key); break }
    }
  }
  return keys
}

/**
 * Tool names the host already has registered, from this plugin's point of view.
 *
 * Two browser plugins installed in one profile claim the same `browser_*` names,
 * and the host rejects the second registration with a bare "already registered"
 * error. That used to abort the whole `ctx.effect`, so the plugin looked active
 * (fiberPhase `active`) while none of its tools existed. Detection is best
 * effort: `definitions()` is the cheap path, `get()` per name is the fallback.
 * @param {import('cordis').Context} ctx - plugin context.
 * @param {string[]} names - names this plugin is about to register.
 * @returns {Set<string>} names already owned by someone else.
 */
function takenToolNames(ctx, names) {
  const taken = new Set()
  try {
    const definitions = ctx?.tools?.definitions?.()
    if (Array.isArray(definitions)) {
      for (const definition of definitions) {
        if (typeof definition?.name === 'string') taken.add(definition.name)
      }
    }
  } catch {
    // Fall through to the per-name lookup.
  }
  if (taken.size === 0) {
    for (const name of names) {
      try {
        if (ctx?.tools?.get?.(name) !== undefined) taken.add(name)
      } catch {
        // A host that cannot answer is treated as "free"; registration will throw
        // and the error is caught per tool below.
      }
    }
  }
  return taken
}

/**
 * The resolved config the settings page paints, one entry per editable field.
 *
 * Volatile fields are unwrapped here rather than in the page, because a reader
 * is not JSON and the page has no way to call it.
 * @param {object} config - the row config (volatile fields may be readers).
 * @param {object} settings - `normalizeConfig(config)`.
 * @returns {object} plain JSON.
 */
export function snapshotConfig(config, settings) {
  return {
    activation: readField(config?.activation, settings.activation ?? DEFAULT_ACTIVATION),
    fitWidth: readField(config?.fitWidth, settings.fitWidth ?? true) !== false,
    evalEnabled: readField(config?.evalEnabled, settings.evalEnabled ?? true) !== false,
    claimBrowserUse: readField(config?.claimBrowserUse, settings.claimBrowserUse ?? true) !== false,
    routing: readField(config?.routing, DEFAULT_ROUTING),
    // TICKET-071: the settings page renders `trigger`, so the snapshot has to
    // carry it — a group with no value in `values` is silently skipped by the
    // renderer (`at(draft, path) !== undefined`), which is how this group went
    // missing from Settings while the README documented it.
    trigger: {
      mode: readField(config?.trigger?.mode, settings.trigger?.mode),
      sites: [...(settings.trigger?.sites ?? [])],
    },
    bridge: { ...settings.bridge },
    limits: { ...settings.limits },
    downloads: {
      ...settings.downloads,
      extraBlockedExtensions: [...(settings.downloads?.extraBlockedExtensions ?? [])],
    },
    sessions: { allowlist: [...(settings.sessions?.allowlist ?? [])] },
    searchFallback: { ...settings.searchFallback },
    static: { ...settings.static },
    approvals: {
      // `mode` stays a reader (volatile); the timeout and site list are plain data.
      mode: readField(config?.approvals?.mode, settings.approvals?.mode),
      timeoutMs: settings.approvals?.timeoutMs,
      sensitiveSites: [...(settings.approvals?.sensitiveSites ?? [])],
    },
    dialogs: { mode: readField(config?.dialogs?.mode, settings.dialogs?.mode) },
    feedback: {
      enabled: readField(config?.feedback?.enabled, settings.feedback?.enabled) !== false,
      durationMs: settings.feedback?.durationMs,
    },
    tabs: {
      parallel: readField(config?.tabs?.parallel, settings.tabs?.parallel) !== false,
    },
    cancel: {
      pageWork: readField(config?.cancel?.pageWork, settings.cancel?.pageWork) !== false,
    },
    handoff: {
      enabled: readField(config?.handoff?.enabled, settings.handoff?.enabled) !== false,
      maxChars: settings.handoff?.maxChars,
    },
    resume: {
      mode: readField(config?.resume?.mode, settings.resume?.mode),
      ttlHours: settings.resume?.ttlHours,
    },
  }
}

/**
 * Build the settings page's read/write path.
 *
 * Reading is always possible: resolved values plus which fields need a reload.
 * Writing goes through DSH's config editor, the only supported way to change a
 * row's own config (it validates the candidate and serializes the write).
 * Without an editor - an older host, or a row the user cannot edit - the page
 * is told so and offers no save button, rather than failing at the last step.
 * @param {import('cordis').Context} ctx - plugin context.
 * @param {object} config - the row config.
 * @param {object} settings - `normalizeConfig(config)`.
 * @param {(message: string) => void} log - diagnostic sink.
 * @returns {null | { read: () => object, write: (patch: object) => Promise<object> }}
 */
export function createConfigChannel(ctx, config, settings, log = () => {}) {
  const editor = typeof ctx?.get === 'function' ? ctx.get('configEditor') : undefined
  const entry = ctx?.fiber?.entry
  const values = () => snapshotConfig(config, settings)
  if (editor === undefined || typeof editor.edit !== 'function' || entry === undefined) return null
  // The bridge server is created while `apply()` runs inside DSH's HMR
  // transaction, and every request handler it spawns inherits that async
  // context. `editor.edit()` opens a transaction of its own, so a write from a
  // request would be rejected as nested ("HMR transactions cannot be nested").
  // Step out of the ambient context for the write; without the service the call
  // is unchanged and the failure still surfaces to the page.
  const hmr = typeof ctx?.get === 'function' ? ctx.get('hmr') : undefined
  const exit = typeof hmr?.executing?.exit === 'function' ? (run) => hmr.executing.exit(run) : (run) => run()
  // Suggested values the page offers as a starting point, keyed by dotted field
  // path. They are not config and never saved: the built-in trigger list is
  // also what an empty `trigger.sites` resolves to, and a user who wants to keep
  // 16 of those 17 entries should not have to retype them from the README.
  const builtin = Object.freeze({ 'trigger.sites': Object.freeze([...BUILTIN_TRIGGER_SITES]) })
  // Where the page should send someone who wants the reasoning, not the knob.
  // Handed down from here for the same reason as `builtin`: a URL copied into
  // `client.js` would keep pointing at a path this repository renamed.
  const links = Object.freeze({ 'trigger.sites': TRIGGER_RULES_URL })
  const readState = () => ({ values: values(), fields: CONFIG_FIELDS, liveSubfields: VOLATILE_SUBFIELDS, builtin, links })
  return {
    read: readState,
    /**
     * @param {object} patch - shallow patch of top-level fields; the editor
     *   replaces whole groups, so a nested change resends that group.
     * @returns {Promise<object>} the resolved values after the write.
     */
    write: async (patch) => {
      const unknown = Object.keys(patch).filter((key) => !(key in CONFIG_FIELDS))
      if (unknown.length > 0) throw new Error(`unknown config fields: ${unknown.join(', ')}`)
      // Compare against the pre-write snapshot: for a mixed group only the
      // non-live subfields matter, and "changed" needs something to compare to.
      const before = values()
      const restarting = restartKeysFor(patch, before)
      const restart = restarting.length > 0
      await exit(() => editor.edit(entry, (current) => ({ ...current, ...patch })))
      log(`config saved from the settings page: ${Object.keys(patch).join(', ')}${restart ? ` (restart: ${restarting.join(', ')})` : ''}`)
      return { ...readState(), restart, restarting }
    },
  }
}

/** Whether the HMR service and its ambient-context escape hatch are visible. */
export function configChannelDiagnostics(ctx) {
  const hmr = typeof ctx?.get === 'function' ? ctx.get('hmr') : undefined
  return {
    service: hmr !== undefined && hmr !== null,
    exit: typeof hmr?.executing?.exit === 'function',
  }
}

/**
 * Where the full rule lives, for the one reader who wants the reasoning behind
 * a checkbox (TICKET-074).
 *
 * The repository path is kept separate from the URL so a test can assert the
 * file still exists: a link to a renamed document is a 404 that nobody notices
 * until a user clicks it. `main` is the published branch, which is why this
 * could only be added after the repository was actually pushed — before that
 * every one of these URLs answered 404 to everyone who downloaded the plugin.
 */
export const DOCS_REPO = 'https://github.com/linhuanwen/dsh-plugin-agent-browser/blob/main'
export const TRIGGER_RULES_DOC = 'docs/design/browser-trigger-rules.md'
export const TRIGGER_RULES_URL = `${DOCS_REPO}/${TRIGGER_RULES_DOC}`

/** Same-origin route the panel reads the bridge address and token from. */
export const DISCOVERY_PATH = '/agent-browser/discovery'

/** Default logger: the host console plus the plugin logger when there is one. */
function makeLogger(ctx) {
  return (message) => {
    try {
      ctx.logger?.debug?.(`[agent-browser] ${message}`)
    } catch {
      // A missing logger is not worth failing a plugin over.
    }
    console.log(`[agent-browser] ${message}`)
  }
}

/**
 * Hold the `browserUse` slot while this panel is the browser tool provider.
 *
 * The seam is a process-wide mutex, not a tool source (see
 * `docs/design/browser-use-contract.md`): claiming it is how two browser controllers
 * avoid driving one page. Claiming is best-effort  - if the seam is absent the
 * plugin must still work  - and re-synced on every command so the
 * `claimBrowserUse` switch can be flipped live.
 * @param {import('cordis').Context} ctx - plugin context.
 * @param {() => boolean} wanted - read the `claimBrowserUse` volatile.
 * @param {(message: string) => void} log - logger.
 * @returns {{ sync: () => Promise<void>, release: () => Promise<void> }} the claim handle.
 */
function createClaim(ctx, wanted, log) {
  let release = null
  let held = false
  let chain = Promise.resolve()

  const drop = async (reason) => {
    const current = release
    release = null
    held = false
    if (current === null) return
    try {
      await current()
      log(`browserUse slot released (${reason})`)
    } catch (error) {
      log(`browserUse release failed: ${error?.message ?? error}`)
      throw error
    }
  }

  const sync = () => {
    chain = chain
      .then(async () => {
        const wants = wanted() === true
        if (wants === held) return
        if (!wants) {
          await drop('claimBrowserUse: false')
          return
        }
        const seam = ctx.get?.('browserUse')
        if (seam === undefined || seam === null || typeof seam.register !== 'function') {
          log('the browserUse seam is not present; no slot to claim')
          return
        }
        release = await seam.register('agent-browser-panel')
        held = true
        log('browserUse slot claimed')
      })
      .catch((error) => { log(`browserUse sync failed: ${error?.message ?? error}`) })
    return chain
  }

  return { sync, release: () => drop('unload') }
}

/**
 * Expose `{ origin, token }` to the panel's own origin.
 *
 * The client half never receives the loader row (client bundles are built from
 * `{ id, inject, immediately }` only), and a fixed port would collide with a
 * second DSH instance, so the address has to be handed over at runtime. The
 * route lives on the host's own web server, behind `connection.admit()`: only a
 * browser already holding this deployment's auth cookie can read it. That holds
 * for both shells  - a GUI tab is same-origin, and the Electron renderer's
 * non-asset `dsh-app://` requests are forwarded to the host with the cookie
 * attached (`lib/main.js` `forwardWebRequest`).
 *
 * @param {import('cordis').Context} ctx - plugin context.
 * @param {Bridge} bridge - the bridge whose address is being published.
 * @param {(message: string) => void} log - logger.
 * @returns {() => void} disposer; a no-op when the host has no web server.
 */
function registerDiscovery(ctx, bridge, log) {
  const usable = (server) => server !== undefined && server !== null && typeof server.register === 'function'

  // DSH 0.4's `connection.admit` verifies the browser login through
  // `connection.authentication`. Cordis resolves a service property through
  // the context it was read from, so calling `admit` on a connection read from
  // this plugin's own context throws `cannot get property
  // "connection:authentication" without inject`; the host's fallback then
  // turns that into an empty 400 (see docs/research/2026-12-29-discovery-400-probe.md).
  // Reading the connection from a scope that declares both services is the
  // official pattern (dshmarket does the same). Older hosts have no
  // `connection.authentication` registry; there the scope stays cold and the
  // per-request fallback below reads the connection from this context and
  // uses the legacy `requestRejection`.
  let gateCtx
  let gateScope = null
  if (typeof ctx.inject === 'function') {
    try {
      gateScope = ctx.inject(['connection', 'connection.authentication'], (loginCtx) => {
        gateCtx = loginCtx
        return () => { if (gateCtx === loginCtx) gateCtx = undefined }
      })
    } catch (error) {
      log(`could not declare the connection authentication dependency: ${String(error?.message ?? error)}`)
    }
  }
  const disposeGate = () => {
    const scope = gateScope
    gateScope = null
    gateCtx = undefined
    if (scope === null || scope === undefined || typeof scope.dispose !== 'function') return
    try {
      const pending = scope.dispose()
      if (pending !== null && typeof pending === 'object' && typeof pending.catch === 'function') pending.catch(() => {})
    } catch {}
  }

  const install = (webServer) => webServer.register({
    kind: 'exact',
    path: DISCOVERY_PATH,
    handler: (request, response) => {
      const reply = (status, payload) => {
        const body = JSON.stringify(payload)
        response.writeHead(status, {
          'content-type': 'application/json; charset=utf-8',
          'content-length': Buffer.byteLength(body),
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
        })
        response.end(request.method === 'HEAD' ? undefined : body)
      }
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        reply(405, { ok: false, error: { code: 'method_not_allowed' } })
        return
      }
      // Resolved per request: the connection service may register after this
      // plugin is applied, and a cached `null` would answer 503 forever.
      let connection
      try {
        connection = (gateCtx ?? ctx).get?.('connection')
      } catch (error) {
        log(`discovery could not read the connection service: ${String(error?.message ?? error)}`)
        connection = undefined
      }
      if (connection === undefined || connection === null) {
        reply(503, { ok: false, error: { code: 'discovery_unavailable' } })
        return
      }
      let rejection
      try {
        if (typeof connection.admit === 'function') {
          // DSH 0.2.3+: the fence plus the registered credential providers.
          // `admit` expects the host's admission facts: the raw Node request
          // has a path-only `url`, so hand it an absolute one.
          const answer = connection.admit(admissionFacts(request))
          if (answer !== null && typeof answer === 'object') {
            if (typeof answer.rejection === 'number') rejection = answer.rejection
            // Anything else is the host's admitted shape (`{ peer }`), the
            // same convention the host's own `webserver/authorize` uses.
          } else {
            // `undefined` (and non-objects) are not a pass: fail closed rather
            // than treating a broken admission answer as a login.
            rejection = 403
          }
        } else if (typeof connection.requestRejection === 'function') {
          // Legacy hosts: a status number means refused, `undefined` means
          // admitted. No authentication registry is involved, so this works
          // on this plugin's own context too.
          const status = connection.requestRejection(request)
          if (typeof status === 'number') rejection = status
        } else {
          reply(503, { ok: false, error: { code: 'discovery_unavailable' } })
          return
        }
      } catch (error) {
        // A gate that throws has not admitted anything. Failing open here
        // would hand the bridge token to an unverified caller.
        log(`discovery admission failed: ${String(error?.message ?? error)}`)
        rejection = 403
      }
      if (rejection !== undefined) {
        // 401 = no valid session cookie; 403 = the Host/Origin fence refused.
        // No `WWW-Authenticate`: that would pop a browser credentials dialog.
        reply(rejection, {
          ok: false,
          error: { code: rejection === 401 ? 'unauthorized' : rejection === 503 ? 'discovery_unavailable' : 'forbidden' },
        })
        return
      }
      reply(200, {
        ok: true,
        mark: BRIDGE_MARK,
        prefix: BRIDGE_PREFIX,
        origin: bridge.origin,
        port: bridge.port,
        token: bridge.token,
      })
    },
  })
  const withGate = (disposeRoute) => () => {
    try {
      disposeRoute?.()
    } catch {}
    disposeGate()
  }

  const webServer = ctx.get?.('webServer')
  if (usable(webServer)) return withGate(install(webServer))

  // Cordis has no optional injection, and at boot (or right after a profile
  // reload) this plugin can be applied *before* the web server registers.
  // Giving up here used to leave the panel without a discovery route, which
  // surfaced only as `bridge_timeout` on every tool call. Wait for the service
  // instead, and publish as soon as it appears.
  if (typeof ctx.inject === 'function') {
    log('no webServer service yet: waiting for it before publishing the bridge address')
    let pending = null
    try {
      pending = ctx.inject(['webServer'], (scope) => {
        const late = scope.get?.('webServer')
        if (!usable(late)) {
          log('webServer injection fired but the service is unusable: the panel cannot learn the bridge address')
          return
        }
        log('webServer appeared later: publishing the bridge address now')
        const disposeRoute = install(late)
        scope.effect(() => disposeRoute, 'agent-browser.discovery')
      })
    } catch (error) {
      log(`could not wait for the webServer service: ${String(error?.message ?? error)}`)
      disposeGate()
      return () => {}
    }
    return () => {
      try {
        pending?.dispose?.()
      } catch {}
      disposeGate()
    }
  }

  log('no webServer service and no ctx.inject: the panel cannot learn the bridge address')
  disposeGate()
  return () => {}
}

/**
 * The request facts `connection.admit` reads: headers, socket, and an absolute
 * `url` (a Node `IncomingMessage` only carries the path). Kept in step with the
 * host's own `webserver/authorize` path and dshmarket's `admissionFacts`.
 * @param {import('node:http').IncomingMessage | object} request - host request.
 * @returns {{ method: string, headers: object, socket: object | undefined, url: string }} admission facts.
 */
function admissionFacts(request) {
  const headers = request?.headers ?? {}
  const host = headers.host ?? 'localhost'
  const scheme = request?.socket?.encrypted === true ? 'https' : 'http'
  let url
  try {
    url = new URL(request?.url ?? '/', `${scheme}://${host}`).href
  } catch {
    url = `${scheme}://localhost/`
  }
  return { method: request?.method ?? 'GET', headers, socket: request?.socket, url }
}

/** Name and slot of the one prompt section this plugin contributes. */
export const ROUTING_SECTION = 'agent-browser-routing'

/**
 * Sorts after TOOL_COMPUTER_USE (3000) and before MCP_SERVERS (3100), so the
 * paragraph sits with the other tool guidance instead of the harness facts.
 */
export const ROUTING_ORDER = 3050

/**
 * The routing paragraph.
 *
 * Deliberately factual: it says what this browser offers that the cheap read
 * path does not (the user's own session, a visible page they can take over, a
 * downloaded file, a screenshot on disk) and leaves the choice to the model.
 * It never names another plugin  - a profile that ships two browser backends is
 * the operator's arrangement, not something this plugin should editorialise.
 */
export const ROUTING_TEXT = 'Browser panel: the `browser_*` tools drive the Electron browser in this session\'s '
  + 'right sidebar, so the page stays visible to the user and they can take it over at any time. Reach for them '
  + 'when the work needs the user\'s own logged-in session, JavaScript or clicking to reveal the content, a file '
  + 'download, or a screenshot kept as evidence; `browser_open` opens the panel first. A public static article is '
  + 'cheaper through `web_fetch`.'

/** Tool names only a second browser backend registers (this plugin owns the rest). */
const OTHER_BROWSER_TOOLS = new Set(['browser_navigate', 'browser_act', 'browser_wait', 'browser_tabs', 'browser_close'])

/**
 * Which other browser tool sets are loaded right now?
 *
 * `ctx.tools.getAll()` (the 0.4 API; 0.2/0.3 exposed `definitions()`) sees
 * every registration, including ones that arrive after this plugin, so the
 * check runs per assembly rather than once at apply.
 * Returning the names (not a boolean) puts the evidence on `/health`: "the
 * paragraph is on" and "because `pilot_navigate` is here" are different facts,
 * and only the second one explains a profile that ignored the rule.
 * @param {import('cordis').Context} ctx - plugin context.
 * @returns {string[]} competing tool names, in registration order.
 */
function listOtherBrowser(ctx) {
  const found = []
  try {
    const tools = ctx?.tools
    const definitions = typeof tools?.getAll === 'function'
      ? tools.getAll()
      : typeof tools?.definitions === 'function' ? tools.definitions() : undefined
    if (!Array.isArray(definitions)) return found
    for (const definition of definitions) {
      const name = definition?.name
      if (typeof name !== 'string') continue
      if (name.startsWith('pilot_') || OTHER_BROWSER_TOOLS.has(name)) found.push(name)
    }
  } catch {
    // A host that cannot answer is treated as "no competitor": the paragraph is
    // still correct, only less necessary.
  }
  return found
}

/**
 * The decision behind this step's routing paragraph.
 *
 * `published` on the plugin's own state and mirrored to `/health`, so "is the
 * rule in the prompt?" stops being a guess: the answer was previously inferred
 * from a subagent's tool choice, which is exactly the kind of evidence that
 * cannot distinguish "not injected" from "injected and ignored".
 * @param {import('cordis').Context} ctx - plugin context.
 * @param {object} [config] - the loader row's config; `routing` may be a reader.
 * @returns {{ mode: string, injected: boolean, order: number, competitors: string[] }} state.
 */
export function routingState(ctx, config) {
  const raw = String(readField(config?.routing, DEFAULT_ROUTING)).trim().toLowerCase()
  const mode = raw === 'on' || raw === 'off' ? raw : 'auto'
  const competitors = listOtherBrowser(ctx)
  const injected = mode === 'on' || (mode === 'auto' && competitors.length > 0)
  return { mode, injected, order: ROUTING_ORDER, competitors }
}

/**
 * Register the routing paragraph as a system-prompt section.
 *
 * Why a prompt section and not just a tool description: descriptions lose to
 * skill bodies and to the user's own AGENTS.md  - measured in
 * `docs/design/web-tools-and-agent-browser.md` §10, where a profile shipping
 * `dsh-pilot` kept choosing `pilot_navigate` even after the descriptions were
 * rewritten. A section is assembled for every step, above both.
 *
 * `routing: auto` (the default) contributes only when another browser backend
 * is loaded; a profile with a single backend needs no rule. 'on' and 'off'
 * override that. The provider runs per assembly, so it follows live changes.
 * @param {import('cordis').Context} ctx - plugin context.
 * @param {object} [config] - the loader row's config; `routing` may be a reader.
 * @param {(message: string) => void} log - logger.
 * @param {(state: object) => void} [publish] - receives each change of the decision.
 * @returns {() => void} disposer; a no-op when the host has no prompt registry.
 */
function registerRoutingPrompt(ctx, config, log, publish = () => {}) {
  const service = ctx?.systemPrompt ?? ctx?.get?.('systemPrompt')
  if (service === undefined || service === null || typeof service.section !== 'function') {
    log('no systemPrompt service: the routing paragraph is skipped')
    return () => {}
  }
  let last = ''
  // Publish only on change: the provider runs on every step, and a bridge note
  // per step would drown the log the screenshots are debugged from.
  const state = () => {
    const current = routingState(ctx, config)
    const key = `${current.mode}|${current.injected}|${current.competitors.join(',')}`
    if (key !== last) {
      last = key
      try {
        publish(current)
      } catch {
        // Diagnostics are best-effort: /health must never break a step.
      }
    }
    return current
  }
  try {
    const dispose = service.section({
      name: ROUTING_SECTION,
      order: ROUTING_ORDER,
      text: () => (state().injected ? ROUTING_TEXT : ''),
    })
    state()
    log(`routing paragraph registered (mode: ${state().mode})`)
    return () => dispose?.()
  } catch (error) {
    log(`could not register the routing paragraph: ${error?.message ?? error}`)
    return () => {}
  }
}

/**
 * Name and slot of the trigger paragraph (TICKET-069).
 *
 * Sorts just above `agent-browser-routing` so the two read as one block: the
 * routing paragraph says when the panel is the right tool, this one says when
 * the cheap text path is the wrong one.
 */
export const TRIGGER_SECTION = 'agent-browser-trigger'

/** Order of the trigger paragraph: right after the routing paragraph. */
export const TRIGGER_ORDER = ROUTING_ORDER + 1

/**
 * The decision behind this step's trigger paragraph, and the answer `/health`
 * gives to "is the rule actually in play?".
 * @param {object} [config] - the loader row's config; `trigger.mode` may be a reader.
 * @param {{ background?: boolean }} [session] - per-session mode, once it exists.
 * @returns {{ mode: string, sites: number, source: string, injected: boolean, order: number }} state.
 */
export function triggerPromptState(config, session = {}) {
  const state = triggerState({
    mode: readField(config?.trigger?.mode, DEFAULT_TRIGGER_MODE),
    sites: config?.trigger?.sites,
  })
  // `off` means the operator wants 1.5.x back; a watch-mode session wants the
  // collaboration paragraph, not this one. Everything else gets the rule.
  const injected = state.mode !== 'off' && session.background !== false
  return { mode: state.mode, sites: state.sites.length, source: state.source, injected, order: TRIGGER_ORDER }
}

/**
 * Register the trigger paragraph as a system-prompt section.
 *
 * Same reasoning as `registerRoutingPrompt`: a description is not enough, and a
 * section is assembled for every step. The provider runs per assembly, so a
 * live `trigger.mode` change applies on the next step without a reload.
 * @param {import('cordis').Context} ctx - plugin context.
 * @param {object} [config] - the loader row's config; `trigger.mode` may be a reader.
 * @param {(message: string) => void} log - logger.
 * @param {(state: object) => void} [publish] - receives each change of the decision.
 * @param {(sessionId: string) => boolean} [isBackground] - is this session in
 *   background mode? TICKET-070: the paragraph is background-only, so a
 *   collaboration session gets the other paragraph instead. Absent = always.
 * @returns {() => void} disposer; a no-op when the host has no prompt registry.
 */
function registerTriggerPrompt(ctx, config, log, publish = () => {}, isBackground = () => true) {
  const service = ctx?.systemPrompt ?? ctx?.get?.('systemPrompt')
  if (service === undefined || service === null || typeof service.section !== 'function') {
    log('no systemPrompt service: the trigger paragraph is skipped')
    return () => {}
  }
  let last = ''
  /**
   * The decision for the session being assembled.
   *
   * The session comes from the assembly context, not from "whoever ran the last
   * tool": two conversations can be assembled in the same process, and one of
   * them may be in collaboration mode.
   * @param {object} [context] - the assembly context.
   * @returns {object} the paragraph decision.
   */
  const stateFor = (context) => {
    let sessionId = ''
    try {
      sessionId = typeof context?.agent?.id === 'string' ? context.agent.id : ''
    } catch {
      sessionId = ''
    }
    let background = true
    try {
      background = isBackground(sessionId) !== false
    } catch {
      background = true
    }
    const current = triggerPromptState(config, { background })
    const key = `${sessionId}|${current.mode}|${current.sites}|${current.source}|${current.injected}`
    if (key !== last) {
      last = key
      try {
        publish(current)
      } catch {
        // Diagnostics are best-effort: /health must never break a step.
      }
    }
    return current
  }
  try {
    const dispose = service.section({
      name: TRIGGER_SECTION,
      order: TRIGGER_ORDER,
      text: (context) => {
        const current = stateFor(context)
        if (!current.injected) return ''
        const resolved = triggerState({
          mode: readField(config?.trigger?.mode, DEFAULT_TRIGGER_MODE),
          sites: config?.trigger?.sites,
        })
        return triggerText(resolved.sites)
      },
    })
    log(`trigger paragraph registered (mode: ${stateFor(undefined).mode}, ${stateFor(undefined).sites} sites from ${stateFor(undefined).source})`)
    return () => dispose?.()
  } catch (error) {
    log(`could not register the trigger paragraph: ${error?.message ?? error}`)
    return () => {}
  }
}

/**
 * Build the guard that refuses the one `web_fetch` known to be wasted.
 *
 * `ctx.tools.guard` is process-wide, so the name filter is what keeps this from
 * vetoing anyone else's tools. `web_fetch` belongs to the host's
 * `dsh-tool-web`, not to this plugin — which is exactly why this guard is
 * registered separately from `rules.guard` (that one only sees our own names).
 *
 * Failures are remembered per session per site so a stale list entry cannot
 * trap a task: after `TRIGGER_RETRY_LIMIT` refusals the same URL is allowed
 * through, and the refusal message already says a retry is possible.
 * @param {object} [config] - the loader row's config; `trigger.mode` may be a reader.
 * @param {{
 *   hasClient?: () => boolean,
 *   activation?: () => string,
 *   modeOf?: (sessionId: string) => string,
 * }} [panel] - can a panel render the replacement, and what mode is the session in?
 * @returns {(exec: object) => (string | undefined)} the guard.
 */
export function createTriggerGuard(config, panel) {
  /** session + site → how many times this session was refused on that site. */
  const refusals = new Map()
  const keyOf = (session, site) => `${session}\u0000${site}`
  return (exec) => {
    if (String(exec?.name) !== 'web_fetch') return undefined
    const state = triggerState({
      mode: readField(config?.trigger?.mode, DEFAULT_TRIGGER_MODE),
      sites: config?.trigger?.sites,
    })
    if (state.mode !== 'hard') return undefined
    const url = exec?.arguments?.url
    if (typeof url !== 'string' || url === '') return undefined
    const session = typeof exec?.agent?.id === 'string' ? exec.agent.id : ''
    // TICKET-070: this rule is the *background* rule. Under collaboration the
    // agent is expected to open the panel anyway, so refusing a cheap read that
    // the user may not even want to watch would be a rule outliving its reason.
    try {
      if (panel?.modeOf?.(session) === 'watch') return undefined
    } catch {
      // A mode lookup that fails is not a reason to allow or deny: fall through
      // to the list, which is the older and stricter behaviour.
    }
    // A panel-less installation cannot render the replacement, so refusing would
    // strand the task. `manual` with no live client is the only such case:
    // under `auto`/`always` `browser_open` can still open one.
    let available = true
    try {
      available = panel?.activation?.() !== 'manual' || panel?.hasClient?.() === true
    } catch {
      available = true
    }
    const decision = decideFetch(state, { url, panel: available, attempt: 1 })
    if (decision.refuse !== true) return undefined
    // Count only refusals: a guard never sees the fetch's result, so "the site
    // failed twice" is not observable here. Two refusals then a pass is the
    // honest version of "a stale entry costs one extra try, not the task".
    const key = keyOf(session, decision.site)
    const seen = (refusals.get(key) ?? 0) + 1
    refusals.set(key, seen)
    if (refusals.size > 200) {
      // Bounded: a long-lived process must not grow a map per session forever.
      refusals.clear()
      refusals.set(key, seen)
    }
    if (seen > TRIGGER_RETRY_LIMIT) return undefined
    return decision.reason
  }
}

/**
 * Wire the bridge, the workspace servers and every tool into one effect.
 *
 * @param {import('cordis').Context} ctx - plugin context.
 * @param {object} [config] - the loader row's config; volatile fields may be readers.
 * @param {{
 *   Bridge?: typeof Bridge,
 *   StaticSites?: typeof StaticSites,
 *   createTools?: typeof createTools,
 *   logger?: (message: string) => void,
 * }} [overrides] - test seams; production call passes nothing.
 * @returns {{ bridge: Bridge, sites: StaticSites, tools: Array<object> }} what was created.
 */
export function applyAgentBrowser(ctx, config = {}, overrides = {}) {
  const BridgeClass = overrides.Bridge ?? Bridge
  const StaticSitesClass = overrides.StaticSites ?? StaticSites
  const makeTools = overrides.createTools ?? createTools
  const log = overrides.logger ?? makeLogger(ctx)

  const settings = normalizeConfig(config)
  // One policy object for both seams: the tool bodies ask it right before they
  // act, and the host guard asks it before any body runs (TICKET-024). Values
  // are read per call, so volatile fields take effect without a reload.
  const rules = createPolicy({
    evalEnabled: config?.evalEnabled,
    sessions: config?.sessions,
    downloads: { ...config?.downloads, maxBytes: settings.downloads.maxBytes },
  })
  const activation = readField(config?.activation, DEFAULT_ACTIVATION)
  const fitWidth = readField(config?.fitWidth, true) !== false
  log(`host half applied (rev ${HOST_REV}, activation=${activation}, fitWidth=${fitWidth}, effects: 1)`)
  // Whether the host let us subclass HarnessError is worth one line: without it
  // the pipeline still shows the message, but `error.info.code` stays empty.
  log(`error codes: ${Object.keys(ERROR_CODES).length} (base: ${HARNESS_ERROR_BASE})`)

  // The settings page saves through the config editor; a profile without one
  // gets a page that says so (the bridge answers 501) instead of a dead button.
  const configChannel = createConfigChannel(ctx, config, settings, log)
  const bridge = new BridgeClass({
    logger: log,
    port: settings.bridge.port,
    timeoutMs: settings.bridge.requestTimeoutMs,
    config: configChannel,
    // The panel may need page-side code outside a tool call (the digest it shows
    // the agent when the human hands control back). Serving it from here keeps a
    // single copy of each in-page script, owned by the half that also ships it.
    sources: { snapshot: snapshotSource, guards: guardsSource, feedback: feedbackSource, pageDownload: pageDownloadSource },
  })
  bridge.note(`host half applied (rev ${HOST_REV})`, { activation, config: configChannel !== null })
  // Published so the settings page's save failures can be told apart: a missing
  // HMR service means the write cannot escape the reload context.
  bridge.setDiagnostics?.({ config: configChannel !== null, hmr: configChannelDiagnostics(ctx) })
  // Listen eagerly: a tool call may arrive before the first poll, and the bind
  // is cheap. Failures are logged and retried by the next `request`.
  bridge.start().catch((error) => { log(`bridge failed to start: ${error.message}`) })

  // Workspace pages are served over loopback: the panel cannot load file://.
  const sites = new StaticSitesClass({ logger: log, maxBytes: settings.static.maxBytes })

  const claim = createClaim(ctx, () => readField(config?.claimBrowserUse, true), log)
  // Claim eagerly as well: a second browser provider should be refused when the
  // plugin loads, not on the first click.
  void claim.sync()

  const gate = {
    request: async (sessionId, type, params, timeoutMs, options) => {
      // Re-read the claim live: flipping `claimBrowserUse` must take effect on
      // the next command, and the seam may appear after this plugin applied.
      await claim.sync()
      // `options` carries the display policy (`show`/`fit`) stamped on by
      // `createGate`; dropping it here would silently pin every command to the
      // default activation and to a width-fitted page.
      return bridge.request(sessionId, type, params, timeoutMs, options)
    },
    takeDigest: (sessionId) => bridge.takeDigest(sessionId),
    // The first-touch approval (TICKET-037) lives on the real bridge, because it
    // needs the panel channel (`hasClient`) and the last reported page (`pageOf`).
    // Forwarding them keeps `createGate`'s `canAsk` honest: without this the gate
    // would decide the host cannot ask and every write would bypass the prompt.
    hasClient: () => bridge.hasClient(),
    approve: (sessionId, request) => bridge.approve(sessionId, request),
    pageOf: (sessionId) => bridge.pageOf(sessionId),
    // TICKET-070: the gate decides how much a command may disturb the layout,
    // and that depends on the session's mode — so it has to be able to ask.
    modeOf: (sessionId) => bridge.modeOf(sessionId),
  }

  const tools = makeTools(ctx, gate, sites, {
    activation: config?.activation,
    fitWidth: config?.fitWidth,
    evalEnabled: config?.evalEnabled,
    sessions: config?.sessions,
    limits: settings.limits,
    downloads: settings.downloads,
    // `enabled` stays a reader (volatile: one failed open can be retried after
    // turning it off); the cap is plain data, validated by `normalizeConfig`.
    searchFallback: {
      enabled: config?.searchFallback?.enabled,
      maxResults: settings.searchFallback.maxResults,
    },
    rules,
    approvals: {
      // `mode` stays a reader (volatile: flipping it applies to the next write);
      // timeout and the site list are plain data, validated by `normalizeConfig`.
      mode: config?.approvals?.mode,
      timeoutMs: settings.approvals.timeoutMs,
      sensitiveSites: settings.approvals.sensitiveSites,
    },
  })

  // TICKET-056: the recorder the tool layer writes into is also what the panel
  // reads through `GET /timeline`. Handing it over here keeps one source of truth
  // (and leaves the bridge usable in tests that never create a timeline).
  bridge.setTimeline?.(tools.timeline ?? null)

  // TICKET-072: what this plugin costs. The meter folds `session/event`, which
  // is the append firehose — one delivery per event, no polling, no replay. It
  // is fed the definitions below so the fixed cost is measured, not guessed,
  // and it goes out on `GET /usage` for the settings page to render.
  const usage = createUsageMeter()
  usage.setTools(tools)
  bridge.setUsageReader?.(() => usage.snapshot())

  // Snapshot before registering: after this point every name above is ours.
  const taken = takenToolNames(ctx, tools.map((tool) => tool.name))

  ctx.effect(() => {
    const disposers = []
    const registered = []
    const failed = []
    // Someone else may own these names: the other browser plugin is a common
    // case, and on this host a duplicate registration throws. One bad name must
    // not take down the other ten tools, and the mismatch must be visible.
    const conflicts = tools.map((tool) => tool.name).filter((name) => taken.has(name))
    if (conflicts.length > 0) {
      log(`tool name conflict: another plugin already owns ${conflicts.join(', ')}. `
        + 'Only one browser backend can be enabled per profile; disable the other one and reload.')
    }
    for (const tool of tools) {
      try {
        disposers.push(ctx.tools.register(tool))
        registered.push(tool.name)
        log(`registered tool ${tool.name}`)
      } catch (error) {
        failed.push({ name: tool.name, error: String(error?.message ?? error) })
        log(`could not register tool ${tool.name}: ${error?.message ?? error}`)
      }
    }
    // A process-wide guard, filtered to our tool names: a denial happens before
    // the body runs, so a session outside the allow list cannot even touch the
    // panel (TICKET-024). Registered after the tools so `reverse()` below removes
    // it first.
    if (typeof ctx.tools.guard === 'function') {
      try {
        disposers.push(ctx.tools.guard((exec) => rules.guard(exec)))
        log('policy guard registered (session allow list enforced)')
      } catch (error) {
        failed.push({ name: 'tools.guard', error: String(error?.message ?? error) })
        log(`could not register the policy guard: ${error?.message ?? error}`)
      }
    } else {
      log('this host has no ctx.tools.guard(); session policy only applies in the tool bodies')
    }
    // Not a tool: registered even when some tool failed above, because this
    // paragraph is what routes the model to the tools that did register. The
    // decision (mode, injected, competitors) also goes out on `/health`, so
    // "is the rule in the prompt?" is answerable from outside the model.
    disposers.push(registerRoutingPrompt(ctx, config, log, (routing) => {
      bridge.setDiagnostics?.({ routing })
      bridge.note('routing paragraph', routing)
    }))
    // TICKET-070: the conversation-level switch. One paragraph or the other,
    // never both: `watch` replaces the background rules below, and `route` (the
    // default) contributes nothing at all because the background rules already
    // say what to do.
    disposers.push(registerBrowsePrompt(ctx, (sessionId) => bridge.modeOf(sessionId).mode, log, (browse) => {
      bridge.setDiagnostics?.({ browse })
      bridge.note('browse-mode paragraph', browse)
    }))
    // TICKET-069: the reverse rule — when *not* to spend a `web_fetch`. Same
    // mechanism as the routing paragraph on purpose: one way to inject policy,
    // one place to look when a rule did not take. It asks the bridge whether
    // this session is in background mode, so the paragraph stands down in
    // collaboration mode instead of arguing with the one above.
    disposers.push(registerTriggerPrompt(ctx, config, log, (trigger) => {
      bridge.setDiagnostics?.({ trigger })
      bridge.note('trigger paragraph', trigger)
    }, (sessionId) => bridge.modeOf(sessionId).mode !== 'watch'))
    // The refusal half. Registered after the tools so `reverse()` removes it
    // first, and separately from `rules.guard` because that one only filters
    // this plugin's own names — `web_fetch` is the host's tool.
    if (typeof ctx.tools.guard === 'function') {
      try {
        disposers.push(ctx.tools.guard(createTriggerGuard(config, {
          activation: () => String(readField(config?.activation, DEFAULT_ACTIVATION)),
          hasClient: () => bridge.hasClient(),
          modeOf: (sessionId) => bridge.modeOf(sessionId).mode,
        })))
        log('trigger guard registered (browser-only sites refuse web_fetch in background mode)')
      } catch (error) {
        failed.push({ name: 'tools.guard(trigger)', error: String(error?.message ?? error) })
        log(`could not register the trigger guard: ${error?.message ?? error}`)
      }
    }
    // TICKET-070: one way to flip the switch from the composer. It writes the
    // same per-session map the header button writes, so the two can never
    // disagree, and the command plane means flipping it costs no model tokens.
    disposers.push(registerBrowseCommand(ctx, {
      setMode: (sessionId, mode, detail) => bridge.setMode(sessionId, mode, detail),
      modeOf: (sessionId) => bridge.modeOf(sessionId),
    }, log))
    // TICKET-072: the accounting firehose. `session/event` fires once per
    // committed event and never for constructor seeds, so the meter counts this
    // process's activity and nothing replayed into it. Disposed with the effect:
    // a reload must not leave a second meter folding the same events.
    try {
      const off = ctx.on('session/event', (session, event) => {
        try {
          const id = typeof session?.header?.id === 'string' ? session.header.id : ''
          usage.observe(id, event)
        } catch {
          // Counting must never break the step that produced the event.
        }
      })
      if (typeof off === 'function') disposers.push(off)
    } catch (error) {
      failed.push({ name: 'session/event', error: String(error?.message ?? error) })
      log(`could not subscribe to session/event: ${error?.message ?? error}`)
    }
    // The tool surface and any ownership clash go out on `/health`: a half-dead
    // plugin is otherwise indistinguishable from a working one from outside.
    bridge.setDiagnostics?.({
      tools: tools.length,
      registered: registered.length,
      conflicts,
      failed,
    })
    bridge.note('tool surface', { tools: tools.length, registered: registered.length, conflicts })
    // After the tools: a tool must never be able to reach a bridge whose address
    // the panel just lost. `reverse()` below calls this after every tool disposer.
    disposers.push(registerDiscovery(ctx, bridge, log))
    return async () => {
      const failures = []
      // Ordered teardown: tools, then the services they were using.
      for (const dispose of disposers.reverse()) {
        try {
          await dispose?.()
        } catch (error) {
          failures.push(error)
        }
      }
      try {
        await claim.release()
      } catch (error) {
        failures.push(error)
      }
      try {
        await bridge.close()
      } catch (error) {
        failures.push(error)
      }
      try {
        await sites.dispose()
      } catch (error) {
        failures.push(error)
      }
      if (failures.length > 0) {
        throw new AggregateError(failures, `agent-browser: ${failures.length} cleanup step(s) failed`)
      }
    }
  }, 'agent-browser')

  return { bridge, sites, tools }
}
