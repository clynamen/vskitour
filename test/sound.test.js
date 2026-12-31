import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createSkierSession } from '../src/sim/session.js'
import { snowMix } from '../src/ui/sound.js'

test('ski audio follows stride, speed and edges and drops out in midair', () => {
  const s = createSkierSession(true)
  assert.equal(snowMix(s).glide, 0)
  s.pace = 1
  s.t = 0
  const quiet = snowMix(s)
  s.t = Math.PI / 2
  assert.ok(snowMix(s).glide > quiet.glide)
  s.downhill = true
  assert.equal(snowMix(s).glide, 0)
  s.run.speed = 3
  const slow = snowMix(s)
  s.run.speed = 16
  const fast = snowMix(s)
  assert.ok(fast.rate > slow.rate && fast.glide > slow.glide)
  s.run.angle = Math.PI / 2
  assert.ok(snowMix(s).glide > fast.glide)
  s.jump = { height: 1 }
  assert.equal(snowMix(s).glide, 0)
  assert.ok(snowMix(s, { zoom: 1 }).flow > 0)
})

test('fall scrapes fade as the skier stops sliding', () => {
  const s = createSkierSession()
  s.forceSlip()
  assert.ok(snowMix(s).glide > 0)
  s.slip = 2
  assert.equal(snowMix(s).glide, 0)
  s.caught = { impact: { speed: 4 } }
  assert.ok(snowMix(s).glide > 0)
  s.caught.impact.speed = 0
  assert.equal(snowMix(s).glide, 0)
})
