import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { createLabFx } from '../src/ui/tutorial/lab-fx.js'
import { createTutorialPins } from '../src/ui/tutorial/pins.js'
import { tutorialSteps } from '../src/ui/tutorial/diorama-steps.js'

const tour = { sample: (x, z) => 100 + x - z }
const probe = { x: 2, z: -5 }

function observeDisposal(mesh) {
  let geometry = 0,
    material = 0
  mesh.geometry.addEventListener('dispose', () => geometry++)
  mesh.material.addEventListener('dispose', () => material++)
  return () => {
    assert.equal(mesh.parent, null)
    assert.equal(geometry, 1)
    assert.equal(material, 1)
  }
}

test('lab waves expire and remote cracks fire once unless the chapter is cleared', () => {
  const scene = new T.Scene()
  const launches = []
  const fx = createLabFx(scene, (target, detail) => launches.push([target, detail]))
  fx.press(tour, 100, probe, 0xff684c)
  const [wave] = scene.children
  const checkWave = observeDisposal(wave)
  fx.advance(0.375, probe)
  assert.equal(wave.material.opacity, 0.5)
  fx.advance(0.375, probe)
  checkWave()
  const target = { x: 4, z: -8 }
  const remote = { target, path: [probe, target] }
  fx.crack(tour, 100, remote, 'first')
  const checks = scene.children.map(observeDisposal)
  assert.equal(checks.length, 2)
  fx.advance(0.54, probe)
  assert.deepEqual(launches, [])
  fx.advance(0.02, probe)
  fx.advance(0.1, probe)
  assert.deepEqual(launches, [[target, 'first']])
  fx.advance(1, probe)
  fx.clear()
  for (const check of checks) check()
  fx.crack(tour, 100, remote, 'cancelled')
  fx.clear()
  fx.advance(1, probe)
  assert.equal(scene.children.length, 0)
  assert.equal(launches.length, 1)
})

test('replacing the probe releases its old ring and clearing labels preserves the new probe', () => {
  const scene = new T.Scene()
  const pins = createTutorialPins(scene, { replaceChildren() {} }, {})
  pins.setProbe(tour, 100, probe)
  const check = observeDisposal(scene.children[0])
  const next = { x: 5, z: 1 }
  pins.setProbe(tour, 100, next)
  check()
  pins.clearPins()
  assert.deepEqual(pins.points(tour, 100, next), [{ x: 5, y: 5.6, z: 1, r: 3.4 }])
  const checkNext = observeDisposal(scene.children[0])
  pins.clear()
  pins.clear()
  checkNext()
  assert.equal(scene.children.length, 0)
})

test('overlapping labels separate, follow the camera and release their rings on rebuild', (t) => {
  const elements = []
  const container = {
    append(el) {
      elements.push(el)
    },
    replaceChildren() {
      elements.length = 0
    },
  }
  const doc = {
    createElement: () => ({ style: {}, dataset: {}, append() {} }),
    querySelector: () => null,
  }
  for (const [key, value] of Object.entries({ document: doc, innerWidth: 800, innerHeight: 600 })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key)
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original)
      else delete globalThis[key]
    })
    globalThis[key] = value
  }
  const scene = new T.Scene()
  const pins = createTutorialPins(scene, container, {
    getBoundingClientRect: () => ({ height: 0 }),
  })
  const camera = new T.PerspectiveCamera(60, 4 / 3, 0.1, 100)
  camera.position.set(0, 1.6, 10)
  camera.updateMatrixWorld()
  const pin = { x: 0, z: 0, labelKey: 'tut.ch1', detailKey: 'tut.ch2' }
  pins.rebuild(tour, 100, [pin, pin])
  const rings = scene.children[0]
  let disposed = 0
  for (const ring of rings.children) {
    ring.geometry.addEventListener('dispose', () => disposed++)
    ring.material.addEventListener('dispose', () => disposed++)
  }
  pins.render(camera, 0)
  assert.deepEqual(
    elements.map((el) => el.style.top),
    ['300px', '254px'],
  )
  camera.position.x = 100
  camera.updateMatrixWorld()
  pins.render(camera, 1)
  assert.ok(elements.every((el) => el.hidden))
  camera.position.x = 0
  camera.updateMatrixWorld()
  pins.render(camera, 2)
  assert.deepEqual(
    elements.map((el) => el.style.top),
    ['300px', '254px'],
  )
  pins.rebuild(tour, 100, [])
  assert.equal(elements.length, 0)
  assert.equal(rings.parent, null)
  assert.equal(disposed, 4)
})

test('shape guides follow the terrain clear of the piste and leave with the lesson', async (t) => {
  const { createTutorialFixture } = await import('./helpers/tutorial-bridge-fixture.js')
  const { tutorial, app, el, riskState } = await createTutorialFixture(t)
  tutorial.enter(2)
  el('tutUnderstand').click()
  const index = tutorialSteps.findIndex((step) => step.id === 'shape')
  for (let i = 0; i < index; i++) el('tutNext').click()
  const { pins, probe } = tutorialSteps[index]
  const terrain = tutorial.tour
  const rib = pins.find((p) => p.axis === 'across')
  const group = app.scene.children.find(
    (g) => g.children.length === pins.length && g.children.some((c) => c.isLine),
  )
  const disposed = []
  for (const [i, pin] of pins.entries()) {
    if (!pin.axis) continue
    const guide = group.children[i]
    assert.ok(guide.isMesh)
    const { x, z } = terrain.landmarks[pin.at]
    const { dx, dz } = terrain.slope(x, z)
    const down = new T.Vector2(-dx, -dz).normalize()
    const points = guide.geometry.getAttribute('position')
    const along = []
    for (let j = 0; j < points.count; j++) {
      const px = points.getX(j),
        pz = points.getZ(j)
      const offset = new T.Vector2(px - x, pz - z)
      along.push(offset.dot(down))
      if (pin === rib) {
        assert.equal(terrain.piste(px, pz), 0)
        assert.equal(terrain.forest(px, pz), 0)
      }
    }
    if (pin === rib) assert.ok(along.every((d) => Math.abs(d) < pin.radius / 2))
    else assert.ok(Math.max(...along) > pin.radius * 0.9)
    for (const resource of [guide.geometry, guide.material])
      resource.addEventListener('dispose', () => disposed.push(resource))
  }
  assert.deepEqual(tutorial.probe, terrain.landmarks[probe])
  el('tutAction').click()
  assert.deepEqual(tutorial.probe, terrain.landmarks[rib.at])
  el('tutAction2').click()
  assert.equal(riskState.view, 1)
  assert.deepEqual(tutorial.probe, terrain.landmarks[rib.at])
  el('tutAction').click()
  assert.deepEqual(tutorial.probe, terrain.landmarks[probe])
  assert.equal(disposed.length, 0)
  el('tutNext').click()
  assert.equal(group.parent, null)
  assert.equal(disposed.length, 4)
  assert.equal(riskState.factors.wind, true)
})

test('tutorial chapters reuse their props and release private resources on exit', async (t) => {
  const { createTutorialFixture } = await import('./helpers/tutorial-bridge-fixture.js')
  const { applyFoliageParams } = await import('../src/render/trees/materials.js')
  const { tutorial, app } = await createTutorialFixture(t)
  tutorial.enter(2)
  const props = app.scene.children.find((group) =>
    group.children.some((child) => child.isInstancedMesh),
  )
  const plunger = app.scene.children.find((group) =>
    group.children.some((child) => child.geometry?.type === 'ConeGeometry'),
  )
  const foliage = props.children.find(
    (mesh) => mesh.material.userData.lodStep !== undefined,
  ).material
  const bark = props.children.find((mesh) => mesh.material.name === 'Fir bark PBR').material
  const owned = new Set([
    foliage,
    foliage.map,
    foliage.normalMap,
    ...props.children,
    ...props.children.map((mesh) => mesh.geometry),
    ...plunger.children.flatMap((mesh) => [mesh.geometry, mesh.material]),
  ])
  const disposed = []
  for (const resource of [...owned, bark])
    resource.addEventListener('dispose', () => disposed.push(resource))
  tutorial.setChapter(1)
  assert.equal(props.parent, null)
  assert.equal(plunger.parent, null)
  tutorial.setChapter(2)
  assert.equal(props.parent, app.scene)
  assert.equal(plunger.parent, app.scene)
  assert.equal(disposed.length, 0)
  tutorial.leave()
  assert.equal(disposed.length, owned.size)
  assert.ok([...owned].every((resource) => disposed.includes(resource)))
  foliage.alphaTest = 0.01
  applyFoliageParams()
  assert.equal(foliage.alphaTest, 0.01, 'released foliage must leave the live material registry')
})
