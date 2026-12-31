// @ts-check
import { MathUtils } from 'three'
import { t as tr } from '../i18n/core.js'
import {
  ELEV_CLAMP,
  GATE_INNER,
  GATE_OUTER,
  NORM_FLOOR,
  RESIDUAL,
  WIND_CLAMP,
  WIND_LEE,
  WIND_SHELTER,
} from './likelihood-constants.js'
import { normalizeWind } from './risk-wind.js'

export { buildRiskMap, riskMapRows } from './risk-map.js'
export { defaultWind, windDirections } from './risk-wind.js'
export {
  likelihoodRamp,
  impactRamp,
  rawRamps,
  riskLayers,
  impactTicks,
  likelihoodShader,
} from './risk-overlay.js'

const { clamp, smoothstep } = MathUtils

// Educational avalanche-problem scenarios. Still fictional game parameters,
// not calibrated forecasts, but driven by readable terrain susceptibility.
export const scenarios = {
  settled: { base: -5.2, wind: 0.55, aspect: 0.75, shape: 0.75, elev: 0.35, anchor: 2.2 },
  drifted: { base: -3.4, wind: 1.75, aspect: 0.65, shape: 0.9, elev: 0.45, anchor: 2.4 },
  storm: { base: -2.0, wind: 1.15, aspect: 0.35, shape: 0.7, elev: 0.55, anchor: 2.3 },
  spring: { base: -3.1, wind: 0.45, aspect: -1.55, shape: 0.75, elev: -0.35, anchor: 2.0 },
}

export const defaultFactors = { wind: true, aspect: true, shape: true, forest: true, elev: true }

/** @typedef {'wind'|'aspect'|'shape'|'forest'|'elev'} FactorKey canonical likelihood factor key */

// Canonical factor-key list for the loops in evaluateLikelihood. The full /
// active / contributions object literals below bind each key to its own
// expression, so they intentionally stay as literals with the same key set.
/** @type {FactorKey[]} */
const FACTOR_KEYS = ['wind', 'aspect', 'shape', 'forest', 'elev']

const remoteProps = {
  settled: { scale: 0.24, range: 45 },
  drifted: { scale: 0.48, range: 78 },
  storm: { scale: 0.58, range: 95 },
  spring: { scale: 0.12, range: 28 },
}

export function loadLogOdds(forceKg = 80) {
  return 1.45 * Math.log(Math.max(10, forceKg) / 80)
}

function sigmoid(x) {
  return 1 / (1 + Math.exp(-x))
}

// Evaluate probability, counterfactual per-factor deltas, and exact additive
// attributions (Integrated Gradients in log-odds space) at a point.
// Structural constants are single-sourced from likelihood-constants.js; the
// GLSL overlay shader (likelihoodShader in risk-overlay.js) templates the
// same values, so the two evaluators cannot drift on constants.
export function evaluateLikelihood(angle, nx, nz, x, z, scenario = 'drifted', options = {}) {
  const s = scenarios[scenario] || scenarios.drifted
  const wind = normalizeWind(options.wind)
  const factors = options.factors ? { ...defaultFactors, ...options.factors } : defaultFactors
  const riskMap = options.riskMap || null
  const mapped = riskMap
    ? riskMap.sample(x, z)
    : { shelter: 0, shape: 0, anchor: 0, runout: 0, inside: false }
  const hasMap = mapped.inside

  const normLen = Math.max(NORM_FLOOR, Math.hypot(nx, nz))
  const lee = (wind[0] * nx + wind[1] * nz) / normLen
  const north = -nz / normLen
  const windVal = hasMap
    ? clamp(WIND_LEE * lee + WIND_SHELTER * mapped.shelter, -WIND_CLAMP, WIND_CLAMP)
    : lee
  const shapeVal = hasMap ? mapped.shape : 0
  const forestVal = hasMap ? mapped.anchor : 0
  const elevVal =
    hasMap && Number.isFinite(options.elevation) && riskMap.elevInvSpan > 0
      ? clamp((options.elevation - riskMap.elevMid) * riskMap.elevInvSpan, -ELEV_CLAMP, ELEV_CLAMP)
      : 0
  const residual =
    RESIDUAL.a1 * Math.sin(x * RESIDUAL.x1 + z * RESIDUAL.z1) +
    RESIDUAL.a2 * Math.cos(z * RESIDUAL.z2 - x * RESIDUAL.x2) +
    RESIDUAL.a3 * Math.sin(x * RESIDUAL.x3 - z * RESIDUAL.z3)

  const full = {
    wind: s.wind * windVal,
    aspect: s.aspect * north,
    shape: s.shape * shapeVal,
    forest: -s.anchor * forestVal,
    elev: s.elev * elevVal,
  }
  const active = {
    wind: factors.wind ? full.wind : 0,
    aspect: factors.aspect ? full.aspect : 0,
    shape: factors.shape ? full.shape : 0,
    forest: factors.forest ? full.forest : 0,
    elev: factors.elev ? full.elev : 0,
  }

  const gate =
    smoothstep(angle, GATE_INNER[0], GATE_INNER[1]) *
    (1 - smoothstep(angle, GATE_OUTER[0], GATE_OUTER[1]))
  const loadShift = options.force !== undefined ? loadLogOdds(options.force) : 0
  const eta =
    s.base +
    active.wind +
    active.aspect +
    active.shape +
    active.forest +
    active.elev +
    residual +
    loadShift
  const sig = sigmoid(eta)
  const sigBase = sigmoid(s.base + loadShift)
  const probability = gate * sig
  const baseProbability = gate * sigBase

  // Counterfactual delta for each factor: p(with factor) - p(without factor).
  const deltas = {}
  for (const key of FACTOR_KEYS) {
    const etaWithout = eta - active[key]
    const etaWith = etaWithout + full[key]
    deltas[key] = gate ? gate * (sigmoid(etaWith) - sigmoid(etaWithout)) : 0
  }

  // Exact additive attribution via Integrated Gradients along log-odds path:
  // baseProbability + sum(contributions) === probability.
  const diff = eta - (s.base + loadShift)
  const slopeScale =
    Math.abs(diff) > 1e-4 ? (probability - baseProbability) / diff : gate * sigBase * (1 - sigBase)
  const contributions = {
    wind: slopeScale * active.wind,
    aspect: slopeScale * active.aspect,
    shape: slopeScale * active.shape,
    forest: slopeScale * active.forest,
    elev: slopeScale * active.elev,
    residual: slopeScale * residual,
  }

  // Identify dominant positive driver for debriefs and tooltips.
  const driverLabels = {
    wind:
      windVal > 0.25
        ? tr('factor.wind.lee')
        : windVal < -0.25
          ? tr('factor.wind.scoured')
          : tr('factor.wind.cross'),
    aspect:
      north > 0.25
        ? tr('factor.aspect.shady')
        : north < -0.25
          ? tr('factor.aspect.sunny')
          : tr('factor.aspect.ew'),
    shape:
      shapeVal > 0.2
        ? tr('factor.shape.bowl')
        : shapeVal < -0.2
          ? tr('factor.shape.ridge')
          : tr('factor.shape.planar'),
    forest:
      forestVal > 0.93
        ? tr('factor.forest.piste')
        : forestVal > 0.35
          ? tr('factor.forest.dense')
          : tr('factor.forest.open'),
    elev:
      elevVal > 0.25
        ? tr('factor.elev.high')
        : elevVal < -0.25
          ? tr('factor.elev.low')
          : tr('factor.elev.mid'),
  }
  /** @type {FactorKey | null} */
  let topKey = null
  let topVal = 0
  for (const key of FACTOR_KEYS) {
    // Forest stays excluded from dominant-factor selection, exactly as the
    // original inline key list omitted it. Behavior preserved deliberately;
    // adding it here would change the dominant-factor label.
    if (key === 'forest') continue
    if (contributions[key] > topVal) {
      topVal = contributions[key]
      topKey = key
    }
  }
  const dominant = topKey && topVal > 0.005 ? driverLabels[topKey] : null

  return {
    probability,
    baseProbability,
    gate,
    eta,
    raw: {
      wind: windVal,
      aspect: north,
      shape: shapeVal,
      forest: forestVal,
      elev: elevVal,
      runout: mapped.runout,
    },
    deltas,
    contributions,
    driverLabels,
    dominant,
  }
}

export function likelihood(angle, nx, nz, x, z, scenario = 'drifted', options) {
  return evaluateLikelihood(angle, nx, nz, x, z, scenario, options).probability
}

/**
 * Remote-trigger trace result from evaluateRemoteTrigger. `target` is null
 * when the upslope trace never reached a steep start zone; `path` holds the
 * traced surface points either way.
 * @typedef {object} RemoteTrigger
 * @property {number} probability remote release probability
 * @property {number} continuity snowpack continuity along the trace (1 → 0)
 * @property {{x: number, z: number}[]} path traced surface points from the probe
 * @property {RemoteTarget | null} target steep start zone reached, if any
 */

/**
 * The steep start zone a remote trace reached. `slope` stays any because the
 * tour parameter is untyped; `assessment` is the full in-file evaluation.
 * @typedef {object} RemoteTarget
 * @property {number} x world x
 * @property {number} z world z
 * @property {number} angle slope angle at the target (degrees)
 * @property {any} slope terrain gradient at the target (the tour's slope result)
 * @property {number} elevation surface height at the target (m)
 * @property {number} dist horizontal distance from the probe (m)
 * @property {number} drop height gain from the probe (m)
 * @property {number} alpha upslope angle from the probe (degrees)
 * @property {ReturnType<typeof evaluateLikelihood>} assessment full assessment at the target
 */

// Trace upslope from (x0, z0) through connected, unanchored snowpack to evaluate
// remote slab triggering (whumpf crack propagation into a steep start zone above).
export function evaluateRemoteTrigger(tour, riskMap, x0, z0, scenario = 'drifted', options = {}) {
  /** @type {RemoteTrigger} */
  const empty = { probability: 0, target: null, continuity: 0, path: [] }
  if (!tour) return empty
  const rp = remoteProps[scenario] || remoteProps.drifted
  const real = !!tour.real
  const step = real ? 8 : 3.5
  const maxSteps = real ? 22 : 20
  const minDist = real ? 14 : 10
  const force = options.force ?? 80
  const forceFactor = Math.pow(Math.max(10, force) / 80, 0.85)
  const h0 = tour.sample(x0, z0)
  const startAnchor = riskMap ? riskMap.sample(x0, z0).anchor : 0
  let continuity = 1 - 0.72 * startAnchor
  if (continuity < 0.05) return empty

  let x = x0,
    z = z0,
    ux = 0,
    uz = 0
  const path = [{ x, z }]
  let best = empty
  const range = rp.range * clamp(forceFactor, 0.7, 1.6)
  for (let i = 1; i <= maxSteps; i++) {
    const s = tour.slope(x, z)
    const g = Math.hypot(s.dx, s.dz)
    if (g > 0.03) {
      ux = s.dx / g
      uz = s.dz / g
    } else if (i === 1) {
      // On a dead-flat bench, look around for the steepest rising flank.
      let bestRise = 0
      for (let a = 0; a < 8; a++) {
        const ang = (a * Math.PI) / 4,
          cx = Math.cos(ang),
          cz = Math.sin(ang)
        const rise = tour.sample(x + cx * step * 2, z + cz * step * 2) - h0
        if (rise > bestRise) {
          bestRise = rise
          ux = cx
          uz = cz
        }
      }
      if (bestRise <= 0.5) break
    } else if (!ux && !uz) break

    x += step * ux
    z += step * uz
    path.push({ x, z })
    const m = riskMap ? riskMap.sample(x, z) : { anchor: 0, inside: true }
    if (riskMap && !m.inside) break
    continuity *= 1 - 0.45 * m.anchor
    if (continuity < 0.04) break

    const dist = Math.hypot(x - x0, z - z0)
    const dh = tour.sample(x, z) - h0
    if (dist < minDist || dh <= 3) continue
    const alpha = (Math.atan2(dh, dist) * 180) / Math.PI
    if (alpha < 16) continue
    const sUp = tour.slope(x, z)
    if (sUp.angle < 28 || sUp.angle > 58) continue
    const upEval = evaluateLikelihood(sUp.angle, -sUp.dx, -sUp.dz, x, z, scenario, {
      ...options,
      riskMap,
      elevation: h0 + dh,
      force: 80,
    })
    if (upEval.probability <= 0) continue
    const decay = Math.exp(-dist / range)
    const prob = clamp(
      upEval.probability * rp.scale * continuity * decay * smoothstep(alpha, 16, 24) * forceFactor,
      0,
      0.92,
    )
    if (prob > best.probability) {
      best = {
        probability: prob,
        continuity,
        path: path.slice(),
        target: {
          x,
          z,
          angle: sUp.angle,
          slope: sUp,
          elevation: h0 + dh,
          dist,
          drop: dh,
          alpha,
          assessment: upEval,
        },
      }
    }
  }
  return best
}

// Constant hazard within a step. Survival over successive steps multiplies.
export function releaseChance(probability, metres) {
  return metres > 0 ? -Math.expm1((Math.log1p(-probability) * metres) / 10) : 0
}

// Combined probability of independent local and remote triggers:
// P(local ∨ remote) = local + (1 - local) * remote.
export function combineChance(local, remote) {
  return local + (1 - local) * remote
}

// A single impulse, independent of travel distance and render frequency.
// Game tuning: 1.5 m/s into the snow gives one 10 m exposure. Scale the
// combined chance linearly, preserving the local and remote shares at the cap.
export function impactChance(local, remote, speed) {
  const baseline = combineChance(local, remote)
  const total = Math.min(1, (baseline * Math.max(0, speed)) / 1.5)
  return { total, local: baseline ? (total * local) / baseline : 0 }
}

export function evaluatePoint(tour, angle, nx, nz, x, z, scenario, options) {
  const local = evaluateLikelihood(angle, nx, nz, x, z, scenario, options)
  const remote =
    tour && local.raw.runout > 0.15
      ? evaluateRemoteTrigger(tour, options.riskMap, x, z, scenario, options)
      : /** @type {RemoteTrigger} */ ({ probability: 0, target: null, continuity: 0, path: [] })
  return {
    ...local,
    remote,
    totalProbability: combineChance(local.probability, remote.probability),
  }
}

// A single deliberate load, including the uphill propagation check on benches.
export function evaluatePress(tour, probe, scenario, options) {
  const { x, z } = probe
  const slope = tour.slope(x, z)
  const opts = { ...options, elevation: tour.sample(x, z) }
  const local = evaluateLikelihood(slope.angle, -slope.dx, -slope.dz, x, z, scenario, opts)
  const remote = evaluateRemoteTrigger(tour, opts.riskMap, x, z, scenario, opts)
  return {
    local,
    remote,
    slope,
    total: combineChance(local.probability, remote.probability),
  }
}
