import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Vector2, Vector3 } from 'three'
import { createSkierSession } from '../src/sim/session.js'
import { createSkierSimulator } from '../src/ui/skier-simulator.js'

test('practice steps count positive travel in both directions and retain signed rise', (t) => {
  const previous = globalThis.document
  globalThis.document = { getElementById: () => ({ hidden: true, style: { removeProperty() {} } }) }
  t.after(() => {
    globalThis.document = previous
  })
  const session = createSkierSession(true)
  session.setPracticeSlope(20)
  session.running = true
  session.playback = 1
  const travels = []
  const stride = Object.assign(() => new Vector3(), {
    support() {},
    settle() {},
    contacts() {},
    trace() {},
  })
  const snow = {
    offset: new Vector2(),
    move() {},
    moveRocks() {},
    tracks: { interrupt() {} },
    height: () => 0,
    change: () => 0,
    cover: () => 0,
  }
  const sim = createSkierSimulator({
    session,
    snow,
    stride,
    feet: new Vector3(),
    slideFX: { advance: () => null },
    effects: { climb() {} },
    drive: { read: () => ({}), sprinting: () => false },
    skier: { driveAscent() {}, syncJumpUI() {} },
    hud: {
      travel: (distance, rise) => travels.push({ distance, rise }),
      skatingTerrain: () => false,
    },
    riskUI: { sampleSnow() {} },
    world: { advanceParty() {} },
    avalanches: {},
    collisions: {},
    tutorial: {},
    perf: {},
    compact: {},
  })
  session.pace = 1
  sim.step(0.1, false)
  session.pace = -1
  sim.step(0.1, false)
  assert.ok(travels[0].distance > 0)
  assert.equal(travels[0].distance, travels[1].distance)
  assert.ok(travels[0].rise > 0)
  assert.equal(travels[0].rise, -travels[1].rise)
})
