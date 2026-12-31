// @ts-check
// Single owner of the document `visibilitychange` listener.
//
// Every consumer that needs to react to the app being hidden or shown
// subscribes here instead of registering its own `visibilitychange` listener,
// so hidden/visible transitions are dispatched from exactly one place and
// cannot disagree or double-handle. The coordinator owns ONLY the listener and
// the hidden-state query — each subscriber keeps its own reaction logic (pause
// reasons, input clearing, sound muting, telemetry flushing) unchanged.
//
// Created once in composition.js and injected into every consumer. The document
// is injectable so test fixtures can drive visibility over their own document
// stub.

/**
 * @typedef {object} AppVisibility
 * @property {() => boolean} isHidden whether the document is currently hidden
 * @property {(cb: (hidden: boolean) => void) => () => void} onChange subscribe
 *   to hidden/visible transitions; the callback receives the new hidden state.
 *   Returns an unsubscribe function.
 * @property {() => number} subscriberCount current number of subscribers
 *   (exposed for test fixtures asserting bounded subscription lifecycle)
 * @property {() => void} dispose remove the document listener and clear all
 *   subscribers (app teardown / test fixture cleanup)
 */

/**
 * Create the app-lifetime visibility coordinator. Registers exactly one
 * `visibilitychange` listener on `doc` and fans each transition out to all
 * subscribers in registration order.
 *
 * @param {Document} [doc] the document to observe (defaults to the global)
 * @returns {AppVisibility}
 */
export function createAppVisibility(doc = document) {
  /** @type {Set<(hidden: boolean) => void>} */
  const subscribers = new Set()

  function onVisibilityChange() {
    const hidden = !!doc.hidden
    for (const cb of subscribers) cb(hidden)
  }
  doc.addEventListener('visibilitychange', onVisibilityChange)

  return {
    isHidden: () => !!doc.hidden,
    onChange(cb) {
      subscribers.add(cb)
      return () => subscribers.delete(cb)
    },
    subscriberCount: () => subscribers.size,
    dispose() {
      doc.removeEventListener('visibilitychange', onVisibilityChange)
      subscribers.clear()
    },
  }
}
