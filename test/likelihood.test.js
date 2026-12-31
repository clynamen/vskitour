// Contract tests for the CPU likelihood model's load term and its boundary
// with the GLSL overlay shader (likelihoodShader in src/sim/risk-overlay.js).
//
// The two evaluators share their structural constants through
// src/sim/likelihood-constants.js: the CPU sampler reads them directly and
// the GLSL shader templates them into its source string, so the two cannot
// drift on values (residual noise, gate angles, wind mix, clamps). Expression
// structure is still mirrored by hand between the two sites. The one
// intentional difference: the CPU eta adds loadShift (loadLogOdds(options.force))
// for deliberate-load evaluation — tutorial lab presses (src/ui/tutorial/stage.js)
// and Draw Path force-press trials (src/render/path-sandbox.js) — while the GLSL
// overlay has no load uniform and visualizes the ambient standard-load field. The
// overlay therefore matches the CPU exactly when no force is given or force
// is the 80 kg standard load (loadLogOdds(80) === 0); evaluateRemoteTrigger
// relies on this by passing force: 80 for its upslope re-evaluation. These
// tests pin that invariant so a future change to the load base cannot
// silently shift remote triggering or desync the overlay from the CPU
// sampler. True per-pixel CPU-vs-GLSL grid parity still needs a GLSL
// evaluator; the constant templating removes value drift but not structural
// drift.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  ELEV_CLAMP,
  GATE_INNER,
  GATE_OUTER,
  NORM_FLOOR,
  RESIDUAL,
  WIND_CLAMP,
  WIND_LEE,
  WIND_SHELTER,
  glslFloat,
} from '../src/sim/likelihood-constants.js'
import { evaluateLikelihood, loadLogOdds } from '../src/sim/likelihood.js'
import { likelihoodShader } from '../src/sim/risk-overlay.js'

test('the GLSL shader templates every shared structural constant', () => {
  // Guards against a hand-edited shader literal drifting from the shared
  // module: each constant must appear in the shader source as its
  // GLSL-formatted literal, with digit/dot boundaries so e.g. "0.1" cannot
  // false-match inside "0.14".
  const values = [
    NORM_FLOOR,
    WIND_LEE,
    WIND_SHELTER,
    WIND_CLAMP,
    ELEV_CLAMP,
    GATE_INNER[0],
    GATE_INNER[1],
    GATE_OUTER[0],
    GATE_OUTER[1],
    RESIDUAL.a1,
    RESIDUAL.x1,
    RESIDUAL.z1,
    RESIDUAL.a2,
    RESIDUAL.x2,
    RESIDUAL.z2,
    RESIDUAL.a3,
    RESIDUAL.x3,
    RESIDUAL.z3,
  ]
  for (const value of values) {
    const literal = glslFloat(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const re = new RegExp(`(?<![\\d.])${literal}(?![\\d.])`)
    assert.ok(re.test(likelihoodShader), `shader contains ${glslFloat(value)} (from ${value})`)
  }
})

test('the 80 kg standard load is neutral: no force and force 80 evaluate identically', () => {
  assert.equal(loadLogOdds(80), 0)
  // Sample grid over scenarios, angles, aspect normals and positions.
  for (const scenario of ['settled', 'drifted', 'storm', 'spring']) {
    for (const angle of [20, 30, 38, 45, 55]) {
      for (const [nx, nz] of [
        [0, -1],
        [0.7, -0.7],
        [1, 0],
        [-0.5, 0.86],
      ]) {
        for (const [x, z] of [
          [0, 0],
          [12.5, -7.25],
          [-30, 41],
        ]) {
          const ambient = evaluateLikelihood(angle, nx, nz, x, z, scenario)
          const standard = evaluateLikelihood(angle, nx, nz, x, z, scenario, { force: 80 })
          assert.equal(standard.probability, ambient.probability)
          // === (not strictEqual) so a signed-zero eta cannot false-fail.
          assert.ok(standard.eta === ambient.eta)
        }
      }
    }
  }
})

test('a deliberate load shifts only the CPU eta, monotonically in force', () => {
  // Executable documentation of the intentional CPU-only term: the GLSL
  // overlay has no load uniform, so heavier presses must not leak into the
  // ambient field — they shift log-odds only where force is passed.
  assert.ok(loadLogOdds(20) < 0)
  assert.ok(loadLogOdds(350) > 0)
  const base = evaluateLikelihood(35, 0, -1, 0, 0, 'drifted')
  const light = evaluateLikelihood(35, 0, -1, 0, 0, 'drifted', { force: 20 })
  const heavy = evaluateLikelihood(35, 0, -1, 0, 0, 'drifted', { force: 350 })
  assert.ok(light.eta < base.eta && heavy.eta > base.eta)
  assert.ok(light.probability <= base.probability && heavy.probability >= base.probability)
  // The gate still bounds probability to [0, 1] under load.
  assert.ok(heavy.probability >= 0 && heavy.probability <= 1)
})
