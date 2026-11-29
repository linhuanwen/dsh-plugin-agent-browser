/**
 * TICKET-070 §4.2: the switch must actually be *rendered*, not just registered.
 *
 * The first 2.0.0 build registered `conversation.session.header.actions` and the
 * user still saw no button. Two failures are possible and this file separates
 * them: the registration can be missing/wrong (host side), or the component can
 * render nothing because its `sessionId` prop never arrived (slot side). A third
 * party - the header band clipping its own overflow - is a layout fact, which is
 * why the registration now sits in the leading band and why the panel carries a
 * second copy of the same switch.
 *
 * `plugin/client.js` is not an ES module (see toolviews.test.mjs), so the real
 * bundle is evaluated in a `vm` sandbox with a fake loader and a hook-aware
 * `react` stand-in.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const CLIENT = fileURLToPath(new URL('../client.js', import.meta.url))

/** The smallest hook-aware React these components read. */
function createReact() {
  const cells = []
  const effects = []
  let index = 0
  return {
    createElement(type, props, ...children) {
      return { type, props: props ?? {}, children: children.length <= 1 ? children[0] : children }
    },
    useState(initial) {
      const at = index++
      if (!(at in cells)) cells[at] = typeof initial === 'function' ? initial() : initial
      return [cells[at], (next) => { cells[at] = typeof next === 'function' ? next(cells[at]) : next }]
    },
    /** Recorded, because a mount effect is the only place a breadcrumb lands. */
    useEffect(fn) { effects.push(fn) },
    useCallback(fn) { return fn },
    /** Run the effects of the last render, the way a commit would. */
    flush() {
      const pending = effects.splice(0, effects.length)
      for (const fn of pending) fn()
    },
    /** Render one component from a clean hook index. */
    render(Component, props = {}) {
      index = 0
      return Component(props)
    },
  }
}

/** Evaluate the bundle and return { plugin, slots, injected, sandbox }. */
async function loadClient() {
  const React = createReact()
  const source = await readFile(CLIENT, 'utf8')
  let registration
  const sandbox = {
    window: {
      __ModuleLoader__: { load(next) { registration = next } },
      open() {},
      location: { href: 'http://127.0.0.1:0/' },
    },
    console,
    fetch: () => Promise.reject(new Error('offline: mode button test')),
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    AbortController,
    Promise,
  }
  sandbox.globalThis = sandbox
  vm.runInNewContext(source, sandbox, { filename: 'plugin/client.js' })
  assert.notEqual(registration, undefined, 'client.js did not register a module')
  const plugin = registration.factory((specifier) => {
    if (specifier === 'react') return React
    throw new Error(`mode button test: unexpected require(${JSON.stringify(specifier)})`)
  })

  const slots = []
  const injected = []
  const ctx = {
    effect(fn) { return fn() },
    slots: {
      inject(name, fn) { injected.push(name); return fn() },
      register(spec, Component) { slots.push({ spec, Component }); return () => {} },
    },
    sidebarRightTabs: { register: () => () => {} },
    sidebarRight: { openTab() {}, openTabIn() {}, openResource() {} },
    layout: {},
  }
  plugin.apply(ctx)
  return { React, slots, injected, sandbox }
}

/** Collect strings out of an element tree. */
function textOf(tree) {
  const parts = []
  const walk = (node) => {
    if (typeof node === 'string') { parts.push(node); return }
    if (Array.isArray(node)) { for (const item of node) walk(item); return }
    if (node === null || typeof node !== 'object') return
    walk(node.children)
  }
  walk(tree)
  return parts.join(' ')
}

/** The first node in the tree whose props carry `name`. */
function findNode(tree, name) {
  let hit = null
  const walk = (node) => {
    if (hit !== null) return
    if (node === null || typeof node !== 'object') return
    if (Array.isArray(node)) { for (const item of node) walk(item); return }
    if (node.props !== undefined && Object.hasOwn(node.props, name)) { hit = node; return }
    walk(node.children)
  }
  walk(tree)
  return hit
}

/**
 * Render a component until the tree is made of host elements.
 *
 * The registration's component is a thin wrapper around `BrowseModeButton`, so a
 * single call returns an element whose `type` is still a function; the switch's
 * own markup only exists one level down.
 */
function renderDeep(React, Component, props = {}) {
  const expand = (node) => {
    if (node === null || typeof node !== 'object') return node
    if (Array.isArray(node)) return node.map(expand)
    if (typeof node.type === 'function') return expand(node.type(node.props ?? {}))
    return { ...node, children: expand(node.children) }
  }
  return expand(React.render(Component, props))
}

test('the switch is registered in the header leading band, not the clipped tail', async () => {
  const { slots, injected } = await loadClient()
  assert.ok(injected.includes('conversation.session.header.actions'), 'the client half never injected the header slot')
  const entry = slots.find(({ spec }) => spec.id === 'dsh-plugin-agent-browser-mode')
  assert.notEqual(entry, undefined, 'no header mode-button registration')
  assert.equal(entry.spec.name, 'conversation.session.header.actions')
  // Negative: the band clips its overflow from the right, and the positive
  // orders there are already taken by background-work chips.
  assert.equal(entry.spec.order, -5, 'the switch must ride ahead of the clipping tail')
})

test('with a session it renders the two-state button', async () => {
  const { React, slots } = await loadClient()
  const entry = slots.find(({ spec }) => spec.id === 'dsh-plugin-agent-browser-mode')
  const tree = renderDeep(React, entry.Component, { sessionId: 's1' })
  assert.match(textOf(tree), /后台搜索/, 'a new conversation starts in background mode')
  const box = findNode(tree, 'data-dsh-browse-mode')
  assert.notEqual(box, null, 'the button needs a stable hook for the DevTools probe')
  assert.equal(box.props['data-dsh-browse-mode'], 'route')
})

test('without a sessionId it renders nothing instead of an empty chip', async () => {
  const { React, slots } = await loadClient()
  const entry = slots.find(({ spec }) => spec.id === 'dsh-plugin-agent-browser-mode')
  assert.equal(renderDeep(React, entry.Component, {}), null, 'a session-scoped control with no session must not draw')
  assert.equal(renderDeep(React, entry.Component, { sessionId: '' }), null)
})

test('rendering the header switch leaves a breadcrumb the DevTools probe can read', async () => {
  const { React, slots, sandbox } = await loadClient()
  const entry = slots.find(({ spec }) => spec.id === 'dsh-plugin-agent-browser-mode')
  assert.equal(sandbox.window.__dshAgentBrowserModeButton, undefined, 'nothing may be claimed before a mount')
  renderDeep(React, entry.Component, { sessionId: 's1' })
  React.flush()
  assert.equal(typeof sandbox.window.__dshAgentBrowserModeButton, 'object')
  assert.equal(sandbox.window.__dshAgentBrowserModeButton.sessionId, 's1')
  assert.equal(sandbox.window.__dshAgentBrowserModeButton.rendered, 1)
  renderDeep(React, entry.Component, { sessionId: 's2' })
  React.flush()
  assert.equal(sandbox.window.__dshAgentBrowserModeButton.rendered, 2, 'a re-render counts up, so "mounted twice" is visible')
  assert.equal(sandbox.window.__dshAgentBrowserModeButton.sessionId, 's2')
})
