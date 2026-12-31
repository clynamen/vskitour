// @ts-check
// Tour keyboard shortcuts are mapped separately from controller construction.
// The DOM click is injected so this module stays pure and headless-testable.

/** @typedef {ReturnType<typeof import('../sim/session.js').createSkierSession>} SkierSession */

/**
 * Resolve a keyboard code to the tour control's DOM id.
 * @param {string} code keyboard event.code
 * @param {SkierSession} s current skier session
 * @returns {string | undefined} the control id, or undefined for an unmapped key
 */
export function tourShortcutId(code, s) {
  const ids = /** @type {Record<string, string | undefined>} */ ({
    KeyK: 'kick',
    KeyV: 'release',
    KeyO: 'overlay',
    KeyL: 'risk',
    KeyP: 'play',
    KeyC: 'freeCamera',
    KeyH: 'view',
    KeyF: 'full',
    KeyR: 'reset',
    KeyM: s.follower || !s.manual ? 'manual' : s.tour?.real ? 'autoFollow' : 'demo',
    KeyX: s.downhill ? 'ascent' : 'descent',
  })
  return ids[code]
}

/**
 * Dispatch a tour shortcut through an injected click boundary.
 * @param {string} code keyboard event.code
 * @param {SkierSession} s current skier session
 * @param {(id: string) => void} click activate the resolved control
 * @returns {boolean} whether the shortcut was consumed
 */
export function dispatchTourShortcut(code, s, click) {
  const id = tourShortcutId(code, s)
  if (!id) return false
  click(id)
  return true
}
