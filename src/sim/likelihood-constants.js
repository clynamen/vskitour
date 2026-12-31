// @ts-check
// Single source of truth for the structural constants shared by the two
// likelihood evaluators: the CPU sampler (evaluateLikelihood in
// likelihood.js) and the GLSL overlay shader (likelihoodShader in
// risk-overlay.js, which templates these values into its source string).
// Both evaluators must read these constants — never hardcode a copy — so
// the two cannot drift apart on values. This module stays import-free so
// every consumer (including the worker bundle) can depend on it safely.
//
// Scenario weights (base/wind/aspect/shape/elev/anchor) are deliberately
// NOT here: they live in `scenarios` (likelihood.js) and already reach the
// shader as uniforms (riskWeights/riskMeta in render/terrain/overlays.js).
//
// The CPU-only load term (loadLogOdds) is also deliberately absent: the
// GLSL overlay visualizes the ambient standard-load field and has no load
// uniform (pinned by test/likelihood.test.js).

/** Format a JS number as a GLSL float literal (integers need a decimal point). */
export function glslFloat(n) {
  return Number.isInteger(n) ? n.toFixed(1) : String(n)
}

/** Aspect-normal length floor; avoids division by zero on dead-flat terrain. */
export const NORM_FLOOR = 0.001

/** Wind factor mix: lee component weight. */
export const WIND_LEE = 0.55
/** Wind factor mix: shelter (risk-map R channel) weight. */
export const WIND_SHELTER = 0.75
/** Wind factor clamp: result is clamped to ±WIND_CLAMP. */
export const WIND_CLAMP = 1.2

/** Elevation factor clamp: result is clamped to ±ELEV_CLAMP. */
export const ELEV_CLAMP = 1

/** Probability gate inner ramp: smoothstep over slope angle (degrees). */
export const GATE_INNER = [23, 37]
/** Probability gate outer ramp: 1 - smoothstep over slope angle (degrees). */
export const GATE_OUTER = [40, 58]

/**
 * Residual noise coefficients: three sinusoidal terms over world (x, z).
 * Term 1: a1 * sin(x * x1 + z * z1)
 * Term 2: a2 * cos(z * z2 - x * x2)
 * Term 3: a3 * sin(x * x3 - z * z3)
 * The CPU evaluator and the GLSL template below bind these fields to the
 * same expression shapes; keep the field names in sync with both sites.
 */
export const RESIDUAL = {
  a1: 0.14,
  x1: 0.17,
  z1: 0.09,
  a2: 0.1,
  x2: 0.08,
  z2: 0.27,
  a3: 0.06,
  x3: 0.51,
  z3: 0.32,
}
