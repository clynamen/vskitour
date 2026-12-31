import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { limit, skiPitch } from '../src/sim/slope.js'
import { beginKick } from '../src/sim/kickturn.js'
import { release, routeSlide } from '../src/sim/avalanche-sim.js'
import {
  scenarios,
  buildRiskMap,
  evaluateLikelihood,
  windDirections,
  riskLayers,
} from '../src/sim/likelihood.js'
import {
  ascentSteps,
  avalancheTypeSteps,
  CH_ASCENT,
  CH_DESCENT,
  CH_LAB,
  CH_TERRAIN,
  CH_TYPES,
  descentSteps,
  tutorialChapters,
  tutorialSteps,
  tutorialTerrain,
} from '../src/ui/tutorial/content.js'
import { fitCameraToPoints } from '../src/ui/tutorial/stage.js'
import { en } from '../src/i18n/i18n-en.js'

test('learning chapters order avalanche types, terrain Delta p, trigger lab, ascent, and descent', () => {
  assert.equal(tutorialChapters.length, 5)
  assert.deepEqual(
    tutorialChapters.map((c) => c.id),
    [CH_TYPES, CH_TERRAIN, CH_LAB, CH_ASCENT, CH_DESCENT],
  )
  assert.deepEqual([CH_TYPES, CH_TERRAIN, CH_LAB, CH_ASCENT, CH_DESCENT], [1, 2, 3, 4, 5])
  assert.match(en[tutorialChapters[0].labelKey], /Types/i)
  assert.match(en[tutorialChapters[1].labelKey], /Terrain/i)
  assert.match(en[tutorialChapters[2].labelKey], /Trigger Lab/i)
  assert.match(en[tutorialChapters[3].labelKey], /Ascent/i)
  assert.match(en[tutorialChapters[4].labelKey], /Descent/i)
  assert.equal(en['footer.tutorial'], 'Learning')
  assert.equal(ascentSteps.length, 6)
  assert.equal(descentSteps.length, 5)
  assert.equal(avalancheTypeSteps.length, 5)
  // Verify Chapter 1 textbook steps cover all four simulated avalanche types with facts, details and valid demos.
  const demoKinds = new Set()
  for (const step of avalancheTypeSteps) {
    assert.ok(step.titleKey && step.bodyKey, step.id)
    assert.ok(Array.isArray(step.facts) && step.facts.length >= 3, step.id + ' facts')
    assert.ok(Array.isArray(step.details) && step.details.length >= 2, step.id + ' details')
    for (const d of step.details) assert.ok(d.headingKey && d.textKey, step.id + ' detail')
    assert.ok(scenarios[step.demo.scenario], step.id + ' scenario')
    const model = release(step.demo.degrees, {
      kind: step.demo.kind,
      scenario: step.demo.scenario,
      maxWidth: 32,
    })
    assert.equal(model.kind, step.demo.kind, step.id + ' kind')
    assert.ok(routeSlide(model).dist > 0, step.id + ' runout')
    demoKinds.add(step.demo.kind)
  }
  for (const k of ['loose', 'pocket', 'wide', 'glide'])
    assert.ok(demoKinds.has(k), 'missing tutorial demo for ' + k)
  // Verify the ascent physics demonstrated in Chapter 4:
  // 16° straight uphill holds; 36° straight uphill slips; 36° diagonal traverse drops below 15°;
  // kick turn mirrors the diagonal safely.
  assert.ok(skiPitch(16, 0) < limit)
  assert.ok(skiPitch(36, 0) >= limit)
  assert.ok(skiPitch(36, 75 / 90) < 12)
  const kt = beginKick(75 / 90, Math.tan((36 * Math.PI) / 180), 0)
  assert.ok(Math.abs(kt.exit + 75 / 90) < 1e-9)
  assert.ok(skiPitch(36, kt.exit) < 12)
  // Massif practice start points: Ch. 4 ascent starts >30°; Ch. 5 descent starts on a safe <23° crest shoulder.
  const t = tutorialTerrain()
  const strat = ascentSteps.find((s) => s.setup.mode === 'massif')
  assert.ok(strat && t.slope(strat.setup.start.x, strat.setup.start.z).angle > limit)
  const descStrat = descentSteps.find((s) => s.setup.mode === 'massif')
  assert.ok(
    descStrat &&
      descStrat.setup.autoRelease &&
      t.slope(descStrat.setup.start.x, descStrat.setup.start.z).angle < 23,
  )
  assert.ok(descentSteps.some((s) => s.id === 'descent_trigger' && s.setup.degrees >= 35))
})
test('compact framing keeps every Terrain & Delta p POI on screen', () => {
  const t = tutorialTerrain(),
    baseY = t.sample(0, 0)
  for (const aspect of [0.46, 2]) {
    // portrait and landscape phones
    for (const step of tutorialSteps) {
      const pts = (step.pins || []).map((p) => {
        const pt = p.at ? t.landmarks[p.at] : p
        return { x: pt.x, y: t.sample(pt.x, pt.z) - baseY + 1.6, z: pt.z, r: p.radius || 8.5 }
      })
      const probe = t.landmarks[step.probe]
      if (probe)
        pts.push({ x: probe.x, y: t.sample(probe.x, probe.z) - baseY + 1.6, z: probe.z, r: 3.4 })
      const fit = fitCameraToPoints(
        pts,
        new T.Vector3(...step.camera.pos),
        new T.Vector3(...step.camera.target),
        49,
        aspect,
        14,
        step.camera.compactLift,
      )
      assert.ok(fit, step.id + ' fit')
      const cam = new T.PerspectiveCamera(49, aspect, 0.12, 2100)
      cam.position.copy(fit.pos)
      cam.lookAt(fit.target)
      cam.updateMatrixWorld()
      for (const p of pts) {
        // Ring edge points, not just centers, must stay inside the label-visibility bounds.
        for (const a of [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2]) {
          const v = new T.Vector3(p.x + Math.cos(a) * p.r, p.y, p.z + Math.sin(a) * p.r).project(
            cam,
          )
          assert.ok(
            v.z >= -1 && v.z <= 1 && Math.abs(v.x) < 0.98 && Math.abs(v.y) < 0.96,
            step.id +
              ' aspect ' +
              aspect +
              ' POI off screen: ndc ' +
              v.x.toFixed(2) +
              ',' +
              v.y.toFixed(2) +
              ',' +
              v.z.toFixed(2),
          )
        }
      }
    }
  }
})
test('shape lesson shows distinct profile and cross-slope examples with visible local Δp', () => {
  const step = tutorialSteps.find((s) => s.id === 'shape')
  const { scenario, wind, factors, layer, view } = step.state
  assert.equal(layer, 'shape')
  assert.equal(view, 0)
  const tour = tutorialTerrain()
  const riskMap = buildRiskMap(tour, windDirections[wind])
  const lip = step.pins.find((p) => p.axis === 'downhill')
  const rib = step.pins.find((p) => p.axis === 'across')
  assert.equal(step.probe, lip.at)
  for (const pin of [lip, rib, step.pins.find((p) => p.at === 'leeBowl')]) {
    const { x, z } = tour.landmarks[pin.at]
    const { dx, dz, angle } = tour.slope(x, z)
    const h = tour.sample(x, z)
    const scale = tour.riskExtent.curvDist / Math.hypot(dx, dz)
    const u = dx * scale,
      v = dz * scale
    const left = tour.sample(x - v, z + u)
    const right = tour.sample(x + v, z - u)
    if (pin === lip) {
      const rise = tour.sample(x + u, z + v) - h
      const drop = h - tour.sample(x - u, z - v)
      assert.ok(drop > rise && rise > 0, 'slope steepens below the lip')
    } else if (pin === rib) {
      assert.ok(left < h && right < h, 'rib stands above both flanks')
    } else {
      assert.ok(left > h && right > h, 'bowl lies below both flanks')
    }
    const result = evaluateLikelihood(angle, -dx, -dz, x, z, scenario, {
      wind: windDirections[wind],
      factors,
      riskMap,
      elevation: h,
    })
    const sign = pin === rib ? -1 : 1
    assert.ok(sign * result.raw.shape > 0.2, pin.at)
    // The impact overlay reaches full opacity at two percentage points.
    assert.ok(sign * result.deltas.shape >= 0.02, pin.at)
  }
})

test('tutorial diorama showcases every terrain susceptibility factor cleanly', () => {
  const t = tutorialTerrain()
  const rm = buildRiskMap(t, windDirections.NW)
  const probe = (key, scenario = 'drifted', wind = 'NW') => {
    const { x, z } = t.landmarks[key]
    const s = t.slope(x, z)
    return {
      ...evaluateLikelihood(s.angle, -s.dx, -s.dz, x, z, scenario, {
        wind: windDirections[wind],
        riskMap: rm,
        elevation: t.sample(x, z),
      }),
      angle: s.angle,
      mapped: rm.sample(x, z),
    }
  }
  const bowl = probe('leeBowl', 'drifted', 'NW')
  const ridge = probe('ridge', 'drifted', 'NW')
  const rollover = probe('rollover', 'drifted', 'NW')
  const forest = probe('forestSlope', 'storm', 'NW')
  const open = probe('openNeighbour', 'storm', 'NW')
  const piste = probe('pisteSlope', 'storm', 'NW')
  const bench = probe('runoutBench', 'drifted', 'NW')
  assert.ok(bowl.angle >= 30 && bowl.angle <= 45)
  assert.ok(bowl.mapped.shape > 0 && bowl.deltas.wind > 0)
  assert.ok(ridge.mapped.shape < 0 && ridge.mapped.runout === 0)
  assert.ok(rollover.mapped.shape > 0)
  assert.ok(forest.deltas.forest < -0.05 && piste.deltas.forest < -0.05)
  assert.ok(forest.probability < open.probability && piste.probability < open.probability)
  assert.ok(bench.angle < 23 && bench.probability === 0 && bench.mapped.runout > 0.25)
  // Flipping wind to E reduces wind loading in the East bowl and increases it on the West flank.
  rm.updateWind(windDirections.E)
  assert.ok(probe('leeBowl', 'drifted', 'E').raw.wind < bowl.raw.wind)
  assert.ok(probe('rollover', 'drifted', 'E').raw.wind > rollover.raw.wind)
  // Aspect flips between winter Drifted and Spring across North and South faces.
  rm.updateWind(windDirections.W)
  assert.ok(
    probe('northFace', 'drifted', 'W').deltas.aspect > 0 &&
      probe('southFace', 'drifted', 'W').deltas.aspect < 0,
  )
  assert.ok(
    probe('southFace', 'spring', 'W').deltas.aspect > 0 &&
      probe('northFace', 'spring', 'W').deltas.aspect < 0,
  )
  // Every tutorial step uses valid landmarks, scenarios, wind directions and layers.
  for (const step of tutorialSteps) {
    assert.ok(t.landmarks[step.probe], step.id)
    assert.ok(scenarios[step.state.scenario], step.id)
    assert.ok(windDirections[step.state.wind], step.id)
    assert.ok(riskLayers[step.state.layer], step.id)
    for (const pin of step.pins || []) assert.ok(t.landmarks[pin.at], step.id + ':' + pin.at)
  }
  // Delta p vs. Terrain explanation appears before any single-factor layer step.
  const idxDelta = tutorialSteps.findIndex((s) => s.id === 'delta_vs_terrain')
  const idxWind = tutorialSteps.findIndex((s) => s.id === 'wind')
  assert.ok(idxDelta >= 0 && idxDelta < idxWind)
})
