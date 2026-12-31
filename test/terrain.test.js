import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as T from 'three'
import { createOverlays } from '../src/render/terrain/overlays.js'
import { meshHeight, backdropHeight } from '../src/render/terrain/sampling.js'
import { scenarios } from '../src/sim/likelihood.js'

test('camera height follows the two rendered triangles and includes the final edge', () => {
  const mesh = new T.Mesh(new T.PlaneGeometry(2, 2).rotateX(-Math.PI / 2))
  mesh.position.set(3, 10, -5)
  const p = mesh.geometry.attributes.position
  for (const [i, y] of [0, 2, 4, 10].entries()) p.setY(i, y)
  assert.equal(meshHeight(mesh, 2.5, -5.5), 11.5)
  assert.equal(meshHeight(mesh, 3, -5), 13)
  assert.equal(meshHeight(mesh, 3.5, -4.5), 16.5)
  assert.equal(meshHeight(mesh, 4, -4), 20)
  assert.equal(meshHeight(mesh, 4.01, -4), -Infinity)
})

test('the last backdrop sector joins the first across a translated ring', () => {
  const geometry = new T.BufferGeometry()
  const p = new T.BufferAttribute(new Float32Array(8 * 3), 3)
  geometry.setAttribute('position', p)
  // Four sectors, one ring. Height varies linearly with horizontal X.
  for (const [i, y] of [0, 1, 0, -1, 0, 1111, 0, -1111].entries()) p.setY(i, y)
  const mesh = new T.Mesh(geometry)
  mesh.position.set(10, 7, 3)
  for (const dx of [-20, 0, 20]) {
    const y = backdropHeight(mesh, 10 + dx, -47, 4, 1)
    assert.ok(Math.abs(y - (7 + dx)) < 1e-9)
  }
  assert.equal(backdropHeight(mesh, 10, 3, 4, 1), -Infinity)
  assert.equal(backdropHeight(mesh, 10, 1200, 4, 1), -Infinity)
})

test('forecasts follow the current wind on return and stay local to each landscape', () => {
  const game = createOverlays()
  const replay = createOverlays()
  const neutral = game.uniforms.riskMap.value
  const tour = {
    sample: (x, z) => x + z,
    riskExtent: { ox: 4, oz: 4, spanX: 8, spanZ: 8, width: 4, height: 4 },
  }
  game.setWind([1, 0])
  game.syncRiskMap(tour)
  const cached = game.riskMap
  game.syncRiskMap(null)
  assert.equal(game.riskMap, null)
  assert.equal(game.uniforms.riskMap.value, neutral)
  assert.deepEqual(game.uniforms.riskBounds.value.toArray(), [0, 0, 0, 0])
  assert.deepEqual(game.uniforms.elevRange.value.toArray(), [0, 0])
  game.setWind([0, 1])
  game.syncRiskMap(tour)
  assert.equal(game.riskMap, cached)
  assert.deepEqual(cached.wind, [0, 1])
  replay.syncRiskMap(tour)
  assert.notEqual(replay.riskMap, cached)
  const { pathForecast } = replay
  pathForecast(cached, 'storm')
  assert.equal(replay.uniforms.riskMap.value, cached.texture)
  assert.deepEqual(replay.uniforms.windDir.value.toArray(), [0, 1])
  assert.equal(replay.uniforms.riskMeta.value.x, scenarios.storm.base)
  assert.equal(game.uniforms.riskMeta.value.x, scenarios.drifted.base)
})

test('visible risk layers change palette in place and preserve the slope palette', () => {
  const overlays = createOverlays()
  const { colors, riskView, factorMask, riskMeta } = overlays.uniforms
  const slope = colors.value
  overlays.show(2)
  const combined = colors.value
  overlays.setRiskLayer('wind', 1)
  assert.notEqual(colors.value, combined)
  assert.equal(riskView.value, 1)
  overlays.setRiskLayer('combined', 1)
  assert.equal(riskView.value, 0)
  assert.equal(colors.value, combined)
  overlays.setRiskFactors({ wind: true, forest: true })
  assert.deepEqual(factorMask.value.toArray(), [1, 0, 0, 1])
  assert.equal(riskMeta.value.z, 0)
  overlays.show(1)
  assert.equal(colors.value, slope)
})
