// @ts-check
// Distances in metres, time in simulation seconds. Holding charges the jump
// (capped at full compression); the launch happens only once released.
const gravity = 9.81,
  minimum = 0.12,
  maximum = 0.5,
  recovery = 0.32

/**
 * Jump arc state. `beginJump` creates the charge phase; `advanceJump` adds
 * the flight fields (vx/vz/vy/load/compression) as the arc progresses.
 * @typedef {object} Jump
 * @property {'charge'|'air'|'land'|'done'} phase
 * @property {number} age seconds in the current phase
 * @property {number} height metres above the snow
 * @property {number} flex knee flexion [0, 1]
 * @property {number} [vx] launch velocity x (m/s)
 * @property {number} [vz] launch velocity z (m/s)
 * @property {number} [vy] launch velocity y (m/s)
 * @property {number} [load] flex latched at launch
 * @property {number} [compression] landing compression from the impact
 */
/** @returns {Jump} */
export function beginJump() {
  return { phase: 'charge', age: 0, height: 0, flex: 0 }
}

// The height sampler is relative to the skis at the start of this step.
// In flight preserve horizontal momentum, including across changes of aspect.
export function advanceJump(jump, dt, held, velocity, height) {
  if (jump.phase === 'done') return
  jump.age += dt
  if (jump.phase === 'land') {
    const t = Math.min(1, jump.age / recovery)
    // Peak knee flexion at a quarter of the recovery, then ease upright.
    jump.flex = jump.compression * (256 / 27) * t * (1 - t) ** 3
    if (t === 1) jump.phase = 'done'
    return
  }
  if (jump.phase === 'charge') {
    // A quick tap gives the same launch speed at any simulation step size.
    const holdTime = held ? jump.age : jump.age - dt
    const charge = Math.min(1, Math.max(0, (holdTime - minimum) / (maximum - minimum)))
    jump.flex = (0.5 + 0.5 * charge) * Math.min(1, jump.age / minimum)
    // Launch only on release: holding keeps the crouch (charge capped at
    // full) instead of auto-launching at full compression.
    if (!dt || jump.age < minimum || held) return
    const { x, z } = velocity()
    jump.vx = x
    jump.vz = z
    // Add the jump to the vertical component of travel along the snow.
    jump.vy =
      (height(x * 0.01, z * 0.01) - height(-x * 0.01, -z * 0.01)) / 0.02 + 2.2 + 1.9 * charge
    jump.age = dt
    jump.phase = 'air'
    jump.load = jump.flex
  }
  const { vx, vz, vy } = jump
  const y = height(0, 0) + jump.height
  const clearance = (t) => y + t * (vy - 0.5 * gravity * t) - height(vx * t, vz * t)
  let time = dt,
    impact = 0
  if (dt > 0 && clearance(dt) <= 0) {
    // Solve the first contact within this physics step, even at 50× playback.
    let lo = 0,
      hi = dt
    for (let i = 0; i < 13; i++) {
      const mid = (lo + hi) / 2
      if (clearance(mid) > 0) lo = mid
      else hi = mid
    }
    time = hi
    const x = vx * time,
      z = vz * time,
      h = 0.04
    const gx = (height(x + h, z) - height(x - h, z)) / (2 * h)
    const gz = (height(x, z + h) - height(x, z - h)) / (2 * h)
    // Only the component into the landing surface loads the snow.
    impact = Math.max(0, gx * vx + gz * vz - vy + gravity * time) / Math.hypot(1, gx, gz)
    jump.phase = 'land'
    jump.age = jump.height = 0
    jump.flex = 0
    jump.compression = Math.min(0.95, 0.25 + 0.14 * impact)
  } else if (dt > 0) {
    jump.height = clearance(dt)
    jump.vy -= gravity * dt
    const extend = Math.min(1, jump.age / 0.09)
    jump.flex = jump.load * (1 - extend) + 0.8 * extend * Math.min(1, jump.height / 0.42)
  }
  return { dx: vx * time, dz: vz * time, impact }
}
