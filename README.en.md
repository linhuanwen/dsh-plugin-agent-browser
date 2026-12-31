<div align="center">

<img src="docs/assets/icon.svg" width="84" alt="agent browser panel" />

# DSH-Agent Side Panel Browser

**Let the agent work a real browser inside DeepSeek Harness's right sidebar: it can see the page, it can click, and you can take over at any moment.**

`dsh-plugin-agent-browser` · a DeepSeek Harness desktop plugin · [中文](README.md)

<p>
  <img alt="version 2.4.3" src="https://img.shields.io/badge/version-2.4.3-2563eb?style=flat-square" />
  <img alt="DSH 0.2.2 - 0.4.0" src="https://img.shields.io/badge/DSH-0.2.2%20~%200.4.0-1d4ed8?style=flat-square" />
  <img alt="20 tools" src="https://img.shields.io/badge/tools-20-0f766e?style=flat-square" />
  <img alt="645 tests passed" src="https://img.shields.io/badge/tests-645%20passed-16a34a?style=flat-square" />
  <img alt="platform Windows and macOS" src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS-475569?style=flat-square" />
  <img alt="license MIT" src="https://img.shields.io/badge/license-MIT-0284c7?style=flat-square" />
</p>

[See it work](#it-really-does-the-work) · [Thirty-second start](#thirty-second-start) · [What it does](#what-it-does) · [Two modes](#two-modes-background-search--collaborative-browsing) · [Taking over](#human-checks-and-taking-over) · [Docs map](#docs-map)

</div>

<p align="center"><img src="docs/assets/hero.svg" width="760" alt="A conversation on the left and a real browser panel in the right sidebar; a badge at the top says a check was detected and is waiting for you, and the panel has a take-over button" /></p>

DSH desktop could already open a web page: you click, you drive. What this plugin adds is not "another browser" but **the same panel, usable by the agent** — it sees elements by `ref`, clicks them, fills forms, brings files back, and hands the mouse back to you in the middle of all that.

The built-in `web_search` / `web_fetch` cover "anonymous, fast, read-only" text extraction. This plugin covers the other half: "your login, your eyes on the page, hands that can act".

## It really does the work

Two screenshots from real runs. Both are jobs the fetch channel simply cannot do.

<div align="center">

<table align="center">
<tr>
<td align="center" width="50%"><img src="docs/assets/case-ccgp-list.jpg" width="320" alt="A search result page on a government platform, showing a batch of notices filtered by keyword and date" /><br /><sub><b>Government platform</b><br />filter a batch of notices by keyword and date,<br />then page through them into a table</sub></td>
<td align="center" width="50%"><img src="docs/assets/case-baidu-earth.jpg" width="320" alt="A map's terrain layer, showing mountains, rivers and highways" /><br /><sub><b>Map terrain</b><br />switch to the terrain layer, zoom to the<br />target area, capture it as a reference</sub></td>
</tr>
</table>

</div>

What these have in common: **the page has to actually run before there is any content.** The notice list is fetched by JavaScript and rendered; the terrain tiles load on demand. `web_fetch` on either one returns an empty shell.

## Two modes: background search / collaborative browsing

In one conversation you may want it to quietly look things up; in another you want the page spread out in front of you while it works. Since 2.0 these are separate: **every conversation has its own switch**, and this is the first thing worth understanding — it decides which channel the agent takes by default, whether the panel opens, and whether the background site block still applies.

| Mode | When to use it | What it does |
|---|---|---|
| **Background search** (default, `route`) | research, reading docs, fact-checking | Prefers `web_fetch` / `web_search`; opens the panel only when a page needs JS, a login, real interaction or a screenshot. Sites whose bare HTML is an empty shell (maps, shopping, 12306 and friends) go straight to the browser — **saving that one doomed `web_fetch`** |
| **Collaborative browsing** (`watch`) | watching together, confirming step by step, taking over at will | Uses the browser whenever it can, keeps the panel open without stealing focus, and shows screenshots as results. The background site block stops applying, because trying a fetch first is now a reasonable choice rather than a wasted request |

Two ways to switch, identical in effect:

- **The button next to the conversation title** (`后台搜索` ⇄ `协作浏览`); switching to collaborative also opens the panel;
- **Slash commands**: `/browse` for collaborative, `/browse off` back to background.

State is per conversation, independent between them, and **not persisted** — a DSH restart returns everything to background search. It changes no tool table, no take-over state machine and no approval policy: only which prompt section is used, whether the background `web_fetch` block applies, and whether the panel competes for focus.

## Thirty-second start

### 1. Check the environment

| Item | Requirement |
|---|---|
| Host | **DSH Desktop (Electron) only.** The panel needs `<webview>` and the `globalThis.dshDesktop.browser` lease; the web build has neither |
| DSH version | `>=0.2.2-rc.3 <0.5.0` (tested on `0.2.2-rc.5` and `0.4.0-rc.1`) |
| OS | Windows / macOS desktop |
| Network | The bridge listens on `127.0.0.1` only; pages load through the panel's own network stack, with your logins |

### 2. Install the bundle

Ask the agent in a conversation to install the tarball from the repo (usually no restart is needed; if the panel still behaves like the old build, the client bundle was cached — do a full DSH restart):

```text
plugin_manager action: install_bundle
                target: dist/dsh-plugin-agent-browser/dsh-plugin-agent-browser-2.4.3.tgz
```

### 3. Open the panel, then say one sentence

Click **+** in the right sidebar and pick **"Browser (Agent)"** from the guide page. The first time, you log into the target site yourself; the session stays in the panel and later pages and the agent reuse it within the same process.

You do not need to know any tool names. Just say what you want:

> Open the government procurement site, search "server + last month", turn the first several results into a table, then take a full-page screenshot.

It walks `browser_open` → `browser_snapshot` → clicking the search box by `ref`, clicking search, paging → `browser_screenshot` on its own. You can watch every step in the panel and take over whenever it gets stuck.

## What it does

| Capability | In concrete terms |
|---|---|
| **A real browser in the sidebar** | An Electron `<webview>` — not a screenshot stream, not a headless browser. Logins, cookies, JS rendering and cross-origin iframes are all real, and the page is right in front of you |
| **Snapshots with `ref`** | `browser_snapshot` hands the model an accessibility tree plus one screenshot. Every interactive element carries `[ref=eN]`, and a stable `[loc="css:…"]` when one can be computed. Clicks, typing and hovers address refs/locs instead of guessed coordinates. A tree cut by the budget returns a `cursor` to continue from |
| **Twenty tools** | open / snapshot / read / pick / tabs / wait / click / drag / scroll / hover / zoom / screenshot / type / press / upload / eval / download / timeline / file index / batch form fill |
| **Visible actions** | After each action the page gets a marker painted on an independent overlay (click ripple, hover dot, element highlight, drag line). The page never receives those events; turn it off with `feedback.enabled` |
| **No fighting challenge walls** | Cloudflare, reCAPTCHA, slider pages stop the agent and hand control to you. When you hand back, it receives a summary of what happened while you were away |
| **Evidence on disk** | Screenshots stitch the full page by default; downloads land on disk. Both carry size, byte count and sha256, ready to attach to a report |
| **Failures keep the scene intact** | A failed navigation falls back to the previous page and reports the specific cause (`nav_dns`, `nav_cert`, `nav_blocked`, …). An error page never yields an empty tree pretending to be success |
| **Engineered underneath** | Dynamic port (automatically avoiding Chromium-blocked ports) plus a per-process token, 21 stable error codes, cancellation, policy seams, 645 unit tests |

## When the panel is the right tool

Ask first: **do I need these few paragraphs of text, or the page itself?**

If any row below matches, open the panel. If none does, don't — a browser is slower and more expensive than a fetch.

| Trigger | What it looks like |
|---|---|
| **The content is behind a login** | orders, invoices, admin consoles, mail, internal systems, member pricing — `web_fetch` only reaches the sign-in page |
| **The content needs JavaScript** | single-page apps, infinite scroll, "load more", tables that only exist on another tab |
| **It takes real interaction** | clicking buttons, filling forms, picking dates, paging, hovering for menus, zooming or dragging on a canvas or map |
| **You need the file itself** | attachments, reports, exported sheets — downloaded into the workspace with byte count and sha256 |
| **You need "this is what the page looked like"** | a stitched full-page screenshot with size and sha256, proving the figure in the report is the one that was captured |
| **A human has to step in** | CAPTCHAs, sliders, ambiguity only you can settle — it stops, you act, it resumes |

The three cases where you should **not** use it:

- Reading a public article or a static document → `web_fetch`, cheapest by far;
- Just finding out where something lives → `web_search`;
- A decision that is yours to make (which proposal, whether to pay) → you click, don't delegate it.

Those six rows are **judgement criteria**. Whether the panel should light up at all is a different question — see [Settings](#settings).

## Which layer this covers

| What you need | `web_search` | `web_fetch` | DSH's own browser (by hand) | This plugin (agent-driven) |
|---|:---:|:---:|:---:|:---:|
| Find a URL, find where something lives | ✅ | | | |
| Read a public static article or doc | | ✅ cheapest | | |
| Open a JS-rendered or login-gated page | | ✗ | ✅ | ✅ |
| Use your logged-in identity (cookies, QR sign-in) | | ✗ | ✅ | ✅ |
| Click, fill forms, page, hover, zoom | | ✗ | ✅ by hand | ✅ automated |
| Keep full-page evidence, bring attachments back | | | ✅ by hand | ✅ with sha256 |
| Hit a human-verification wall | | | ✅ | hands it to you |

Browsers are not in short supply. What is missing is **the layer an agent can drive**: addressable elements (`ref`), replayable errors (21 stable codes), and a control that can be handed back (the take-over button at the top). Those three are the actual body of this plugin.

The criteria, the cost model and the boundary discussion live in [`docs/design/web-tools-and-agent-browser.md`](docs/design/web-tools-and-agent-browser.md).

## Human checks and taking over

A badge at the top of the panel has four states:

| State | Meaning |
|---|---|
| `Agent 正在操作 (mm:ss)` | the agent is driving |
| `等待你处理（人机验证）` | a challenge page was detected; input tools are blocked |
| `你已接管 (mm:ss)` | you are driving the panel yourself |
| `空闲` | nobody is driving |

- **Detect, never bypass.** On Cloudflare / reCAPTCHA / slider pages the page gets a red outline, the agent's call receives `needs_human`, and it is expected to hand over rather than keep trying.
- **You do not have to press a button to take over.** The moment you press the mouse, type, paste or start dragging inside the panel, the plugin knows and switches to "you have taken over"; the agent stops at once and its next call gets a clear error instead of fighting you. Scrolling, hovering and focusing an input do not count — that is just you reading. The single click of a `browser_pick` does not count either. A take-over does not expire; press "交还 Agent" (hand back) when you are done.
- **Passwords never enter the conversation.** `browser_type` refuses password fields outright; you type them in the panel.
- **The hand-back has a summary.** Handing back captures a screenshot and a text summary, so the agent's next snapshot includes what the page became while you were away.

## Security and privacy

- The bridge **listens on `127.0.0.1` only**, with a dynamic port, a 43-character per-process token and host validation; the token reaches the panel only through the host's discovery route.
- The local static server is **read-only, scoped to the current workspace**, on a random port with a path token and double path validation; directory traversal and symlinks are refused.
- **Password field contents never enter the model context**; `browser_eval` can be turned off globally (`evalEnabled: false`).
- Downloads block 24 executable extensions by default, cap a single file at 50 MiB, and never overwrite on a name clash.
- `sessions.allowlist` can restrict which conversations may drive the browser (subagents get nothing by default).
- Screenshots and downloads land only in the workspace's `screenshots/` and `downloads/`.

## The twenty tools

The six you will reach for most:

| Tool | What it does |
|---|---|
| `browser_open` | Open an http(s) URL, or a workspace HTML file via `path` (a read-only local server is started for it); `newTab:true` opens another tab in the panel |
| `browser_snapshot` | Read the accessibility tree (`[ref=eN]`, `[loc="css:…"]`) plus a screenshot; a budget-truncated tree returns a `cursor`; the page's own console errors and failed fetch/XHR calls are appended |
| `browser_click` | Click a `ref`; when a ref goes stale use the snapshot's `loc`, or a plain CSS `selector` (failures are typed: `not_found` / `multiple` / `occluded` / `disabled`) |
| `browser_screenshot` | Save a PNG into the workspace `screenshots/` and return path, dimensions and sha256; long pages are stitched by default |
| `browser_pick` | Ask the human to point at the page: one element, or a dragged box over many, returned as structured references. Best for icon-only buttons, repeated rows and canvas widgets a snapshot cannot tell apart |
| `browser_download` | Download attachments into `downloads/` with path, byte count and sha256; batch supported; use `withPageSession: true` when a login is required |

<details>
<summary><b>All twenty tools</b></summary>


| Tool | What it does |
|---|---|
| `browser_open` | Open an http(s) URL, or a workspace HTML file via `path` (a read-only local server is started for it); `newTab:true` opens another tab and keeps the current one behind it |
| `browser_pick` | Ask the human to point at the page: `mode:"element"` (default) for one element, `mode:"box"` to drag a rectangle and take every element inside it — each becomes a structured reference (`loc`, readable name, `rect`, target point). The page **never receives** the press, drag or release during picking. `timeoutMs` defaults to 60000 (clamped 3000–120000), `limit` to 20 (clamped 1–100); a timeout or Esc is a normal reply, not an error |
| `browser_tabs` | List, switch and close the panel's tabs (`action: "list"` / `"switch"` / `"close"`, `tab` carries the id); switching keeps each tab's page state |
| `browser_snapshot` | Read the current page's accessibility tree (`[ref=eN]`, plus a stable `[loc="css:…"]` when computable) and a screenshot; `includeImage:false` omits the image; a truncated tree returns a `cursor` to continue from (`stale_cursor` if the page changed) |
| `browser_read` | Read the page's **rendered text or tables**, without the accessibility tree: `mode: "text"` returns visible text cut to `maxChars`, `mode: "table"` returns caption, headers and rows per table. Read-only, no approval |
| `browser_wait` | Wait for a CSS selector or some page text to appear (or to disappear with `gone:true`); reports `timedOut`. Read-only, no approval |
| `browser_click` | Click a `ref`; when it goes stale, use the snapshot's `loc="css:…"` (valid across snapshots) or a CSS `selector` |
| `browser_drag` | Drag: press `from`, release on `to`, `steps` 2–30 (default 8). Fits sliders, sortable lists, kanban cards and canvas handles; native HTML5 drag-and-drop is not covered |
| `browser_fill` | Batch form filling: 1–50 fields in one call, with `submit: true` or `submit: { loc }`. Every address is validated before the first keystroke — a bad address, a password field or a non-editable control fails the whole batch and writes nothing |
| `browser_scroll` | Scroll the page or a container (`dy` / `to` / `container`), or bring an element into view; returns position, `atBottom`, the element `rect` and `visible` / `fullyVisible` |
| `browser_hover` | Move the pointer over an element without pressing; returns the point and `grew`. Stacked cards and fly-out menus want a hover first |
| `browser_zoom` | Zoom the page between 25% and 300%; zooming out widens the layout viewport so a desktop site fits a narrow sidebar |
| `browser_screenshot` | Save a PNG into the workspace `screenshots/` and return path, dimensions and sha256; long pages are stitched by default |
| `browser_type` | Type into a field (`ref` or `loc`), `submit:true` presses Enter afterwards; **password fields are always refused** |
| `browser_press` | Press one key or a chord; `Alt+Left` / `Alt+Right` / `F5` go through the panel's navigation actions |
| `browser_upload` | Put workspace files into an `<input type=file>`; 2 MiB per file, 4 MiB per input, 8 MiB per batch, and no path outside the workspace |
| `browser_eval` | Evaluate in the page (only when nothing else works; never to get around a login or a verification). Can be disabled globally |
| `browser_download` | Download attachments into `downloads/` with path, byte count and sha256; fetched host-side by default (without page cookies); use `withPageSession: true` when a login is needed. Executable extensions are refused |
| `browser_timeline` | Read back the actions executed on this host: tool, outcome, error code, argument summary, file paths. Read-only, no approval, works with the panel closed |
| `browser_files` | List the files this host wrote into the workspace, filtered by `kind` / path substring / `since`. Read-only, no approval, survives a DSH restart |

</details>

> `browser_snapshot` attaches a screenshot every time by default. Screenshots are not cheap in vision tokens — a deliberate trade: an agent that cannot see the page can only guess. Pass `includeImage:false` to save tokens.

## How it works

```text
Agent (conversation)
   │  browser_* tool calls
   ▼
host half · tool registration / policy / downloads / static server
   │  long poll: 127.0.0.1 dynamic port + per-process token
   ▼
client half · sidebar tab / four-state badge / three tool cards / <webview>
   │  executeJavaScript
   ▼
page injection · snapshot / actions / detect / guards
```

- **Why three layers**: tools need the host's file and network permissions; a `<webview>` can only live in the renderer; walking the DOM and hit-testing has to happen inside the page. The only link between them is one loopback channel.
- **Why not CDP or Playwright**: the desktop app has already leased the browser to the renderer. Pulling in an external Chrome would no longer be "the one in the sidebar". The trade-off is in [`docs/decisions/005`](docs/decisions/005-loopback-bridge-over-cdp.md).
- **Why long polling**: the panel can only make requests; the host cannot push into the renderer. Long polling plus a queue is the cheapest way around that constraint.

## Settings

Once installed, **a "浏览器面板" (browser panel) page appears on the left of Settings** (it shows while the plugin is enabled and disappears when it is not). No need to edit `cordis.patch.yml`; the parameters live here.

![Settings → browser panel: a bridge status line on top, then eleven groups — behaviour, background web rules, write-action approval, page dialogs, budgets, downloads, search fallback, session allowlist, visible feedback, tabs and cancellation, local file server](docs/assets/settings-page.png)

The status line at the top (bridge `http://127.0.0.1:6549` · 20 tools · 1 panel client) is the place to start investigating: if a number looks wrong, first check whether the plugin loaded, then whether another backend is fighting for the panel.

| Group | What you can change | After saving |
|---|---|---|
| Behaviour | panel auto-open (`activation`) / routing prompt section (`routing`) / fit the panel width after navigation / claim the browserUse slot / allow `browser_eval` | takes effect immediately, from the next tool call on |
| Background web rules | `trigger.mode` (hard / hint / off) and the browser-only site list (multi-line editor, one click seeds the built-in 17) | `mode` is immediate; changing the list reloads |
| Write-action approval | `approvals.mode`, wait time, extra sensitive sites | `mode` is immediate; the rest reloads |
| Page dialogs | `dialogs.mode` (record / native) | the plugin reloads in about 1–2 s and the panel reconnects |
| Budgets | navigation timeout, default snapshot character limit, `eval` limit | same |
| Downloads | directory, per-file cap, extra blocked extensions, whether to borrow the page login | same |
| Search fallback | attach same-site candidates after a failed navigation, and how many | same |
| Session allowlist | which conversations may drive the browser (empty = all; subagents get nothing) | same |
| Visible feedback | action-marker switch and dwell time | same |
| Tabs and cancellation | parallel reads, whether cancelling also stops page work | same |
| Local file server | per-file cap for workspace pages | same |

<details>
<summary><b>What "panel auto-open" actually controls</b></summary>


It only governs **the panel itself**: whether the right sidebar expands and brings the panel forward when `browser_open` / `snapshot` / `click` / `type` / `scroll` / `hover` / `zoom` / `screenshot` / `press` / `eval` are called. It does **not** affect `web_search` / `web_fetch` — those are DSH's built-in web tools, they run in the host and never touch the panel.

| Option | Actual behaviour |
|---|---|
| **Auto (when needed)** `auto` | Opens and expands the sidebar only when this conversation has no live panel; after that it leaves the layout alone. If you collapse the sidebar yourself, it stays collapsed |
| **Every call** `always` | Every browser command brings the panel to the front (even if you switched to another view); good for "I want to watch it work", at the cost of stealing focus every time |
| **Never open automatically** `manual` | Never opens. With no panel, a command fails at once with `panel_not_open` and tells you to open the tab yourself or switch to `auto` |

Two exceptions worth knowing:

- An ordinary `browser_download` is unaffected — it runs host-side `fetch`, needs no panel and opens nothing; `withPageSession: true` is the exception, since it borrows the panel page's login and therefore needs a live panel.
- `auto` / `always` can open the panel tab and expand the right bar, but **cannot switch you to another conversation**. If the command's conversation is not on screen the panel cannot get to the page, and after 5 seconds you get "panel is not on screen"; switch back and retry.
- While the conversation is in **collaborative browsing** (`watch`), `always` degrades to the behaviour of `auto` — it opens once when needed and then stops grabbing focus; `manual` stays `manual`. The three options are a global preference and the mode is per conversation; when both apply, the mode wins.

</details>

Saving submits only the fields you changed, and writes go through DSH's own config editor, so **this plugin never rewrites your `cordis.patch.yml`**. For the groups that need a reload, the page waits until the plugin reconnects and reads the new values back before reporting success.

> If the page says this profile cannot save plugin configuration, the host gave it no config editor (common in read-only profiles). The form is then read-only and the configuration has to be written as YAML.

<details>
<summary><b>Configuration: hand-written YAML, and which fields are hot</b></summary>


Prefer the Settings page for day-to-day changes. Hand-written YAML is for when there is no UI, or when the configuration has to live in version control.

When you write `config` for this plugin in `cordis.patch.yml`, **that line replaces the whole block — it is not a deep merge**: write one field and every other field falls back to its default. Copy the full block and change only the lines you mean to change. The complete template and every field are documented in the [user manual](dist/dsh-plugin-agent-browser/README.md#配置).

The knobs people reach for most:

| Field | Default | Meaning |
|---|---|---|
| `activation` | `auto` | `auto` expands the panel only for actions that need a page; `always` lights it every time; `manual` makes you open it first |
| `evalEnabled` | `true` | Whether `browser_eval` may run arbitrary JS in the page; turn it off for untrusted pages |
| `trigger.mode` | `hard` | Background web rules: `hard` makes `web_fetch` fail outright on listed sites and points at `browser_open`; `hint` only writes the prompt; `off` restores 1.5.x. The list is `trigger.sites` (empty = the built-in 17) |
| `approvals.mode` | `first-touch` | Write actions (typing, submitting, downloading, scripts) are asked once per site; `off` restores the direct execution of 1.4.x |
| `approvals.timeoutMs` | `30000` | How long an approval bar waits; a timeout counts as a refusal and nothing is executed |
| `approvals.sensitiveSites` | `[]` | These sites are always asked, even after "allow this site for this session" |
| `dialogs.mode` | `record` | Page `alert/confirm/prompt` are intercepted and recorded by default (`confirm` answers no, `prompt` answers cancel) so the page never freezes; `off` restores the native dialogs that freeze until someone clicks |
| `feedback.enabled` | `true` | Paint an action marker after each action — presentation only, the page receives no events |
| `searchFallback.enabled` | `false` | Attach same-site candidates after a failed navigation (billed per call; off by default and never auto-opened) |
| `tabs.parallel` | `true` | Reads across different tabs may run concurrently (writes stay serial); turn it off to go back to serial |
| `cancel.pageWork` | `true` | On cancellation, also stop page work in progress rather than only discarding the result |

`trigger.mode`, `approvals.mode` and `searchFallback.enabled` are **field-level immediate** — a group can be half immediate and half reload; the save receipt's `restart` / `restarting` says exactly what this save touched.

</details>

<details>
<summary><b>Write-action approval and the three-state result</b></summary>


Reads never interrupt: `open`, `snapshot`, `scroll`, `hover`, `screenshot` and ordinary link navigation just run. Six kinds of write action are asked once at **site × session** granularity: typing text, clicks or Enter that submit a form, downloads, page scripts, file uploads, and drags. The approval bar sits at the top of the panel with three buttons ("allow once" / "allow this site for this session" / "refuse"); Enter counts as refuse; if the panel is not visible the call fails immediately instead of waiting 30 seconds; and the instant you press take-over, any pending write approval is voided.

Page-level JS dialogs (`alert` / `confirm` / `prompt`) are intercepted and recorded by the injected guard: the page is never frozen and nothing is clicked on your behalf. Their content appears in the result of the next action as `blocked dialogs`; `dialogs.mode` restores native behaviour ([`docs/tickets/041`](docs/tickets/041-js-dialogs.md)).

A write action's result carries a three-state `effect`: `committed` on success; `none` when it failed before leaving the host (arguments, approval, policy, human phase) — retrying is safe; `unknown` when the panel had already pulled the command but the receipt was lost (timeout, cancellation, take-over, plugin stop) — the tool then reports `action_unknown`, which is **not retryable**, and its hint asks you to `browser_snapshot` and check the page before deciding. **Do not resend the same action.** This matters most for `submit` / `download` / `eval` ([`docs/spec/004`](docs/spec/004-capability-admission-spec.md) §4 B4, [`docs/tickets/042`](docs/tickets/042-action-effect-tri-state.md)).

</details>

<details>
<summary><b>Known limitations (19 of them)</b></summary>


- **The reading boundary**: `browser_read` reads `innerText` and `<table>` only — no geometry, styles or HTML source; only genuine tables; text inside cross-origin iframes is unreadable; truncation reports `truncated` and `totalChars`.
- **Desktop only.** A web profile has no `<webview>` and no browser lease; the panel does not appear and tools return an explicit `unavailable` / `panel_not_open` instead of hanging.
- **One browser backend per profile.** Two plugins both registering `browser_*` makes the host refuse the second registration; disable the other one first.
- **DSH does not paint or accept synthetic input while the window is in the background or minimised**: clicks "do nothing" and screenshots time out. Bring the window forward; this is not a bug.
- **Cross-origin iframes only get a placeholder**; their elements must be clicked by coordinate. Canvas is the same.
- **Challenge detection can miss.** The detector looks at URL, title, DOM and copy; it now covers "正在进行安全验证 / 验证您是人类" style copy, `challenge-platform` iframes and a second recheck within 2 seconds of load, and it passed a live regression on `nopecha.com/demo/cloudflare` ([`docs/tickets/033`](docs/tickets/033-challenge-detection-gap.md)). Walls from other vendors are unsampled, so assume "detection may not fire; take over manually".
- **Write approval keys on the site, not the login state**: the panel cannot read HttpOnly cookies, so it cannot tell "a page behind a login". "First write action on this site" is the observable signal it uses instead ([`docs/spec/003`](docs/spec/003-first-touch-approval-spec.md)).
- **Only six kinds of write action are covered**: typing, submitting clicks/Enter, downloads, scripts, uploads, drags. Side effects of non-form buttons (a "delete" button firing `fetch`, say) count as reads and are not intercepted.
- **`browser_download` fetches host-side by default, without page cookies**: a link that needs a login returns the sign-in page instead of the file. Enable `downloads.pageSession` and pass `withPageSession: true` to have the panel page read it with its own cookies (only for same-origin files or sites that allow CORS; a CSP can still block it).
- **Batch upload and download are "execute each, approve once"**: the whole batch is validated before starting, and individual failures are reported afterwards; completed items are not rolled back.
- **`target=_blank` attachments are a black hole**: clicking neither navigates nor writes a file. Download attachments with `browser_download({ url })`.
- **The action timeline lives in the current host process**: at most 200 entries, cleared on DSH exit or plugin reload, never persisted; it records tool calls only (not page-internal events or other plugins).
- **The file index only looks at two output directories**: `browser_files` lists `<workspace>/screenshots/` and the download directory (not recursive, does not read or delete anything).
- **Cancellation propagates as far as the page but does not undo what already happened**: it fails immediately, withdraws any approval bar waiting on you, skips queued-but-unexecuted commands, and — per `cancel.pageWork` — tells the page to stop long work in progress. Actions already applied to the page are not reverted; a write the panel had pulled returns `action_unknown` after cancellation. Arbitrary page JS (`browser_eval`) cannot be interrupted, only its result discarded.
- **Writes stay serial across tabs**: every page tool accepts `tab` (an id from `browser_tabs list`), the command lands on that tab and the active tab does not change; `browser_snapshot` / `browser_read` may run concurrently; screenshots of a background tab can come back blank or late; `tabs.parallel:false` restores serial behaviour.
- **Full-page stitching has a ceiling**: 10000 CSS pixels by default, at most 16000 device-pixel rows; beyond that it stops and reports `truncated`.
- **JS dialog coverage is limited to page scripts**: the guard is injected after `dom-ready`, so dialogs raised during parsing by inline scripts and `beforeunload` "are you sure you want to leave" prompts are still unhandled; ordinary `alert/confirm/prompt` are intercepted and recorded.
- **The browsing mode lives only in the current host process**: `route` / `watch` sit in host memory, are per conversation, and are not persisted — a DSH restart or plugin reload returns everything to `route` ([`docs/decisions/012`](docs/decisions/012-browse-mode-switch.md)).
- **"A human touch yields the panel" works only on pages with `guards.js` injected**: internal pages such as `about:blank` and `chrome-error://` and the insides of cross-origin iframes receive no events; `keydown` reports only the fact that someone is typing, never the key itself.

Note also that the `web_fetch` site block looks at host/path only: it is not re-evaluated after a redirect to another site, and a blocked site is let through once after two refusals (so you can judge for yourself). It is **not a security boundary**, only a way to save one doomed fetch ([`docs/design/browser-trigger-rules.md`](docs/design/browser-trigger-rules.md)).

More known issues and remedies are in the [user manual · troubleshooting](dist/dsh-plugin-agent-browser/README.md#故障排查).

</details>

## Docs map

| Document | Contents |
|---|---|
| [User manual](dist/dsh-plugin-agent-browser/README.md) | install / upgrade / uninstall, every configuration field, the 20 tools, troubleshooting |
| [Division of labour with the built-in web tools](docs/design/web-tools-and-agent-browser.md) | the three-layer comparison, the `search → fetch → open` criteria, cost risk |
| [Background-mode trigger rules](docs/design/browser-trigger-rules.md) | the 17 "browser required" sites, the three failure upgrades, why it keys on sites rather than pages |
| [Why not reuse the official browser tools](docs/design/browser-use-contract.md) | the 48-line mutex, MCP providers, three routes compared |
| [Technical spec](docs/spec/001-agent-browser-plugin-spec.md) | tool contracts, state machine, snapshot format, security boundary |
| [Official-alignment spec](docs/spec/002-official-alignment-spec.md) | B1–B11 / M1–M5 / U1–U7 and the version line |
| [Decision records](docs/decisions/README.md) | 13 short records: transport choice, why not CDP, dynamic port and token, first-touch approval, the hard trigger rules, the mode switch, the three cost ledgers… |
| [Evidence and acceptance](docs/cases) | 41 records: probe results, the snapshot engine, take-over, packaging, spec audits, five case sets |
| [Tickets](docs/tickets) | 76 tickets with failure modes and acceptance evidence (index in [`docs/README.md`](docs/README.md)) |
| [Release notes](docs/release/release-notes-2.4.3.md) | artefacts, behaviour changes, unverified items and rollback per release |
| [Working log](PROGRESS.md) | development progress, pitfalls, next steps (Chinese) |

## Repository layout

```
plugin/         plugin source — 20 tools, the snapshot engine, the bridge, guards, injected scripts, and 57 test files
dist/           build output — installable tarballs, the packaged README, cordis.patch.yml
demo/           local fixtures — the files V2/V3/V4 run directly
tools/          engineering tools — pack, check-docs, audit, testsite, case-run, probe
docs/           all documentation — design / spec / decisions / cases / research / tickets / release / assets
screenshots/    run screenshots — case evidence and regression records
```

## Development

The repository is plain JavaScript with **no build step**; the source is in `plugin/`, the release artefacts in `dist/`.

```bash
# unit tests (645 cases across 57 files)
node --test --test-timeout=60000 plugin/test/*.test.mjs

# build the tarball
node tools/pack.mjs

# documentation ↔ code consistency (config fields / tool names / example YAML / decision index / B11 references)
node tools/check-docs.mjs

# whole-project reliability audit (versions / artefact sha / source-artefact parity / doc index / broken links / counts / gates / hygiene)
node tools/audit.mjs
```

`docs/assets/hero.svg` is a hand-written illustration; `docs/assets/` also holds a few real screenshots, and `python tools/make-readme-assets.py` regenerates them from captures (Pillow, optional).

The development loop is "edit `plugin/` → `node tools/pack.mjs` → `plugin_manager install_bundle <tgz>`", about ten seconds. Changes to `client.js` need a `CLIENT_REV` bump before the client half re-executes. More conventions (which fields are hot, why the first command after a reinstall times out, the `link` install trap) are at the end of [`PROGRESS.md`](PROGRESS.md).

## Feedback

If something is wrong or could be better, open an [issue](https://github.com/linhuanwen/dsh-plugin-agent-browser/issues) and describe it.

## Friends

This project is linked from and recognised by the [LINUX DO](https://linux.do) community.

## License

[MIT](LICENSE) © 2026 linhuanwen
