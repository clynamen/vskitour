import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createMinimap } from '../src/ui/minimap.js'
import { installGlobals } from './helpers/dom-stub.js'

test('minimap picking follows the displayed terrain through rotation, probe mode and disposal', (t) => {
  const { el } = installGlobals(t)
  const map = createMinimap()
  const toggle = el('mapRotate')
  const spin = el('mapSpin')
  spin.clientWidth = spin.clientHeight = 100
  const tour = {
    tutorial: true,
    riskExtent: { ox: 20, oz: 40, spanX: 80, spanZ: 120 },
    sample: () => 0,
    slope: () => ({ dx: 0, dz: 0 }),
    baseElev: 0,
    summit: 50,
    peak: 0,
  }
  assert.equal(map.mapToWorld(75, 50), null)
  assert.equal(toggle.listeners.click, undefined)
  map.drawMap(tour)
  map.drawMap(tour)
  assert.equal(toggle.listeners.click.length, 1)
  assert.equal(map.mapToWorld(75, 50).x, 40)
  toggle.listeners.click[0]({ stopPropagation() {} })
  map.locate(tour, 20, 20, 0, null, Math.PI / 2)
  const hit = map.mapToWorld(75, 50)
  assert.ok(Math.abs(hit.x - 20) < 1e-8)
  assert.ok(Math.abs(hit.z - 50) < 1e-8)
  map.locateProbe(0, 0, 100)
  assert.equal(spin.style.transform, '')
  assert.equal(map.mapToWorld(75, 50).x, 40)
  map.disposeMinimap()
  assert.equal(toggle.listeners.click.length, 0)
  assert.equal(toggle.listeners.dblclick.length, 0)
  assert.equal(map.mapToWorld(75, 50), null)
  map.drawMap(tour)
  assert.equal(toggle.listeners.click.length, 1)
  map.disposeMinimap()
})
