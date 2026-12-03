/**
 * Config defaults and the rules that turn a loader row into plain settings.
 *
 * Why this file exists instead of doing it all in `index.js`: the schema is
 * built with `@deepseek-ai/schemastery`, which is a peer dependency the DSH host
 * provides — plain `node` cannot resolve it, so anything importable from a unit
 * test has to live outside `index.js`. The schema itself only declares types,
 * defaults and descriptions; the resolution rules (`normalizeConfig`, which
 * guards against a missing or half-filled group) live here and are tested.
 *
 * Naming rule for the ticket: `bridge` / `limits` / `downloads` / `static` are
 * the groups the loader row edits; `DEFAULTS` below is the single source of
 * truth for both the schema and the runtime fallback.
 */
import { DEFAULT_ACTIVATION } from './activation.js'
import { DEFAULT_TRIGGER_MODE, normalizeSitePattern, normalizeTriggerMode } from './trigger.js'

/** Defaults for every configurable value; the schema reads from here too. */
export const DEFAULTS = Object.freeze({
  // Volatile: read through `.get()` on every command, so changes apply live.
  activation: DEFAULT_ACTIVATION,
  fitWidth: true,
  evalEnabled: true,
  claimBrowserUse: true,
  // 'off' = never add the routing paragraph (the shipped default: routing is an
  // operator's decision, so it is opt-in); 'auto' = add it only when another
  // browser tool set is loaded; 'on' = always. See `registerRoutingPrompt`.
  routing: 'off',
  trigger: Object.freeze({
    // TICKET-069: 'hard' refuses the one `web_fetch` call known to be wasted,
    // 'hint' only writes the paragraph, 'off' is the 1.5.x behaviour.
    mode: DEFAULT_TRIGGER_MODE,
    // Empty = the built-in 17-site list; non-empty replaces it wholesale.
    sites: Object.freeze([]),
  }),

  bridge: Object.freeze({
    // 0 = let the OS pick; a fixed port collides with a second DSH instance and
    // is discoverable by any local scanner.
    port: 0,
    requestTimeoutMs: 20_000,
  }),
  limits: Object.freeze({
    navigationTimeoutMs: 45_000,
    snapshotMaxChars: 8000,
    evalMaxChars: 8000,
  }),
  downloads: Object.freeze({
    dir: 'downloads',
    maxBytes: 50 * 1024 * 1024,
    // Extra extensions to refuse on top of `policy.js`'s built-in deny list.
    extraBlockedExtensions: Object.freeze([]),
    // TICKET-065: read a file with the page's own cookies. Off by default —
    // the host has no cookies, and borrowing the session is the user's call.
    pageSession: false,
  }),
  sessions: Object.freeze({
    // Empty = every session may drive the browser (the shipped default).
    allowlist: Object.freeze([]),
  }),
  approvals: Object.freeze({
    // Site-level first-write confirmation (SPEC-003). Reads never prompt; the
    // first write on each site does. 'off' restores the 1.4.x behaviour exactly.
    mode: 'first-touch',
    timeoutMs: 30_000,
    // Extra sites that prompt on every write, on top of the per-session site grant.
    sensitiveSites: Object.freeze([]),
  }),
  dialogs: Object.freeze({
    // What the injected guards do with the page's blocking JS dialogs
    // (TICKET-041): 'record' answers them conservatively and lists them in the
    // tool result; 'off' restores the native dialogs (which freeze the guest
    // renderer until a person clicks).
    mode: 'record',
  }),
  feedback: Object.freeze({
    // In-page marks after an agent action (TICKET-055): a cursor dot, a click
    // ripple, an element highlight or a drag line drawn in a pointer-transparent
    // overlay. Presentation only — the page never receives an event, so this can
    // be turned off without changing any action's behaviour.
    enabled: true,
    durationMs: 900,
  }),
  searchFallback: Object.freeze({
    // Off by default: on this host a search is billed per call, so a failed open
    // must never silently spend the operator's money (TICKET-027).
    enabled: false,
    maxResults: 5,
  }),
  tabs: Object.freeze({
    // TICKET-064: commands that name a tab run against that tab. `true` lets
    // reads from different tabs overlap (writes still run one at a time);
    // `false` puts every page command on one session-wide queue, which is the
    // 1.5.28 behaviour and the user-visible switch for the parallel feature.
    parallel: true,
  }),
  cancel: Object.freeze({
    // TICKET-066: when the caller gives up, the page can be told to stop a job it
    // is running (today: the page-session download's transfer). Off restores the
    // pre-1.5.31 shape — the result is dropped, the work runs to the end — which
    // is the user-visible switch for cancellation reaching into the page.
    pageWork: true,
  }),
  static: Object.freeze({
    maxBytes: 32 * 1024 * 1024,
  }),
  handoff: Object.freeze({
    // TICKET-075: the digest the panel leaves when the user hands control back.
    // 600 is the measured fit for one URL, a handful of changed elements, the
    // human's actions and one console/network tail; 120 is the floor at which a
    // long URL and a click still survive.
    enabled: true,
    maxChars: 600,
  }),
  resume: Object.freeze({
    // TICKET-076: after the panel remounts, reopen the tabs the host still knows
    // about. `disk` is a schema-level placeholder for a later release; this one
    // always stores targets in process memory. `off` reproduces 2.3.1.
    mode: 'memory',
    ttlHours: 24,
  }),
})

/**
 * The default for the `routing` field, exported on its own so the prompt code
 * reads one name instead of reaching into the frozen DEFAULTS object.
 */
export const DEFAULT_ROUTING = DEFAULTS.routing

/**
 * The default for the `trigger.mode` field, exported on its own for the same
 * reason as `DEFAULT_ROUTING`.
 */
export const DEFAULT_TRIGGER = DEFAULTS.trigger.mode

/**
 * Read a value that may be either plain data (non-volatile field) or a volatile
 * reference (`schema.volatile()` parses into an object exposing `.get()`).
 *
 * A missing value always falls back: an old loader row has no `evalEnabled` key,
 * and a plugin that refuses to start over an absent optional field is a worse
 * failure than one that behaves like 1.0.x.
 * @param {unknown} value - the field as it came from the loader row.
 * @param {unknown} fallback - used when the field is absent or its reader is empty.
 * @returns {unknown} the current value.
 */
export function readField(value, fallback) {
  if (value === undefined || value === null) return fallback
  if (typeof value.get === 'function') {
    const current = value.get()
    return current === undefined || current === null ? fallback : current
  }
  return value
}

/** Reject anything that is not a non-negative integer. */
function natural(value, fallback, name) {
  if (value === undefined || value === null) return fallback
  if (!Number.isInteger(value) || value < 0) {
    throw new TypeError(`agent-browser config: ${name} must be a non-negative integer, got ${JSON.stringify(value)}`)
  }
  return value
}

/** Reject anything that is not an integer inside an inclusive range. */
function bounded(value, fallback, name, low, high) {
  const number = natural(value, fallback, name)
  if (number < low || number > high) {
    throw new TypeError(`agent-browser config: ${name} must be between ${low} and ${high}, got ${JSON.stringify(value)}`)
  }
  return number
}

/** Reject anything that is not a non-empty string. */
function text(value, fallback, name) {
  if (value === undefined || value === null) return fallback
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError(`agent-browser config: ${name} must be a non-empty string, got ${JSON.stringify(value)}`)
  }
  return value
}

/** Reject anything that is not a boolean. */
function flag(value, fallback, name) {
  if (value === undefined || value === null) return fallback
  if (typeof value !== 'boolean') {
    throw new TypeError(`agent-browser config: ${name} must be a boolean, got ${JSON.stringify(value)}`)
  }
  return value
}

/** Reject anything that is not an array of non-empty strings. */
function texts(value, fallback, name) {
  if (value === undefined || value === null) return fallback
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string' || entry.trim() === '')) {
    throw new TypeError(`agent-browser config: ${name} must be an array of non-empty strings, got ${JSON.stringify(value)}`)
  }
  return value.map((entry) => entry.trim())
}

/** Reject anything that is not one of the allowed strings. */
function oneOf(value, fallback, allowed, name) {
  if (value === undefined || value === null) return fallback
  if (typeof value !== 'string' || allowed.includes(value) === false) {
    throw new TypeError(`agent-browser config: ${name} must be one of ${allowed.map((entry) => JSON.stringify(entry)).join(', ')}, got ${JSON.stringify(value)}`)
  }
  return value
}

/**
 * Flatten a validated loader row into the plain settings the host half uses.
 *
 * Groups are optional (the 1.0.x row has none), so every field falls back to
 * `DEFAULTS`; values that are present but of the wrong shape are refused rather
 * than coerced. The schema normally catches those first — this is the second
 * line of defence for a config assembled by hand in a test or a probe.
 * @param {object} [config] - the loader row's `config`.
 * @returns {{ bridge: object, limits: object, downloads: object, static: object, sessions: object, searchFallback: object, approvals: object, dialogs: object, feedback: object, tabs: object, cancel: object, handoff: object, resume: object, trigger: object }}
 */
export function normalizeConfig(config = {}) {
  const row = config ?? {}
  const bridge = row.bridge ?? {}
  const limits = row.limits ?? {}
  const downloads = row.downloads ?? {}
  const site = row.static ?? {}
  const sessions = row.sessions ?? {}
  const fallback = row.searchFallback ?? {}
  const trigger = row.trigger ?? {}
  return {
    bridge: {
      port: natural(bridge.port, DEFAULTS.bridge.port, 'bridge.port'),
      requestTimeoutMs: natural(bridge.requestTimeoutMs, DEFAULTS.bridge.requestTimeoutMs, 'bridge.requestTimeoutMs'),
    },
    limits: {
      navigationTimeoutMs: natural(limits.navigationTimeoutMs, DEFAULTS.limits.navigationTimeoutMs, 'limits.navigationTimeoutMs'),
      snapshotMaxChars: natural(limits.snapshotMaxChars, DEFAULTS.limits.snapshotMaxChars, 'limits.snapshotMaxChars'),
      evalMaxChars: natural(limits.evalMaxChars, DEFAULTS.limits.evalMaxChars, 'limits.evalMaxChars'),
    },
    downloads: {
      dir: text(downloads.dir, DEFAULTS.downloads.dir, 'downloads.dir'),
      maxBytes: natural(downloads.maxBytes, DEFAULTS.downloads.maxBytes, 'downloads.maxBytes'),
      extraBlockedExtensions: texts(downloads.extraBlockedExtensions, [...DEFAULTS.downloads.extraBlockedExtensions], 'downloads.extraBlockedExtensions'),
      pageSession: flag(readField(downloads.pageSession, DEFAULTS.downloads.pageSession), DEFAULTS.downloads.pageSession, 'downloads.pageSession'),
    },
    static: {
      maxBytes: natural(site.maxBytes, DEFAULTS.static.maxBytes, 'static.maxBytes'),
    },
    trigger: {
      // `mode` may arrive as a volatile reader, so it is unwrapped first.
      // An unknown value falls back to `hard` rather than throwing: the schema
      // already refuses nonsense, and this is the second line of defence.
      mode: normalizeTriggerMode(readField(trigger.mode, DEFAULT_TRIGGER)),
      // Entries are validated here, not at match time: a typo in the list must
      // fail the load with the offending entry named, not silently never match.
      sites: trigger.sites === undefined || trigger.sites === null
        ? [...DEFAULTS.trigger.sites]
        : texts(trigger.sites, [...DEFAULTS.trigger.sites], 'trigger.sites').map((entry) => normalizeSitePattern(entry)),
    },
    sessions: {
      allowlist: texts(sessions.allowlist, [...DEFAULTS.sessions.allowlist], 'sessions.allowlist'),
    },
    searchFallback: {
      // `enabled` may arrive as a volatile reader (the schema wraps it), so it is
      // unwrapped before the shape check — the reader itself is a valid value.
      enabled: flag(readField(fallback.enabled, DEFAULTS.searchFallback.enabled), DEFAULTS.searchFallback.enabled, 'searchFallback.enabled'),
      maxResults: natural(fallback.maxResults, DEFAULTS.searchFallback.maxResults, 'searchFallback.maxResults'),
    },
    approvals: {
      mode: oneOf(readField(row.approvals?.mode, DEFAULTS.approvals.mode), DEFAULTS.approvals.mode, ['first-touch', 'off'], 'approvals.mode'),
      timeoutMs: natural(row.approvals?.timeoutMs, DEFAULTS.approvals.timeoutMs, 'approvals.timeoutMs'),
      sensitiveSites: texts(row.approvals?.sensitiveSites, [...DEFAULTS.approvals.sensitiveSites], 'approvals.sensitiveSites'),
    },
    dialogs: {
      mode: oneOf(readField(row.dialogs?.mode, DEFAULTS.dialogs.mode), DEFAULTS.dialogs.mode, ['record', 'off'], 'dialogs.mode'),
    },
    feedback: {
      enabled: flag(readField(row.feedback?.enabled, DEFAULTS.feedback.enabled), DEFAULTS.feedback.enabled, 'feedback.enabled'),
      durationMs: Math.min(5000, Math.max(100, natural(row.feedback?.durationMs, DEFAULTS.feedback.durationMs, 'feedback.durationMs'))),
    },
    tabs: {
      parallel: flag(readField(row.tabs?.parallel, DEFAULTS.tabs.parallel), DEFAULTS.tabs.parallel, 'tabs.parallel'),
    },
    cancel: {
      pageWork: flag(readField(row.cancel?.pageWork, DEFAULTS.cancel.pageWork), DEFAULTS.cancel.pageWork, 'cancel.pageWork'),
    },
    handoff: {
      enabled: flag(readField(row.handoff?.enabled, DEFAULTS.handoff.enabled), DEFAULTS.handoff.enabled, 'handoff.enabled'),
      // Clamped rather than refused: a slightly wrong number must still leave a
      // usable digest, and the panel reads this on every handback.
      maxChars: Math.min(1500, Math.max(120, natural(readField(row.handoff?.maxChars, DEFAULTS.handoff.maxChars), DEFAULTS.handoff.maxChars, 'handoff.maxChars'))),
    },
    resume: {
      mode: oneOf(readField(row.resume?.mode, DEFAULTS.resume.mode), DEFAULTS.resume.mode, ['memory', 'disk', 'off'], 'resume.mode'),
      ttlHours: bounded(row.resume?.ttlHours, DEFAULTS.resume.ttlHours, 'resume.ttlHours', 1, 168),
    },
  }
}
