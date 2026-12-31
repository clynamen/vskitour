// @ts-check
import { groomedPitch } from './snowpack.js'
import { wrapAngle } from './slope.js'

// Re-exported for existing importers (session.js, remote-peers.js); the
// definition lives in slope.js next to wrapQuarterTurns/wrapPhase so the
// worker can import it without pulling Three.js into its bundle.
export { wrapAngle }

// Distances in metres along the slope. Positive z follows the fall line.
export const skateLimit = 10
const strideSeconds = 0.66

/**
 * Persistent downhill run state, documented in docs/design/simulation.md.
 * `push`, `lift` and `tuck` are presentation outputs owned by `descend` —
 * written every step, never read
 * by the integration. `yaw` stays undefined until the first stepped descend.
 * @typedef {object} Run
 * @property {number} phase turn-cycle phase (radians)
 * @property {number} speed m/s along the skis
 * @property {number} lag lateral lag (m)
 * @property {number} angle steering angle (radians)
 * @property {number} edge ski edge
 * @property {number} stroke remaining skate-stroke time (s)
 * @property {number} pushSide pushing ski side (-1 | 1)
 * @property {number} push skating push output [0, 1]
 * @property {number} lift lifted-ski output [0, 1]
 * @property {boolean} tuck tuck output
 * @property {number} [yaw] downhill yaw (radians)
 */

/**
 * Display frame returned by `descend`: the run plus the step's derived
 * values. The local stride, effects and (via the run) the pose serializer
 * all read these same fields.
 * @typedef {Run & {yaw: number, dx: number, dz: number, pitch: number, period: number, pressure: number}} DescentFrame
 */

/** @returns {Run} */
export function newRun() {
  // yaw stays undefined until the first stepped descend so the opening step
  // keeps its angle handling; the pose serializer falls back to the facing
  // direction until then. push/lift/tuck are presentation outputs owned by
  // descend (see below), initialized here so the wire never drops them.
  return {
    phase: 0,
    speed: 0,
    lag: 0,
    angle: 0,
    edge: 0,
    stroke: 0,
    pushSide: -1,
    push: 0,
    lift: 0,
    tuck: false,
  }
}

// World +Z is the reference. The negative height gradient points downslope.
export function fallLine(slope, previous = 0) {
  if (!slope) return 0
  return Math.hypot(slope.dx, slope.dz) < 0.012 ? previous : Math.atan2(-slope.dx, -slope.dz)
}
// A groomed traverse may run almost perpendicular to the steepest drop.
// Steer relative to the run and only count gravity along it. Long runouts
// get a minimum driving pitch, without tilting the skier, the map or the
// avalanche model by that amount.
export function skiLine(slope, previous = 0) {
  const yaw = slope?.pisteYaw
  if (yaw === undefined) return fallLine(slope, previous)
  // At junctions and on banked traverses the centreline can point into
  // the uphill bank. Ease toward gravity there, keeping the bearing steady
  // across small dips on otherwise level snow.
  const drop = -slope.dx * Math.sin(yaw) - slope.dz * Math.cos(yaw)
  if (drop >= 0) return yaw
  // Limit the correction to 45 degrees so the skier keeps making progress
  // through a dip even if the local gradient reverses across its bottom.
  const across = -slope.dx * Math.cos(yaw) + slope.dz * Math.sin(yaw)
  return yaw + Math.max(-Math.PI / 4, Math.min(Math.PI / 4, across * 6)) * Math.min(1, -drop * 8)
}
export function contactPitch(degrees, slope, yaw = skiLine(slope)) {
  if (slope?.pisteYaw === undefined) return (degrees * Math.PI) / 180
  const drop = -slope.dx * Math.sin(yaw) - slope.dz * Math.cos(yaw)
  return Math.atan(drop)
}
export function drivingPitch(degrees, slope, pitch = contactPitch(degrees, slope)) {
  return slope?.pisteYaw === undefined ? degrees : Math.max(groomedPitch, (pitch * 180) / Math.PI)
}
export function projectGlide(dx, dz, pitch, yaw) {
  const down = dz * Math.cos(pitch)
  return {
    x: dx * Math.cos(yaw) + down * Math.sin(yaw),
    z: down * Math.cos(yaw) - dx * Math.sin(yaw),
  }
}
/**
 * @param {Run} run
 * @param {number} degrees
 * @param {string} style
 * @param {number} dt
 * @param {{forward?: boolean, steer?: number, brake?: boolean} | null} input
 * @param {{dx: number, dz: number, pisteYaw?: number} | null} slope
 * @returns {DescentFrame}
 */
export function descend(run, degrees, style, dt, input = null, slope = null) {
  const yaw = skiLine(slope, run.yaw)
  // Preserve momentum across changes of aspect before steering into the next arc.
  if (slope && dt > 0) {
    if (run.yaw !== undefined) run.angle = wrapAngle(run.angle + run.yaw - yaw)
    run.yaw = yaw
  }
  const pitch = contactPitch(degrees, slope, yaw)
  const drive = drivingPitch(degrees, slope, pitch)
  const gravityPitch = (drive * Math.PI) / 180
  const steep = Math.min(1, drive / 45)
  const short = style === 'short' ? 1 : style === 'wide' ? -1 : 0
  const period = (2.65 - 1.44 * steep) * (1 - 0.19 * short)
  const amplitude = ((38 + 35 * steep + 7 * short) * Math.PI) / 180
  const skate = drive <= skateLimit && input && !input.brake
  const tuck = !!input?.forward && !input.brake && !skate
  let dx = 0,
    dz = 0
  // Small steps keep the speed and path stable at different refresh rates.
  const steps = Math.max(1, Math.ceil(dt * 120)),
    h = dt / steps
  for (let i = 0; i < steps; i++) {
    const cadence = Math.min(1, run.speed / 2.5)
    let steering = 0
    if (input) {
      // Viewed from uphill, skier left is positive X in the terrain frame.
      const side = input.steer || Math.sign(run.angle) || 1
      const target = input.brake ? (side * Math.PI) / 2 : (input.steer ?? 0) * amplitude
      // Through a dip the fall line can reverse. Steer skating strokes
      // relative to the skis so a straight push carries us up the far lip.
      if (skate && (input.forward || run.stroke > 0)) {
        steering = input.steer || 0
        if (h > 0 && steering) run.angle = wrapAngle(run.angle + steering * h * 1.15)
      } else {
        steering = Math.max(-1, Math.min(1, (target - run.angle) * 3))
        run.angle += steering * h * (2.55 + 0.52 * short)
      }
      run.phase = Math.atan2(Math.sin(run.angle), steering)
    } else {
      run.phase += (Math.PI * h * cadence) / period
      const target = amplitude * Math.sin(run.phase)
      run.angle = slope
        ? run.angle + wrapAngle(target - run.angle) * (1 - Math.exp(-7 * h))
        : target
    }
    const across = Math.sin(run.angle),
      down = Math.cos(run.angle)
    const gravity = 9.81 * Math.sin(gravityPitch) * down
    // More pressure near the end of the arc sheds speed before the next turn.
    const skid = (0.12 + 0.25 * steep) * (1 + 0.36 * short) * across ** 2
    // A tap commits one stroke. Only the planted part propels the skier.
    if (!skate && h > 0) run.stroke = 0
    if (skate && input.forward && run.stroke === 0 && h > 0) {
      run.stroke = strideSeconds
      run.pushSide *= -1
    }
    const cycle = 1 - run.stroke / strideSeconds
    const thrust =
      cycle < 0.6 ? 9.5 * Math.sin((Math.PI * cycle) / 0.6) * Math.max(0, 1 - run.speed / 7.5) : 0
    run.stroke = Math.max(0, run.stroke - h)
    const drag = (tuck ? 0.012 : input ? 0.025 : 0.014) + skid
    const brake = input?.brake ? 9.5 : 0
    run.speed = Math.max(
      0,
      run.speed + h * (gravity + thrust - brake - 0.128 * Math.cos(pitch) - drag * run.speed ** 2),
    )
    if (input) {
      const target = (steering * 0.54 + across * 0.13) * cadence
      run.edge += (target - run.edge) * (1 - Math.exp(-9 * h))
    } else run.edge = Math.cos(run.phase - 0.24) * (0.35 + 0.36 * steep) * cadence
    const stepX = run.speed * across * h
    dx += stepX
    dz += run.speed * down * h
    run.lag = (run.lag + stepX) * Math.exp(-h / 0.24)
  }
  const cycle = 1 - run.stroke / strideSeconds
  const push = run.stroke ? Math.sin(Math.PI * cycle) : 0
  const lift = run.stroke && cycle > 0.6 ? Math.sin((Math.PI * (cycle - 0.6)) / 0.4) : 0
  // The persistent run owns the derived presentation fields so the local rig
  // and the multiplayer pose serializer read the same values. They are pure
  // outputs of the step and never feed back into the integration above.
  run.push = push
  run.lift = lift
  run.tuck = tuck
  return {
    ...run,
    yaw,
    tuck,
    dx,
    dz,
    pitch,
    period,
    push,
    lift,
    pressure: Math.sin(run.angle) ** 2 * Math.min(1, run.speed / 3),
  }
}

// Resolve velocity in the contact frame. Most of the normal impulse goes
// into the obstacle, while a scraping hit retains motion along its face.
export function impactMotion(vx, vz, nx, nz, rock) {
  const length = Math.hypot(nx, nz) || 1
  nx /= length
  nz /= length
  const into = Math.max(0, -vx * nx - vz * nz)
  const tangent = vx * nz - vz * nx
  // The skis catch below the centre of mass. Only a fraction of the
  // incoming normal energy is available to lift the torso over the lip.
  // Trees and faces above the skier's reach still produce a rebound.
  const rise = rock ? Math.max(0.05, rock.height * 0.85 + rock.base - 0.55) : Infinity
  const liftEnergy = 0.22 * into * into
  const crossing = rise < 1.12 && liftEnergy > 2 * 9.81 * rise + 2.5 * rock.radius
  const launch = crossing ? Math.sqrt(2 * 9.81 * rise) : 0
  const normal = crossing ? -0.62 * into : 0.16 * into
  const slide = 0.78 * tangent
  const x = normal * nx + slide * nz,
    z = normal * nz - slide * nx
  return {
    x,
    z,
    kickX: vx - x,
    kickZ: vz - z,
    spin: tangent * 0.38,
    launch,
    crossing,
    speed: Math.hypot(x, z),
    rest: 0,
    severity: Math.hypot(vx, vz),
    age: 0,
  }
}

export function slideBody(motion, slope, dt) {
  let dx = 0,
    dz = 0
  const count = Math.ceil(dt * 120)
  const grade = Math.hypot(slope.dx, slope.dz)
  const g = 9.81 / (1 + grade * grade)
  for (let i = 0; i < count; i++) {
    const h = dt / count
    motion.age += h
    // Initially the tumbling body skims the snow. As limbs and equipment
    // dig in, kinetic resistance builds and eventually arrests the slide.
    const dig = Math.max(0, Math.min(1, (motion.age - 1.1) / 1.6))
    const friction = g * (0.16 + 0.84 * dig) + 0.032 * motion.speed ** 2
    const vx = motion.x - g * slope.dx * h,
      vz = motion.z - g * slope.dz * h
    const speed = Math.hypot(vx, vz)
    motion.speed = Math.max(0, speed - h * friction)
    const scale = motion.speed / (speed || 1)
    motion.x = vx * scale
    motion.z = vz * scale
    dx += motion.x * h
    dz += motion.z * h
    motion.rest = motion.speed ? 0 : motion.rest + h
  }
  return { dx, dz }
}

// Keep the game and the rock impact inspector on the same recovery schedule.
export function advanceImpact(fall, slope, dt) {
  const impact = fall.impact
  const travel = slideBody(impact, slope, dt)
  if (impact.rest > 0.2) fall.settled ??= Math.max(fall.elapsed, 0.85 + 0.04 * impact.severity)
  return travel
}
