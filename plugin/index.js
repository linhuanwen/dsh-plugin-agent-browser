/**
 * Host half entry point.
 *
 * Kept thin on purpose: this is the only file that imports schemastery, which
 * the DSH host provides but plain `node` cannot resolve. Everything worth
 * testing (config resolution, lifecycle, tool wiring) lives in `config.js`,
 * `apply.js` and `tools.js`.
 *
 * Config groups mirror the ticket that introduced them (TICKET-016, plus
 * `sessions` from TICKET-024 and `searchFallback` from TICKET-027): `bridge` /
 * `limits` / `downloads` / `static` / `sessions` / `dialogs` / `feedback` /
 * `tabs` / `cancel` are restart fields (the plugin is replaced when they
 * change), while `activation`, `fitWidth`, `evalEnabled`, `claimBrowserUse`,
 * `routing` and the `.volatile()` subfields named in `VOLATILE_SUBFIELDS`
 * (`trigger.mode`, `approvals.mode`, `searchFallback.enabled`) are read through a
 * reader on every use, so a config-editor change applies live. The loader honours
 * `.volatile()` per field, so a group can mix the two; `CONFIG_FIELDS` in
 * `apply.js` is what the settings page reads to tell the user which is which.
 */
import z from '@deepseek-ai/schemastery'
import { ACTIVATIONS } from './activation.js'
import { applyAgentBrowser } from './apply.js'
import { DEFAULTS } from './config.js'

export const name = 'dsh-plugin-agent-browser'

/** Tools, image attachments and the system-prompt registry are the host services we need. */
export const inject = ['tools', 'attachments', 'systemPrompt']

export const Config = z.object({
  // A plain string rather than an enum schema: an unknown value must not stop
  // the plugin from loading, and `normalizeActivation` already fails towards
  // `auto` (the safe direction — see activation.js).
  activation: z.string()
    .default(DEFAULTS.activation)
    .description(`When the browser panel may open itself: ${ACTIVATIONS.join(' / ')}.`)
    .volatile(),
  // On by default: a narrow sidebar showing one column of a 1200px layout is the
  // common case, and the page reads better fitted. Off means "100%, scroll
  // sideways", which is a legitimate choice for an app-like page.
  fitWidth: z.boolean()
    .default(DEFAULTS.fitWidth)
    .description('Shrink the page after each navigation so its layout fits the panel width (no sideways scrolling).')
    .volatile(),
  // Off is the publishing default for a future release; on keeps 1.0.x behaviour
  // for this installation. When off, `browser_eval` fails with `eval_disabled:`.
  evalEnabled: z.boolean()
    .default(DEFAULTS.evalEnabled)
    .description('Allow browser_eval to run arbitrary JavaScript in the page. Turn off when the panel visits untrusted pages.')
    .volatile(),
  claimBrowserUse: z.boolean()
    .default(DEFAULTS.claimBrowserUse)
    .description('Hold the harness `browserUse` slot while this panel provides browser tools, so a second provider cannot drive the same page.')
    .volatile(),
  // Tool descriptions lose to skill bodies and to a user's AGENTS.md, which is
  // exactly where a profile that also ships `dsh-pilot` points browser work.
  // A system-prompt section is assembled for every step and outranks both, so
  // this is where the routing rule has to live (TICKET-035).
  routing: z.string()
    .default(DEFAULTS.routing)
    .description('Add a routing paragraph to the agent system prompt: off (the default), auto (only when another browser tool set is loaded), or on.')
    .volatile(),

  // TICKET-069: the reverse rule. `routing` says when the panel is the right
  // tool; this says when the cheap text path is the wrong one. `mode` is
  // volatile (the next step obeys a change), `sites` is data and reloads.
  trigger: z.object({
    mode: z.string()
      .default(DEFAULTS.trigger.mode)
      .description('Background-mode web rule: hard (refuse the one web_fetch that is known to return an empty shell, and tell the agent to use browser_open), hint (only write the rule into the prompt), or off (1.5.x behaviour).')
      .volatile(),
    sites: z.array(z.string())
      .default([])
      .description('Sites that must go straight to browser_open. Empty means the built-in list of 17 measured sites; any non-empty list replaces it wholesale. Entries are host or host/path prefixes.'),
  })
    .default({})
    .description('When a plain web_fetch is a waste: the browser-only site list and how strictly it is enforced (TICKET-069).'),

  bridge: z.object({
    port: z.natural()
      .default(DEFAULTS.bridge.port)
      .description('Loopback port for the panel channel. 0 (default) lets the OS pick one; the panel learns it from the host discovery route, so two instances never collide.'),
    requestTimeoutMs: z.natural()
      .default(DEFAULTS.bridge.requestTimeoutMs)
      .description('How long a tool waits for the panel to pick up and finish its command.'),
  })
    .default({})
    .description('Panel channel: port and command timeout.'),

  limits: z.object({
    navigationTimeoutMs: z.natural()
      .default(DEFAULTS.limits.navigationTimeoutMs)
      .description('Budget for browser_open to finish loading a page.'),
    snapshotMaxChars: z.natural()
      .default(DEFAULTS.limits.snapshotMaxChars)
      .description('Default character budget for the accessibility tree in browser_snapshot.'),
    evalMaxChars: z.natural()
      .default(DEFAULTS.limits.evalMaxChars)
      .description('Default character budget for the serialized value in browser_eval.'),
  })
    .default({})
    .description('Per-tool budgets. Lowering snapshotMaxChars is the cheapest way to cut context cost.'),

  downloads: z.object({
    dir: z.string()
      .default(DEFAULTS.downloads.dir)
      .description('Directory under the session working directory that browser_download writes into.'),
    maxBytes: z.natural()
      .default(DEFAULTS.downloads.maxBytes)
      .description('Largest file browser_download will save.'),
    extraBlockedExtensions: z.array(z.string())
      .default([])
      .description('Extra file extensions to refuse on top of the built-in list (executables are already refused).'),
    pageSession: z.boolean()
      .default(DEFAULTS.downloads.pageSession)
      .description('Allow browser_download({ withPageSession: true }) to read a file with the panel page’s login cookies. Off by default: the bytes come from the page, not the host.'),
  })
    .default({})
    .description('browser_download target, size ceiling and extra extension denials.'),

  sessions: z.object({
    allowlist: z.array(z.string())
      .default([])
      .description('Session (agent) ids allowed to use the browser tools. Empty means every session may.'),
  })
    .default({})
    .description('Who may drive the browser; enforced by a host guard before any tool body runs.'),

  searchFallback: z.object({
    // Off by default, and it stays off through every release: on this host the
    // default search route is billed per call (TICKET-027 U7). Turning this on is
    // an explicit operator decision, so it is also `.volatile()` — the next failed
    // open behaves differently without reloading the panel.
    enabled: z.boolean()
      .default(DEFAULTS.searchFallback.enabled)
      .description('When a page fails to open (or asks for a human), run one site-scoped web search and add the candidates to the error. Each search may be billed; nothing is opened automatically.')
      .volatile(),
    maxResults: z.natural()
      .default(DEFAULTS.searchFallback.maxResults)
      .description('Most candidates one fallback search may attach to an error (1–10, clamped).'),
  })
    .default({})
    .description('Optional: on a failed open, suggest same-site pages found by web search. Off by default because searches may be billed.'),

  static: z.object({
    maxBytes: z.natural()
      .default(DEFAULTS.static.maxBytes)
      .description('Largest file the loopback workspace server will serve to the panel.'),
  })
    .default({})
    .description('The read-only workspace server that lets the panel open local files.'),

  approvals: z.object({
    // Volatile: the panel asks for consent per action, so flipping the mode in the
    // config editor applies to the next write without a reload.
    mode: z.string()
      .default(DEFAULTS.approvals.mode)
      .description('Write-action confirmation: first-touch (the default — reads never prompt, the first write on each site does) or off (1.4.x behaviour).')
      .volatile(),
    timeoutMs: z.natural()
      .default(DEFAULTS.approvals.timeoutMs)
      .description('How long the panel has to answer a confirmation prompt before the action is refused (2s–120s).'),
    sensitiveSites: z.array(z.string())
      .default([])
      .description('Sites that prompt on every write, even after the user allowed the site for this session. Host names or URLs.'),
  })
    .default({})
    .description('Site-level first-write confirmation for actions that change the page (SPEC-003, TICKET-037/038).'),

  dialogs: z.object({
    // Restart-scoped: the guards read the mode when they are injected on each
    // document, so the panel picks a change up on the next navigation.
    mode: z.string()
      .default(DEFAULTS.dialogs.mode)
      .description('What to do with a page\'s blocking JS dialogs: record (the default — answer conservatively, list them in the tool result) or off (native dialogs, which freeze the page until a person clicks).'),
  })
    .default({})
    .description('How the injected guards handle alert/confirm/prompt (TICKET-041).'),

  feedback: z.object({
    // Presentation only (TICKET-055): marks are drawn in a pointer-transparent
    // overlay and never change what an action does, so turning them off is safe.
    enabled: z.boolean()
      .default(DEFAULTS.feedback.enabled)
      .description('Draw a short in-page mark (cursor dot, click ripple, element highlight, drag line) after each agent action, so the person can see where it acted. The page never receives an event.'),
    durationMs: z.natural()
      .default(DEFAULTS.feedback.durationMs)
      .description('How long an in-page mark stays visible, 100–5000ms (clamped).'),
  })
    .default({})
    .description('In-page visual feedback for agent actions (TICKET-055).'),

  tabs: z.object({
    // TICKET-064: the user-visible switch for multi-tab work. Page tools accept
    // a `tab` id; this only decides whether different tabs may run at the same
    // time. Writes stay serialized either way.
    parallel: z.boolean()
      .default(DEFAULTS.tabs.parallel)
      .description('Let page commands aimed at different tabs overlap (reads only — writes stay one at a time). Set false to queue every page command in the session, which is the pre-1.5.29 behaviour.'),
  })
    .default({})
    .description('Multi-tab routing and parallel reads (TICKET-064).'),

  cancel: z.object({
    // TICKET-066: the user-visible switch for cancellation reaching into the
    // page. Off keeps the old "drop the result, let the work finish" shape.
    pageWork: z.boolean()
      .default(DEFAULTS.cancel.pageWork)
      .description('When a tool call is cancelled, also tell the page to stop a job it is running (today: the page-session download transfer). Off drops the result but lets the job finish.'),
  })
    .default({})
    .description('How far a cancellation propagates (TICKET-066).'),

  handoff: z.object({
    // TICKET-075: hot because every handback reads it; a changed length applies
    // to the next digest without a reload.
    enabled: z.boolean()
      .default(DEFAULTS.handoff.enabled)
      .description('When the user hands control back, leave a digest with the browser_snapshot header: what changed, what the human did, and the URL. Off restores the 2.3.x one-line summary.')
      .volatile(),
    maxChars: z.natural()
      .default(DEFAULTS.handoff.maxChars)
      .description('Character budget for that digest, 120–1500 (clamped). Lines are dropped from least to most useful; URL and hint always stay.')
      .volatile(),
  })
    .default({})
    .description('The handoff digest the panel leaves when the user hands control back (TICKET-075).'),

  resume: z.object({
    // TICKET-076: `disk` is a schema-level placeholder; this release stores the
    // target list in process memory and `off` reproduces 2.3.1 exactly.
    mode: z.string()
      .default(DEFAULTS.resume.mode)
      .description('What the panel reopens after it remounts: memory (targets the host still holds), off (start blank, the 2.3.1 behaviour), or disk (accepted for a future release; currently behaves like memory).')
      .volatile(),
    ttlHours: z.natural()
      .default(DEFAULTS.resume.ttlHours)
      .description('How long a memory resume record stays usable, 1–168 hours. Only a future disk mode persists across a host restart.'),
  })
    .default({})
    .description('Reopen the tabs the host remembers after the panel reloads (TICKET-076).'),
})

/**
 * Register the bridge and every browser tool.
 * @param {import('cordis').Context} ctx - the plugin context.
 * @param {object} [config] - the row's validated config; volatile fields are readers.
 */
export function apply(ctx, config = {}) {
  applyAgentBrowser(ctx, config)
}
