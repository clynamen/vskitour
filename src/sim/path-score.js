// @ts-check
// Draw Path scoring: avalanche exposure sampling, surface-line measurement,
// travel-time estimates and the round-trip score. Headless and DOM-free.
import { evaluatePoint, releaseChance, windDirections } from './likelihood.js'
import { limit } from './slope.js'

/** @typedef {import('./session.js').TerrainSlope} TerrainSlope */
/** @typedef {ReturnType<typeof import('./risk-map.js').buildRiskMap>} RiskMap */
/** @typedef {ReturnType<typeof import('./likelihood.js').evaluatePoint>} PointAssessment */
/** @typedef {keyof typeof windDirections} WindName */
/** @typedef {keyof typeof import('./likelihood.js').scenarios} SnowScenario */

/**
 * A waypoint on the map plane (world XZ, metres).
 * @typedef {object} PathPoint
 * @property {number} x east
 * @property {number} z south
 */

/**
 * A waypoint projected onto the terrain surface.
 * @typedef {PathPoint & {y: number}} SurfacePoint
 */

/**
 * A surface-line vertex: a SurfacePoint plus its 3D distance along the line.
 * @typedef {SurfacePoint & {distance: number}} LinePoint
 */

/**
 * The terrain members the scoring reads. `sample` is always present; `slope`
 * and `spacing` stay optional because segmentTravel and surfaceLine guard
 * them. Structurally compatible with the shared TourTerrain sample/slope
 * members (session.js); declared separately because TourTerrain declares no
 * `spacing` and its `summit` is an elevation, not a point.
 * @typedef {object} PathTerrain
 * @property {(x: number, z: number) => number} sample surface height (m)
 * @property {(x: number, z: number) => TerrainSlope} [slope] surface gradient
 * @property {number} [spacing] mesh cell size (m); surface lines split at cell edges
 */

/**
 * One leg's avalanche forecast.
 * @typedef {object} PathForecast
 * @property {RiskMap} riskMap precomputed terrain susceptibility map
 * @property {SnowScenario} snow snowpack scenario (a scenarios key)
 * @property {WindName} wind named wind direction (a windDirections key)
 */

/**
 * The exposure fields scoreTrip reads at each interval midpoint. `exposure`
 * returns the full likelihood.js PointAssessment, a structural superset.
 * @typedef {object} ScorePoint
 * @property {number} probability local release probability
 * @property {number} baseProbability slope-only baseline probability
 * @property {number} totalProbability local and remote combined probability
 * @property {Record<string, number>} contributions per-factor attribution
 * @property {{probability: number}} remote remote-trigger result
 */

/**
 * Point exposure sampler used by scoreTrip.
 * @typedef {(tour: PathTerrain, forecast: PathForecast, x: number, z: number) => ScorePoint} AssessFn
 */

/**
 * Travel estimate for one surface interval.
 * @typedef {object} TravelEstimate
 * @property {number} time seconds to cross the interval
 * @property {number} pitch climb pitch along the interval (degrees)
 * @property {number} angle terrain slope angle at the midpoint (degrees)
 * @property {boolean} steep exceeds the leg's steepness limits
 */

/**
 * Leg totals from analyzeLeg.
 * @typedef {object} LegAnalysis
 * @property {number} distance 3D length (m)
 * @property {number} time travel time (s)
 * @property {number} steepDistance length over the steepness limits (m)
 * @property {number} maxPitch steepest climb pitch (degrees)
 * @property {number} maxSlope steepest terrain slope (degrees)
 */

/**
 * One scored surface interval.
 * @typedef {object} ScoreSample
 * @property {LinePoint} a interval start
 * @property {LinePoint} b interval end
 * @property {number} leg leg index (0 ascent, 1 descent)
 * @property {ScorePoint} point exposure at the interval midpoint
 * @property {number} distance trip distance at the interval start (m)
 * @property {number} hazard integrated hazard at the interval start
 * @property {number} rate hazard per metre across the interval
 * @property {number} length interval length (m)
 * @property {number} time travel time (s)
 * @property {number} pitch climb pitch (degrees)
 * @property {number} angle terrain slope angle (degrees)
 * @property {boolean} steep steepness-limit violation
 */

/**
 * Per-leg score breakdown.
 * @typedef {object} LegScore
 * @property {Record<string, number>} factors length-weighted attribution per factor
 * @property {number} risk leg release probability
 * @property {number} distance leg length (m)
 * @property {number} time leg travel time (s)
 * @property {number} steepDistance length over the steepness limits (m)
 * @property {number} maxPitch steepest climb pitch (degrees)
 * @property {number} maxSlope steepest terrain slope (degrees)
 */

/**
 * Full round-trip score from scoreTrip.
 * @typedef {object} ScoreResult
 * @property {ScoreSample[]} samples scored intervals across all legs
 * @property {LegScore[]} breakdown per-leg breakdown
 * @property {number} cumulative trip release probability
 * @property {number} worst worst continuous 10 m window probability
 * @property {number} from worst window start (m along the trip)
 * @property {number} to worst window end (m along the trip)
 * @property {number} score 50 × (cumulative + worst); lower wins
 * @property {number} ascentTime ascent leg travel time (s)
 * @property {number} steepAscent ascent length over the limits (m)
 * @property {number} time total travel time (s)
 */

/** @type {number} */
export const ascentPitchLimit = limit
export const ascentSlopeLimit = 42
export const descentSlopeLimit = 45

/**
 * Avalanche exposure at a map position under one leg's forecast. Reads
 * `tour.slope` unguarded: callers must supply a gradient function.
 * @param {PathTerrain & {slope: (x: number, z: number) => TerrainSlope}} tour
 * @param {PathForecast} forecast
 * @param {number} x
 * @param {number} z
 * @returns {PointAssessment}
 */
export function exposure(tour, { riskMap, snow, wind }, x, z) {
  const { angle, dx, dz } = tour.slope(x, z)
  return evaluatePoint(tour, angle, -dx, -dz, x, z, snow, {
    riskMap,
    wind: windDirections[wind],
    elevation: tour.sample(x, z),
  })
}

// Estimate traversal time (seconds) and steepness feasibility for one surface
// interval. Ascent time combines flat pace, vertical climb work, steep-pitch
// effort approaching the 30° skin-grip limit, and cross-slope side-hilling.
/**
 * @param {PathTerrain} tour
 * @param {SurfacePoint} a interval start
 * @param {SurfacePoint} b interval end
 * @param {number} [leg] 0 ascent, 1 descent
 * @returns {TravelEstimate}
 */
export function segmentTravel(tour, a, b, leg = 0) {
  const horiz = Math.hypot(b.x - a.x, b.z - a.z)
  if (horiz < 1e-9) return { time: 0, pitch: 0, angle: 0, steep: false }
  const dy = b.y - a.y
  const pitch = (Math.atan2(dy, horiz) * 180) / Math.PI
  // Every Draw Path terrain's slope() sets angle (path-mountain.js,
  // mountain.js); TerrainSlope keeps angle optional for other producers, so
  // the union is narrowed here to the shape segmentTravel actually reads.
  const slopeAt = /** @type {{dx: number, dz: number, angle: number}} */ (
    tour.slope
      ? tour.slope((a.x + b.x) / 2, (a.z + b.z) / 2)
      : { dx: 0, dz: 0, angle: Math.abs(pitch) }
  )
  const { dx, dz, angle } = slopeAt
  const bank = Math.abs(dx * (b.z - a.z) - dz * (b.x - a.x)) / horiz
  const bankDeg = (Math.atan(bank) * 180) / Math.PI
  const baseAscent = horiz / 1.15 + Math.max(0, dy) / 0.17 + Math.max(0, -dy) / 0.5
  const steepClimb = Math.max(0, pitch - 18) / 12
  const sideHill = Math.max(0, bankDeg - 20) / 20
  const ascentTime = baseAscent * (1 + 0.85 * steepClimb * steepClimb + 0.7 * sideHill * sideHill)
  if (leg === 0) {
    return {
      time: ascentTime,
      pitch,
      angle,
      steep: pitch > ascentPitchLimit || angle > ascentSlopeLimit,
    }
  }
  const steep = angle > descentSlopeLimit || pitch > ascentPitchLimit
  /** @type {number} */
  let time
  if (dy > 0) time = ascentTime
  else {
    const drop = -pitch
    const speed =
      drop < 8
        ? 1.8 + 0.25 * drop
        : drop < 32
          ? 3.8 + 0.1 * (drop - 8)
          : Math.max(2.2, 6.2 - 0.2 * (drop - 32))
    time = Math.hypot(horiz, dy) / speed
  }
  return { time, pitch, angle, steep }
}

/**
 * @param {number} seconds
 * @returns {string} HH:MM
 */
export function formatTime(seconds) {
  if (!(seconds > 0)) return '00:00'
  const mins = Math.max(1, Math.round(seconds / 60))
  const h = Math.floor(mins / 60),
    m = mins % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

/**
 * Shared per-interval accumulator for the five leg travel metrics — leg
 * distance, travel time, steep distance, max climb pitch and max terrain
 * slope — accumulated identically by analyzeLeg and scoreTrip.
 *
 * Edge-case semantics (intentional per-caller difference, do not unify): an
 * empty leg reports `maxPitch: 0` instead of the -90 initial value, but the
 * guard keys on each caller's own distance variable — analyzeLeg guards on
 * its leg `distance`, scoreTrip on the per-leg `legDistance`. In scoreTrip
 * the trip-level `distance` stays nonzero across legs, so guarding on it
 * would wrongly report -90 for an empty later leg. The accumulator therefore
 * exposes the raw values and each caller applies its own guard.
 */
function createLegAccumulator() {
  const totals = { legDistance: 0, time: 0, steepDistance: 0, maxPitch: -90, maxSlope: 0 }
  return {
    /**
     * Accumulate one surface interval.
     * @param {number} length interval length (m)
     * @param {TravelEstimate} travel interval travel estimate
     */
    add(length, travel) {
      totals.legDistance += length
      totals.time += travel.time
      if (travel.steep) totals.steepDistance += length
      if (travel.pitch > totals.maxPitch) totals.maxPitch = travel.pitch
      if (travel.angle > totals.maxSlope) totals.maxSlope = travel.angle
    },
    get legDistance() {
      return totals.legDistance
    },
    get time() {
      return totals.time
    },
    get steepDistance() {
      return totals.steepDistance
    },
    get maxPitch() {
      return totals.maxPitch
    },
    get maxSlope() {
      return totals.maxSlope
    },
  }
}

/**
 * Measure one leg's waypoint list on the terrain surface.
 * @param {PathTerrain} tour
 * @param {PathPoint[]} points waypoints in order
 * @param {number} [leg] 0 ascent, 1 descent
 * @returns {LegAnalysis}
 */
export function analyzeLeg(tour, points, leg = 0) {
  const line = surfaceLine(tour, points)
  const acc = createLegAccumulator()
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1],
      b = line[i],
      length = b.distance - a.distance
    acc.add(length, segmentTravel(tour, a, b, leg))
  }
  const distance = acc.legDistance
  // Empty leg: maxPitch falls back to 0, guarded on this leg's own distance.
  return {
    distance,
    time: acc.time,
    steepDistance: acc.steepDistance,
    maxPitch: distance ? acc.maxPitch : 0,
    maxSlope: acc.maxSlope,
  }
}

/**
 * Linear interpolation between two map points.
 * @param {PathPoint} a
 * @param {PathPoint} b
 * @param {number} t fraction in [0, 1]
 * @returns {PathPoint}
 */
export function interpolate(a, b, t) {
  return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t }
}

// Split at triangle edges so distance is measured on the mesh, even at crests.
/**
 * Remove redundant collinear points and split a waypoint list at mesh cell
 * edges so distance is measured on the mesh, even at crests.
 * @param {PathTerrain} tour
 * @param {PathPoint[]} points waypoints in order
 * @returns {LinePoint[]} surface vertices with 3D distances along the line
 */
export function surfaceLine(tour, points) {
  const line = [points[0]]
  for (const b of points.slice(1)) {
    // line never empties (it starts at points[0] and pop() only runs when
    // length > 1), so the last element always exists.
    const a = line[line.length - 1]
    if (a.x === b.x && a.z === b.z) continue
    if (line.length > 1) {
      // Guarded by line.length > 1 above.
      const p = line[line.length - 2]
      const dx = a.x - p.x,
        dz = a.z - p.z
      if (
        Math.abs(dx * (b.z - a.z) - dz * (b.x - a.x)) < 1e-8 &&
        dx * (b.x - a.x) + dz * (b.z - a.z) > 0
      )
        line.pop()
    }
    line.push(b)
  }
  /** @type {LinePoint[]} */
  const result = []
  /**
   * @param {PathPoint} p
   */
  function add(p) {
    const last = result.at(-1)
    const y = tour.sample(p.x, p.z)
    const distance = last ? last.distance + Math.hypot(p.x - last.x, y - last.y, p.z - last.z) : 0
    if (!last || distance - last.distance > 1e-9) result.push({ ...p, y, distance })
  }
  add(line[0])
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1],
      b = line[i],
      step = tour.spacing ?? 1
    /** @type {number[]} */
    const cuts = []
    for (const [u, v] of [
      [a.x, b.x],
      [a.z, b.z],
      [a.x + a.z, b.x + b.z],
    ]) {
      for (let k = Math.floor(Math.min(u, v) / step) + 1; k * step < Math.max(u, v); k++)
        cuts.push((k * step - u) / (v - u))
    }
    for (const t of cuts.sort((x, y) => x - y)) add(interpolate(a, b, t))
    add(b)
  }
  return result
}

/**
 * Score a round trip: integrate avalanche hazard along both legs, find the
 * worst continuous 10 m window, and combine into 50 × (cumulative + worst).
 * @param {PathTerrain} tour
 * @param {PathPoint[][]} legs waypoint list per leg
 * @param {PathForecast[]} forecasts forecast per leg
 * @param {AssessFn} [assess] exposure sampler (defaults to exposure)
 * @returns {ScoreResult}
 */
export function scoreTrip(tour, legs, forecasts, assess = exposure) {
  /** @type {ScoreSample[]} */
  const samples = []
  let distance = 0,
    hazard = 0
  const breakdown = legs.map((points, leg) => {
    const line = surfaceLine(tour, points)
    /** @type {Record<string, number>} */
    const factors = {}
    const start = hazard
    const acc = createLegAccumulator()
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1],
        b = line[i],
        length = b.distance - a.distance
      const point = assess(tour, forecasts[leg], (a.x + b.x) / 2, (a.z + b.z) / 2)
      const rate = -Math.log1p(-releaseChance(point.totalProbability, 1))
      const travel = segmentTravel(tour, a, b, leg)
      samples.push({ a, b, leg, point, distance, hazard, rate, length, ...travel })
      for (const [key, value] of Object.entries({
        ...point.contributions,
        slope: point.baseProbability,
        remote: (1 - point.probability) * point.remote.probability,
      })) {
        factors[key] = (factors[key] ?? 0) + value * length
      }
      distance += length
      hazard += rate * length
      acc.add(length, travel)
    }
    const legDistance = acc.legDistance
    return {
      factors,
      risk: -Math.expm1(start - hazard),
      distance: legDistance,
      time: acc.time,
      steepDistance: acc.steepDistance,
      // Empty leg: maxPitch falls back to 0, guarded on the PER-LEG distance
      // (not the trip-level `distance`, which stays nonzero across legs).
      maxPitch: legDistance ? acc.maxPitch : 0,
      maxSlope: acc.maxSlope,
    }
  })
  // Integrated hazard is piecewise linear. A sliding window peaks when
  // either edge hits an interval boundary, including the leg change.
  /**
   * @param {number} d trip distance (m)
   * @returns {number} integrated hazard at d
   */
  function integral(d) {
    let low = 0,
      high = samples.length
    while (low + 1 < high) {
      const mid = (low + high) >> 1
      if (samples[mid].distance <= d) low = mid
      else high = mid
    }
    const s = samples[low]
    return s ? s.hazard + (d - s.distance) * s.rate : 0
  }
  let peak = 0,
    from = 0
  for (const s of samples) {
    for (const d of [s.distance, s.distance + s.length - 10]) {
      if (d < 0 || d + 10 > distance) continue
      const value = integral(d + 10) - integral(d)
      if (value > peak) {
        peak = value
        from = d
      }
    }
  }
  const cumulative = -Math.expm1(-hazard),
    worst = distance <= 10 ? cumulative : -Math.expm1(-peak)
  return {
    samples,
    breakdown,
    cumulative,
    worst,
    from,
    to: Math.min(distance, from + 10),
    score: 50 * (cumulative + worst),
    ascentTime: breakdown[0]?.time ?? 0,
    steepAscent: breakdown[0]?.steepDistance ?? 0,
    time: breakdown.reduce((sum, b) => sum + b.time, 0),
  }
}
