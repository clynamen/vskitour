import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as T from 'three'
import { halfWidth, mapLength } from '../src/sim/mountain.js'
import { createSkierSession } from '../src/sim/session.js'
import { motion } from '../src/sim/slope.js'
import { terrainMotionState, uphillBearingFor } from '../src/ui/skier-controller.js'
import { clampTourOffset, createTourCollisions } from '../src/ui/tour-collisions.js'
import { withStubDocument } from './helpers/dom-stub.js'

test('clampTourOffset enforces Real Tour, Tutorial, and generated mountain bounds', () => {
  const pos = new T.Vector2(500, -500)
  clampTourOffset({ real: true, ox: 200, oz: 150, size: 1000 }, pos)
  assert.deepEqual({ x: pos.x, y: pos.y }, { x: 200, y: -500 })

  pos.set(-1200, -900)
  clampTourOffset({ real: true, ox: 200, oz: 150, size: 1000 }, pos)
  assert.deepEqual({ x: pos.x, y: pos.y }, { x: -800, y: -850 })

  pos.set(250, -80)
  clampTourOffset({ tutorial: true }, pos)
  assert.deepEqual({ x: pos.x, y: pos.y }, { x: 100, y: -36 })

  pos.set(-250, 300)
  clampTourOffset({ tutorial: true }, pos)
  assert.deepEqual({ x: pos.x, y: pos.y }, { x: -100, y: 164 })

  pos.set(999, -999)
  clampTourOffset({}, pos)
  assert.deepEqual({ x: pos.x, y: pos.y }, { x: halfWidth + 8, y: -8 })

  pos.set(-999, 999)
  clampTourOffset({}, pos)
  assert.deepEqual({ x: pos.x, y: pos.y }, { x: -(halfWidth + 8), y: mapLength + 8 })
})

test('uphillBearingFor and terrainMotionState project local tour slopes onto ski heading', () => {
  assert.equal(uphillBearingFor(null, { dx: 0.4, dz: 0.2 }), 0)
  assert.deepEqual(terrainMotionState(20, 0.5, null, null), motion(20, 0.5))

  // Slope rising to the east (dx > 0, dz = 0): uphill bearing is +1 (east).
  const eastUphill = uphillBearingFor({ real: true }, { dx: 0.5, dz: 0 })
  assert.ok(Math.abs(eastUphill - 1) < 1e-6, `expected east uphill bearing ~1, got ${eastUphill}`)

  const facingEast = terrainMotionState(26, 1, { real: true }, { dx: 0.5, dz: 0 })
  assert.ok(Math.abs(facingEast.rise - 0.5) < 1e-6)
  assert.ok(Math.abs(facingEast.bank) < 1e-6)

  const facingNorth = terrainMotionState(26, 0, { real: true }, { dx: 0.5, dz: 0 })
  assert.ok(Math.abs(facingNorth.rise) < 1e-6)
  assert.ok(Math.abs(facingNorth.bank + 0.5) < 1e-6)
})

test('createTourCollisions picks earliest obstacle hit and separates slow stops from fast falls', () => {
  withStubDocument(['speed', 'event'], (els) => {
    const s = createSkierSession(true)
    s.downhill = true
    s.terrainSlope = { dx: 0, dz: -0.35, angle: 19.3 }
    s.tour = {
      real: true,
      ox: 500,
      oz: 500,
      size: 1000,
      hit: () => ({ t: 0.6, tree: { x: 6, z: 0 } }),
      sample: (x, z) => -0.35 * z + 0 * x,
    }

    const offset = new T.Vector2(-10, 0)
    const calls = { stopFollowing: 0, caught: 0, tracks: [], notes: [], travel: 0, readSurface: 0 }
    const snow = {
      offset,
      nearbyFirs: [],
      rockHit: () => ({ t: 0.4, stone: { x: 4, z: 0, radius: 0.8, height: 1.4 } }),
      follow() {},
    }
    const collisions = createTourCollisions({
      session: s,
      weather: { burst() {} },
      snow,
      effects: { reset() {} },
      telemetry: { track: (name, data) => calls.tracks.push({ name, data }) },
      skier: { stopFollowing: () => calls.stopFollowing++ },
      hud: {
        travel: () => calls.travel++,
        note: (text) => calls.notes.push(text),
      },
      avalanches: {
        catchSkier(event, impact) {
          calls.caught++
          s.caught = { event, impact }
        },
      },
      world: { readSurface: () => calls.readSurface++ },
    })

    // Slow hit (< 3 m/s): stops at earlier rock hit (t=0.4), does not trigger a fall.
    s.run.speed = 2.0
    collisions.followTour(0, 0, 0.1)
    assert.ok(Math.abs(offset.x - -3.99) < 1e-6, `expected clip at rock t=0.399, got ${offset.x}`)
    assert.equal(calls.stopFollowing, 1)
    assert.equal(calls.caught, 0)
    assert.equal(s.run.speed, 0)
    assert.equal(els.get('speed').textContent, '0')
    assert.equal(calls.tracks[0].name, 'impact')
    assert.equal(calls.tracks[0].data.obstacle, 'Rock')
    assert.equal(calls.tracks[0].data.fell, false)
    assert.equal(calls.notes.length, 1)
    assert.equal(calls.travel, 1)
    assert.equal(calls.readSurface, 1)

    // Fast hit (>= 3 m/s) against tree when no rock is hit: catches skier & announces impact.
    snow.rockHit = () => null
    offset.set(-10, 0)
    s.run.speed = 8.0
    collisions.followTour(0, 0, 0.1)
    assert.ok(Math.abs(offset.x - -5.99) < 1e-6, `expected clip at tree t=0.599, got ${offset.x}`)
    assert.equal(calls.caught, 1)
    assert.equal(s.caught.obstacle, 'Tree')
    assert.equal(els.get('event').hidden, false)
    assert.equal(calls.tracks[1].data.obstacle, 'Tree')
    assert.equal(calls.tracks[1].data.fell, true)

    // Secondary rebound while already caught in an impact tumble clears crossing flag.
    s.caught.impact.crossing = true
    offset.set(-10, 0)
    collisions.followTour(0, 0, 0.1)
    assert.equal(s.caught.impact.crossing, false)
    assert.equal(calls.caught, 1)
  })
})
