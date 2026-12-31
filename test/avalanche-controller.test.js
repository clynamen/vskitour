import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Vector2, Vector3 } from 'three'
import { createAvalancheController } from '../src/ui/avalanche-controller.js'
import { release, routeSlide } from '../src/sim/avalanche-sim.js'
import { makeRandom } from '../src/sim/random.js'
import { sanitizeFx } from '../worker/index.js'
import { createSkierSession } from '../src/sim/session.js'

function fixture(t) {
  const previous = globalThis.document
  const elements = new Map()
  globalThis.document = {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, { style: { removeProperty() {} } })
      return elements.get(id)
    },
  }
  t.after(() => {
    globalThis.document = previous
  })
  const s = createSkierSession(false)
  s.update({
    tour: {},
    degrees: 31.049,
    terrainSlope: { dx: -Math.sin(0.1234), dz: -Math.cos(0.1234) },
    face: 1,
    turn: { elapsed: 0.5 },
  })
  s.updateRun({ angle: 0 })
  const calls = { models: [], events: [], cancelled: 0, stopped: 0 }
  const snow = { offset: new Vector2(2.123, -3.456), ledger: { bed: new Map() } }
  const slideFX = {
    stop() {},
    trigger(deg, origin, yaw, options) {
      const random = makeRandom(options.seed)
      const model = release(deg, { ...options, yaw, random, maxWidth: 60 })
      const path = routeSlide(model, (x, z) => -z * 0.6 + x * 0.01)
      calls.models.push({ model, path, origin: origin.clone() })
      return { ...model, ...path, name: 'Slide', dist: path.dist, stats: {} }
    },
  }
  const skier = {
    finishJump() {},
    stopFollowing() {
      calls.stopped++
    },
    cancelKick() {
      calls.cancelled++
      s.update({ turn: null })
    },
  }
  const controller = createAvalancheController({
    session: s,
    snow,
    slideFX,
    skier,
    feet: new Vector3(12.345, 0, 7.891),
    stride: { ragdoll: () => ({}) },
    effects: { reset() {} },
    drive: { clear() {} },
    telemetry: { track() {} },
    multiplayer: {
      sendFx(fx) {
        calls.events.push(fx)
      },
    },
    riskUI: { wind: [-0.7071, 0.7071], scenario: 'drifted', sampleRiskAtSkis: () => ({}) },
    hud: { setPlayback() {}, lockMovement() {}, updatePanel() {} },
    compact: { matches: false },
    getTutorial: () => null,
    startWorld() {},
  })
  return { s, calls, controller }
}

test('local avalanche and sanitized replay use the same seeded release and path', (t) => {
  const { calls, controller } = fixture(t)
  const random = Math.random
  Math.random = () => 198 / 4294967296
  try {
    controller.triggerSlide('slab')
  } finally {
    Math.random = random
  }
  const wire = sanitizeFx(JSON.parse(JSON.stringify(calls.events[0])))
  assert.deepEqual(wire, calls.events[0])
  controller.remoteFx(wire, { name: 'Peer' })
  const [local, remote] = calls.models
  assert.equal(local.model.kind, remote.model.kind)
  assert.equal(local.model.width, remote.model.width)
  assert.deepEqual(local.path, remote.path)
  assert.deepEqual(local.origin, remote.origin)
})

test('capture cancels manual and following kick turns before recovery', (t) => {
  const { s, calls, controller } = fixture(t)
  for (const following of [false, true]) {
    s.follower = following
    s.turn = { elapsed: 0.5 }
    controller.catchSkier({ front: 1, strength: 0.5, name: 'Slide', dist: 5 })
    assert.equal(s.turn, null)
    controller.releaseSkier()
    assert.equal(s.turn, null)
    assert.equal(s.caught, null)
  }
  assert.equal(calls.cancelled, 2)
  assert.equal(calls.stopped, 1)
})
