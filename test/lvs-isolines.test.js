import assert from 'node:assert/strict'
import { test } from 'node:test'
import { contourLevels } from '../src/sim/lvs-isolines.js'
import { estimatedRange, fieldStrength } from '../src/sim/lvs.js'

const origin = { x: 0, y: 0, z: 0 }
const vertical = { x: 0, y: 1, z: 0 }

test('estimatedRange equals the true distance equatorially and reads short axially', () => {
  const tx = { position: origin, axis: vertical }
  // Equatorial: receiver perpendicular to the antenna axis.
  const eq = estimatedRange(tx, { x: 10, y: 0, z: 0 })
  assert.ok(Math.abs(eq - 10) < 1e-9, `equatorial range ${eq} should equal 10 m`)
  // Axial: along the antenna axis the strength doubles, so the estimated
  // range reads short by 4^(1/6) — the antenna distortion.
  const ax = estimatedRange(tx, { x: 0, y: 10, z: 0 })
  const expected = 10 / Math.pow(4, 1 / 6)
  assert.ok(Math.abs(ax - expected) < 1e-9, `axial range ${ax} should be ${expected}`)
  assert.ok(ax < eq, 'axial reads shorter than equatorial at the same distance')
  // Consistent with the raw strength formula.
  const s = fieldStrength(origin, vertical, { x: 0, y: 10, z: 0 })
  assert.ok(Math.abs(ax - Math.cbrt(1 / s)) < 1e-12)
})

test('contourLevels extracts an exact straight line for a linear field', () => {
  // range = x: the level-5 contour is the vertical line x = 5.
  const [contour] = contourLevels((x) => x, {
    cx: 0,
    cz: 0,
    half: 10,
    step: 1,
    levels: [5],
  })
  assert.equal(contour.level, 5)
  assert.ok(contour.segments.length >= 8, 'expected segments along the grid height')
  for (let i = 0; i < contour.segments.length; i += 2) {
    assert.ok(Math.abs(contour.segments[i] - 5) < 1e-9, `endpoint x ${contour.segments[i]} != 5`)
  }
})

test('contourLevels approximates a circle for a radial field', () => {
  const step = 0.5
  const [contour] = contourLevels((x, z) => Math.hypot(x, z), {
    cx: 0,
    cz: 0,
    half: 15,
    step,
    levels: [10],
  })
  assert.ok(contour.segments.length > 40, 'expected a full ring of segments')
  for (let i = 0; i < contour.segments.length; i += 2) {
    const r = Math.hypot(contour.segments[i], contour.segments[i + 1])
    assert.ok(Math.abs(r - 10) <= step, `endpoint radius ${r} outside one grid step of 10`)
  }
})

test('isolines carry the antenna distortion instead of true-distance circles', () => {
  // Tilted antenna (like the scenario generator produces), receiver samples
  // on a surface 1.5 m above the buried transmitter. A true-distance contour
  // would be a perfect circle; the estimated-range contour must be asymmetric.
  const tilt = (45 * Math.PI) / 180
  const tx = {
    position: origin,
    axis: { x: Math.sin(tilt), y: Math.cos(tilt), z: 0 }, // tilted toward +x
  }
  const sample = (x, z) => estimatedRange(tx, { x, y: 1.5, z })
  // Same true distance on opposite sides reads differently (distortion).
  const plus = sample(8, 0)
  const minus = sample(-8, 0)
  assert.ok(Math.abs(plus - minus) > 0.5, `expected asymmetric readings, got ${plus} vs ${minus}`)
  // The 10 m isoline reaches further on the side that reads short.
  const [contour] = contourLevels(sample, { cx: 0, cz: 0, half: 20, step: 0.5, levels: [10] })
  let maxPlus = -Infinity
  let maxMinus = Infinity
  for (let i = 0; i < contour.segments.length; i += 2) {
    const x = contour.segments[i]
    if (x > maxPlus) maxPlus = x
    if (x < maxMinus) maxMinus = x
  }
  assert.ok(maxPlus > 0 && maxMinus < 0, 'contour should span both sides')
  assert.ok(
    Math.abs(maxPlus + maxMinus) > 0.5,
    `contour should be off-centre (distorted), got +${maxPlus} / ${maxMinus}`,
  )
  // The side that reads short reaches further out in true distance.
  const shortSide = plus < minus ? maxPlus : -maxMinus
  const longSide = plus < minus ? -maxMinus : maxPlus
  assert.ok(shortSide > longSide, 'the short-reading side extends further')
})

test('contourLevels returns empty segments for levels outside the sampled range', () => {
  const contours = contourLevels((x, z) => Math.hypot(x, z), {
    cx: 0,
    cz: 0,
    half: 5,
    step: 1,
    levels: [100],
  })
  assert.equal(contours.length, 1)
  assert.equal(contours[0].segments.length, 0)
})
