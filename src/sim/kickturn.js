// @ts-check
import { MathUtils, Quaternion, Vector3 } from 'three'
import { wrapQuarterTurns } from './slope.js'
import { SKI_TIP, SKI_TAIL, SKI_WIDTH, segDist2D, segDist3D, skiPart } from './ski-geometry.js'
const { smoothstep, lerp } = MathUtils
const half = Math.PI / 2
const upAxis = new Vector3(0, 1, 0),
  rightAxis = new Vector3(1, 0, 0),
  fwdAxis = new Vector3(0, 0, 1)

// Shared kick-turn sampling scaffolding, used by every kind branch of
// `sampleKick`.

// Ski-center stance offset on a bearing (radians); `w` is the half-stance
// width, defaulting to the standard 0.122 m.
const stanceX = (s, a, w = 0.122) => s * w * Math.cos(a)
const stanceZ = (s, a, w = 0.122) => -s * w * Math.sin(a)

// Stance endpoints for one ski (side = -1 | 1) on the start and exit bearings.
function stanceEndpoints(side, start, end) {
  return {
    sx: stanceX(side, start),
    sz: stanceZ(side, start),
    ex: stanceX(side, end),
    ez: stanceZ(side, end),
  }
}

// Lift envelope for one step window [a, b]: smooth ramps padded in from both
// edges so the ski leaves and settles back onto the snow inside the window.
function liftWindow(stage, a, b, pad) {
  return stage(a, a + pad) * (1 - stage(b - pad, b))
}

// Headings are clockwise quarter turns. Freeze the local fall line at
// takeoff so the weight transfer can't change the intended exit bearing.
/**
 * Kick-turn maneuver state. `beginKick` creates it; the session advances
 * `elapsed`/`shift`, the skier controller latches `entryPace` at entry, and
 * the frame simulator writes `viewYaw` for the camera and the pose wire.
 * @typedef {object} KickTurn
 * @property {number} from entry side (-1 | 1)
 * @property {number} relative entry bearing relative to uphill (quarter turns)
 * @property {number} yaw turn-axis yaw (radians)
 * @property {number} exit exit bearing (quarter turns)
 * @property {number} sweep total rotation (radians)
 * @property {number} grade entry slope grade
 * @property {boolean} needsLevel whether the turn passes through a level stance
 * @property {'level'|'wide3'|'wide4'|'fan4'} kind step pattern
 * @property {number} steps number of steps
 * @property {number} elapsed seconds since entry
 * @property {number} shift metres travelled along the turn
 * @property {number} [entryPace] pace latched at entry
 * @property {number} [viewYaw] camera-facing yaw written by the frame simulator
 */
/**
 * @param {number} heading
 * @param {number} grade
 * @param {number} [uphill]
 * @returns {KickTurn}
 */
export function beginKick(heading, grade, uphill = 0) {
  // Match fallLine's flat-ground threshold. Without a slope axis, turn
  // around the original traverse instead.
  if (grade < 0.012) uphill = heading - (heading < 0 ? -1 : 1)
  const relative = wrapQuarterTurns(heading - uphill)
  const from = relative < 0 ? -1 : 1
  const exit = wrapQuarterTurns(uphill - relative)
  // Rotate through uphill on a climb, taking the shorter arc on a descent.
  const sweep = 2 * (Math.abs(relative) > 1 ? relative - 2 * from : relative) * half
  const start = -relative * half
  const level = -from * half
  const needsLevel =
    grade >= 0.012 && Math.abs(sweep) > 1e-6 && Math.abs(Math.abs(relative) - 1) > 1e-4
  const deltaLevel = needsLevel ? Math.abs(level - start) : 0
  const climb = Math.abs(relative) <= 1
  // Keep every kick turn to 2-4 steps total using a wider initiation stance:
  //   'level' (2 steps): perpendicular traverse
  //   'wide3' (3 steps): standard touring diagonals (64°-112°)
  //   'wide4' (4 steps): steeper diagonals (40°-63° & 113°-128°)
  //   'fan4'  (4 steps): near-fall-line diagonals (<40° & >128°)
  const kind = !needsLevel
    ? 'level'
    : deltaLevel <= ((climb ? 26 : 22) * Math.PI) / 180
      ? 'wide3'
      : deltaLevel <= ((climb ? 48 : 38) * Math.PI) / 180
        ? 'wide4'
        : 'fan4'
  const steps = kind === 'level' ? 2 : kind === 'wide3' ? 3 : 4
  return {
    from,
    relative,
    yaw: -uphill * half,
    exit,
    sweep,
    grade,
    needsLevel,
    kind,
    steps,
    elapsed: 0,
    shift: 0,
  }
}

export function kickDuration(turn) {
  const base = turn.kind === 'level' ? 3.9 : turn.kind === 'wide3' ? 4.2 : 4.5
  return base + 0.55 * turn.grade
}

export function sampleKick(turn) {
  const { from, relative, sweep, elapsed, grade, kind } = turn
  const duration = kickDuration(turn)
  const time = elapsed / duration
  const stage = (a, b) => smoothstep(time, a, b)
  const start = -relative * half
  const end = start + sweep
  const climb = Math.abs(relative) <= 1
  const level = -from * half
  const oppLevel = level + (climb ? from : -from) * Math.PI
  const cStart = Math.abs(Math.cos(start))
  const sStart = Math.abs(Math.sin(start))

  // Every kind branch fills the same result fields so the return object is
  // assembled exactly once below. The needsLevel/steps differences between
  // kinds are intentional.
  // `phase` is a translation key (kick.phase.* in i18n-en.js), not display
  // text: the UI edge (HUD status, kick lab, tutorial feedback) resolves it
  // with tr(), so the sim stays dictionary-free.
  let leg, yaw, shift, blend, transfer, lean, phase, needsLevel, steps

  if (kind === 'level') {
    // 2 steps: Turn uphill ski -> Transfer weight -> Swing second ski
    const step = Math.max(0.14, 0.22 - 0.04 * grade) * sStart
    transfer = stage(0.42, 0.6)
    shift = step * (0.22 * transfer + 0.78 * stage(0.64, 0.86))
    yaw = start + sweep * (0.335 * stage(0.18, 0.425) + 0.33 * transfer + 0.335 * stage(0.65, 0.89))
    blend = stage(0, 0.14) * (1 - stage(0.88, 1))
    lean = stage(0.115, 0.23) - 2 * transfer + stage(0.76, 0.94)
    phase =
      time < 0.15
        ? 'kick.phase.plantPoles'
        : time < 0.43
          ? 'kick.phase.turnUphillSki'
          : time < 0.61
            ? 'kick.phase.transferWeight'
            : time < 0.89
              ? 'kick.phase.swingSecondSki'
              : 'kick.phase.resumeTraversing'
    leg = function leg(side) {
      const first = side === -from
      const a = first ? 0.14 : 0.62,
        b = first ? 0.42 : 0.9
      const pad = (b - a) * 0.22
      const lift = liftWindow(stage, a, b, pad)
      const pivot = stage(a + pad * (first ? 0.6 : 0.85), b - pad * 0.5)
      const skiYaw = start + sweep * pivot
      const x = stanceX(side, start) + side * 0.13 * lift
      const clearZ = first ? -0.22 * (0.45 + 0.65 * grade) * lift : 0.1 * (1 - pivot) * lift
      const z = stanceZ(side, start) * (1 - 2 * pivot) - step * pivot + clearZ + shift
      const height = lift * ((first ? 0.4 : 0.42) + 0.16 * grade)
      const kick = lift * (0.05 + 0.07 * (1 - stage(a + pad, a + (b - a) * 0.45)))
      return { skiYaw, x, z, height, kick, lift }
    }
    needsLevel = false
    steps = 2
  } else if (kind === 'wide3') {
    // 3 steps total (< 4 steps) for standard diagonals (64°-112°):
    // Step 1: Outer ski steps into a wide, level perpendicular stance
    // Step 2: Uphill ski swings directly from start to mirrored target (end)
    // Step 3: Outer ski swings directly from level to mirrored target (end)
    const wx = (climb ? from : -from) * Math.min(0.32, 0.65 * cStart)
    const szL = stanceZ(-from, start)
    const sOverlap = Math.max(0, (climb ? 0.82 : 0.98) - Math.abs(wx) / Math.max(0.35, sStart))
    const zNeededStart = szL + sOverlap * cStart + 0.14
    const wz = Math.min(0.28, Math.max(0.19, zNeededStart))
    const ezL = stanceZ(-from, end)
    const needStep = ezL + (climb ? 0.82 : 0.98) * cStart - (wz - 0.165)
    const step = Math.min(0.33, Math.max(0.18, needStep))

    transfer = stage(0.55, 0.69)
    shift = step * (0.12 * transfer + 0.88 * stage(0.71, 0.92))
    blend = stage(0, 0.03) * (1 - stage(0.965, 1))
    const preP = stage(0.04, 0.23)
    const midYaw = lerp(start, level, 0.5)
    const mainP = 0.35 * stage(0.27, 0.52) + 0.3 * transfer + 0.35 * stage(0.72, 0.94)
    yaw = lerp(start, midYaw, preP) + (end - midYaw) * mainP
    lean = 0.35 * preP + 0.65 * stage(0.23, 0.31) - 2 * transfer + stage(0.84, 0.96)
    phase =
      time < 0.24
        ? 'kick.phase.widenLevel'
        : time < 0.54
          ? 'kick.phase.turnUphillSki'
          : time < 0.7
            ? 'kick.phase.transferWeight'
            : time < 0.95
              ? 'kick.phase.swingSecondSki'
              : 'kick.phase.resumeTraversing'

    leg = function leg(side) {
      const first = side === -from
      const { sx, sz, ex, ez } = stanceEndpoints(side, start, end)
      if (!first) {
        const p1A = 0.04,
          p1B = 0.23,
          p1Pad = 0.042
        const l1 = liftWindow(stage, p1A, p1B, p1Pad)
        const t1 = stage(p1A + 0.02, p1B - 0.02)
        const p3A = 0.7,
          p3B = 0.95,
          p3Pad = 0.05
        const l3 = liftWindow(stage, p3A, p3B, p3Pad)
        const t3 = stage(p3A + 0.04, p3B - 0.025)
        let skiYaw = start,
          x = sx,
          zW = sz,
          lift = 0,
          height = 0,
          kick = 0
        if (time >= p1A && time < p3A) {
          skiYaw = lerp(start, level, t1)
          x = lerp(sx, wx, t1) + side * 0.06 * l1
          zW = lerp(sz, wz, t1) + 0.04 * l1
          lift = l1
          height = (0.24 + 0.1 * grade) * l1
          kick = 0.05 * l1
        } else if (time >= p3A) {
          skiYaw = lerp(level, end, t3)
          x = lerp(wx, ex, t3) + side * 0.14 * l3
          zW = lerp(wz, ez - step, t3) + 0.1 * (1 - t3) * l3
          lift = l3
          height = (0.42 + 0.16 * grade) * l3
          kick = l3 * (0.05 + 0.07 * (1 - stage(p3A + p3Pad, p3A + 0.11)))
        }
        return { skiYaw, x, z: zW + shift, height, kick, lift }
      }
      const p2A = 0.25,
        p2B = 0.54,
        p2Pad = 0.055
      const l2 = liftWindow(stage, p2A, p2B, p2Pad)
      const t2 = stage(p2A + 0.035, p2B - 0.03)
      const skiYaw = lerp(start, end, t2)
      const x = lerp(sx, ex, t2) + side * 0.14 * l2
      const zW = lerp(sz, ez - step, t2) - 0.24 * (0.45 + 0.65 * grade) * l2
      const height = (0.42 + 0.16 * grade) * l2
      const kick = l2 * (0.05 + 0.07 * (1 - stage(p2A + p2Pad, p2A + 0.12)))
      return { skiYaw, x, z: zW + shift, height, kick, lift: l2 }
    }
    needsLevel = true
    steps = 3
  } else if (kind === 'wide4') {
    // 4 steps total for steep diagonals (40°-63° & 113°-128°):
    // Step 1: Outer ski steps wide toward perpendicular
    // Step 2: Uphill ski swings across to a mirrored wide stance
    // Step 3: Outer ski swings directly to target exit (end)
    // Step 4: Uphill ski closes cleanly onto target exit (end)
    const preOff = (10 * Math.PI) / 180
    const midOff = ((climb ? 26 : 20) * Math.PI) / 180
    const preYaw = climb ? level + from * preOff : level - from * preOff
    const midYaw = climb ? oppLevel - from * midOff : oppLevel + from * midOff
    const step = 0.24
    const wx = (climb ? from : -from) * 0.36
    const wz = 0.32
    const mx = (climb ? -from : from) * 0.35
    const mz = climb ? -0.22 : -0.25

    transfer = stage(0.49, 0.6)
    shift = step * (0.12 * transfer + 0.88 * stage(0.62, 0.81))
    blend = stage(0, 0.03) * (1 - stage(0.97, 1))
    const preP = stage(0.04, 0.21)
    const mainP = 0.38 * stage(0.24, 0.47) + 0.24 * transfer + 0.38 * stage(0.62, 0.81)
    const postP = stage(0.83, 0.96)
    const midY = lerp(start, preYaw, 0.5)
    yaw = lerp(start, midY, preP) + (midYaw - midY) * mainP + (end - midYaw) * postP
    lean = 0.35 * preP + 0.65 * stage(0.21, 0.28) - 2 * transfer + stage(0.76, 0.95)
    phase =
      time < 0.22
        ? 'kick.phase.widenLevel'
        : time < 0.49
          ? 'kick.phase.turnUphillSki'
          : time < 0.61
            ? 'kick.phase.transferWeight'
            : time < 0.83
              ? 'kick.phase.swingSecondSki'
              : 'kick.phase.alignExit'

    leg = function leg(side) {
      const first = side === -from
      const { sx, sz, ex, ez } = stanceEndpoints(side, start, end)
      if (!first) {
        const p1A = 0.04,
          p1B = 0.21,
          p1Pad = 0.038
        const l1 = liftWindow(stage, p1A, p1B, p1Pad)
        const t1 = stage(p1A + 0.018, p1B - 0.018)
        const p3A = 0.61,
          p3B = 0.82,
          p3Pad = 0.045
        const l3 = liftWindow(stage, p3A, p3B, p3Pad)
        const t3 = stage(p3A + 0.035, p3B - 0.022)
        let skiYaw = start,
          x = sx,
          zW = sz,
          lift = 0,
          height = 0,
          kick = 0
        if (time >= p1A && time < p3A) {
          skiYaw = lerp(start, preYaw, t1)
          x = lerp(sx, wx, t1) + side * 0.06 * l1
          zW = lerp(sz, wz, t1) + 0.04 * l1
          lift = l1
          height = (0.26 + 0.1 * grade) * l1
          kick = 0.05 * l1
        } else if (time >= p3A) {
          skiYaw = lerp(preYaw, end, t3)
          x = lerp(wx, ex, t3) + side * 0.14 * l3
          zW = lerp(wz, ez - step, t3) + 0.1 * (1 - t3) * l3
          lift = l3
          height = (0.42 + 0.16 * grade) * l3
          kick = l3 * (0.05 + 0.07 * (1 - stage(p3A + p3Pad, p3A + 0.1)))
        }
        return { skiYaw, x, z: zW + shift, height, kick, lift }
      }
      const p2A = 0.23,
        p2B = 0.48,
        p2Pad = 0.05
      const l2 = liftWindow(stage, p2A, p2B, p2Pad)
      const t2 = stage(p2A + 0.032, p2B - 0.025)
      const p4A = 0.83,
        p4B = 0.96,
        p4Pad = 0.03
      const l4 = liftWindow(stage, p4A, p4B, p4Pad)
      const t4 = stage(p4A + 0.015, p4B - 0.015)
      let skiYaw = start,
        x = sx,
        zW = sz,
        lift = 0,
        height = 0,
        kick = 0
      if (time >= p2A && time < p4A) {
        skiYaw = lerp(start, midYaw, t2)
        x = lerp(sx, mx, t2) + side * 0.14 * l2
        zW = lerp(sz, mz, t2) - 0.24 * (0.45 + 0.65 * grade) * l2
        lift = l2
        height = (0.42 + 0.16 * grade) * l2
        kick = l2 * (0.05 + 0.07 * (1 - stage(p2A + p2Pad, p2A + 0.11)))
      } else if (time >= p4A) {
        skiYaw = lerp(midYaw, end, t4)
        x = lerp(mx, ex, t4) + side * 0.06 * l4
        zW = lerp(mz, ez - step, t4)
        lift = l4
        height = (0.26 + 0.1 * grade) * l4
        kick = 0.05 * l4
      }
      return { skiYaw, x, z: zW + shift, height, kick, lift }
    }
    needsLevel = true
    steps = 4
  } else {
    // 'fan4': 4 steps total for near-fall-line diagonals (<40° & >128°) using
    // a wide staggered stance so ski tips and tails never clip.
    const leadSide = climb ? -from : from
    const aLead = start + sweep * 0.28
    const aFoll = start + sweep * 0.72
    const step = 0.18
    const wide = 0.38
    const sLead = climb ? -0.18 : 0.18
    const sFoll = -sLead

    transfer = stage(0.44, 0.56)
    shift = step * (0.2 * stage(0.22, 0.45) + 0.8 * stage(0.56, 0.88))
    blend = stage(0, 0.03) * (1 - stage(0.97, 1))
    yaw = lerp(
      start,
      end,
      0.25 * stage(0.05, 0.24) +
        0.25 * stage(0.26, 0.46) +
        0.25 * stage(0.52, 0.72) +
        0.25 * stage(0.74, 0.94),
    )
    lean = 0.5 * stage(0.04, 0.22) - transfer + 0.5 * stage(0.75, 0.95)
    phase =
      time < 0.26
        ? 'kick.phase.widenStart'
        : time < 0.48
          ? 'kick.phase.stepFallLine'
          : time < 0.56
            ? 'kick.phase.transferWeight'
            : time < 0.74
              ? 'kick.phase.turnIntoExit'
              : 'kick.phase.alignExit'

    leg = function leg(side) {
      const isLead = side === leadSide
      const { sx, sz, ex, ez } = stanceEndpoints(side, start, end)
      const midAngle = isLead ? aLead : aFoll
      const stag = isLead ? sLead : sFoll
      const mx = stanceX(side, midAngle, wide) - Math.sin(midAngle) * stag
      const mz =
        stanceZ(side, midAngle, wide) - step * (isLead ? 0.4 : 0.6) - Math.cos(midAngle) * stag

      const t1A = isLead ? 0.04 : 0.26,
        t1B = isLead ? 0.24 : 0.46
      const t2A = isLead ? 0.52 : 0.74,
        t2B = isLead ? 0.72 : 0.94
      const p1 = (t1B - t1A) * 0.22,
        p2 = (t2B - t2A) * 0.22
      const l1 = liftWindow(stage, t1A, t1B, p1)
      const u1 = stage(t1A + p1 * 0.5, t1B - p1 * 0.5)
      const l2 = liftWindow(stage, t2A, t2B, p2)
      const u2 = stage(t2A + p2 * 0.5, t2B - p2 * 0.5)

      let skiYaw = start,
        x = sx,
        zW = sz,
        lift = 0,
        height = 0,
        kick = 0
      if (time >= t1A && time < t2A) {
        skiYaw = lerp(start, midAngle, u1)
        x = lerp(sx, mx, u1) + side * 0.1 * l1
        zW = lerp(sz, mz, u1)
        lift = l1
        height = (0.32 + 0.14 * grade) * l1
        kick = 0.04 * l1
      } else if (time >= t2A) {
        skiYaw = lerp(midAngle, end, u2)
        x = lerp(mx, ex, u2) + side * 0.1 * l2
        zW = lerp(mz, ez - step, u2)
        lift = l2
        height = (0.32 + 0.14 * grade) * l2
        kick = 0.04 * l2
      }
      return { skiYaw, x, z: zW + shift, height, kick, lift }
    }
    needsLevel = true
    steps = 4
  }

  return {
    leg,
    grade,
    yaw,
    from,
    shift,
    blend,
    transfer,
    lean,
    phase,
    duration,
    needsLevel,
    steps,
    time,
    done: time >= 1,
    progress: Math.min(1, time),
  }
}

function skiEndpoints3D(leg, grade) {
  const origin = new Vector3(leg.x, -grade * leg.z + leg.height, leg.z)
  const pitch = Math.atan(grade * Math.cos(leg.skiYaw))
  const bank = -grade * Math.sin(leg.skiYaw)
  const q = new Quaternion()
    .setFromAxisAngle(upAxis, leg.skiYaw)
    .multiply(new Quaternion().setFromAxisAngle(rightAxis, pitch))
    .multiply(new Quaternion().setFromAxisAngle(fwdAxis, -0.72 * Math.atan(bank)))
    .multiply(new Quaternion().setFromAxisAngle(rightAxis, leg.kick))
  const tip = new Vector3(0, 0.02, SKI_TIP).applyQuaternion(q).add(origin)
  const tail = new Vector3(0, 0.02, SKI_TAIL).applyQuaternion(q).add(origin)
  return [tip, tail]
}

// Debug detector: checks full 3D ski centerline separation (accounting for
// physical ski width) as well as 2D horizontal crossing on the snow plane.
export function detectSkiCrossing(pose, { minClearance = SKI_WIDTH } = {}) {
  const l = pose.leg(-1),
    r = pose.leg(1)
  const [p0, p1] = skiEndpoints3D(l, pose.grade)
  const [q0, q1] = skiEndpoints3D(r, pose.grade)
  const { dist3D, sc, tc, ptL, ptR } = segDist3D(p0, p1, q0, q1)
  const dist2D = segDist2D(p0.x, p0.z, p1.x, p1.z, q0.x, q0.z, q1.x, q1.z)
  const sLeft = lerp(SKI_TIP, SKI_TAIL, sc),
    sRight = lerp(SKI_TIP, SKI_TAIL, tc)
  const heightGap = Math.abs(l.height - r.height)
  const verticalGap = Math.abs(ptL.y - ptR.y)
  const bothOnSnow = l.lift === 0 && r.lift === 0
  const crossed = dist3D < minClearance || (bothOnSnow && dist2D < minClearance)
  const partLeft = skiPart(sLeft),
    partRight = skiPart(sRight)
  return {
    crossed,
    dist3D,
    dist2D,
    clearance: dist3D - minClearance,
    heightGap,
    verticalGap,
    bothOnSnow,
    crossing2D: dist2D < 1e-6,
    crossedOnSnow: bothOnSnow && dist2D < minClearance,
    sLeft,
    sRight,
    partLeft,
    partRight,
    phase: pose.phase,
    time: pose.time,
    // Translation key ('kick.crossing' | 'kick.clear'), resolved with tr() at
    // the UI edge: {left}/{right} interpolate partLeft/partRight (skiPart()
    // kinds mapped through the kick.part.* keys) and {cm} interpolates dist3D.
    summary: crossed ? 'kick.crossing' : 'kick.clear',
  }
}

export function skiClearance(pose) {
  return detectSkiCrossing(pose)
}
