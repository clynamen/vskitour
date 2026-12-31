// @ts-check
// Game parameters only. The limit is a tuning choice for the animation study.
export const limit = 30
// Shared by the animated rig and the route simulation. Companions keep
// walking outside the camera's range, where we don't animate their skeletons.
export const halfStance = 0.122
// Ascent stride kinematics shared by the drive controllers
// (src/ui/skier-controller.js, src/ui/skier-simulator.js), the Speed View lab
// and the HUD sprint hint: base stride rate at pace 1 on flat ground, the
// per-grade speed penalty, and the sprint multiplier.
export const STRIDE_SPEED = 3.48
export const GRADE_PENALTY = 0.43
export const SPRINT_MULTIPLIER = 4
/** @param {number} phase */
export function skiTravel(phase) {
  const p = phase / (2 * Math.PI) - Math.floor(phase / (2 * Math.PI))
  return p < 0.5 ? 4 * p - 1 : Math.cos((p - 0.5) * 2 * Math.PI)
}
// The stride phase accumulates without bound locally; the multiplayer wire
// carries it wrapped into one gait cycle [0, 2π). The rig animation is
// 2π-periodic in the phase, and receivers interpolate through the wrap.
export function wrapPhase(phase) {
  const turn = 2 * Math.PI
  return ((phase % turn) + turn) % turn
}
// Heading rate while bending through a forward+steer input, in quarter turns
// per second (0.6 ≈ 54°/s): a visible arc rather than an in-place pivot.
const bend = 0.6
export const ramp = ['#247ddc', '#19ceb2', '#f6df49', '#ff832d', '#e92e45', '#932588']
export function motion(degrees, heading) {
  const grade = Math.tan((degrees * Math.PI) / 180)
  const rise = Math.abs(heading) === 1 ? 0 : grade * Math.cos((heading * Math.PI) / 2)
  const bank = Math.sin((heading * Math.PI) / 2) * grade
  const reach = 0.31 / (1 + 0.95 * Math.abs(rise) + 0.3 * Math.abs(bank))
  return { rise, bank, reach, grade, heading }
}
export function select(degrees, requested, previous) {
  if (degrees >= limit && requested === 0) return Math.sign(previous) || 1
  return requested
}

// Headings are quarter turns clockwise from map north. Keep fine steering
// in wall time so that a short key press is controllable even at 50x.
// Wraps a quarter-turn heading into [-2, 2). Canonical helper shared by
// kickturn.js and remote-peers.js; auto-follow.js keeps its
// own round-based two-argument variant (see that file).
/**
 * @param {number} h heading in quarter turns
 * @returns {number} heading wrapped into [-2, 2)
 */
export const wrapQuarterTurns = (h) => h - 4 * Math.floor((h + 2) / 4)

// Wraps a yaw angle in radians into [-π, π] via atan2(sin, cos). Mod-2π
// identity for any input; shared by descent.js (which re-exports it),
// remote-peers.js and the worker's pose sanitizer. Lives here next to
// wrapQuarterTurns/wrapPhase so the worker can import it without pulling
// Three.js into its bundle (descent.js reaches three via snowpack.js).
/**
 * @param {number} a angle in radians
 * @returns {number} angle wrapped into [-π, π]
 */
export function wrapAngle(a) {
  return Math.atan2(Math.sin(a), Math.cos(a))
}

// Facing direction as a world yaw (radians): quarter turns clockwise from
// north map to yaw via (-face * π) / 2.
/**
 * @param {number} face heading in quarter turns
 * @returns {number} world yaw in radians
 */
export const faceYaw = (face) => (-face * Math.PI) / 2

// Canonical camera-facing yaw for a session: during a kick turn the turn's
// own viewYaw (written by the frame simulator), otherwise the facing
// direction. Call sites with their own sign/scale conventions (minimap
// bearing, inclinometer heading, camera presets) convert from this value.
/**
 * @param {{ face: number, turn: { viewYaw?: number } | null | undefined }} s session-like state
 * @returns {number} camera-facing yaw in radians
 */
export function currentViewYaw(s) {
  return s.turn?.viewYaw ?? faceYaw(s.face)
}
// Pitch along the skis, symmetric for tips and tails pointing downhill.
export function skiPitch(degrees, heading, uphill = 0) {
  const along = Math.abs(Math.cos(((heading - uphill) * Math.PI) / 2))
  return (Math.atan(Math.tan((degrees * Math.PI) / 180) * along) * 180) / Math.PI
}

export function climbInput(input, degrees, current, seconds, uphill = 0) {
  const { forward, steer, brake } = input
  // The brake key steps back along the current bearing (a negative pace in
  // the ascent driver); with no input at all the skier coasts to a stop.
  if (brake)
    return {
      heading: current,
      action: skiPitch(degrees, current, uphill) >= limit - 1e-8 ? 'slip' : 'back',
    }
  if (!forward && !steer) return { heading: current, action: 'stop' }
  const critical = limit - 1e-8
  if (!steer)
    return {
      heading: current,
      action: skiPitch(degrees, current, uphill) >= critical ? 'slip' : 'walk',
    }

  // Forward + turn bends the path continuously while walking: the heading
  // curves at a steady rate with no fixed target, so the player steers like
  // a car and releases to straighten out. A GPX bearing, when given, still
  // seeks its track with the old step animation, grip test and rotation sweep.
  const bending = forward && input.bearing === undefined
  const delta = bending
    ? -steer * seconds * bend
    : forward
      ? wrapQuarterTurns((input.bearing ?? uphill - (steer * 75) / 90) - current)
      : -steer * seconds
  const rotation = bending
    ? delta
    : forward
      ? Math.sign(delta) * Math.min(Math.abs(delta), seconds * 3)
      : delta
  const heading = wrapQuarterTurns(current + rotation)
  const walking = forward && (bending || Math.abs(delta - rotation) <= 0.04)
  if (degrees >= limit && rotation) {
    // Sweep the entire rotation, including the narrow unsafe arc at exactly
    // 30 degrees. Allow someone already over the limit to turn out of danger.
    const start = current - uphill
    const end = start + rotation
    const axis = rotation > 0 ? 2 * (Math.floor(start / 2) + 1) : 2 * (Math.ceil(start / 2) - 1)
    const crosses = rotation > 0 ? end >= axis : end <= axis
    const before = skiPitch(degrees, current, uphill)
    const after = skiPitch(degrees, heading, uphill)
    if (crosses || (after >= critical && after >= before)) {
      return { heading: crosses ? wrapQuarterTurns(uphill + axis) : heading, action: 'slip' }
    }
  }
  if (walking && skiPitch(degrees, heading, uphill) >= critical) return { heading, action: 'slip' }
  return { heading, action: walking ? 'walk' : 'rotate' }
}

export function simulationSteps(seconds, rate) {
  const elapsed = seconds * rate
  const count = Math.max(1, Math.ceil(elapsed / 0.04))
  return { count, delta: elapsed / count }
}

// A step pair opens the inside ski and then brings the outside ski parallel.
// 8 degrees leaves clearance between the tails at a 24.4 cm stance.
// Heading follows the leading ski so the existing slip sweep checks its edge.
export function stepTurn(previous, input, degrees, heading, seconds, uphill = 0, slow = false) {
  const steer = input.steer && !input.brake
  const probe = climbInput(input, degrees, heading, 0.00001, uphill)
  const direction = steer ? Math.sign(wrapQuarterTurns(probe.heading - heading)) : 0
  let step = previous
  if (!step) {
    // Once a diagonal traverse is aligned, follow small terrain changes
    // with the walking gait instead of stopping to replant every frame.
    if (!direction || probe.action === 'walk')
      return { ...climbInput(input, degrees, heading, seconds, uphill), step: null }
    step = { start: heading, side: direction, time: 0, duration: input.forward ? 0.34 : 0.44 }
  }
  const smooth = (t) => {
    t = Math.min(1, Math.max(0, t))
    return t * t * (3 - 2 * t)
  }
  const open = (t) => smooth(t / 0.4)
  const elapsed = step.time + seconds / step.duration
  const time = elapsed > 1 - 1e-9 ? 1 : elapsed
  const action = 'rotate'
  if (direction === step.side && step.time < 0.4) {
    const amount = (((open(time) - open(step.time)) * 8) / 90) * (slow ? 0.25 : 1)
    // climbInput normally aligns a diagonal three times faster. Limit it
    // to the same angular clearance and retain its exact target bearing.
    const cmd = climbInput(input, degrees, heading, amount / (input.forward ? 3 : 1), uphill)
    if (cmd.action === 'slip') return { ...cmd, step: null }
    heading = cmd.heading
  }
  if (time >= 1) return { action, heading, step: null }
  const angle = (wrapQuarterTurns(heading - step.start) * Math.PI) / 2
  const close = smooth((time - 0.56) / 0.38)
  const lift = (t) => (t <= 0 || t >= 1 ? 0 : Math.sin(Math.PI * t) ** 2)
  const inside = lift(time / 0.44),
    outside = lift((time - 0.52) / 0.48)
  const spread = angle * (1 - close)
  const shift = step.side * (outside - inside)
  return { action, heading, step: { ...step, time, spread, shift, inside, outside } }
}
