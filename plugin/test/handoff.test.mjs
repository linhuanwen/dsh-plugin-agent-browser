/**
 * TICKET-075: the handoff digest the panel sends back with the agent.
 *
 * `client.js` is one non-ESM file (see png.test.mjs), so the digest builder is
 * extracted by marker and exercised verbatim. The test feeds real snapshot
 * objects — the same `{url,title,text}` shape `guest.snapshot()` returns — so a
 * change to how the page is read shows up here as a failing diff.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

/** Slice a `// --- name-begin` to `// --- name-end` region out of client.js. */
function region(name) {
  const begin = source.indexOf(`// --- ${name}-begin`)
  const end = source.indexOf(`// --- ${name}-end`)
  assert.ok(begin >= 0 && end > begin, `missing ${name} region`)
  return source.slice(source.indexOf('\n', begin) + 1, end)
}

const { buildHandoffDigest } = new Function(`
${region('handoff-digest')}
return { buildHandoffDigest }
`)();

/** A snapshot result, built from the lines `inject/snapshot.js` emits. */
function page(url, title, lines) {
  return { url, title, refCount: 0, text: lines.join('\n') }
}

test('the digest reports which elements appeared and disappeared', () => {
  const baseline = page('https://example.com/login', '登录', [
    '- page "登录" url=https://example.com/login',
    '- heading "登录"',
    '- textbox "邮箱" [ref=e1]',
    '- button "登录" [ref=e2]',
    '- text "忘记密码？"',
  ])
  const after = page('https://example.com/home', '首页', [
    '- page "首页" url=https://example.com/home',
    '- heading "首页"',
    '- textbox "邮箱" [ref=e1]',
    '- link "帮助" [ref=e2]',
    '- text "忘记密码？"',
  ])

  const { data } = buildHandoffDigest(baseline, after, { clicks: [], typed: [] }, { now: 1_000 })

  assert.equal(data.v, 2)
  assert.equal(data.at, 1_000)
  assert.deepEqual(data.changed.added, [
    { role: 'heading', name: '首页' },
    { role: 'link', name: '帮助' },
  ])
  assert.deepEqual(data.changed.removed, [
    { role: 'heading', name: '登录' },
    { role: 'button', name: '登录' },
  ])
  assert.equal(data.changed.total, 4)
  assert.deepEqual(data.url, { from: 'https://example.com/login', to: 'https://example.com/home', changed: true })
  assert.deepEqual(data.title, { from: '登录', to: '首页', changed: true })
})

test('the digest records what the human touched, never what they typed', () => {
  const baseline = page('https://example.com/step-1', '第一步', [
    '- page "第一步" url=https://example.com/step-1',
    '- textbox "邮箱" [ref=e1]',
    '- button "下一步" [ref=e2]',
  ])
  const after = page('https://example.com/step-1', '第一步', [
    '- page "第一步" url=https://example.com/step-1',
    '- textbox "邮箱" [ref=e1]',
    '- button "下一步" [ref=e2]',
  ])
  const ops = {
    clicks: [{ role: 'button', name: '下一步', x: 320, y: 480 }],
    typed: [
      { role: 'textbox', name: '邮箱', value: 'a@b.com' },
      { role: 'textbox', name: '密码', value: 'hunter2', password: true },
    ],
  }

  const { data, text } = buildHandoffDigest(baseline, after, ops, { now: 2_000 })

  assert.deepEqual(data.user.clicks, [{ role: 'button', name: '下一步', x: 320, y: 480 }])
  assert.deepEqual(data.user.typed, [{ role: 'textbox', name: '邮箱' }])
  assert.match(text, /clicked button "下一步"/)
  assert.match(text, /typed textbox "邮箱"/)
  assert.doesNotMatch(text, /hunter2|a@b\.com/)
  assert.deepEqual(data.console, { count: 0, last: '' })
  assert.deepEqual(data.network, { count: 0, last: '' })
  assert.equal(data.hint, '')
})

test('an over-long digest drops the least useful lines first and points at the timeline', () => {
  const baseline = page('https://example.com/list', '列表', [
    '- page "列表" url=https://example.com/list',
  ])
  const after = page('https://example.com/list?page=2', '列表', [
    '- page "列表" url=https://example.com/list?page=2',
    ...Array.from({ length: 20 }, (_, index) => `- button "按钮 ${index}" [ref=e${index + 1}]`),
  ])

  const { text, data } = buildHandoffDigest(baseline, after, { clicks: [], typed: [] }, {
    now: 3_000,
    maxChars: 250,
    console: { count: 1, last: 'TypeError: x is undefined' },
    network: { count: 2, last: 'https://api.example.com/v1/items?page=2' },
  })

  assert.ok(text.length <= 250, `digest is ${text.length} characters`)
  assert.ok(!text.includes('api.example.com'), 'the network tail is the first thing to go')
  assert.ok(!text.includes('TypeError'), 'the console tail goes next')
  assert.match(text, /\(\+\d+ more in browser_timeline\)/)
  // The address is what the agent needs first; it is never dropped.
  assert.ok(text.includes('https://example.com/list?page=2'))
  assert.equal(data.changed.total, 20)
  assert.deepEqual(data.console, { count: 1, last: 'TypeError: x is undefined' })
  assert.deepEqual(data.network, { count: 2, last: 'https://api.example.com/v1/items?page=2' })
})

test('a missing baseline degrades to the address and the human actions, and says so', () => {
  const after = page('https://example.com/after-wall', '验证完成', [
    '- page "验证完成" url=https://example.com/after-wall',
    '- button "继续" [ref=e1]',
  ])

  const { data, text } = buildHandoffDigest(null, after, {
    clicks: [{ role: 'button', name: '继续', x: 40, y: 60 }],
    typed: [],
  }, { now: 4_000 })

  assert.deepEqual(data.changed, { added: [], removed: [], total: 0 })
  assert.equal(data.hint, 'continue')
  assert.match(text, /baseline unavailable/)
  assert.match(text, /https:\/\/example\.com\/after-wall/)
  assert.match(text, /clicked button "继续"/)
})

test('the data keeps eight changed elements and five clicks, and still counts them all', () => {
  const baseline = page('https://example.com/list', '列表', [
    '- page "列表" url=https://example.com/list',
  ])
  const after = page('https://example.com/list', '列表', [
    '- page "列表" url=https://example.com/list',
    ...Array.from({ length: 12 }, (_, index) => `- button "按钮 ${index}" [ref=e${index + 1}]`),
  ])
  const clicks = Array.from({ length: 7 }, (_, index) => ({ role: 'button', name: `点击 ${index}`, x: index, y: index }))
  const typed = Array.from({ length: 4 }, (_, index) => ({ role: 'textbox', name: `字段 ${index}` }))

  const { data } = buildHandoffDigest(baseline, after, { clicks, typed }, { now: 5_000 })

  assert.equal(data.changed.added.length, 8)
  assert.equal(data.changed.added[7].name, '按钮 7')
  assert.equal(data.changed.total, 12)
  assert.equal(data.user.clicks.length, 5)
  assert.equal(data.user.typed.length, 3)
})

test('two identical controls are not cancelled out by a single one', () => {
  const baseline = page('https://example.com/cart', '购物车', [
    '- page "购物车" url=https://example.com/cart',
    '- button "删除" [ref=e1]',
    '- button "删除" [ref=e2]',
  ])
  const after = page('https://example.com/cart', '购物车', [
    '- page "购物车" url=https://example.com/cart',
    '- button "删除" [ref=e1]',
  ])

  const { data } = buildHandoffDigest(baseline, after, { clicks: [], typed: [] }, { now: 6_000 })

  assert.deepEqual(data.changed.removed, [{ role: 'button', name: '删除' }])
  assert.deepEqual(data.changed.added, [])
  assert.equal(data.changed.total, 1)
})

test('the digest carries the away time and why the human let go, and omits absent coordinates', () => {
  const baseline = page('https://example.com/help', '帮助', [
    '- page "帮助" url=https://example.com/help',
    '- link "文档" [ref=e1]',
  ])

  const { data, text } = buildHandoffDigest(baseline, { ...baseline, text: baseline.text }, {
    clicks: [{ role: 'link', name: '文档' }],
    typed: [],
  }, { now: 8_000, awayMs: 65_000, hint: 'needs_human' })

  assert.equal(data.awayMs, 65_000)
  assert.equal(data.hint, 'needs_human')
  assert.match(text, /hint: needs_human/)
  assert.match(text, /clicked link "文档"/)
  assert.doesNotMatch(text, /clicked link "文档" at/)
})

test('even a tiny budget keeps the URL, the hint and the budget', () => {
  const longUrl = `https://example.com/${'a'.repeat(140)}`
  const title = '标'.repeat(300)
  const baseline = page('https://example.com/before', '旧标题', [
    '- page "旧标题" url=https://example.com/before',
  ])
  const after = page(longUrl, title, [
    `- page "${title}" url=${longUrl}`,
    ...Array.from({ length: 6 }, (_, index) => `- button "按钮 ${index}" [ref=e${index + 1}]`),
  ])

  const { text } = buildHandoffDigest(baseline, after, { clicks: [], typed: [] }, {
    now: 9_000,
    maxChars: 120,
    hint: 'needs_human',
  })

  assert.ok(text.length <= 120, `digest is ${text.length} characters`)
  assert.match(text, /hint: needs_human/)
  assert.match(text, /https:\/\/example\.com\//)
  assert.match(text, /…/)
})

test('a page that did not move says so instead of sending an empty digest', () => {
  const same = page('https://example.com/help', '帮助', [
    '- page "帮助" url=https://example.com/help',
    '- heading "帮助"',
  ])

  // `hint: continue` is what handBack() passes on an ordinary handback; a hint
  // alone must not turn a still page into a "change".
  const { text, data } = buildHandoffDigest(same, { ...same, text: same.text }, { clicks: [], typed: [] }, { now: 7_000, hint: 'continue' })

  assert.equal(data.changed.total, 0)
  assert.equal(data.hint, 'continue')
  assert.equal(text, 'no visible change')
})

// --- TICKET-075 M2: baseline capture and the human trail --------------------

/** The builder plus the guest-facing capture functions, both verbatim. */
function captureModule() {
  return new Function(`
${region('handoff-digest')}
${region('handoff-capture')}
return { buildHandoffDigest, captureHandoffBaseline, takeHandoffDigest, handoffMemory }
`)()
}

/**
 * A guest stand-in: the first snapshot is the baseline, the second the page at
 * handback, and `evaluate` answers the three script shapes the capture layer
 * sends (install, read ops, read tails).
 */
function fakeGuest({ before, after, ops = [], tail = {}, hangFirst = false, failSecond = false }) {
  let calls = 0
  return {
    url: () => after?.url ?? 'https://example.com/',
    title: () => after?.title ?? '',
    async snapshot() {
      calls += 1
      if (calls === 1) {
        if (hangFirst) return new Promise(() => {})
        return before
      }
      if (failSecond) throw new Error('snapshot failed')
      return after
    },
    async evaluate(script) {
      if (script.includes('__dshHandoffOps) return true')) return true
      if (script.includes('state.items.slice')) return ops
      if (script.includes('consoleList')) {
        return { consoleCount: 0, consoleLast: '', networkCount: 0, networkLast: '', ...tail }
      }
      return true
    },
  }
}

test('a captured baseline turns the human actions into clicks and typing', async () => {
  const { captureHandoffBaseline, takeHandoffDigest } = captureModule()
  const before = page('https://example.com/login', '登录', [
    '- page "登录" url=https://example.com/login',
    '- textbox "邮箱" [ref=e1]',
    '- button "登录" [ref=e2]',
  ])
  const after = page('https://example.com/login', '登录', [
    '- page "登录" url=https://example.com/login',
    '- textbox "邮箱" [ref=e1]',
    '- button "注册" [ref=e3]',
  ])
  const guest = fakeGuest({
    before,
    after,
    ops: [
      { kind: 'click', role: 'button', name: '登录', x: 120.4, y: 40.6 },
      { kind: 'typed', role: 'textbox', name: '邮箱', type: 'email' },
      { kind: 'typed', role: 'textbox', name: '密码', type: 'password' },
    ],
    tail: { consoleCount: 2, consoleLast: 'warn: slow', networkCount: 3, networkLast: 'GET /login' },
  })

  assert.equal(await captureHandoffBaseline(guest, 's1', 'SOURCE'), true)
  const result = await takeHandoffDigest(guest, 's1', { source: 'SOURCE', maxChars: 600, hint: 'continue', now: 9_000 })

  assert.match(result.text, /clicked button "登录" at 120,41/)
  assert.match(result.text, /typed textbox "邮箱"/)
  assert.doesNotMatch(result.text, /密码/)
  assert.match(result.text, /console: 2 entries/)
  assert.match(result.text, /network: 3 requests/)
  assert.deepEqual(result.data.user.clicks, [{ role: 'button', name: '登录', x: 120, y: 41 }])
  assert.deepEqual(result.data.user.typed, [{ role: 'textbox', name: '邮箱' }])
  assert.equal(result.data.changed.total, 2)
  assert.equal(result.data.hint, 'continue')
})

test('without a baseline the digest degrades to the URL and human actions', async () => {
  const { takeHandoffDigest } = captureModule()
  const after = page('https://example.com/help', '帮助', [
    '- page "帮助" url=https://example.com/help',
    '- link "文档" [ref=e1]',
  ])
  const guest = fakeGuest({
    after,
    ops: [{ kind: 'click', role: 'link', name: '文档', x: 1, y: 2 }],
  })

  const result = await takeHandoffDigest(guest, 's2', { source: 'SOURCE', maxChars: 600 })

  assert.equal(result.data.changed.total, 0)
  assert.equal(result.data.hint, 'continue')
  assert.match(result.text, /baseline unavailable/)
  assert.match(result.text, /url: https:\/\/example\.com\/help/)
  assert.match(result.text, /clicked link "文档"/)
})

test('a baseline that never returns is abandoned instead of delaying the handback', async () => {  const { captureHandoffBaseline, takeHandoffDigest } = captureModule()
  const after = page('https://example.com/a', 'A', ['- page "A" url=https://example.com/a'])
  const guest = fakeGuest({ before: null, after, hangFirst: true })

  const started = Date.now()
  assert.equal(await captureHandoffBaseline(guest, 's3', 'SOURCE', { timeoutMs: 30 }), false)
  const result = await takeHandoffDigest(guest, 's3', { source: 'SOURCE', maxChars: 300, timeoutMs: 30 })
  const elapsed = Date.now() - started

  assert.ok(elapsed < 1000, `handback took ${elapsed}ms, so the baseline timeout did not bound it`)
  assert.match(result.text, /baseline unavailable/)
  assert.equal(result.data.changed.total, 0)
})

test('a handback snapshot that throws degrades to the address instead of failing', async () => {
  const { captureHandoffBaseline, takeHandoffDigest } = captureModule()
  const before = page('https://example.com/form', '表单', [
    '- page "表单" url=https://example.com/form',
    '- button "提交" [ref=e1]',
  ])
  const after = page('https://example.com/done', '完成', [
    '- page "完成" url=https://example.com/done',
  ])
  const guest = fakeGuest({
    before,
    after,
    failSecond: true,
    ops: [{ kind: 'click', role: 'button', name: '提交', x: 10, y: 20 }],
  })

  assert.equal(await captureHandoffBaseline(guest, 's4', 'SOURCE'), true)
  const result = await takeHandoffDigest(guest, 's4', { source: 'SOURCE', maxChars: 300, now: 10_000 })

  assert.match(result.text, /baseline unavailable/)
  assert.match(result.text, /https:\/\/example\.com\/done/)
  assert.match(result.text, /clicked button "提交"/)
  assert.equal(result.data.changed.total, 0)
})
