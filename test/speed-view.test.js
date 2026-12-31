import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createSpeedState, resetSpeedState, stepSpeedState } from '../src/sim/speed.js'

test('straight downhill measures matching km/h, m/s, surface distance, and cos-projected aerial distance', () => {
  const s30 = createSpeedState(30, 'downhill', 'straight')
  for (let i = 0; i < 240; i++) stepSpeedState(s30, 1 / 60)
  assert.ok(s30.speedMs > 10, 'reaches high speed on 30° tuck')
  assert.ok(Math.abs(s30.speedKmh - s30.speedMs * 3.6) < 1e-9)
  assert.ok(s30.surfaceDist > 20)
  const expectedAerial = s30.surfaceDist * Math.cos((30 * Math.PI) / 180)
  assert.ok(
    Math.abs(s30.aerialDist - expectedAerial) < 1e-4,
    `expected aerial ${expectedAerial}, got ${s30.aerialDist}`,
  )
  const expectedVert = -s30.surfaceDist * Math.sin((30 * Math.PI) / 180)
  assert.ok(Math.abs(s30.y - expectedVert) < 1e-4)
  assert.ok(Math.abs(s30.verticalSpeedMs + s30.speedMs * Math.sin((30 * Math.PI) / 180)) < 0.05)
  assert.ok(Math.abs(s30.verticalSpeedMh - s30.verticalSpeedMs * 3600) < 1e-6)

  const s15 = createSpeedState(15, 'downhill', 'straight')
  for (let i = 0; i < 240; i++) stepSpeedState(s15, 1 / 60)
  assert.ok(s30.speedMs > s15.speedMs, 'steeper slope reaches higher speed')
})

test('carving linked turns makes surface distance exceed straight-slope aerial projection', () => {
  const s = createSpeedState(25, 'downhill', 'auto')
  for (let i = 0; i < 720; i++) stepSpeedState(s, 1 / 60)
  assert.ok(s.surfaceDist > 50)
  assert.ok(s.aerialDist > 0 && s.aerialDist < s.surfaceDist)
  // Lateral turning makes surface distance strictly larger than aerial/cos(25°).
  assert.ok(s.surfaceDist > s.aerialDist / Math.cos((25 * Math.PI) / 180) + 0.5)
})

test('ascent mode climbs uphill, supports 4x sprint, and stays below slip angle on steep slopes', () => {
  const gentle = createSpeedState(15, 'ascent', 'climb')
  for (let i = 0; i < 120; i++) stepSpeedState(gentle, 1 / 60, null, false)
  const normalSpeed = gentle.speedMs
  assert.ok(normalSpeed > 0.5 && normalSpeed < 4)
  assert.ok(Math.abs(gentle.speedKmh - normalSpeed * 3.6) < 1e-9)
  assert.ok(gentle.y > 0, 'climbs upward')
  assert.ok(gentle.surfaceDist > gentle.aerialDist)
  assert.ok(
    gentle.verticalSpeedMs > 0 &&
      Math.abs(gentle.verticalSpeedMs - gentle.speedMs * Math.sin((15 * Math.PI) / 180)) < 1e-6,
  )
  assert.ok(Math.abs(gentle.verticalSpeedMh - gentle.verticalSpeedMs * 3600) < 1e-6)

  const sprinting = createSpeedState(15, 'ascent', 'climb')
  for (let i = 0; i < 120; i++) stepSpeedState(sprinting, 1 / 60, null, true)
  assert.ok(sprinting.speedMs > normalSpeed * 3.5)

  const steep = createSpeedState(36, 'ascent', 'climb')
  for (let i = 0; i < 120; i++) stepSpeedState(steep, 1 / 60, null, false)
  assert.ok(steep.y > 0 && steep.surfaceDist > 0)
  assert.ok(Math.abs(steep.x) > 0, 'traverses diagonally on steep slope')

  resetSpeedState(steep)
  assert.equal(steep.surfaceDist, 0)
  assert.equal(steep.aerialDist, 0)
  assert.equal(steep.speedMs, 0)
  assert.equal(steep.verticalSpeedMs, 0)
  assert.equal(steep.verticalSpeedMh, 0)
  assert.equal(steep.slopePos, 0)
})
