// @ts-check
// Keyboard and on-screen drive controls: held-action tracking with quick-tap
// preservation, sprint latch, and jump binding.
import { createAppVisibility } from './app-visibility.js'

/** @typedef {import('./app-visibility.js').AppVisibility} AppVisibility */

/** @typedef {'forward' | 'brake' | 'left' | 'right'} DriveAction */

/** A held source is identified by keyboard `event.code` or pointer `event.pointerId`. */
/** @typedef {string | number} DriveSourceId */

/**
 * @typedef {object} DriveInput
 * @property {boolean} forward
 * @property {boolean} brake
 * @property {number} steer
 */

/**
 * @typedef {object} DriveController
 * @property {() => void} clear
 * @property {(acceptTap?: boolean) => DriveInput} read
 * @property {() => void} releaseSteering
 * @property {() => boolean} sprinting
 * @property {() => boolean} toggleSprint
 * @property {() => void} resetSprintLatch
 * @property {() => boolean} sprintLatched
 * @property {() => boolean} jumpHeld
 */

/**
 * The keydown target as this module reads it. `e.target` is `EventTarget | null`,
 * but the focus exclusions only touch Element properties (`closest`, `tagName`)
 * and the `type` IDL attribute. This documented downcast keeps those reads
 * checked while the optional chaining preserves the exact runtime behavior for
 * non-Element targets (document, window) and for the plain EventTargets that
 * Node tests dispatch — where DOM constructors such as Element are undefined
 * and an `instanceof` guard would throw.
 *
 * @typedef {EventTarget & {
 *   closest?: (selector: string) => Element | null,
 *   tagName?: string,
 *   type?: string,
 * }} KeyEventTarget
 */

/** Keyboard `event.code` → held action; unknown codes read as undefined. */
/** @type {Record<string, DriveAction | undefined>} */
const directions = {
  KeyW: 'forward',
  ArrowUp: 'forward',
  KeyS: 'brake',
  ArrowDown: 'brake',
  KeyA: 'left',
  ArrowLeft: 'left',
  KeyD: 'right',
  ArrowRight: 'right',
}

/**
 * @param {Iterable<DriveAction>} held
 * @returns {DriveInput}
 */
export function readInput(held) {
  const active = new Set(held)
  return {
    forward: active.has('forward'),
    brake: active.has('brake'),
    steer: Number(active.has('left')) - Number(active.has('right')),
  }
}

/**
 * @param {object} deps
 * @param {() => void} deps.takeOver
 * @param {(code: string) => boolean} deps.shortcut
 * @param {HTMLButtonElement | null} deps.jumpButton
 * @param {() => boolean} deps.startJump
 * @param {() => boolean} [deps.sprintAllowed] live policy: may sprint (held J
 *   or the phone latch) apply right now? A mode that blocks sprint (Buried
 *   Search) stands the direct control down here as well, so a latch set
 *   before the mode started cannot bypass its policy.
 * @param {AppVisibility} [deps.appVisibility] shared visibility coordinator
 *   (created once in composition.js). When omitted, a private coordinator is created
 *   over the global document — sufficient for isolated test fixtures.
 * @returns {DriveController}
 */
export function bindControls({
  takeOver,
  shortcut,
  jumpButton,
  startJump,
  sprintAllowed,
  appVisibility,
}) {
  const allowSprint = sprintAllowed ?? (() => true)
  const visibility = appVisibility ?? createAppVisibility()
  /** @type {Map<DriveSourceId, DriveAction>} */
  const sources = new Map()
  let forwardTap = false
  let sprint = false
  let sprintLatch = false
  /** @type {DriveSourceId | null} */
  let jumpSource = null
  // Static HTML contract (index.html): [data-drive] appears only on <button>
  // elements, and its value is always one of the DriveAction literals.
  const keys = /** @type {HTMLElement[]} */ ([...document.querySelectorAll('[data-drive]')])
  function refresh() {
    const held = new Set(sources.values())
    for (const key of keys)
      key.classList.toggle('held', held.has(/** @type {DriveAction} */ (key.dataset.drive)))
  }
  /**
   * @param {DriveSourceId} id
   * @param {DriveAction} action
   */
  function press(id, action) {
    takeOver()
    if (action === 'forward') forwardTap = true
    sources.set(id, action)
    refresh()
  }
  /** @param {DriveSourceId} id */
  function release(id) {
    if (jumpSource === id) jumpSource = null
    if (sources.delete(id)) refresh()
  }
  // A switchback consumes the entry steering command. Keep Forward held
  // so walking can resume on the new bearing without another key press.
  function releaseSteering() {
    for (const [id, action] of sources)
      if (action === 'left' || action === 'right') sources.delete(id)
    refresh()
  }
  function clear() {
    forwardTap = false
    sprint = false
    // The sprint latch is an explicit on-screen toggle (portrait phones),
    // not a held key, so it survives clear(); mobile.js releases it via
    // resetSprintLatch() whenever the switch is not visible.
    jumpSource = null
    sources.clear()
    refresh()
  }
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    const target = /** @type {KeyEventTarget | null} */ (e.target)
    if (target?.closest?.('dialog[open]')) return
    const tag = target?.tagName
    if (tag === 'SELECT' || tag === 'TEXTAREA' || (tag === 'INPUT' && target.type !== 'range'))
      return
    if (target?.type === 'range' && e.code.startsWith('Arrow')) return
    // The direct-handler keys (Space jump, J sprint) get routed through the
    // shortcut router FIRST: a mode that owns them (Buried Search) consumes
    // them there, so they cannot bypass the mode policy via their direct
    // handlers. An unconsumed key falls through to its direct handler, as in
    // normal play. The policy itself — may jump/sprint run right now — lives
    // in the game-mode coordinator (sprintAllowed / canStartJump in composition.js),
    // not in key dispatch.
    if (e.code === 'Space' || e.code === 'KeyJ') {
      if (shortcut(e.code)) {
        e.preventDefault()
        return
      }
      if (e.code === 'Space') {
        if (startJump) {
          e.preventDefault()
          if (!e.repeat && startJump()) jumpSource = e.code
        }
        return
      }
      e.preventDefault()
      sprint = true
      return
    }
    const action = directions[e.code]
    if (action) {
      e.preventDefault()
      if (!e.repeat) press(e.code, action)
    } else if (!e.repeat && shortcut(e.code)) e.preventDefault()
  })
  window.addEventListener('keyup', (e) => {
    if (e.code === 'KeyJ') sprint = false
    release(e.code)
  })
  window.addEventListener('blur', clear)
  // Clear held inputs when the app hides — via the single shared visibility
  // coordinator, not a private visibilitychange listener.
  visibility.onChange(() => clear())
  if (jumpButton) {
    jumpButton.onpointerdown = (e) => {
      if (e.button !== 0 || !startJump()) return
      e.preventDefault()
      jumpSource = e.pointerId
      jumpButton.setPointerCapture(e.pointerId)
    }
    jumpButton.onpointerup =
      jumpButton.onpointercancel =
      jumpButton.onlostpointercapture =
        (e) => release(e.pointerId)
    jumpButton.oncontextmenu = (e) => e.preventDefault()
    // Enter, assistive technology or a programmatic click without a press.
    jumpButton.onclick = (e) => {
      if (!e.detail) startJump()
    }
  }
  for (const key of keys) {
    key.onpointerdown = (e) => {
      if (e.button !== 0) return
      e.preventDefault()
      key.setPointerCapture(e.pointerId)
      press(e.pointerId, /** @type {DriveAction} */ (key.dataset.drive))
    }
    key.onlostpointercapture = (e) => release(e.pointerId)
    key.onpointerup = (e) => release(e.pointerId)
    key.onpointercancel = (e) => {
      if (sources.get(e.pointerId) === 'forward') forwardTap = false
      release(e.pointerId)
    }
    key.oncontextmenu = (e) => e.preventDefault()
  }
  // Preserve a quick press and release between two rendered frames.
  /** @param {boolean} [acceptTap] */
  function read(acceptTap = false) {
    const input = readInput(sources.values())
    if (acceptTap && forwardTap) input.forward = true
    forwardTap = false
    return input
  }
  function sprinting() {
    // The policy gate covers the phone latch too: a sprint latched before a
    // mode that blocks sprint started stays inert until the mode exits.
    return (sprint || sprintLatch) && allowSprint()
  }
  function toggleSprint() {
    if (!allowSprint()) return sprintLatch
    sprintLatch = !sprintLatch
    return sprintLatch
  }
  function resetSprintLatch() {
    sprintLatch = false
  }
  function sprintLatched() {
    return sprintLatch
  }
  return {
    clear,
    read,
    releaseSteering,
    sprinting,
    toggleSprint,
    resetSprintLatch,
    sprintLatched,
    jumpHeld: () => jumpSource !== null,
  }
}
