// Shared absorbing DOM stubs for headless controller tests (node:test).
//
// installGlobals installs document/window/localStorage globals that absorb
// arbitrary element lookups, event listeners, class lists and canvas 2D
// contexts, and restores the previous globals via t.after — even when an
// assertion fails. The 2D context stub no-ops every drawing call and returns
// zero-filled pixel buffers for getImageData/createImageData, which lets
// procedural texture generators (tree bark/bough atlases) run headlessly;
// the resulting textures are never rendered in these tests.
//
// Element stubs are intentionally permissive: any property assignment sticks,
// any method call is absorbed, and click() fires both onclick and registered
// 'click' listeners so tests can drive the real DOM bindings.

/** A classList that records add/remove/toggle and answers contains(). */
export function stubClassList() {
  const classes = new Set()
  return {
    add: (...names) => names.forEach((name) => classes.add(name)),
    remove: (...names) => names.forEach((name) => classes.delete(name)),
    contains: (name) => classes.has(name),
    toggle(name, force) {
      const want = force === undefined ? !classes.has(name) : force
      if (want) classes.add(name)
      else classes.delete(name)
      return want
    },
  }
}

/** A zero-filled 2D context that absorbs every drawing call. */
export function stub2dContext(canvas) {
  const store = { canvas }
  return new Proxy(store, {
    get(target, prop) {
      if (typeof prop === 'symbol') return undefined
      if (prop in target) return target[prop]
      if (prop === 'getImageData')
        return (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h })
      if (prop === 'createImageData')
        return (w, h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h })
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient')
        return () => ({ addColorStop() {} })
      if (prop === 'measureText') return () => ({ width: 0 })
      return () => {}
    },
    set(target, prop, value) {
      target[prop] = value
      return true
    },
  })
}

/** A canvas stub whose 2D context is the absorbing stub above. */
export function stubCanvas() {
  const canvas = { width: 300, height: 150, style: {} }
  canvas.getContext = () => stub2dContext(canvas)
  return canvas
}

/**
 * An absorbing element stub. Any id looks the same; tests specialize by id.
 * Options (both default off, preserving the plain counter-only close):
 * - guardClose: close() is a no-op unless the element is open (dialog open-guard).
 * - fireOnClose: close() invokes onclose synchronously after closing, mirroring
 *   the dialog close event for fixtures that cannot wait for a later task
 *   (the Draw Path fixture in mode-lifecycle.test.js relies on this; the
 *   wrapper's dialog.open guard covers the browser's later close-event task).
 */
export function stubElement(id, options = {}) {
  const el = {
    id,
    hidden: false,
    textContent: '',
    value: '',
    disabled: false,
    scrollTop: 0,
    className: '',
    title: '',
    dataset: {},
    attributes: {},
    style: {
      // Records custom-property writes so dialog/toast tests can assert them.
      props: {},
      setProperty(name, value) {
        this.props[name] = value
      },
      removeProperty() {},
      left: '',
      top: '',
      transform: '',
      transformOrigin: '',
    },
    classList: stubClassList(),
    listeners: {},
    onclick: null,
    oninput: null,
    onclose: null,
    oncancel: null,
    focused: false,
    // Dialog state with presentation counters (buried-search fixture).
    open: false,
    showCount: 0,
    closeCount: 0,
    setAttribute(name, value) {
      el.attributes[name] = String(value)
    },
    getAttribute(name) {
      return name in el.attributes ? el.attributes[name] : null
    },
    removeAttribute(name) {
      delete el.attributes[name]
    },
    addEventListener(type, fn) {
      ;(el.listeners[type] ??= []).push(fn)
    },
    removeEventListener(type, fn) {
      const list = el.listeners[type]
      if (list) el.listeners[type] = list.filter((f) => f !== fn)
    },
    append() {},
    appendChild() {},
    replaceChildren() {},
    remove() {},
    querySelectorAll: () => [],
    querySelector: () => null,
    closest: () => null,
    scrollIntoView() {},
    focus() {
      el.focused = true
    },
    showModal() {
      el.open = true
      el.showCount++
    },
    close() {
      if (options.guardClose && !el.open) return
      el.open = false
      el.closeCount++
      if (options.fireOnClose) el.onclose?.()
    },
    click() {
      el.onclick?.()
      for (const fn of el.listeners.click ?? []) fn({ target: el })
    },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }),
    getRootNode: () => ({ addEventListener() {}, removeEventListener() {} }),
    setPointerCapture() {},
    releasePointerCapture() {},
    getContext: () => stub2dContext(el),
  }
  return el
}

/**
 * Install absorbing document/window/localStorage globals (restored via
 * t.after). Options:
 * - window: the window global to install (default: a plain listener absorber;
 *   pass `new EventTarget()` to dispatch real events).
 * - querySelectorAll / querySelector: document-level query overrides.
 * - onBeforeRestore: optional callback invoked at the start of the t.after
 *   cleanup, BEFORE the globals are restored — lets fixtures dispose
 *   controllers whose dispose() reads the installed document/window globals.
 * Returns the element registry (el auto-creates stubs per id).
 */
export function installGlobals(t, options = {}) {
  const keys = ['document', 'window', 'localStorage']
  const previous = Object.fromEntries(keys.map((key) => [key, globalThis[key]]))
  const elements = new Map()
  const el = (id) => {
    if (!elements.has(id)) elements.set(id, stubElement(id))
    return elements.get(id)
  }
  const documentStub = {
    getElementById: el,
    createElement: (tag) => (tag === 'canvas' ? stubCanvas() : stubElement(tag)),
    querySelectorAll: options.querySelectorAll ?? (() => []),
    querySelector: options.querySelector ?? (() => null),
    // i18n.js sets document.documentElement.lang at import time whenever a
    // document global exists, so the stub must provide it.
    documentElement: { lang: '' },
    body: stubElement('body'),
    addEventListener() {},
    removeEventListener() {},
  }
  globalThis.document = documentStub
  globalThis.window = options.window ?? { addEventListener() {}, removeEventListener() {} }
  globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} }
  t.after(() => {
    options.onBeforeRestore?.()
    for (const key of keys) {
      if (previous[key] === undefined) delete globalThis[key]
      else globalThis[key] = previous[key]
    }
  })
  return { el, elements, document: documentStub, window: globalThis.window }
}

/**
 * A strict minimal document stub over a fixed id set, restored synchronously
 * when fn returns: getElementById answers null for unlisted ids and plain
 * { textContent: '', hidden: true } elements for listed ones. Use this instead
 * of installGlobals when the code under test must see null for unknown ids or
 * fully minimal elements (runtime.test.js's tour-collisions suite writes only
 * textContent/hidden through $(id)); installGlobals auto-creates absorbing
 * elements for any id, which would mask missing-id lookups and pre-set hidden
 * to false.
 */
export function withStubDocument(ids, fn) {
  const previous = globalThis.document
  const elements = new Map(ids.map((id) => [id, { textContent: '', hidden: true }]))
  globalThis.document = {
    getElementById(id) {
      return elements.get(id) ?? null
    },
  }
  try {
    return fn(elements)
  } finally {
    if (previous === undefined) delete globalThis.document
    else globalThis.document = previous
  }
}
