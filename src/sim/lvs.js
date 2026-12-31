// @ts-check
// Simplified magnetic near-field model of an avalanche transceiver (LVS).
// One transmitting dipole antenna and three orthogonal receiving axes,
// after the Barryvox S2 reference manual. This is a game model: device
// thresholds and filtering are design choices, not calibrated hardware.
/**
 * @typedef {{x:number,y:number,z:number}} Vec3
 * @typedef {{position:Vec3, axis:Vec3}} Transmitter
 * @typedef {{position:Vec3, forward:{x:number,z:number}}} ReceiverPose
 * @typedef {{active:boolean, fine:boolean, range:number|null, strength:number, arrow:{x:number,y:number}|null}} LvsReading
 */

// Range-domain thresholds in metres. Acquisition is a hard cutoff: beyond
// 30 m estimated range there is no signal, no arrow and no beep (the UI gates
// all three on `active`). Fine search keeps its hysteresis band so a reading
// hovering at the boundary cannot chatter.
export const LVS = {
  acquire: 30, // signal becomes reliable at or below this estimated range
  lose: 30, // ...and cuts out above it (strict comparison, see update)
  fineEnter: 3, // fine search (tenths, no arrow) below this range
  fineExit: 3.9, // ...and returns to coarse only above this range
  minRadius: 0.35, // clamps |r| so strength stays bounded near the antenna
  tau: 0.14, // low-pass time constant (s) for strength and arrow smoothing
  weakHorizontal: 0.12, // suppress the arrow below this |Bh|/|B| ratio
  resolveDistance: 0.3, // metres of travel between 180° ambiguity checks
  trendEpsilon: 0.01, // relative strength change across that baseline that counts as a trend
}

/**
 * Dipole field at `receiver` from a transmitter at `t` with unit axis `m`:
 * B = k (3 u (m · u) − m) / |r|³, r = receiver − t, u = r/|r|.
 * @param {Vec3} t
 * @param {Vec3} m unit axis
 * @param {Vec3} receiver
 * @param {number} [k]
 * @param {number} [minRadius]
 * @returns {Vec3}
 */
export function fieldVector(t, m, receiver, k = 1, minRadius = LVS.minRadius) {
  let rx = receiver.x - t.x,
    ry = receiver.y - t.y,
    rz = receiver.z - t.z
  let r = Math.hypot(rx, ry, rz)
  if (r < minRadius) {
    // Bound the near field: slide the sample out to the minimum radius.
    const scale = r > 1e-9 ? minRadius / r : 0
    if (r > 1e-9) {
      rx *= scale
      ry *= scale
      rz *= scale
    } else {
      rx = minRadius
      ry = 0
      rz = 0
    }
    r = minRadius
  }
  const ux = rx / r,
    uy = ry / r,
    uz = rz / r
  const dot = m.x * ux + m.y * uy + m.z * uz
  const f = k / (r * r * r)
  return {
    x: f * (3 * ux * dot - m.x),
    y: f * (3 * uy * dot - m.y),
    z: f * (3 * uz * dot - m.z),
  }
}

/**
 * Field magnitude |B| = k sqrt(1 + 3(m·u)²) / |r|³. Independent of receiver
 * orientation; axial (m∥u) reads twice the equatorial (m⊥u) strength.
 * @param {Vec3} t
 * @param {Vec3} m
 * @param {Vec3} receiver
 * @param {number} [k]
 * @param {number} [minRadius]
 */
export function fieldStrength(t, m, receiver, k = 1, minRadius = LVS.minRadius) {
  const b = fieldVector(t, m, receiver, k, minRadius)
  return Math.hypot(b.x, b.y, b.z)
}

/** Normalize a vector to unit length, falling back to `fallback` when degenerate. */
function unit(v, fallback = { x: 0, y: 1, z: 0 }) {
  const n = Math.hypot(v.x, v.y, v.z)
  if (n < 1e-9) return { ...fallback }
  return { x: v.x / n, y: v.y / n, z: v.z / n }
}

/**
 * Estimated range the receiver would display at `point`: the inverse cube
 * root of the field strength. Unlike the true distance it carries the antenna
 * orientation factor sqrt(1+3(m·u)²)^(1/6), so equal-range lines are distorted
 * relative to circles around the transmitter (axial directions read shorter).
 * @param {{position:Vec3, axis:Vec3}} transmitter
 * @param {Vec3} point
 * @returns {number} metres, or Infinity when the field vanishes
 */
export function estimatedRange(transmitter, point) {
  const strength = fieldStrength(transmitter.position, transmitter.axis, point)
  return strength > 1e-12 ? Math.cbrt(1 / strength) : Infinity
}

/**
 * Stateful receiver: filters the raw field into a stable LCD reading.
 * Strength is the magnitude of B projected onto the forward/lateral/vertical
 * axes (identical to |B| for orthonormal axes, so rotation-invariant). Range
 * is derived from the inverse cube root of the *smoothed* strength, so it is
 * approximate — never the exact target distance. The arrow follows the
 * horizontal field (flux-line) direction, with the 180° ambiguity resolved
 * from heading continuity and recent strength changes after movement.
 *
 * @param {Partial<typeof LVS> & {k?:number}} [options]
 */
export function createLvsReceiver(options = {}) {
  const cfg = { ...LVS, ...options }
  const k = options.k ?? 1
  let strength = 0 // smoothed |B|/k (normalized so thresholds stay in range domain)
  let initialized = false
  let active = false
  let fine = false
  let arrowSign = 1
  /** @type {{x:number,z:number}|null} */
  let smoothArrow = null
  /** @type {{x:number,z:number}|null} */
  let refPos = null
  let refStrength = 0

  /**
   * @param {number} dt seconds since the previous update
   * @param {Transmitter} transmitter
   * @param {ReceiverPose} receiver
   * @returns {LvsReading}
   */
  function update(dt, transmitter, receiver) {
    const m = unit(transmitter.axis)
    const b = fieldVector(transmitter.position, m, receiver.position, k, cfg.minRadius)
    // Project onto the three orthonormal receiver axes and recombine. The
    // result equals |B|, which is why rotating the receiver leaves the
    // magnitude unchanged while the individual components rotate.
    const fwd = unit({ x: receiver.forward.x, y: 0, z: receiver.forward.z }, { x: 0, y: 0, z: -1 })
    const lat = { x: -fwd.z, y: 0, z: fwd.x }
    const bf = b.x * fwd.x + b.z * fwd.z
    const bl = b.x * lat.x + b.z * lat.z
    const bv = b.y
    const instant = Math.hypot(bf, bl, bv) / k

    // Low-pass the strength; snap on the first sample so the LCD is sane
    // immediately instead of ramping up from zero.
    if (!initialized) {
      strength = instant
      initialized = true
    } else {
      const alpha = 1 - Math.exp(-Math.max(0, dt) / cfg.tau)
      strength += (instant - strength) * alpha
    }

    // Estimated range from the inverse cube root of smoothed strength.
    // Because strength carries the sqrt(1+3(m·u)²) orientation factor, this
    // is deliberately not the exact distance to the transmitter.
    const range = strength > 1e-12 ? Math.cbrt(1 / strength) : Infinity

    // Hysteresis for acquisition, loss, and the fine-search transition.
    // Acquisition is a hard 30 m cutoff; the loss comparison is strict so a
    // reading hovering exactly at the cutoff cannot alternate every frame
    // (acquire == lose now).
    if (!active && range <= cfg.acquire) active = true
    else if (active && range > cfg.lose) active = false
    if (active && !fine && range <= cfg.fineEnter) fine = true
    else if (fine && (!active || range >= cfg.fineExit)) fine = false

    /** @type {{x:number,y:number}|null} */
    let arrow = null
    if (active && !fine) {
      const horizontal = Math.hypot(b.x, b.z)
      const magnitude = Math.hypot(b.x, b.y, b.z)
      if (magnitude > 1e-12 && horizontal / magnitude >= cfg.weakHorizontal) {
        // Raw flux-line direction in the world horizontal plane.
        let dx = (b.x / horizontal) * arrowSign
        let dz = (b.z / horizontal) * arrowSign

        // Resolve the 180° ambiguity from motion. Once the receiver has
        // travelled resolveDistance from the reference point, compare the
        // smoothed strength against the reference: moving along the current
        // arrow while the signal drops (or against it while it rises) means
        // the arrow was backwards — flip it. The baseline is distance-based,
        // not per-frame: a per-frame trend stays below trendEpsilon at typical
        // ranges and walking speeds, so the arrow would never correct itself.
        const px = receiver.position.x,
          pz = receiver.position.z
        if (!refPos) {
          refPos = { x: px, z: pz }
          refStrength = strength
        } else {
          const mx = px - refPos.x,
            mz = pz - refPos.z
          const moved = Math.hypot(mx, mz)
          if (moved >= cfg.resolveDistance) {
            const trend = refStrength > 1e-12 ? (strength - refStrength) / refStrength : 0
            const current = smoothArrow ?? { x: dx, z: dz }
            const along = (mx * current.x + mz * current.z) / moved
            if (
              (along > 0.3 && trend < -cfg.trendEpsilon) ||
              (along < -0.3 && trend > cfg.trendEpsilon)
            ) {
              arrowSign *= -1
              dx = -dx
              dz = -dz
              // Snap the smoothed arrow to the flipped direction. Low-passing
              // through the antipode cannot work: each step is renormalized
              // back onto the old ray, so the arrow would stay pinned while
              // arrowSign oscillated on every check.
              smoothArrow = { x: dx, z: dz }
            }
            refPos = { x: px, z: pz }
            refStrength = strength
          }
        }
        // Low-pass the world-frame direction for continuity, then express it
        // in the device frame (x = right/lateral, y = forward).
        if (smoothArrow) {
          const alpha = 1 - Math.exp(-Math.max(0, dt) / cfg.tau)
          smoothArrow.x += (dx - smoothArrow.x) * alpha
          smoothArrow.z += (dz - smoothArrow.z) * alpha
          const n = Math.hypot(smoothArrow.x, smoothArrow.z) || 1
          smoothArrow.x /= n
          smoothArrow.z /= n
        } else {
          smoothArrow = { x: dx, z: dz }
        }
        arrow = {
          x: smoothArrow.x * lat.x + smoothArrow.z * lat.z,
          y: smoothArrow.x * fwd.x + smoothArrow.z * fwd.z,
        }
      } else {
        // Weak horizontal component: hold the reference point so a later
        // reliable sample still resolves against the correct baseline.
        smoothArrow = null
      }
    }

    return {
      active,
      fine,
      range: active ? range : null,
      strength,
      arrow,
    }
  }

  function reset() {
    strength = 0
    initialized = false
    active = false
    fine = false
    arrowSign = 1
    smoothArrow = null
    refPos = null
    refStrength = 0
  }

  return { update, reset }
}

/** Format an estimated range for the LCD: metres, or tenths in fine search. */
export function formatRange(range, fine) {
  if (range === null || !Number.isFinite(range)) return '--'
  if (fine) return Math.min(99.9, Math.max(0, range)).toFixed(1)
  return String(Math.max(1, Math.round(range)))
}
