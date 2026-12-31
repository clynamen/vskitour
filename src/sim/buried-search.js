// @ts-check
// Headless Buried Search round state: phases, a monotonic 900-second clock,
// assistance latching, and mark scoring. Timing and scoring are game rules.
// The clock reads an injectable monotonic `now()` (seconds), so it is
// independent of simulation speed and frame rate; paused time is never charged.

// Phases: preparing → searching ⇄ paused → found | expired.
export const SEARCH_DURATION = 900 // seconds (15 minutes)
export const MARK_TOLERANCE = 1 // metres, horizontal mark error that still counts

/**
 * @typedef {'preparing'|'searching'|'paused'|'found'|'expired'} SearchPhase
 * @typedef {'off'|'2d'|'iso'|'3d'} FieldView
 */

/**
 * @param {{duration?:number, tolerance?:number, now?:() => number}} [options]
 */
export function createBuriedSearch(options = {}) {
  const duration = options.duration ?? SEARCH_DURATION
  const tolerance = options.tolerance ?? MARK_TOLERANCE
  const now = options.now ?? (() => performance.now() / 1000)

  /** @type {SearchPhase} */
  let phase = 'preparing'
  let startTs = 0 // now() when the round began
  let pauseTs = 0 // now() when the current pause began
  let pausedAccum = 0 // total paused seconds (never charged)
  /** @type {number|null} */
  let frozenElapsed = null // elapsed frozen when the round finishes
  let assisted = false // latched once any field view is enabled
  /** @type {FieldView} */
  let field = 'off'
  /** @type {{x:number,z:number}|null} */
  let target = null
  /** @type {number|null} */
  let finalError = null // mark error of a successful find

  /** Charged (unpaused) seconds right now, before clamping to the duration. */
  function rawElapsed() {
    if (phase === 'preparing') return 0
    if (phase === 'paused') return pauseTs - startTs - pausedAccum
    if (phase === 'found' || phase === 'expired') return frozenElapsed ?? 0
    return now() - startTs - pausedAccum
  }

  /** Begin the clock. Call once the scene is ready and the player has control. */
  function begin() {
    if (phase !== 'preparing') return
    startTs = now()
    pausedAccum = 0
    phase = 'searching'
  }

  /**
   * Set the buried transmitter's surface projection (world coords).
   * @param {number} x
   * @param {number} z
   */
  function setTarget(x, z) {
    target = { x, z }
  }

  /** Advance the round: expire the clock when the duration has elapsed. */
  function update() {
    if (phase === 'searching' && rawElapsed() >= duration) {
      frozenElapsed = duration
      phase = 'expired'
    }
  }

  function pause() {
    if (phase === 'searching') {
      pauseTs = now()
      phase = 'paused'
    }
  }

  function resume() {
    if (phase === 'paused') {
      pausedAccum += now() - pauseTs
      phase = 'searching'
    }
  }

  /**
   * Switch the optional field view. Selecting 2D, 2D isolines or 3D latches
   * the assisted flag for the whole attempt, even if switched back off later.
   * @param {FieldView} view
   */
  function setField(view) {
    field = view
    if (view !== 'off') assisted = true
  }

  /**
   * Test a mark against the target's surface projection. Expiry is checked
   * before accepting a mark. A hit freezes the round; a miss gives neutral
   * feedback (no bearing or error distance) and allows another attempt.
   * @param {number} x skier world x
   * @param {number} z skier world z
   * @returns {{accepted:boolean, hit:boolean, error:number|null, reason?:string}}
   */
  function mark(x, z) {
    update() // expiry is checked before accepting a mark
    if (phase === 'expired') return { accepted: false, hit: false, error: null, reason: 'expired' }
    if (phase !== 'searching' || !target) {
      return { accepted: false, hit: false, error: null, reason: 'inactive' }
    }
    const error = Math.hypot(x - target.x, z - target.z)
    if (error <= tolerance) {
      frozenElapsed = rawElapsed()
      phase = 'found'
      finalError = error
      return { accepted: true, hit: true, error }
    }
    return { accepted: true, hit: false, error: null }
  }

  /** Charged seconds, clamped to the duration. */
  function elapsed() {
    return Math.min(rawElapsed(), duration)
  }

  /** Remaining seconds, clamped to zero. */
  function remaining() {
    return Math.max(0, duration - rawElapsed())
  }

  return {
    begin,
    setTarget,
    update,
    pause,
    resume,
    setField,
    mark,
    elapsed,
    remaining,
    get phase() {
      return phase
    },
    get assisted() {
      return assisted
    },
    get field() {
      return field
    },
    get finalError() {
      return finalError
    },
    get active() {
      return phase === 'searching' || phase === 'paused'
    },
    get finished() {
      return phase === 'found' || phase === 'expired'
    },
  }
}
