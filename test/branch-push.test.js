import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BufferGeometry, InstancedMesh, Matrix4, Object3D, Vector3 } from 'three'
import { crownProfile, fir, firMaterial } from '../src/render/trees.js'
import { branchPushes, pushDataAttribute } from '../src/render/trees/push.js'
import { canopyReach, createTourCollisions } from '../src/ui/tour-collisions.js'

// A minimal nearbyFirs-style entry: own crown geometry with a live pushData
// attribute, one instance at a known matrix.
function fakeTree(index = 0, count = 4, matrix = new Matrix4().makeTranslation(1, 2, 3)) {
  const geometry = new BufferGeometry()
  geometry.setAttribute('pushData', pushDataAttribute(count))
  const mesh = new InstancedMesh(geometry, undefined, count)
  mesh.setMatrixAt(index, matrix)
  return { mesh, index, matrix: matrix.clone(), geometry }
}

const bend = (tree) => tree.geometry.getAttribute('pushData').getZ(tree.index)

test('branch push holds the contact target, then overshoots elastically and settles', () => {
  const pushes = branchPushes()
  const tree = fakeTree()
  const attr = tree.geometry.getAttribute('pushData')
  // Hold contact for 2 s: the bend converges on the target and the shove
  // direction and contact height are written alongside it.
  for (let i = 0; i < 40; i++) {
    pushes.beginFrame()
    pushes.touch(tree, 3, 0, 0.3, 0.08)
    pushes.advance(0.05)
  }
  assert.ok(Math.abs(bend(tree) - 0.08) < 0.01, `held bend ${bend(tree)} near target`)
  assert.ok(Math.abs(attr.getX(tree.index) - 1) < 1e-6, 'shove direction normalized')
  assert.ok(Math.abs(attr.getW(tree.index) - 0.3) < 1e-6, 'contact height written')
  // Release: the underdamped spring swings back past rest (elastic) before
  // settling, then zeroes the slot and releases it.
  let overshoot = 0
  for (let i = 0; i < 80; i++) {
    pushes.beginFrame()
    pushes.advance(0.05)
    overshoot = Math.min(overshoot, bend(tree))
  }
  assert.ok(overshoot < -0.01, `elastic overshoot below rest, got ${overshoot}`)
  assert.equal(bend(tree), 0)
  assert.equal(attr.getX(tree.index), 0)
  // Settled slots stay quiet: further frames write nothing.
  const version = attr.version
  pushes.beginFrame()
  pushes.advance(0.05)
  assert.equal(attr.version, version)
})

test('branch push survives float32 rounding at high elevation', () => {
  const pushes = branchPushes()
  const tree = fakeTree(0, 4, new Matrix4().makeTranslation(1, 3000.00011, 2))
  pushes.beginFrame()
  pushes.touch(tree, 1, 0, 0.3, 0.08)
  for (let i = 0; i < 10; i++) {
    pushes.beginFrame()
    pushes.touch(tree, 1, 0, 0.3, 0.08)
    pushes.advance(0.05)
  }
  assert.ok(bend(tree) > 0.01, 'push still active after float32 round-trips')
})

test('a travel rebuild that reassigns the instance slot cancels the push', () => {
  const pushes = branchPushes()
  const tree = fakeTree()
  const attr = tree.geometry.getAttribute('pushData')
  pushes.beginFrame()
  pushes.touch(tree, 1, 0, 0.3, 0.08)
  pushes.advance(0.05)
  assert.notEqual(bend(tree), 0)
  // The 8 m rebuild puts a different tree in the slot.
  tree.mesh.setMatrixAt(tree.index, new Matrix4().makeTranslation(50, 0, 0))
  pushes.beginFrame()
  pushes.advance(0.05)
  assert.equal(bend(tree), 0)
  assert.equal(attr.getX(tree.index), 0)
  pushes.advance(0.05)
  assert.equal(bend(tree), 0)
})

test('the pool recycles the oldest slot when full and clears its bend', () => {
  const pushes = branchPushes()
  const trees = Array.from({ length: 10 }, () => fakeTree())
  for (const tree of trees) {
    pushes.beginFrame()
    pushes.touch(tree, 1, 0, 0.3, 0.08)
    pushes.advance(0.016)
  }
  // 10 touches over a pool of 8: the two oldest were recycled and zeroed.
  assert.equal(bend(trees[0]), 0)
  assert.equal(trees[0].geometry.getAttribute('pushData').getX(0), 0)
  assert.equal(bend(trees[1]), 0)
  // The most recent touch holds a live slot with its shove direction.
  assert.notEqual(trees[9].geometry.getAttribute('pushData').getX(0), 0)
})

test('a brushed tree re-excites its existing spring instead of restarting', () => {
  const pushes = branchPushes()
  const tree = fakeTree()
  pushes.beginFrame()
  pushes.touch(tree, 1, 0, 0.3, 0.08)
  for (let i = 0; i < 20; i++) {
    pushes.beginFrame()
    pushes.touch(tree, 1, 0, 0.3, 0.08)
    pushes.advance(0.05)
  }
  const held = bend(tree)
  // A second brush mid-hold keeps the same slot and keeps bending.
  pushes.beginFrame()
  pushes.touch(tree, 0, 1, 0.5, 0.1)
  pushes.advance(0.05)
  assert.ok(bend(tree) > held - 0.02, 'spring continues from its current state')
  assert.ok(Math.abs(tree.geometry.getAttribute('pushData').getW(tree.index) - 0.5) < 1e-6)
})

test('touch reports fresh contacts only on the leading edge', () => {
  const pushes = branchPushes()
  const tree = fakeTree()
  pushes.beginFrame()
  assert.equal(pushes.touch(tree, 1, 0, 0.3, 0.08), true)
  pushes.advance(0.05)
  pushes.beginFrame()
  assert.equal(pushes.touch(tree, 1, 0, 0.3, 0.08), false)
  pushes.advance(0.05)
  // Contact ends for a frame, then the skier brushes the same tree again.
  pushes.beginFrame()
  pushes.advance(0.05)
  pushes.beginFrame()
  assert.equal(pushes.touch(tree, 1, 0, 0.3, 0.08), true)
})

test('sway shaders declare the pushData attribute and the branch bend', () => {
  // Supply an atlas so this check runs without a canvas or WebGL context.
  const atlas = { userData: {} }
  const material = firMaterial(true, false, atlas)
  const shader = {
    uniforms: {},
    vertexShader: '#include <begin_vertex>',
    fragmentShader: '',
  }
  material.onBeforeCompile(shader)
  assert.match(shader.vertexShader, /attribute vec4 pushData/)
  assert.match(shader.vertexShader, /pushBend/)
  assert.match(shader.vertexShader, /#ifdef USE_INSTANCING/)
  material.dispose()
})

// Integration: drive the real detectBrushes through createTourCollisions with
// nearbyFirs entries shaped exactly like treeBatches builds them.
function brushHarness(skierMapX, loads = []) {
  const dummy = new Object3D()
  dummy.position.set(10, 1000, 0)
  dummy.rotation.y = 0.5
  dummy.scale.set(6, 6, 6)
  dummy.updateMatrix()
  const geometry = fir(0, 0)
  geometry.setAttribute('pushData', pushDataAttribute(4))
  const mesh = new InstancedMesh(geometry, undefined, 4)
  mesh.setMatrixAt(0, dummy.matrix)
  const entry = {
    matrix: dummy.matrix.clone(),
    loads,
    mesh,
    index: 0,
    variant: 0,
    spread: 6,
    h: 6,
  }
  const bursts = []
  const snow = { offset: { x: -skierMapX, y: 0 }, nearbyFirs: [entry] }
  const session = { tour: { real: true, sample: () => 1000 }, caught: null, gameOver: false }
  const collisions = createTourCollisions({
    session,
    weather: { burst: (...args) => bursts.push(args) },
    snow,
    effects: {},
    telemetry: { track() {} },
    skier: { stopFollowing() {} },
    hud: { note() {} },
    avalanches: {},
    world: {},
  })
  return { collisions, snow, entry, bursts, attr: geometry.getAttribute('pushData') }
}

test('brushing a crown bends it, holds while near, and settles after leaving', () => {
  // Skier 1 m west of a 6 m fir: inside the canopy at skier height.
  const { collisions, snow, attr } = brushHarness(9)
  for (let i = 0; i < 10; i++) collisions.advanceEffects(0.05)
  assert.ok(attr.getZ(0) > 0.02, `bend grows while in contact, got ${attr.getZ(0)}`)
  assert.ok(Math.abs(attr.getX(0) - 1) < 1e-6, 'shove direction away from the skier')
  // Ski away: the contact clears and the spring settles back to exact zeros.
  snow.offset.x = -20
  for (let i = 0; i < 80; i++) collisions.advanceEffects(0.05)
  assert.equal(attr.getZ(0), 0)
  assert.equal(attr.getX(0), 0)
})

test('a deep first brush sheds snow once, continued contact does not re-trigger', () => {
  // Skier 0.8 m from the trunk: penetration alone pushes the target bend past
  // the shed threshold even at zero speed.
  const loads = [new Vector3(0.1, 0.3, 0)]
  const { collisions, snow, entry, bursts } = brushHarness(9.2, loads)
  collisions.advanceEffects(0.05)
  assert.equal(bursts.length, 1)
  assert.equal(bursts[0][0], entry.matrix)
  assert.equal(bursts[0][1], loads)
  assert.equal(bursts[0][2], 0.5)
  // Standing still inside the canopy keeps the contact but never re-sheds.
  for (let i = 0; i < 5; i++) collisions.advanceEffects(0.05)
  assert.equal(bursts.length, 1)
  // Leaving and brushing again is a new leading edge.
  snow.offset.x = -20
  collisions.advanceEffects(0.05)
  snow.offset.x = -9.2
  collisions.advanceEffects(0.05)
  assert.equal(bursts.length, 2)
})

test('open terrain and non-real tours never register pushes', () => {
  const { collisions, snow, attr, bursts } = brushHarness(100)
  for (let i = 0; i < 10; i++) collisions.advanceEffects(0.05)
  assert.equal(attr.getZ(0), 0)
  assert.equal(bursts.length, 0)
  // A generated (non-real) tour early-outs even with firs present.
  snow.nearbyFirs.length = 0
  collisions.advanceEffects(0.05)
  assert.equal(attr.getZ(0), 0)
})

test('canopy reach tracks the true branch envelope at ski height', () => {
  // Ground truth: the widest fir() vertex inside the skier's feet-to-head
  // band, per tree size and variant. A single-height model at mid-body
  // returns 0 for most trees (whorl attachments sit above ski height while
  // drooping tips hang into the band) — the band model must not.
  for (const h of [7, 12, 18]) {
    for (let v = 0; v < 3; v++) {
      const pos = fir(v, 0).attributes.position
      const tHead = 1.8 / h
      let trueReach = 0
      for (let i = 0; i < pos.count; i++) {
        const y = pos.getY(i)
        if (y < 0 || y > tHead) continue
        trueReach = Math.max(trueReach, Math.hypot(pos.getX(i), pos.getZ(i)))
      }
      trueReach *= h // spread ≈ h
      const model = canopyReach(crownProfile[v], 0, tHead, h)
      assert.ok(model > 0, `h=${h} v=${v}: model must see the canopy`)
      const ratio = model / trueReach
      assert.ok(
        ratio > 0.8 && ratio < 1.15,
        `h=${h} v=${v}: model ${model.toFixed(2)} m vs true ${trueReach.toFixed(2)} m`,
      )
    }
  }
  // Above the treetop, or a band far below the drooping tips: no contact.
  assert.equal(canopyReach(crownProfile[0], 1.2, 1.4, 10), 0)
  assert.equal(canopyReach(crownProfile[1], 0, 0.018, 100), 0)
})
