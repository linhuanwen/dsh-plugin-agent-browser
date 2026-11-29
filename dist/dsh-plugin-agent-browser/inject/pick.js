/**
 * In-page element picker (TICKET-053).
 *
 * The person sitting in front of the panel points at the thing the agent should
 * act on; this script turns that one click into a structured reference (a stable
 * `loc`, a readable name, a rect and a viewport point). It is the page-side half
 * of `browser_pick`; the panel drives it as a tiny action state machine:
 *
 *     (<source>)({ action: 'start' })
 *     (<source>)({ action: 'poll' })     // called every ~150ms
 *     (<source>)({ action: 'stop' })
 *
 * State lives on `window.__dshPick` because each evaluate call is a separate
 * script: a closure across calls would not survive. The panel polls, so a
 * cancel frame, a user takeover or a closed panel can stop picking between
 * probes; a page that hangs a timer cannot trap the command (same split as
 * `inject/wait.js`, TICKET-044).
 *
 * The pick **consumes** the click: pointerdown / mousedown / click are handled
 * in the capture phase and stopped there, so the page never sees a click and
 * therefore cannot navigate or submit as a side effect. Picking only answers
 * "which element"; firing the real action is a separate `browser_click` /
 * `browser_type` call (a documented boundary, not an oversight).
 *
 * Local helpers mirror `inject/snapshot.js` (cssPathOf / describe) on purpose:
 * this file is injected alone and must not depend on another source being
 * present in the page.
 *
 * @param {{action?: 'start'|'poll'|'stop'}} [input]
 * @returns {object} {ok, installed?, picked?, cancelled?, hover?}
 */
function dshPick(input) {
  var win = typeof window !== 'undefined' ? window : null
  var doc = typeof document !== 'undefined' ? document : null
  if (win === null || doc === null) return { ok: false, error: 'pick needs a page document' }
  var action = input && typeof input.action === 'string' ? input.action : 'poll'

  function current() {
    var state = win.__dshPick
    return state !== null && typeof state === 'object' ? state : null
  }

  function url() {
    try {
      return win.location && typeof win.location.href === 'string' ? win.location.href : ''
    } catch (error) {
      return ''
    }
  }

  function remove(handle) {
    try {
      handle[0].removeEventListener(handle[1], handle[2], handle[3])
    } catch (error) {
      // A detached document or a frozen listener is not worth failing the pick.
    }
  }

  function cleanup(state) {
    if (state.cleaned !== true) {
      state.cleaned = true
      var listeners = state.listeners || []
      for (var index = 0; index < listeners.length; index += 1) remove(listeners[index])
      state.listeners = []
      var overlay = state.overlay
      if (overlay !== null && overlay !== undefined && overlay.parentNode) {
        try {
          overlay.parentNode.removeChild(overlay)
        } catch (error) {
          // Gone already.
        }
      }
      state.overlay = null
      try {
        if (doc.body && doc.body.style) doc.body.style.cursor = state.previousCursor || ''
      } catch (error) {
        // Styles are best effort.
      }
      try {
        if (doc.body && doc.body.style && typeof state.previousUserSelect === 'string') {
          doc.body.style.userSelect = state.previousUserSelect
        }
      } catch (error) {
        // Styles are best effort.
      }
    }
    if (typeof state.releaseSwallow === 'function') {
      var release = state.releaseSwallow
      state.releaseSwallow = null
      try {
        release()
      } catch (error) {
        // The swallow listener is already gone.
      }
    }
  }

  /** True when the element is rendered (has a box); hidden shortcuts return false. */
  function rendered(element) {
    if (element === null || element === undefined) return false
    try {
      if (typeof element.getClientRects === 'function' && element.getClientRects().length === 0) return false
      var view = win && typeof win.getComputedStyle === 'function' ? win : null
      var style = view === null ? null : view.getComputedStyle(element)
      if (style !== null && style !== undefined) {
        if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false
      }
      return true
    } catch (error) {
      return true
    }
  }

  /** Tag / role / accessible-ish name, short enough for a tool card. */
  function describe(element) {
    var tag = element && element.tagName ? String(element.tagName).toLowerCase() : ''
    var role = ''
    var label = ''
    try {
      role = element.getAttribute ? String(element.getAttribute('role') || '') : ''
      if (role === '') {
        if (tag === 'button') role = 'button'
        else if (tag === 'a') role = 'link'
        else if (tag === 'input') {
          var type = String(element.getAttribute('type') || 'text').toLowerCase()
          role = type === 'submit' || type === 'button' || type === 'reset' ? 'button' : 'textbox'
        } else if (tag === 'select') role = 'combobox'
        else if (tag === 'textarea') role = 'textbox'
        else if (tag === 'img') role = 'img'
      }
      var aria = element.getAttribute('aria-label')
      if (aria) label = String(aria)
      if (label === '') {
        var title = element.getAttribute('title')
        if (title) label = String(title)
      }
      if (label === '') {
        var placeholder = element.getAttribute('placeholder')
        if (placeholder) label = String(placeholder)
      }
      if (label === '' && element.labels && element.labels.length > 0) label = String(element.labels[0].innerText || element.labels[0].textContent || '')
      if (label === '') label = String(element.innerText || element.textContent || '')
    } catch (error) {
      label = ''
    }
    label = label.replace(/\s+/g, ' ').trim().slice(0, 80)
    return { tag: tag, role: role, name: label }
  }

  /** Short CSS path to an element, or '' when no verified path exists. */
  function cssPathOf(element, scopeDoc) {
    var scope = scopeDoc === null || scopeDoc === undefined ? doc : scopeDoc
    var parts = []
    var node = element
    var depth = 0
    while (node && node.nodeType === 1 && depth < 12) {
      depth += 1
      var tag = String(node.tagName || '').toLowerCase()
      var anchor = ''
      var id = node.getAttribute ? node.getAttribute('id') : ''
      if (id && /^[A-Za-z][\w.:-]*$/.test(id)) anchor = '#' + id
      if (anchor === '' && node.getAttribute) {
        var testId = node.getAttribute('data-testid')
        if (testId && /^[\w.:-]+$/.test(testId)) anchor = '[data-testid="' + testId + '"]'
      }
      if (anchor === '' && node.getAttribute && (tag === 'input' || tag === 'select' || tag === 'textarea' || tag === 'button' || tag === 'form')) {
        var name = node.getAttribute('name')
        if (name) anchor = tag + '[name="' + String(name).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"]'
      }
      if (anchor !== '') {
        var path = anchor + (parts.length === 0 ? '' : ' > ' + parts.join(' > '))
        var hit = null
        try {
          hit = scope.querySelector(path)
        } catch (error) {
          hit = null
        }
        if (hit === node) return path.length <= 120 ? path : ''
      }
      var parent = node.parentElement
      if (!parent) break
      var index = 1
      var kids = parent.children || []
      for (var i = 0; i < kids.length; i += 1) {
        if (kids[i] === node) break
        if (kids[i].tagName === node.tagName) index += 1
      }
      parts.unshift(tag + ':nth-of-type(' + index + ')')
      node = parent
    }
    var joined = parts.join(' > ')
    if (joined === '') return ''
    if (joined.length > 120) return ''
    try {
      return scope.querySelector(joined) === element ? joined : ''
    } catch (error) {
      return ''
    }
  }

  /** The loc format every other tool accepts: css:<path>, `f1:css:<path>` in a frame. */
  function pickLoc(element, scopeDoc, prefix) {
    var path = cssPathOf(element, scopeDoc)
    if (path === '') return ''
    return (prefix === undefined || prefix === '' ? '' : prefix + ':') + 'css:' + path
  }

  /**
   * Same-origin frames with the prefix the snapshot gives them and their window.
   *
   * A pick only sees events inside a frame when this script listens on that
   * frame's own window; the top window never receives them. Cross-origin frames
   * are skipped: their documents cannot be read from here at all.
   */
  function frameScopes() {
    var nodes = []
    try {
      nodes = Array.prototype.slice.call(doc.querySelectorAll('iframe, frame'))
    } catch (error) {
      nodes = []
    }
    var out = []
    for (var i = 0; i < nodes.length; i += 1) {
      var host = nodes[i]
      var inner = null
      try {
        inner = host.contentDocument || null
      } catch (error) {
        inner = null
      }
      if (inner === null || inner === undefined) continue
      var marked = ''
      try {
        marked = String(host.getAttribute('data-dsh-frame') || '')
      } catch (error) {
        marked = ''
      }
      if (marked === '') marked = String(i + 1)
      var frameWin = null
      try {
        frameWin = inner.defaultView || null
      } catch (error) {
        frameWin = null
      }
      out.push({ prefix: 'f' + marked, host: host, doc: inner, win: frameWin })
    }
    return out
  }

  /** Where a frame's own viewport starts in the top-level viewport. */
  function scopeOffset(scope) {
    if (scope === null || scope === undefined) return { x: 0, y: 0 }
    try {
      var rect = scope.host.getBoundingClientRect()
      return { x: Number(rect.left) || 0, y: Number(rect.top) || 0 }
    } catch (error) {
      return { x: 0, y: 0 }
    }
  }

  function rectOf(element) {
    try {
      var rect = element.getBoundingClientRect()
      return {
        x: Math.round(Number(rect.left) || 0),
        y: Math.round(Number(rect.top) || 0),
        width: Math.round(Number(rect.width) || 0),
        height: Math.round(Number(rect.height) || 0),
      }
    } catch (error) {
      return { x: 0, y: 0, width: 0, height: 0 }
    }
  }

  function listen(state, target, type, handler) {
    try {
      target.addEventListener(type, handler, true)
      state.listeners.push([target, type, handler, true])
    } catch (error) {
      // A sandboxed document may refuse some targets; the pick still works for
      // the ones that attached.
    }
  }

  /**
   * Swallow the one `click` that the browser fires after the pointerdown we
   * just consumed. The pick finishes on pointerdown (so it works even when the
   * page would cancel the click), which means listeners are already removed by
   * the time the click event is dispatched — without this, the page's own
   * document-level click listener would still see the pick.
   * @param {object} state
   */
  function swallowNextClick(state) {
    var released = false
    var targets = [win]
    var scopes = state.scopes || []
    for (var s = 0; s < scopes.length; s += 1) {
      if (scopes[s].win !== null && scopes[s].win !== undefined) targets.push(scopes[s].win)
    }
    function detach(type, handler) {
      for (var t = 0; t < targets.length; t += 1) {
        try {
          targets[t].removeEventListener(type, handler, true)
        } catch (error) {
          // Best effort.
        }
      }
    }
    function release() {
      if (released) return
      released = true
      detach('click', onClick)
      detach('pointerup', onUp)
      detach('mouseup', onUp)
      state.releaseSwallow = null
    }
    function onClick(event) {
      try {
        if (event && typeof event.preventDefault === 'function') event.preventDefault()
        if (event && typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation()
        if (event && typeof event.stopPropagation === 'function') event.stopPropagation()
      } catch (error) {
        // Best effort.
      }
      release()
    }
    function onUp() {
      // The click (if any) is dispatched before the next macrotask.
      setTimeout(release, 0)
    }
    state.releaseSwallow = release
    for (var target = 0; target < targets.length; target += 1) {
      try {
        targets[target].addEventListener('click', onClick, true)
        targets[target].addEventListener('pointerup', onUp, true)
        targets[target].addEventListener('mouseup', onUp, true)
      } catch (error) {
        // A frozen window cannot swallow the click; the pick itself still works.
      }
    }
  }

  function finish(state, picked, swallowClick) {
    state.picked = picked
    state.hover = null
    cleanup(state)
    if (swallowClick === true) swallowNextClick(state)
  }

  /**
   * Every distinct rendered element whose box the sample grid touches inside
   * `box`. Grid sampling (12px) keeps a big box from walking thousands of
   * points; it can miss targets smaller than the step, which is documented.
   */
  function collectInBox(state, box) {
    var limit = state.limit
    var step = 12
    var elements = []
    var total = 0
    var seen = []
    var right = box.x + box.width
    var bottom = box.y + box.height
    var overlay = state.overlay
    for (var x = box.x + 1; x < right; x += step) {
      for (var y = box.y + 1; y < bottom; y += step) {
        var element = null
        try {
          element = doc.elementFromPoint(x, y)
        } catch (error) {
          element = null
        }
        if (element === null || element === doc.body || element === doc.documentElement) continue
        if (element === overlay) continue
        if (element.__dshPicked === true) continue
        if (rendered(element) !== true) continue
        if (seen.indexOf(element) !== -1) continue
        seen.push(element)
        total += 1
        if (elements.length >= limit) continue
        var box2 = rectOf(element)
        elements.push({
          loc: pickLoc(element),
          info: describe(element),
          rect: box2,
          point: {
            x: Math.round(box2.x + box2.width / 2),
            y: Math.round(box2.y + box2.height / 2),
          },
        })
      }
    }
    return { elements: elements, total: total, truncated: total > elements.length }
  }

  /**
   * Box mode: press, drag a rectangle, release. The page never sees the press,
   * the moves or the click that follows; only a floating rectangle is drawn.
   */
  function installBoxListeners(state) {
    var overlay = state.overlay
    var anchor = null
    var dragging = false
    function clampPoint(event) {
      var x = Math.round(Number(event && event.clientX) || 0)
      var y = Math.round(Number(event && event.clientY) || 0)
      var width = win.innerWidth || (doc.documentElement && doc.documentElement.clientWidth) || 0
      var height = win.innerHeight || (doc.documentElement && doc.documentElement.clientHeight) || 0
      if (x < 0) x = 0
      if (y < 0) y = 0
      if (width > 0 && x > width) x = width
      if (height > 0 && y > height) y = height
      return { x: x, y: y }
    }
    function draw(from, to) {
      if (overlay === null) return
      var left = Math.min(from.x, to.x)
      var top = Math.min(from.y, to.y)
      var width = Math.abs(from.x - to.x)
      var height = Math.abs(from.y - to.y)
      overlay.style.left = left + 'px'
      overlay.style.top = top + 'px'
      overlay.style.width = width + 'px'
      overlay.style.height = height + 'px'
      overlay.style.display = 'block'
      return { x: left, y: top, width: width, height: height }
    }
    function swallow(event) {
      if (event && typeof event.preventDefault === 'function') event.preventDefault()
      if (event && typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation()
      if (event && typeof event.stopPropagation === 'function') event.stopPropagation()
    }
    listen(state, win, 'pointermove', function (event) {
      if (dragging !== true || anchor === null) return
      swallow(event)
      state.hover = clampPoint(event)
      draw(anchor, state.hover)
    })
    listen(state, win, 'pointerdown', function (event) {
      if (event && typeof event.button === 'number' && event.button !== 0) return
      swallow(event)
      anchor = clampPoint(event)
      dragging = true
      state.hover = anchor
      draw(anchor, anchor)
    })
    listen(state, win, 'pointerup', function (event) {
      if (dragging !== true || anchor === null) return
      swallow(event)
      dragging = false
      var end = clampPoint(event)
      var box = draw(anchor, end)
      anchor = null
      if (box === undefined || box.width < 4 || box.height < 4) {
        finish(state, {
          mode: 'box',
          box: box === undefined ? { x: end.x, y: end.y, width: 0, height: 0 } : box,
          elements: [],
          total: 0,
          truncated: false,
          url: url(),
        }, true)
        return
      }
      var collected = collectInBox(state, box)
      finish(state, {
        mode: 'box',
        box: box,
        elements: collected.elements,
        total: collected.total,
        truncated: collected.truncated,
        url: url(),
      }, true)
    })
    // A click that somehow escapes the drag (synthetic) must not reach the page.
    listen(state, win, 'click', function (event) {
      if (state.cleaned === true) return
      swallow(event)
    })
    listen(state, win, 'keydown', function (event) {
      if (event && (event.key === 'Escape' || event.key === 'Esc')) {
        state.cancelled = true
        cleanup(state)
      }
    })
  }

  function start() {
    var existing = current()
    if (existing !== null && existing.cleaned !== true) return { ok: true, installed: true, already: true }
    var mode = input && input.mode === 'box' ? 'box' : 'element'
    var limit = Number(input && input.limit)
    if (!Number.isFinite(limit) || limit < 1) limit = 20
    if (limit > 100) limit = 100
    limit = Math.floor(limit)
    var state = {
      picked: null,
      cancelled: false,
      hover: null,
      overlay: null,
      listeners: [],
      cleaned: false,
      previousCursor: '',
      previousUserSelect: '',
      mode: mode,
      limit: limit,
      scopes: [],
      startedAt: Date.now(),
    }
    try {
      state.scopes = mode === 'box' ? [] : frameScopes()
    } catch (error) {
      state.scopes = []
    }
    win.__dshPick = state
    var overlay = null
    try {
      overlay = doc.createElement('div')
      overlay.setAttribute('data-dsh-pick', 'overlay')
      overlay.style.cssText = 'position:fixed;display:none;pointer-events:none;z-index:2147483646;'
        + 'border:2px solid #2f6feb;background:rgba(47,111,235,0.12);border-radius:4px;box-sizing:border-box;'
      if (doc.body && typeof doc.body.appendChild === 'function') doc.body.appendChild(overlay)
    } catch (error) {
      overlay = null
    }
    state.overlay = overlay
    try {
      if (doc.body && doc.body.style) {
        state.previousCursor = doc.body.style.cursor || ''
        doc.body.style.cursor = 'crosshair'
      }
    } catch (error) {
      // Best effort.
    }

    if (mode === 'box') {
      try {
        if (doc.body && doc.body.style) {
          state.previousUserSelect = doc.body.style.userSelect || ''
          doc.body.style.userSelect = 'none'
        }
      } catch (error) {
        // Styles are best effort.
      }
      installBoxListeners(state)
      // Box mode draws in top-level coordinates, so a drag that starts over an
      // iframe is not collected here; still swallow the press so the page inside
      // the frame never sees a click the person meant for the picker.
      var boxScopes = frameScopes()
      for (var bs = 0; bs < boxScopes.length; bs += 1) {
        var boxTarget = boxScopes[bs].win
        if (boxTarget === null || boxTarget === undefined) continue
        listen(state, boxTarget, 'pointerdown', function (event) {
          if (event && typeof event.preventDefault === 'function') event.preventDefault()
          if (event && typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation()
        })
        listen(state, boxTarget, 'click', function (event) {
          if (event && typeof event.preventDefault === 'function') event.preventDefault()
          if (event && typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation()
        })
      }
      return { ok: true, installed: true, mode: 'box', limit: limit }
    }

    var scopes = state.scopes || []
    /** Viewport rect for an element, translated when it lives inside a frame. */
    function viewRectOf(element, scope) {
      var rect = rectOf(element)
      var off = scopeOffset(scope)
      return {
        x: Math.round(rect.x + off.x),
        y: Math.round(rect.y + off.y),
        width: rect.width,
        height: rect.height,
      }
    }
    /** The structured answer for a picked element, frame included. */
    function answerFor(element, scope, clientX, clientY) {
      var scopeDoc = scope === null ? doc : scope.doc
      var prefix = scope === null ? '' : scope.prefix
      var off = scopeOffset(scope)
      var picked = {
        loc: pickLoc(element, scopeDoc, prefix),
        info: describe(element),
        rect: viewRectOf(element, scope),
        point: {
          x: Math.round((Number(clientX) || 0) + off.x),
          y: Math.round((Number(clientY) || 0) + off.y),
        },
        url: url(),
      }
      if (prefix !== '') picked.frame = prefix
      return picked
    }
    function onMove(event, scope) {
      var scopeDoc = scope === null ? doc : scope.doc
      var localX = Math.round(Number(event && event.clientX) || 0)
      var localY = Math.round(Number(event && event.clientY) || 0)
      var off = scopeOffset(scope)
      state.hover = { x: localX + off.x, y: localY + off.y }
      var element = null
      try {
        element = scopeDoc.elementFromPoint(localX, localY)
      } catch (error) {
        element = null
      }
      if (overlay !== null && element !== null && rendered(element)) {
        var rect = viewRectOf(element, scope)
        overlay.style.left = rect.x + 'px'
        overlay.style.top = rect.y + 'px'
        overlay.style.width = rect.width + 'px'
        overlay.style.height = rect.height + 'px'
        overlay.style.display = 'block'
      } else if (overlay !== null) {
        overlay.style.display = 'none'
      }
    }
    function swallowEvent(event) {
      if (event && typeof event.preventDefault === 'function') event.preventDefault()
      if (event && typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation()
    }
    function onDown(event, scope) {
      if (event && typeof event.button === 'number' && event.button !== 0) return
      swallowEvent(event)
      var scopeDoc = scope === null ? doc : scope.doc
      var element = event && event.target ? event.target : null
      if (element === null || element === scopeDoc) return
      finish(state, answerFor(element, scope, event.clientX, event.clientY), true)
    }
    function onClick(event, scope) {
      if (state.picked !== null || state.cleaned === true) return
      swallowEvent(event)
      var scopeDoc = scope === null ? doc : scope.doc
      var element = event && event.target ? event.target : null
      if (element === null || element === scopeDoc) return
      finish(state, answerFor(element, scope, event.clientX, event.clientY))
    }
    function onKey(event) {
      if (event && (event.key === 'Escape' || event.key === 'Esc')) {
        state.cancelled = true
        cleanup(state)
      }
    }
    function attach(scope) {
      var target = scope === null ? win : scope.win
      if (target === null || target === undefined) return
      listen(state, target, 'pointermove', function (event) { onMove(event, scope) })
      listen(state, target, 'pointerdown', function (event) { onDown(event, scope) })
      listen(state, target, 'click', function (event) { onClick(event, scope) })
      listen(state, target, 'keydown', onKey)
    }
    attach(null)
    for (var frameIndex = 0; frameIndex < scopes.length; frameIndex += 1) attach(scopes[frameIndex])
    return { ok: true, installed: true, mode: 'element', frames: scopes.length }
  }

  function poll() {
    var state = current()
    if (state === null) return { ok: true, picked: null, cancelled: false, hover: null, gone: true }
    if (state.picked !== null) return { ok: true, picked: state.picked, cancelled: false, hover: null }
    if (state.cleaned === true) {
      return { ok: true, picked: null, cancelled: true, hover: null, gone: true }
    }
    return { ok: true, picked: null, cancelled: state.cancelled === true, hover: state.hover, gone: false }
  }

  function stop() {
    var state = current()
    if (state !== null) cleanup(state)
    try {
      delete win.__dshPick
    } catch (error) {
      win.__dshPick = null
    }
    return { ok: true }
  }

  if (action === 'start') return start()
  if (action === 'stop') return stop()
  return poll()
}
