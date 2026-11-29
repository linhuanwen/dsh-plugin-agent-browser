/**
 * Tests for same-origin iframe support (TICKET-067).
 *
 * Run with: node --test plugin/test/frames.test.mjs
 *
 * `inject/snapshot.js`, `inject/read.js`, `inject/wait.js` and `inject/pick.js`
 * are shipped to the page as source text, so a tiny stub DOM (with one
 * same-origin frame and one cross-origin host) is enough to exercise the frame
 * paths: the top document owns the iframe element, `contentDocument` is the
 * inner document, and a cross-origin frame simply has no `contentDocument`.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const SNAPSHOT_SOURCE = readFileSync(new URL('../inject/snapshot.js', import.meta.url), 'utf8')
const READ_SOURCE = readFileSync(new URL('../inject/read.js', import.meta.url), 'utf8')
const WAIT_SOURCE = readFileSync(new URL('../inject/wait.js', import.meta.url), 'utf8')
const PICK_SOURCE = readFileSync(new URL('../inject/pick.js', import.meta.url), 'utf8')
const dshSnapshot = new Function(`return (${SNAPSHOT_SOURCE}\n)`)()
const dshRead = new Function(`return (${READ_SOURCE}\n)`)()
const dshWait = new Function(`return (${WAIT_SOURCE}\n)`)()
const dshPick = new Function(`return (${PICK_SOURCE}\n)`)()

function el(tag, attrs = {}, init = {}) {
  const node = {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    id: attrs.id ?? '',
    attributes: { ...attrs },
    childNodes: [],
    parentElement: null,
    style: {},
    _ownText: init.text ?? '',
    contentDocument: init.contentDocument ?? null,
    rect: init.rect ?? { left: 0, top: 0, width: 20, height: 10 },
    type: init.type,
    value: '',
    disabled: false,
    getAttribute(name) {
      return name in this.attributes ? this.attributes[name] : null
    },
    setAttribute(name, value) {
      this.attributes[name] = String(value)
    },
    removeAttribute(name) {
      delete this.attributes[name]
    },
    hasAttribute(name) {
      return name in this.attributes
    },
    getBoundingClientRect() {
      return this.rect
    },
    getClientRects() {
      return [this.rect]
    },
    scrollIntoView() {},
    addEventListener() {},
    removeEventListener() {},
    querySelector(selector) {
      return query(this, selector)
    },
    querySelectorAll(selector) {
      return queryAll(this, selector)
    },
  }
  Object.defineProperty(node, 'children', {
    get: () => node.childNodes.filter((kid) => kid.nodeType === 1),
  })
  Object.defineProperty(node, 'innerText', {
    get: () => (node._ownText !== '' ? node._ownText : collectText(node)),
  })
  Object.defineProperty(node, 'textContent', {
    get: () => (node._ownText !== '' ? node._ownText : collectText(node)),
  })
  Object.defineProperty(node, 'previousElementSibling', {
    get: () => {
      const parent = node.parentElement
      if (parent === null) return null
      const kids = parent.children
      const at = kids.indexOf(node)
      return at > 0 ? kids[at - 1] : null
    },
  })
  return node
}

function append(parent, kid) {
  kid.parentElement = parent
  parent.childNodes.push(kid)
  return kid
}

function text(parent, value) {
  const node = { nodeType: 3, nodeValue: value, parentElement: parent }
  parent.childNodes.push(node)
  return node
}

function collectText(node) {
  let out = ''
  for (const kid of node.childNodes ?? []) {
    if (kid.nodeType === 3) out += kid.nodeValue
    else out += collectText(kid)
  }
  return out
}

function makeTable(captionText, headerCells, bodyRows) {
  const table = el('table')
  const caption = append(table, el('caption'))
  caption._ownText = captionText
  table.caption = caption
  const makeRow = (tag, cells) => {
    const row = { nodeType: 1, tagName: 'TR', childNodes: [], parentElement: table, cells: [] }
    for (const value of cells) {
      const cell = {
        nodeType: 1,
        tagName: tag,
        childNodes: [],
        parentElement: row,
        cells: [],
        getAttribute: () => null,
      }
      cell._ownText = value
      Object.defineProperty(cell, 'innerText', { get: () => cell._ownText })
      Object.defineProperty(cell, 'textContent', { get: () => cell._ownText })
      row.cells.push(cell)
      row.childNodes.push(cell)
    }
    return row
  }
  table.rows = [makeRow('TH', headerCells), ...bodyRows.map((cells) => makeRow('TD', cells))]
  return table
}

function matches(node, selector) {
  let rest = selector
  const attr = /\[([\w-]+)(?:="([^"]*)")?\]$/.exec(rest)
  let attrName = ''
  let attrValue = null
  if (attr) {
    attrName = attr[1]
    attrValue = attr[2] ?? null
    rest = rest.slice(0, attr.index)
  }
  const nth = /:nth-of-type\((\d+)\)$/.exec(rest)
  let index = 0
  if (nth) {
    index = Number(nth[1])
    rest = rest.slice(0, nth.index)
  }
  if (rest.startsWith('#')) {
    if (node.id !== rest.slice(1)) return false
    rest = ''
  }
  if (rest !== '') {
    if (String(node.tagName).toLowerCase() !== rest.toLowerCase()) return false
  }
  if (attrName !== '') {
    const value = node.attributes && attrName in node.attributes ? node.attributes[attrName] : node.getAttribute(attrName)
    if (value === null || value === undefined) return false
    if (attrValue !== null && String(value) !== attrValue) return false
  }
  if (index > 0) {
    const parent = node.parentElement
    const siblings = parent ? parent.children.filter((kid) => kid.tagName === node.tagName) : [node]
    if (siblings.indexOf(node) !== index - 1) return false
  }
  return true
}

function chainMatch(node, segments) {
  let current = node
  for (let i = segments.length - 1; i >= 0; i -= 1) {
    if (current === null || current === undefined) return false
    if (!matches(current, segments[i])) return false
    current = current.parentElement
  }
  return true
}

function descendants(root) {
  const out = []
  const stack = [...(root.childNodes || [])]
  while (stack.length > 0) {
    const node = stack.shift()
    if (node.nodeType === 1) out.push(node)
    if (node.childNodes) stack.unshift(...node.childNodes)
  }
  return out
}

function query(root, selector) {
  const segments = String(selector).split(' > ')
  if (segments.length === 1) {
    if (chainMatch(root, segments)) return root
    return descendants(root).find((node) => chainMatch(node, segments)) ?? null
  }
  return descendants(root).find((node) => chainMatch(node, segments)) ?? null
}

function queryAll(root, selector) {
  const groups = String(selector).split(',')
  const out = []
  for (const group of groups) {
    const one = group.trim()
    const segments = one.split(' > ')
    const found = segments.length === 1 && segments[0] === '*' ? descendants(root) : descendants(root).filter((node) => chainMatch(node, segments))
    for (const node of found) if (out.indexOf(node) === -1) out.push(node)
  }
  return out
}

/** Build the frame fixture: one same-origin frame, one cross-origin host. */
function build() {
  const html = el('html')
  const body = append(html, el('body'))
  const h1 = append(body, el('h1', {}, { text: 'iframe 夹具' }))
  text(h1, 'iframe 夹具')
  const topButton = append(body, el('button', { id: 'top-btn' }, { text: '顶层按钮' }))
  const same = append(body, el('iframe', { src: 'frame-same.html' }, { rect: { left: 100, top: 50, width: 400, height: 300 } }))
  const opaque = append(body, el('iframe', { src: 'frame-opaque.html' }, { rect: { left: 520, top: 50, width: 300, height: 300 } }))

  const innerHtml = el('html')
  const innerBody = append(innerHtml, el('body'))
  const innerHeading = append(innerBody, el('h2', {}, { text: '同源 iframe 内容' }))
  text(innerHeading, '同源 iframe 内容')
  const innerParagraph = append(innerBody, el('p'))
  text(innerParagraph, '帧内文字：这一段只存在于 iframe 的文档里。')
  const innerButton = append(innerBody, el('button', { id: 'inner-btn', 'data-dsh-ref': 'STALE' }, { text: '帧内按钮', rect: { left: 20, top: 40, width: 80, height: 30 } }))
  const innerCount = append(innerBody, el('span', { id: 'inner-count' }))
  text(innerCount, 'count 0')
  const innerInput = append(innerBody, el('input', { id: 'inner-input' }, { rect: { left: 20, top: 90, width: 160, height: 24 } }))
  const innerTable = append(innerBody, makeTable('帧内表格', ['名称', '数量'], [['苹果', '3'], ['香蕉', '5']]))
  const innerDoc = makeDoc(innerHtml, innerBody, 'frame-same.html')
  same.contentDocument = innerDoc

  const doc = makeDoc(html, body, 'frames.html')
  return { doc, innerDoc, same, opaque, topButton, innerButton, innerInput, innerTable, innerHeading }
}

function makeDoc(html, body, title) {
  const doc = {
    documentElement: html,
    body,
    title,
    location: { href: 'http://127.0.0.1:1/t/demo/' + title },
    defaultView: {
      getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1', position: 'static' }),
      innerWidth: 1000,
      innerHeight: 700,
      addEventListener() {},
      removeEventListener() {},
    },
    querySelector: (selector) => query(html, selector),
    querySelectorAll: (selector) => queryAll(html, selector),
    getElementById: (id) => descendants(html).find((node) => node.id === id) ?? null,
    getElementsByTagName: (tag) => descendants(html).filter((node) => String(node.tagName).toLowerCase() === String(tag).toLowerCase()),
    elementFromPoint: () => null,
    createElement: (tag) => el(tag),
    addEventListener() {},
    removeEventListener() {},
    execCommand: () => false,
  }
  for (const node of descendants(html)) node.ownerDocument = doc
  return doc
}

async function withGlobals(stub, run) {
  const previous = {
    document: globalThis.document,
    window: globalThis.window,
    location: globalThis.location,
  }
  globalThis.document = stub.doc
  globalThis.window = { innerWidth: 1000, innerHeight: 700, location: stub.doc.location, getComputedStyle: stub.doc.defaultView.getComputedStyle, addEventListener() {}, removeEventListener() {}, open: () => null, requestAnimationFrame: (fn) => { fn(); return 1 } }
  globalThis.location = { href: stub.doc.location.href }
  try {
    return await run()
  } finally {
    globalThis.document = previous.document
    globalThis.window = previous.window
    globalThis.location = previous.location
  }
}

test('snapshot walks a same-origin frame and prefixes its refs and locs', async () => {
  const stub = build()
  const answer = await withGlobals(stub, async () => JSON.parse(dshSnapshot({ includeImage: false })))
  assert.match(answer.text, /- iframe "frame-same\.html"/)
  assert.match(answer.text, /button "帧内按钮" \[ref=f1e\d+\] \[loc="f1:css:#inner-btn"\]/)
  assert.match(answer.text, /- iframe "frame-opaque\.html" \[cross-origin: use coordinates\]/)
  assert.match(answer.text, /textbox .*\[ref=f1e\d+\]/)
})

test('snapshot clears stale refs inside a frame before renumbering', async () => {
  const stub = build()
  assert.equal(stub.innerButton.getAttribute('data-dsh-ref'), 'STALE')
  await withGlobals(stub, async () => JSON.parse(dshSnapshot({ includeImage: false })))
  assert.notEqual(stub.innerButton.getAttribute('data-dsh-ref'), 'STALE')
  assert.match(stub.innerButton.getAttribute('data-dsh-ref'), /^f1e\d+$/)
})

test('read text mode adds same-origin frame sections and names cross-origin ones', async () => {
  const stub = build()
  const answer = await withGlobals(stub, async () => dshRead({ mode: 'text' }))
  assert.match(answer.text, /\[iframe f1 "frame-same\.html"\]/)
  assert.match(answer.text, /这一段只存在于 iframe 的文档里/)
  assert.match(answer.text, /\[iframe f2 "frame-opaque\.html"\] — cross-origin, content not readable/)
})

test('read table mode tags a table with the frame it lives in', async () => {
  const stub = build()
  const answer = await withGlobals(stub, async () => dshRead({ mode: 'table' }))
  assert.equal(answer.tableCount, 1)
  assert.equal(answer.tables[0].caption, '帧内表格')
  assert.equal(answer.tables[0].frame, 'f1')
})

test('read resolves a f1:css locator inside the frame and keeps stale errors', async () => {
  const stub = build()
  const answer = await withGlobals(stub, async () => dshRead({ mode: 'text', loc: 'f1:css:#inner-btn' }))
  assert.equal(answer.ok, true)
  assert.equal(answer.root.tag, 'button')
  assert.equal(answer.root.loc, 'f1:css:#inner-btn')
  const missing = await withGlobals(stub, async () => dshRead({ mode: 'text', loc: 'f1:css:#nope' }))
  assert.equal(missing.ok, false)
  assert.equal(missing.error, 'stale_loc')
})

test('wait finds a selector and a text inside a same-origin frame', async () => {
  const stub = build()
  const bySelector = await withGlobals(stub, async () => dshWait({ selector: '#inner-btn', timeoutMs: 1000 }))
  assert.equal(bySelector.matched, true)
  assert.equal(bySelector.frame, 'f1')
  const byText = await withGlobals(stub, async () => dshWait({ text: '只存在于 iframe', timeoutMs: 1000 }))
  assert.equal(byText.matched, true)
  assert.equal(byText.frame, 'f1')
  const absent = await withGlobals(stub, async () => dshWait({ selector: '#nope', timeoutMs: 1000 }))
  assert.equal(absent.matched, false)
})

test('pick listens inside a same-origin frame and answers with a frame-prefixed loc', async () => {
  const stub = build()
  const innerWin = {
    innerWidth: 400,
    innerHeight: 300,
    handlers: new Map(),
    addEventListener(type, handler) {
      const list = this.handlers.get(type) ?? []
      list.push(handler)
      this.handlers.set(type, list)
    },
    removeEventListener(type, handler) {
      const list = this.handlers.get(type) ?? []
      this.handlers.set(type, list.filter((entry) => entry !== handler))
    },
    getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' }),
    setTimeout: (fn) => fn(),
  }
  stub.innerDoc.defaultView = innerWin
  const topWin = globalThis.window
  const started = await withGlobals(stub, async () => {
    const answer = dshPick({ action: 'start' })
    // The picker must be listening on the frame's own window: events inside an
    // iframe never reach the top window.
    assert.ok(innerWin.handlers.get('pointerdown'), 'frame window got a pointerdown listener')
    const event = {
      type: 'pointerdown',
      target: stub.innerButton,
      button: 0,
      clientX: 30,
      clientY: 50,
      preventDefault() {},
      stopImmediatePropagation() {},
    }
    const handlers = innerWin.handlers.get('pointerdown') ?? []
    for (const handler of handlers) handler(event)
    return dshPick({ action: 'poll' })
  })
  assert.equal(started.ok, true)
  assert.equal(started.picked.frame, 'f1')
  assert.equal(started.picked.loc, 'f1:css:#inner-btn')
  // Frame-relative (30, 50) plus the host's own (100, 50) = top viewport point.
  assert.equal(started.picked.point.x, 130)
  assert.equal(started.picked.point.y, 100)
  await withGlobals(stub, async () => dshPick({ action: 'stop' }))
  void topWin
})
