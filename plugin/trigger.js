/**
 * The backend-mode trigger rule (TICKET-069).
 *
 * Background mode is the default: the agent answers with `web_search` /
 * `web_fetch` and only opens the panel when a page needs a real browser. That
 * only works if "this URL cannot be fetched as text" is a fact the plugin can
 * state, not a hope about the model's judgement — `docs/design/
 * web-tools-and-agent-browser.md` §10 measured that a rewritten tool
 * description changed the choice 0/2 → 0/2.
 *
 * So the rule is two things built from one list:
 *
 * - a system-prompt paragraph (`TRIGGER_TEXT`), the *necessary* half;
 * - a host guard that refuses the one call that is known to be wasted
 *   (`web_fetch` against a listed site), the *sufficient* half.
 *
 * The list is data, not a constant: sites get redesigned, and this repository's
 * 27-site probe (`docs/design/browser-trigger-rules.md` §7) is a snapshot.
 * `sites: []` means "use the built-in 17"; any non-empty list replaces it
 * wholesale, because "drop pinduoduo from the list" has to be expressible.
 *
 * Everything here is pure: parsing a URL, matching a pattern, deciding a
 * denial. The caller (apply.js) owns the guard registration and the prompt.
 */

/** Accepted values of `trigger.mode`, in menu order. */
export const TRIGGER_MODES = Object.freeze(['hard', 'hint', 'off'])

/**
 * The shipped mode. `hard` is what the user picked (m00543 "1、硬规则"): the
 * whole point of the list is that the first fetch to a known shell never
 * happens. `hint` keeps the paragraph and drops the refusal; `off` restores the
 * 1.5.x behaviour exactly.
 */
export const DEFAULT_TRIGGER_MODE = 'hard'

/**
 * Sites whose text a plain HTTP GET cannot show (measured 2026-11-29).
 *
 * Grouped only for readability — the rule treats them identically, because for
 * the agent the conclusion is the same: this URL needs a browser. What it does
 * *in* the browser differs (maps wait for tiles, shops wait for a mount, login
 * walls wait for a person), and that is the panel's problem, not this list's.
 *
 * Entries are `host` or `host/path-prefix`. A bare host also matches its
 * subdomains, so `1688.com` covers `s.1688.com`.
 */
export const BUILTIN_TRIGGER_SITES = Object.freeze([
  // Maps: tiles are fetched by JavaScript, so the HTML is a 4–61 character shell.
  'map.baidu.com',
  'amap.com',
  'map.qq.com',
  'cn.bing.com/maps',
  'tianditu.gov.cn',
  // Shops and travel: client-rendered, the HTML is a mount point.
  '12306.cn',
  '1688.com',
  'pinduoduo.com',
  'douyin.com',
  'fliggy.com',
  'you.163.com',
  'vip.com',
  'goofish.com',
  // A challenge wall: a plain GET is answered with a verification page.
  'dianping.com',
  // Login walls: a plain GET is answered with a sign-in page, never the content.
  'weibo.com',
  'xiaohongshu.com',
  'zhihu.com',
])

/**
 * How many times one session may be refused on one site before the rule gives
 * way.
 *
 * The list is empirical, so it can be wrong: a site can start server-rendering
 * its pages tomorrow. The cost of a stale entry must be "one extra try", never
 * "the task cannot be finished", so a third attempt is allowed through and the
 * refusal message says so.
 */
export const TRIGGER_RETRY_LIMIT = 2

/**
 * Coerce a config value into a known trigger mode.
 * @param {unknown} value - whatever the loader row held.
 * @returns {'hard'|'hint'|'off'} a usable mode.
 */
export function normalizeTriggerMode(value) {
  if (typeof value !== 'string') return DEFAULT_TRIGGER_MODE
  const mode = value.trim().toLowerCase()
  return TRIGGER_MODES.includes(mode) ? mode : DEFAULT_TRIGGER_MODE
}

/**
 * Rewrite one configured entry into the form the matcher compares against.
 *
 * Accepted: `example.com`, `example.com/`, `https://example.com/path`,
 * `example.com/path`. Rejected: anything that is not a host with an optional
 * path — a bare `*`, a space, a scheme other than http(s).
 * @param {unknown} value - one entry from `trigger.sites`.
 * @returns {string} `host` or `host/path`.
 * @throws {TypeError} when the entry cannot be a URL prefix.
 */
export function normalizeSitePattern(value) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError(`agent-browser config: trigger.sites entries must be non-empty strings, got ${JSON.stringify(value)}`)
  }
  const raw = value.trim()
  let host = ''
  let path = ''
  try {
    const parsed = new URL(raw.includes('://') ? raw : `https://${raw}`)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new TypeError('scheme')
    }
    host = parsed.hostname.toLowerCase()
    path = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, '')
  } catch {
    throw new TypeError(`agent-browser config: trigger.sites entry ${JSON.stringify(value)} is not a host or host/path prefix`)
  }
  if (host === '' || host.includes(' ') || host.includes('*')) {
    throw new TypeError(`agent-browser config: trigger.sites entry ${JSON.stringify(value)} is not a host or host/path prefix`)
  }
  return path === '' ? host : `${host}${path}`
}

/**
 * The effective list plus where it came from.
 *
 * `source` is what makes the decision auditable: "17 sites" and "17 sites
 * because the operator left the field empty" are different facts when a rule
 * fires unexpectedly.
 * @param {unknown} configured - `trigger.sites` from the loader row.
 * @returns {{ sites: string[], source: 'builtin'|'config' }} the list.
 */
export function triggerSites(configured) {
  if (!Array.isArray(configured) || configured.length === 0) {
    return { sites: [...BUILTIN_TRIGGER_SITES], source: 'builtin' }
  }
  return { sites: configured.map((entry) => normalizeSitePattern(entry)), source: 'config' }
}

/**
 * The resolved trigger rule for one plugin instance.
 * @param {{ mode?: unknown, sites?: unknown }} [config] - the row's `trigger` group.
 * @returns {{ mode: 'hard'|'hint'|'off', sites: string[], source: 'builtin'|'config' }} state.
 */
export function triggerState(config = {}) {
  const mode = normalizeTriggerMode(config?.mode)
  const { sites, source } = triggerSites(config?.sites)
  return { mode, sites, source }
}

/**
 * Does one configured pattern cover this URL?
 * @param {string} pattern - `host` or `host/path`, already normalized.
 * @param {{ hostname: string, pathname: string }} parsed - the candidate URL.
 * @returns {boolean} true when the pattern covers it.
 */
function patternCovers(pattern, parsed) {
  const slash = pattern.indexOf('/')
  const host = slash === -1 ? pattern : pattern.slice(0, slash)
  const path = slash === -1 ? '' : pattern.slice(slash)
  const candidate = parsed.hostname.toLowerCase()
  if (candidate !== host && candidate.endsWith(`.${host}`) === false) return false
  if (path === '') return true
  const candidatePath = parsed.pathname === '/' ? '/' : parsed.pathname.replace(/\/+$/, '')
  // A path prefix stops at a segment boundary: `…/maps` must not cover
  // `…/mapsearch`, or the list would grow teeth it does not have evidence for.
  return candidatePath === path || candidatePath.startsWith(`${path}/`)
}

/**
 * Which entry of the list, if any, covers this URL.
 * @param {string[]} sites - normalized patterns.
 * @param {unknown} url - the URL a tool is about to fetch or open.
 * @returns {string|null} the matching pattern, or null.
 */
export function matchedSite(sites, url) {
  if (!Array.isArray(sites) || sites.length === 0) return null
  let parsed
  try {
    parsed = new URL(String(url))
  } catch {
    return null
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
  for (const pattern of sites) {
    if (typeof pattern === 'string' && pattern !== '' && patternCovers(pattern, parsed)) return pattern
  }
  return null
}

/**
 * Why a `web_fetch` call is refused, in the words the model will read.
 *
 * The message must carry three things or the refusal is a dead end: that
 * nothing was sent (the guard runs before the body), what to do instead, and
 * that a retry is possible when the entry is stale.
 * @param {string} site - the matched pattern.
 * @returns {string} the denial text.
 */
export function refuseFetchReason(site) {
  return `web_fetch was not sent: ${site} is on this installation's browser-only list, because a plain HTTP GET `
    + 'returns an empty shell (or a sign-in page) instead of the content. Use browser_open for this URL instead — '
    + 'the panel renders it, and a human can sign in there. Nothing was fetched, so no request was wasted.'
}

/**
 * The decision for one guarded call.
 *
 * `state` comes from `triggerState`, `url` is lifted out of the call's
 * arguments by the caller (a pure function keeps this testable and keeps
 * apply.js free of URL parsing).
 * @param {{ mode: string, sites: string[], source: string }} state - resolved rule.
 * @param {{ url?: unknown, panel?: boolean, attempt?: number }} [input] - call facts.
 *   `panel` is false when no panel could render the replacement; `attempt` is how
 *   many times this session already hit this site (1-based).
 * @returns {{ refuse: false, reason: '' } | { refuse: true, reason: string, site: string }} the decision.
 */
export function decideFetch(state, input = {}) {
  const none = { refuse: false, reason: '' }
  if (state?.mode !== 'hard') return none
  const site = matchedSite(state.sites, input?.url)
  if (site === null) return none
  // No panel means no replacement: refusing would strand the task.
  if (input.panel === false) return none
  const attempt = Number(input.attempt)
  if (Number.isFinite(attempt) && attempt > TRIGGER_RETRY_LIMIT) return none
  return { refuse: true, reason: refuseFetchReason(site), site }
}

/**
 * The prompt paragraph (English, like `ROUTING_TEXT`: the agent prompt is one
 * language and a mixed one reads as noise).
 *
 * The six steps are compressed to the ones that change a decision — the
 * workspace-page step belongs to `browser_open`'s own description, and the
 * "neither applies" step is what the model already does by default.
 * @param {string[]} sites - the effective list, shown so the rule is checkable
 *   by the reader instead of being a claim about an invisible table.
 * @returns {string} the paragraph.
 */
export function triggerText(sites) {
  const list = Array.isArray(sites) && sites.length > 0 ? sites.join(', ') : 'none'
  return 'Web access, background mode. Answer with `web_fetch` (a URL you already have) or `web_search` '
    + '(when you only know what to look for; follow up with `web_fetch`). A real browser is the exception, for '
    + 'five cases only: a workspace file or local page (use `browser_open({ path })`); a page that must run '
    + 'JavaScript before it has content; a task that needs clicking, typing, scrolling or a download; a page '
    + 'behind a sign-in; or a result that has to be screenshotted as evidence. '
    + `These sites are known to serve an empty shell, a challenge page or a sign-in wall to a plain GET, so go `
    + `straight to \`browser_open\` for them — do not spend a \`web_fetch\` first: ${list}. `
    + 'Escalate a `web_fetch` only on one of three outcomes: a 200 whose visible text is under ~200 characters, '
    + 'a 403/429/503 or a challenge page, or an explicit "enable JavaScript" placeholder. Do not escalate a 404, '
    + 'a DNS/TLS failure, a timeout, or a paywall — and never open the panel just to read a summary you could '
    + 'have fetched.'
}
