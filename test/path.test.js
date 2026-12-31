import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildRiskMap, evaluatePress, windDirections } from '../src/sim/likelihood.js'
import { pathMountain } from '../src/sim/path-mountain.js'
import {
  analyzeLeg,
  ascentPitchLimit,
  ascentSlopeLimit,
  descentSlopeLimit,
  exposure,
  formatTime,
  scoreTrip,
  segmentTravel,
} from '../src/sim/path-score.js'
import { ascentTimeFactor, referenceTrip, shortestPath } from '../src/sim/path-search.js'
import { tutorialTerrain } from '../src/ui/tutorial/terrain.js'

const flat = { sample: () => 0 }
const p = (x) => ({ x, z: 0 })
const constant = (_, risk) => ({ totalProbability: risk, remote: { probability: 0 } })
test('distance, partial intervals, summit and unchanged line', () => {
  const trip = (mid) =>
    scoreTrip(
      flat,
      [
        [p(0), ...mid, p(10)],
        [p(10), p(0)],
      ],
      [0.1, 0.1],
      constant,
    )
  const r = trip([])
  assert.ok(Math.abs(r.cumulative - 0.19) < 1e-12)
  assert.ok(Math.abs(r.worst - 0.1) < 1e-12)
  assert.ok(Math.abs(r.score - 14.5) < 1e-12)
  assert.equal(trip([p(2.4), p(7)]).score, r.score)
  const peak = scoreTrip(
    flat,
    [
      [p(0), p(10)],
      [p(10), p(0)],
    ],
    [0.2, 0.3],
    (t, r, x) => constant(t, x > 5 ? r : 0),
  )
  assert.equal(peak.from, 5)
  assert.ok(Math.abs(peak.worst - (1 - Math.sqrt(0.8 * 0.7))) < 1e-12)
})
test('tutorial bench only has remote exposure', () => {
  const t = tutorialTerrain()
  const { x, z } = t.landmarks.runoutBench
  const point = exposure(t, { riskMap: buildRiskMap(t), wind: 'NW', snow: 'drifted' }, x, z)
  assert.equal(point.probability, 0)
  assert.ok(point.totalProbability > 0)
  assert.equal(point.totalProbability, point.remote.probability)
})
test('detour beats direct on tiny grid', () => {
  assert.deepEqual(
    shortestPath(3, 3, 5, (a, b) => (a === 4 || b === 4 ? 10 : 1)),
    [3, 1, 5],
  )
})
test('seeded reference includes direct trip', async () => {
  const t = pathMountain(6)
  assert.equal(t.sample(11, 35), pathMountain(6).sample(11, 35))
  const f = { riskMap: buildRiskMap(t), snow: 'drifted', wind: 'NW' }
  const direct = scoreTrip(
    t,
    [
      [t.base, t.summit],
      [t.summit, t.base],
    ],
    [f, f],
  )
  const ref = await referenceTrip(t, [f, f], new AbortController().signal)
  assert.ok(ref.score <= direct.score)
  assert.ok(direct.score > 0)
})

test('press load affects uphill triggering independently of a route score', () => {
  const tour = tutorialTerrain()
  const riskMap = buildRiskMap(tour)
  const bench = tour.landmarks.runoutBench
  const before = exposure(tour, { riskMap, wind: 'NW', snow: 'drifted' }, bench.x, bench.z)
  const assess = (force) =>
    evaluatePress(tour, bench, 'drifted', { riskMap, wind: windDirections.NW, force })
  const heavy = assess(350)
  assert.equal(heavy.local.probability, 0)
  assert.ok(heavy.remote.target)
  assert.equal(heavy.total, heavy.remote.probability)
  assert.ok(heavy.total > assess(20).total)
  assert.equal(assess(80).total, before.totalProbability)
})
test('Three Peaks has separate high points and a lower saddle', () => {
  const tour = pathMountain(1)
  const saddle = tour.sample(-100, -200)
  for (const [x, z] of [
    [-321, -170],
    [125, -225],
    [374, -75],
  ]) {
    assert.ok(tour.sample(x, z) > saddle + 30)
  }
  assert.ok(tour.sample(tour.summit.x, tour.summit.z) > tour.sample(tour.base.x, tour.base.z) + 200)
})

test('travel model enforces ascent/descent steepness limits and slows on steep pitch or side-hill', () => {
  const plane = (deg) => {
    const g = Math.tan((deg * Math.PI) / 180)
    return {
      sample: (_, z) => -g * z,
      slope: () => ({ dx: 0, dz: -g, angle: deg }),
    }
  }
  const slope36 = plane(36)
  // Straight up 36° exceeds 30° climb limit; diagonal traverse at ~20° climb stays feasible.
  const straightUp = analyzeLeg(
    slope36,
    [
      { x: 0, z: 0 },
      { x: 0, z: -100 },
    ],
    0,
  )
  assert.ok(straightUp.steepDistance > 99)
  assert.ok(straightUp.maxPitch > ascentPitchLimit)

  const diagAngle = Math.acos(Math.tan((20 * Math.PI) / 180) / Math.tan((36 * Math.PI) / 180))
  const diag = analyzeLeg(
    slope36,
    [
      { x: 0, z: 0 },
      { x: 100 * Math.sin(diagAngle), z: -100 * Math.cos(diagAngle) },
    ],
    0,
  )
  assert.equal(diag.steepDistance, 0)
  assert.ok(diag.maxPitch <= ascentPitchLimit)

  // Traversing horizontally across a 48° cliff violates both ascent (42°) and descent (45°) limits.
  const cliff48 = plane(48)
  assert.equal(segmentTravel(cliff48, { x: 0, y: 0, z: 0 }, { x: 20, y: 0, z: 0 }, 0).steep, true)
  assert.equal(segmentTravel(cliff48, { x: 0, y: 0, z: 0 }, { x: 20, y: 0, z: 0 }, 1).steep, true)

  // Skiing down 36° is feasible and much faster than climbing it.
  const skiDown = analyzeLeg(
    slope36,
    [
      { x: 0, z: -100 },
      { x: 0, z: 0 },
    ],
    1,
  )
  assert.equal(skiDown.steepDistance, 0)
  assert.ok(skiDown.time < straightUp.time / 3)

  // Side-hilling across a 36° face at 15° climb takes longer than climbing 15° straight on a 15° face.
  const slope15 = plane(15)
  const gentleClimb = analyzeLeg(
    slope15,
    [
      { x: 0, z: 0 },
      { x: 0, z: -100 },
    ],
    0,
  )
  const sideCos = Math.tan((15 * Math.PI) / 180) / Math.tan((36 * Math.PI) / 180)
  const sideClimb = analyzeLeg(
    slope36,
    [
      { x: 0, z: 0 },
      { x: 100 * Math.sqrt(1 - sideCos * sideCos), z: -100 * sideCos },
    ],
    0,
  )
  assert.ok(sideClimb.time > gentleClimb.time * 1.2)

  assert.equal(formatTime(0), '00:00')
  assert.equal(formatTime(20), '00:01')
  assert.equal(formatTime(46 * 60), '00:46')
  assert.equal(formatTime(65 * 60), '01:05')
  assert.equal(formatTime(125 * 60 + 29), '02:05')
})

test('computer reference obeys ascent/descent steepness limits and ascent time cap', async () => {
  for (const seed of [1, 2]) {
    const tour = pathMountain(seed)
    const fUp = { riskMap: buildRiskMap(tour, 'NW'), snow: 'drifted', wind: 'NW' }
    const fDown = { riskMap: buildRiskMap(tour, 'E'), snow: 'drifted', wind: 'E' }
    const ref = await referenceTrip(tour, [fUp, fDown], new AbortController().signal)

    assert.equal(ref.steepAscent, 0)
    assert.ok(ref.breakdown[0].maxPitch <= ascentPitchLimit + 1e-6)
    assert.ok(ref.breakdown[0].maxSlope <= ascentSlopeLimit + 1e-6)
    assert.equal(ref.breakdown[1].steepDistance, 0)
    assert.ok(ref.breakdown[1].maxSlope <= descentSlopeLimit + 1e-6)
    assert.ok(ref.breakdown[1].maxPitch <= ascentPitchLimit + 1e-6)
    assert.ok(ref.ascentTime <= ref.ascentTimeLimit + 1e-6)
    assert.ok(Math.abs(ref.ascentTimeLimit - ref.minAscentTime * ascentTimeFactor) < 1e-6)

    // A tighter custom ascent time cap forces a faster ascent within that cap.
    if (seed === 2) {
      const tightCap = ref.minAscentTime * 1.08
      const fastRef = await referenceTrip(tour, [fUp, fDown], new AbortController().signal, {
        maxAscentTime: tightCap,
      })
      assert.equal(fastRef.steepAscent, 0)
      assert.ok(fastRef.ascentTime <= tightCap + 1e-6)
      assert.ok(fastRef.ascentTime < ref.ascentTime)
    }
  }
})
