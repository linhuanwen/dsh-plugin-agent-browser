/**
 * In-page session download (TICKET-065, cancellation in TICKET-066).
 *
 * `browser_download` normally fetches in the host process, which has no cookies
 * and therefore cannot see a file behind a login. This script is the opt-in other
 * half: the *page* fetches with `credentials: 'include'`, so the site sees the
 * same session the user does, and hands the bytes back through the bridge. The
 * cookie values never leave the browser session — the page cannot even read an
 * HttpOnly one — and the model never touches the payload (the command result
 * goes straight from the panel to the host).
 *
 * Three things it deliberately does not do:
 *  - it does not retry or follow anything by hand: `fetch` already follows
 *    redirects, and a refused redirect is a CORS answer, not ours to paper over;
 *  - it does not trust the page with sha256: the host hashes what it actually
 *    received, so a page that lies about its bytes is caught by the size check
 *    and by the hash the tool reports;
 *  - it does not read the file into a string in one go: 8 MiB of binary through
 *    `String.fromCharCode` needs chunking, and `btoa` wants one big ASCII string.
 *
 * Cross-origin calls only work when the site allows CORS for this origin with
 * credentials (`Access-Control-Allow-Origin: <page origin>` plus
 * `Access-Control-Allow-Credentials: true`), and a CSP `connect-src` can block
 * the request before it starts. Both surface as `stage: 'page_fetch'`; the host
 * turns that into one honest sentence instead of guessing which wall it was
 * (see `docs/research/2026-11-28-cookie-download-probe.md`).
 *
 * TICKET-066: when the caller gives up, the panel sends a cancel frame carrying
 * this command's id. The script registers an `AbortController` under that id in
 * `window.__dshPageCancels`, so the frame can abort the transfer itself — a
 * cancelled 8 MiB download stops being transferred instead of finishing into a
 * result nobody will read. The registry is emptied on every exit path.
 *
 * Kept as one function so the panel can inject it as `(<source>)(input)`, the
 * same way `actions.js` / `wait.js` / `read.js` are injected.
 *
 * @param {{url?: string, maxBytes?: number, token?: string}} [input]
 * @returns {Promise<string>} a JSON string: the host parses it, and a string is
 *   what `executeJavaScript` returns unchanged.
 */

async function dshPageDownload(input) {
  var source = input === null || typeof input !== 'object' ? {} : input
  var url = typeof source.url === 'string' ? source.url : ''
  var wanted = Number(source.maxBytes)
  var limit = Number.isFinite(wanted) && wanted > 0 ? wanted : 8 * 1024 * 1024
  var token = typeof source.token === 'string' ? source.token : ''
  var page = typeof window === 'undefined' ? null : window
  var controller = typeof AbortController === 'function' ? new AbortController() : null
  var registered = false

  function release() {
    if (registered === false) return
    registered = false
    try {
      delete page.__dshPageCancels[token]
    } catch (error) {
      // A page that froze the registry keeps a stale entry; the controller is
      // garbage with the document, so nothing to clean up by hand.
    }
  }

  function answer(value) {
    release()
    return JSON.stringify(value)
  }

  function describe(error) {
    return String((error && error.message) || error)
  }

  function stopped() {
    return controller !== null && controller.signal.aborted === true
  }

  function cancelled(what) {
    return answer({
      ok: false,
      stage: 'cancelled',
      message: 'the caller cancelled ' + what + ', so nothing was read into the answer',
    })
  }

  if (token !== '' && controller !== null && page !== null) {
    if (page.__dshPageCancels === null || typeof page.__dshPageCancels !== 'object') {
      page.__dshPageCancels = {}
    }
    page.__dshPageCancels[token] = controller
    registered = true
  }

  if (url === '') return answer({ ok: false, stage: 'page_fetch', message: 'no url was given' })
  if (stopped()) return cancelled('before the file was requested')

  var response
  try {
    response = await fetch(url, {
      credentials: 'include',
      redirect: 'follow',
      cache: 'no-store',
      headers: { accept: '*/*' },
      signal: controller === null ? undefined : controller.signal,
    })
  } catch (error) {
    if (stopped()) return cancelled('while the file was loading')
    // A CORS refusal, a CSP `connect-src` block and a dead network are
    // indistinguishable from the page; the host words all three honestly.
    return answer({ ok: false, stage: 'page_fetch', message: describe(error) })
  }
  if (stopped()) return cancelled('while the file was loading')

  var finalUrl = typeof response.url === 'string' && response.url !== '' ? response.url : url
  var headers = response.headers
  var read = function read(name) {
    return headers !== null && headers !== undefined && typeof headers.get === 'function'
      ? String(headers.get(name) || '')
      : ''
  }
  var mime = read('content-type').split(';')[0].trim().toLowerCase()
  var disposition = read('content-disposition')

  if (response.ok !== true) {
    // 401/403 usually mean "the page session is not signed in to this file";
    // the host says so in words instead of saving an error page.
    return answer({ ok: false, stage: 'http', status: response.status, finalUrl: finalUrl, mime: mime })
  }

  var buffer
  try {
    buffer = await response.arrayBuffer()
  } catch (error) {
    if (stopped()) return cancelled('while the file was being read')
    return answer({ ok: false, stage: 'page_fetch', message: 'the file opened but was not read: ' + describe(error) })
  }
  if (stopped()) return cancelled('while the file was being read')

  var bytes = new Uint8Array(buffer)
  var size = bytes.byteLength
  if (size > limit) {
    // Checked before encoding: refusing here keeps a 50 MB file from becoming a
    // 67 MB base64 string that the bridge would then refuse anyway.
    return answer({ ok: false, stage: 'too_large', bytes: size, finalUrl: finalUrl, mime: mime })
  }

  try {
    var chunk = 0x8000
    var binary = ''
    for (var at = 0; at < size; at += chunk) {
      // Encoding a few megabytes takes a moment; a cancel arriving mid-way stops
      // here rather than after the whole string was built.
      if (stopped()) return cancelled('while the file was being prepared')
      binary += String.fromCharCode.apply(null, bytes.subarray(at, Math.min(size, at + chunk)))
    }
    return answer({
      ok: true,
      status: response.status,
      finalUrl: finalUrl,
      mime: mime,
      disposition: disposition,
      bytes: size,
      base64: btoa(binary),
    })
  } catch (error) {
    return answer({ ok: false, stage: 'page_fetch', message: 'the file was read but not encoded: ' + describe(error) })
  }
}
