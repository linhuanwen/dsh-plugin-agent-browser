/**
 * Tests for page-session downloads (TICKET-065).
 *
 * The feature is two halves, so both are tested:
 *  - `plugin/inject/pagedownload.js`: the page fetches with `credentials:
 *    'include'` and hands back base64. Tested against a stub `fetch` the same
 *    way `wait.test.mjs` tests its probe;
 *  - `browser_download({ withPageSession: true })`: the host asks one first-touch
 *    question, sends one `pageDownload` command per file, then validates and
 *    writes the bytes itself. Tested with the `pageDownload` seam.
 *
 * The invariant every test here protects: a failure says *where* it failed
 * (signed out / blocked by the page / too large / lying page) and nothing is
 * half-saved.
 *
 * Run with: `node --test plugin/test/page-download.test.mjs`
 */
import { readFileSync, mkdtempSync, readFileSync as readFile } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { browserDownloadTool, pageDownloadSource } from '../tools.js'
import { PAGE_SESSION_MAX_BYTES } from '../downloads.js'

const SOURCE = readFileSync(new URL('../inject/pagedownload.js', import.meta.url), 'utf8')
const dshPageDownload = new Function(SOURCE + '\nreturn dshPageDownload')()

const FILE_URL = 'https://example.com/reports/q4.pdf'
const PAYLOAD = Buffer.from('a file only the signed-in page can read\n')
const PAYLOAD_B64 = PAYLOAD.toString('base64')
const PAYLOAD_SHA = createHash('sha256').update(PAYLOAD).digest('hex')

/** Minimal ctx: only `workingDirectory.ensure` is used by the tool. */
function ctxFor(root) {
  return { get: (name) => (name === 'workingDirectory' ? { ensure: async () => root } : null) }
}

const EXEC = { agent: { id: 's-page-session' } }

function workspace() {
  return mkdtempSync(join(tmpdir(), 'dsh-page-session-'))
}

/** A gate that records the permission request the tool made. */
function fakeGate() {
  const calls = { approvals: [] }
  const gate = {
    requestApproval: async (sessionId, request) => {
      calls.approvals.push({ sessionId, request })
    },
    request: async () => {
      throw new Error('a page-session download must go through the pageDownload seam in tests')
    },
  }
  return { calls, gate }
}

/** A `pageDownload` seam answering from a table and recording the commands. */
function fakePage(answers) {
  const calls = []
  const pageDownload = async (params) => {
    calls.push(params)
    const answer = answers[calls.length - 1]
    if (answer instanceof Error) throw answer
    return answer
  }
  return { calls, pageDownload }
}

/** The answer a happy page would send back. */
function okPage(overrides = {}) {
  return {
    ok: true,
    status: 200,
    finalUrl: FILE_URL,
    mime: 'application/pdf',
    disposition: 'attachment; filename="q4.pdf"',
    bytes: PAYLOAD.length,
    base64: PAYLOAD_B64,
    ...overrides,
  }
}

function listing(root) {
  try {
    return readFileSync(root)
  } catch {
    return []
  }
}

// --- the tool: page-session path ------------------------------------------

test('page session: one prompt, one page fetch, the host writes and hashes the bytes', async () => {
  const root = workspace()
  const { gate, calls: approvals } = fakeGate()
  const { calls, pageDownload } = fakePage([okPage()])
  const tool = browserDownloadTool(ctxFor(root), gate, { pageSessionAllowed: true, pageDownload })

  const result = await tool.execute({ url: FILE_URL, withPageSession: true }, EXEC)

  assert.equal(result.effect, 'committed')
  assert.equal(result.via, 'page-session')
  assert.equal(result.bytes, PAYLOAD.length)
  assert.equal(result.sha256, PAYLOAD_SHA, 'the host hashes what it received, not what the page claimed')
  assert.equal(result.path, 'downloads/q4.pdf')
  assert.deepEqual(readFile(join(root, result.path)), PAYLOAD)
  assert.equal(approvals.approvals.length, 1)
  assert.equal(approvals.approvals[0].request.actionClass, 'download')
  assert.equal(approvals.approvals[0].request.target.pageSession, true, 'the bar must say it borrows the session')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, FILE_URL)
  assert.equal(calls[0].maxBytes, PAGE_SESSION_MAX_BYTES)
  assert.match(calls[0].source, /dshPageDownload/, 'the page script travels with the command')
})

test('page session: the receipt says where the bytes came from', async () => {
  const root = workspace()
  const { gate } = fakeGate()
  const { pageDownload } = fakePage([okPage()])
  const tool = browserDownloadTool(ctxFor(root), gate, { pageSessionAllowed: true, pageDownload })
  const result = await tool.execute({ url: FILE_URL, withPageSession: true }, EXEC)
  const rendered = tool.output.render({}, result).map((part) => part.text).join('\n')
  assert.match(rendered, /from the page session/)
  // A plain host download must not grow that sentence.
  const plain = browserDownloadTool(ctxFor(workspace()), fakeGate().gate, {
    downloadTo: async () => ({ path: 'downloads/a.pdf', bytes: 1, sha256: 'x', mime: 'application/pdf', finalUrl: FILE_URL }),
  })
  const plainResult = await plain.execute({ url: FILE_URL }, EXEC)
  assert.equal(plainResult.via, undefined)
})

test('page session: off by default is a refusal with a way forward, before any prompt', async () => {
  const root = workspace()
  const { gate, calls: approvals } = fakeGate()
  const { calls, pageDownload } = fakePage([okPage()])
  const tool = browserDownloadTool(ctxFor(root), gate, { pageSessionAllowed: false, pageDownload })

  const result = await tool.execute({ url: FILE_URL, withPageSession: true }, EXEC)

  assert.equal(result.effect, 'none')
  assert.equal(result.download_failed.code, 'download_rejected')
  assert.equal(result.download_failed.stage, 'disabled')
  assert.match(result.download_failed.reason, /downloads\.pageSession/)
  assert.equal(approvals.approvals.length, 0, 'a setting the user has not enabled must not interrupt them')
  assert.equal(calls.length, 0)
  assert.deepEqual(listing(root), [])
})

test('page session: an unscoped local URL is refused before asking, like a host download', async () => {
  const root = workspace()
  const { gate, calls: approvals } = fakeGate()
  const { calls, pageDownload } = fakePage([okPage()])
  const tool = browserDownloadTool(ctxFor(root), gate, { pageSessionAllowed: true, pageDownload })

  const result = await tool.execute({ url: 'http://127.0.0.1:8080/secret.pdf', withPageSession: true }, EXEC)

  assert.equal(result.effect, 'none')
  assert.match(result.download_failed.reason, /this machine, not the web/)
  assert.equal(approvals.approvals.length, 0)
  assert.equal(calls.length, 0)
})

test('page session: signed out is named as signed out, and nothing is written', async () => {
  const root = workspace()
  const { gate } = fakeGate()
  const { pageDownload } = fakePage([{ ok: false, stage: 'http', status: 401, finalUrl: FILE_URL }])
  const tool = browserDownloadTool(ctxFor(root), gate, { pageSessionAllowed: true, pageDownload })

  const result = await tool.execute({ url: FILE_URL, withPageSession: true }, EXEC)

  assert.equal(result.download_failed.stage, 'http')
  assert.match(result.download_failed.reason, /not signed in/)
  assert.match(result.download_failed.reason, /401/)
  assert.deepEqual(listing(root), [])
})

test('page session: a blocked page (CORS / CSP / network) is one honest sentence', async () => {
  const root = workspace()
  const { gate } = fakeGate()
  const { pageDownload } = fakePage([{ ok: false, stage: 'page_fetch', message: 'TypeError: Failed to fetch' }])
  const tool = browserDownloadTool(ctxFor(root), gate, { pageSessionAllowed: true, pageDownload })

  const result = await tool.execute({ url: FILE_URL, withPageSession: true }, EXEC)

  assert.equal(result.download_failed.stage, 'connect')
  assert.match(result.download_failed.reason, /Failed to fetch/)
  assert.match(result.download_failed.reason, /CORS/)
  assert.match(result.download_failed.reason, /CSP/)
})

test('page session: too large is refused with both numbers', async () => {
  const root = workspace()
  const { gate } = fakeGate()
  const { pageDownload } = fakePage([{ ok: false, stage: 'too_large', bytes: 9_000_000 }])
  const tool = browserDownloadTool(ctxFor(root), gate, { pageSessionAllowed: true, pageDownload })

  const result = await tool.execute({ url: FILE_URL, withPageSession: true }, EXEC)

  assert.equal(result.download_failed.stage, 'too_large')
  assert.match(result.download_failed.reason, /9000000/)
  assert.match(result.download_failed.reason, new RegExp(String(PAGE_SESSION_MAX_BYTES)))
})

test('page session: a page that announces one size and sends another is caught', async () => {
  const root = workspace()
  const { gate } = fakeGate()
  const { pageDownload } = fakePage([okPage({ bytes: PAYLOAD.length + 8 })])
  const tool = browserDownloadTool(ctxFor(root), gate, { pageSessionAllowed: true, pageDownload })

  const result = await tool.execute({ url: FILE_URL, withPageSession: true }, EXEC)

  assert.equal(result.download_failed.stage, 'validate')
  assert.match(result.download_failed.reason, /the page said/)
  assert.deepEqual(listing(root), [])
})

test('page session: a login page posing as a PDF is not saved', async () => {
  const root = workspace()
  const { gate } = fakeGate()
  const { pageDownload } = fakePage([okPage({ mime: 'text/html' })])
  const tool = browserDownloadTool(ctxFor(root), gate, { pageSessionAllowed: true, pageDownload })

  const result = await tool.execute({ url: FILE_URL, withPageSession: true }, EXEC)

  assert.equal(result.download_failed.stage, 'http')
  assert.match(result.download_failed.reason, /HTML page instead of \.pdf/)
  assert.deepEqual(listing(root), [])
})

test('page session: an empty body is a refusal, not a zero-byte file', async () => {
  const root = workspace()
  const { gate } = fakeGate()
  const { pageDownload } = fakePage([okPage({ bytes: 0, base64: '' })])
  const tool = browserDownloadTool(ctxFor(root), gate, { pageSessionAllowed: true, pageDownload })

  const result = await tool.execute({ url: FILE_URL, withPageSession: true }, EXEC)

  assert.equal(result.download_failed.stage, 'http')
  assert.match(result.download_failed.reason, /empty body/)
  assert.deepEqual(listing(root), [])
})

test('page session: a bridge that cannot finish says the panel failed, not the file', async () => {
  const root = workspace()
  const { gate } = fakeGate()
  const { pageDownload } = fakePage([new Error('bridge_timeout: the panel did not answer within 60000ms')])
  const tool = browserDownloadTool(ctxFor(root), gate, { pageSessionAllowed: true, pageDownload })

  const result = await tool.execute({ url: FILE_URL, withPageSession: true }, EXEC)

  assert.equal(result.download_failed.stage, 'connect')
  assert.match(result.download_failed.reason, /panel could not finish/)
  assert.match(result.download_failed.reason, /bridge_timeout/)
})

test('page session batch: one prompt for the list, per-item names, partial success is reported', async () => {
  const root = workspace()
  const { gate, calls: approvals } = fakeGate()
  const { calls, pageDownload } = fakePage([
    okPage(),
    { ok: false, stage: 'http', status: 403, finalUrl: 'https://example.com/reports/locked.pdf' },
  ])
  const tool = browserDownloadTool(ctxFor(root), gate, { pageSessionAllowed: true, pageDownload })

  const result = await tool.execute({
    urls: [FILE_URL, 'https://example.com/reports/locked.pdf'],
    withPageSession: true,
  }, EXEC)

  assert.equal(result.effect, 'committed')
  assert.equal(result.files.length, 1)
  assert.equal(result.files[0].via, 'page-session')
  assert.equal(result.failures.length, 1)
  assert.equal(result.failures[0].stage, 'http')
  assert.match(result.failures[0].reason, /not signed in/)
  assert.equal(approvals.approvals.length, 1, 'one prompt for the whole batch')
  assert.deepEqual(approvals.approvals[0].request.target, {
    count: 2,
    urls: [FILE_URL, 'https://example.com/reports/locked.pdf'],
    pageSession: true,
  })
  assert.equal(calls.length, 2)
})

test('page session: the operator byte ceiling wins when it is lower than the page ceiling', async () => {
  const root = workspace()
  const { gate } = fakeGate()
  const { calls, pageDownload } = fakePage([okPage()])
  const tool = browserDownloadTool(ctxFor(root), gate, {
    pageSessionAllowed: true,
    pageDownload,
    maxBytes: 2 * 1024 * 1024,
  })
  await tool.execute({ url: FILE_URL, withPageSession: true }, EXEC)
  assert.equal(calls[0].maxBytes, 2 * 1024 * 1024)
})

test('page session: the tab id is forwarded trimmed, and omitted when absent', async () => {
  const root = workspace()
  const { gate } = fakeGate()
  const { calls, pageDownload } = fakePage([okPage(), okPage()])
  const tool = browserDownloadTool(ctxFor(root), gate, { pageSessionAllowed: true, pageDownload })

  await tool.execute({ url: FILE_URL, withPageSession: true, tab: '  t2  ' }, EXEC)
  assert.equal(calls[0].tab, 't2')

  await tool.execute({ url: FILE_URL, withPageSession: true }, EXEC)
  assert.equal('tab' in calls[1], false)
})

test('a plain download never touches the page session seam', async () => {
  const root = workspace()
  const { gate } = fakeGate()
  const pageCalls = []
  const downloadCalls = []
  const tool = browserDownloadTool(ctxFor(root), gate, {
    pageSessionAllowed: true,
    pageDownload: async (params) => {
      pageCalls.push(params)
      return okPage()
    },
    downloadTo: async (callRoot, options) => {
      downloadCalls.push({ callRoot, options })
      return { path: 'downloads/host.pdf', bytes: 4, sha256: 'host', mime: 'application/pdf', finalUrl: options.url }
    },
  })

  const result = await tool.execute({ url: 'https://example.com/host.pdf' }, EXEC)

  assert.equal(result.effect, 'committed')
  assert.equal(result.via, undefined)
  assert.equal(result.path, 'downloads/host.pdf')
  assert.equal(downloadCalls.length, 1)
  assert.equal(pageCalls.length, 0)
})

// --- the page script ------------------------------------------------------

/** Patch the real `fetch` for the duration of one page-side call. */
async function withFetch(stub, run) {
  const previous = globalThis.fetch
  globalThis.fetch = stub
  try {
    return await run()
  } finally {
    globalThis.fetch = previous
  }
}

/** A fetch Response lookalike; the script only uses these five members. */
function response({ status = 200, url = FILE_URL, headers = {}, body = Buffer.alloc(0), throwOnBuffer = false } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    url,
    headers: {
      get(name) {
        const table = { 'content-type': 'application/pdf', ...headers }
        return table[String(name).toLowerCase()] ?? null
      },
    },
    async arrayBuffer() {
      if (throwOnBuffer) throw new Error('stream was interrupted')
      return body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength)
    },
  }
}

test('page script: it fetches with credentials and returns base64 bytes', async () => {
  const seen = []
  const answer = await withFetch(async (url, init) => {
    seen.push({ url, init })
    return response({ body: PAYLOAD, headers: { 'content-disposition': 'attachment; filename="q4.pdf"' } })
  }, () => dshPageDownload({ url: FILE_URL, maxBytes: 1024 }))

  const parsed = JSON.parse(answer)
  assert.equal(parsed.ok, true)
  assert.equal(parsed.bytes, PAYLOAD.length)
  assert.equal(parsed.finalUrl, FILE_URL)
  assert.equal(parsed.mime, 'application/pdf')
  assert.equal(parsed.disposition, 'attachment; filename="q4.pdf"')
  assert.deepEqual(Buffer.from(parsed.base64, 'base64'), PAYLOAD)
  assert.equal(seen.length, 1)
  assert.equal(seen[0].init.credentials, 'include', 'the session cookie only travels when asked for')
  assert.equal(seen[0].init.redirect, 'follow')
  assert.equal(seen[0].init.cache, 'no-store')
})

test('page script: a big file is chunked correctly (not truncated by fromCharCode)', async () => {
  const big = Buffer.alloc(70_000)
  for (let index = 0; index < big.length; index += 1) big[index] = index % 251
  const answer = await withFetch(async () => response({ body: big }), () => dshPageDownload({ url: FILE_URL, maxBytes: 1 << 20 }))
  const parsed = JSON.parse(answer)
  assert.equal(parsed.ok, true)
  assert.equal(parsed.bytes, big.length)
  assert.deepEqual(Buffer.from(parsed.base64, 'base64'), big)
})

test('page script: an HTTP error is reported with the status, not saved', async () => {
  const answer = await withFetch(async () => response({ status: 404 }), () => dshPageDownload({ url: FILE_URL }))
  const parsed = JSON.parse(answer)
  assert.equal(parsed.ok, false)
  assert.equal(parsed.stage, 'http')
  assert.equal(parsed.status, 404)
})

test('page script: a refused fetch is a page_fetch, not a silent empty answer', async () => {
  const answer = await withFetch(async () => {
    throw new TypeError('Failed to fetch')
  }, () => dshPageDownload({ url: FILE_URL }))
  const parsed = JSON.parse(answer)
  assert.equal(parsed.ok, false)
  assert.equal(parsed.stage, 'page_fetch')
  assert.match(parsed.message, /Failed to fetch/)
})

test('page script: the limit is checked before encoding, so oversized files are refused cheaply', async () => {
  const answer = await withFetch(async () => response({ body: Buffer.alloc(10) }), () => dshPageDownload({ url: FILE_URL, maxBytes: 4 }))
  const parsed = JSON.parse(answer)
  assert.equal(parsed.ok, false)
  assert.equal(parsed.stage, 'too_large')
  assert.equal(parsed.bytes, 10)
  assert.equal(parsed.base64, undefined, 'nothing was encoded')
})

test('page script: an unreadable body is page_fetch, and a missing url is an explicit refusal', async () => {
  const interrupted = JSON.parse(await withFetch(
    async () => response({ body: PAYLOAD, throwOnBuffer: true }),
    () => dshPageDownload({ url: FILE_URL }),
  ))
  assert.equal(interrupted.ok, false)
  assert.equal(interrupted.stage, 'page_fetch')
  assert.match(interrupted.message, /not read/)

  const missing = JSON.parse(await dshPageDownload({}))
  assert.equal(missing.ok, false)
  assert.equal(missing.stage, 'page_fetch')
  assert.match(missing.message, /no url/)
})

test('page script: the content type is reduced to its media type', async () => {
  const answer = await withFetch(
    async () => response({ body: PAYLOAD, headers: { 'content-type': 'application/pdf; charset=binary' } }),
    () => dshPageDownload({ url: FILE_URL }),
  )
  assert.equal(JSON.parse(answer).mime, 'application/pdf')
})

test('page script is shipped to the panel as its own source', () => {
  assert.match(pageDownloadSource(), /async function dshPageDownload\(/)
})
