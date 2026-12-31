// @ts-check
import { descend, newRun } from './descent.js'
import { GRADE_PENALTY, limit, motion, SPRINT_MULTIPLIER, stepTurn, STRIDE_SPEED } from './slope.js'

const DEG = Math.PI / 180

function dampPace(pace, target, rate, dt) {
  const weight = 1 - Math.exp(-rate * dt)
  return (1 - weight) * pace + weight * target
}

export function createSpeedState(degrees = 20, mode = 'downhill', style = 'straight') {
  return {
    degrees,
    mode,
    style,
    x: 0,
    horizZ: 0,
    y: 0,
    slopePos: 0,
    surfaceDist: 0,
    aerialDist: 0,
    speedMs: 0,
    speedKmh: 0,
    verticalSpeedMs: 0,
    verticalSpeedMh: 0,
    elapsed: 0,
    phase: 0,
    heading: 0,
    pace: 0,
    pivot: null,
    run: newRun(),
  }
}

export function resetSpeedState(state) {
  state.x = state.horizZ = state.y = state.slopePos = 0
  state.surfaceDist = state.aerialDist = 0
  state.speedMs = state.speedKmh = state.verticalSpeedMs = state.verticalSpeedMh = state.elapsed = 0
  state.phase = state.heading = state.pace = 0
  state.pivot = null
  state.run = newRun()
  return state
}

/**
 * @param {ReturnType<typeof createSpeedState>} state
 * @param {number} dt Simulation time in seconds.
 * @param {{ forward: boolean, steer: number, brake: boolean } | null} [input]
 * @param {boolean} [sprint]
 */
export function stepSpeedState(state, dt, input = null, sprint = false) {
  const pitch = state.degrees * DEG
  const cosP = Math.cos(pitch),
    sinP = Math.sin(pitch)
  const hasManual = !!(input && (input.forward || input.steer || input.brake))

  if (state.mode === 'downhill') {
    const manual = state.style === 'manual' || hasManual
    /** @type {typeof input} */
    let effectiveInput = null
    let turnStyle = 'auto'
    if (manual) {
      effectiveInput = input || { forward: false, steer: 0, brake: false }
    } else if (state.style === 'straight') {
      effectiveInput = { forward: true, steer: 0, brake: false }
    } else {
      turnStyle = state.style
    }
    const frame = descend(state.run, state.degrees, turnStyle, dt, effectiveInput, null)
    // Carve freely across the sandbox runway rather than clamping via practice-lane lag.
    frame.lag = state.run.lag = 0
    const dx = frame.dx
    const dz = frame.dz
    const dy = -dz * sinP
    state.x += dx
    state.horizZ += dz * cosP
    state.y += dy
    state.slopePos += dz
    state.surfaceDist += Math.hypot(dx, dz)
    state.aerialDist = Math.hypot(state.x, state.horizZ)
    state.speedMs = frame.speed
    state.speedKmh = frame.speed * 3.6
    state.verticalSpeedMs = dt > 0 ? dy / dt : 0
    state.verticalSpeedMh = state.verticalSpeedMs * 3600
    state.elapsed += dt
    return {
      mode: 'downhill',
      frame,
      dx,
      pose: { ...motion(state.degrees, 0), run: frame },
    }
  }

  // Ascent mode: uses the exact production stride/stepTurn model.
  const manual = state.style === 'manual' || hasManual
  if (manual && dt > 0) {
    const cmd = stepTurn(
      state.pivot,
      input || { forward: false, steer: 0, brake: false },
      state.degrees,
      state.heading,
      dt,
      0,
      false,
    )
    state.pivot = cmd.step
    state.heading = cmd.heading
    const walking = cmd.action === 'walk'
    const backing = cmd.action === 'back'
    state.pace = walking || backing ? dampPace(state.pace, backing ? -1 : 1, 11, dt) : 0
  } else if (dt > 0) {
    state.pivot = null
    // Stay below the 30° straight-uphill slip limit by climbing diagonally on steep slopes.
    const targetHeading = state.degrees >= limit ? 75 / 90 : 0
    state.heading = targetHeading
    state.pace = dampPace(state.pace, 1, 7, dt)
  }
  const strideState = motion(state.degrees, state.heading)
  const mult = sprint && state.pace > 0 && !state.pivot ? SPRINT_MULTIPLIER : 1
  const advance = (dt * state.pace * mult * STRIDE_SPEED) / (1 + GRADE_PENALTY * strideState.grade)
  state.phase += advance
  const horizStep = (advance * 2 * strideState.reach) / Math.PI
  const hdx = Math.sin((state.heading * Math.PI) / 2) * horizStep
  const hdz = -Math.cos((state.heading * Math.PI) / 2) * horizStep
  const dy = -hdz * Math.tan(pitch)
  const dSurf = Math.hypot(hdx, hdz, dy)
  state.x += hdx
  state.horizZ += hdz
  state.y += dy
  state.slopePos += cosP > 1e-6 ? hdz / cosP : 0
  state.surfaceDist += dSurf
  state.aerialDist = Math.hypot(state.x, state.horizZ)
  state.speedMs = dt > 0 ? dSurf / dt : 0
  state.speedKmh = state.speedMs * 3.6
  state.verticalSpeedMs = dt > 0 ? dy / dt : 0
  state.verticalSpeedMh = state.verticalSpeedMs * 3600
  state.elapsed += dt
  return {
    mode: 'ascent',
    frame: null,
    dx: 0,
    pose: { ...strideState, pace: Math.abs(state.pace), pivot: state.pivot },
    phase: state.phase,
  }
}
