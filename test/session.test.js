import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  createSkierSession,
  SESSION_SNAPSHOT_FIELDS,
  SESSION_SNAPSHOT_VERSION,
} from '../src/sim/session.js'

test('createSkierSession tracks derived mode, interaction guards, resets, and pose packets', () => {
  const s = createSkierSession(false)
  assert.equal(s.mode, 'ascent')
  assert.equal(s.canInteract, true)
  assert.equal(s.sliding, false)
  assert.equal(s.worldTag, 'local_testing')
  assert.equal(s.buildLocalPose(0, 0), null)

  s.resetForWorld({ id: 'sudelfeld', real: true })
  assert.equal(s.worldTag, 'real:sudelfeld')
  s.setHeading(0.5, 0.8)
  assert.equal(s.face, 0.5)
  assert.equal(s.pace, 0.8)

  const ascentPose = s.buildLocalPose(-10, 25)
  assert.deepEqual(ascentPose, { x: 10, z: -25, h: 0.5, m: 'a', p: 0.8, ph: s.t })

  s.forceSlip(0.25)
  assert.equal(s.mode, 'slip')
  assert.equal(s.canInteract, false)
  assert.equal(s.buildLocalPose(-10, 25).m, 'f')

  s.clearSlip()
  assert.equal(s.mode, 'ascent')
  assert.equal(s.canInteract, true)

  s.resetForModeSwitch(true)
  assert.equal(s.mode, 'downhill')
  assert.equal(s.downhill, true)
  assert.equal(s.buildLocalPose(-10, 25).m, 'd')

  s.slideReport = { stats: {}, name: 'Wide slab' }
  s.reportUntil = Infinity
  assert.equal(s.sliding, true)

  const snap = s.capture()
  assert.equal(snap.downhill, true)
  assert.equal(snap.tour.id, 'sudelfeld')

  s.resetForWorld({ tutorial: true })
  assert.equal(s.buildLocalPose(0, 0), null)
})

test('downhill pose defines a stationary heading and owned presentation fields', () => {
  const s = createSkierSession(true)
  s.resetForWorld({ id: 'sudelfeld', real: true })
  s.setHeading(1, 0) // face east (+x)
  s.resetForModeSwitch(true)
  const pose = s.buildLocalPose(0, 0)
  assert.equal(pose.m, 'd')
  assert.ok(Number.isFinite(pose.h), 'heading must survive JSON serialization')
  // Facing east maps to a downhill yaw of π/2 (forward = (sin yaw, cos yaw)).
  assert.ok(Math.abs(pose.h - Math.PI / 2) < 1e-9)
  assert.equal(JSON.parse(JSON.stringify(pose)).h, pose.h)
  // A fresh run carries defined, neutral presentation fields.
  assert.equal(pose.pu, 0)
  assert.equal(pose.li, 0)
  assert.equal(pose.tk, 0)
  assert.equal(pose.ps, -1)
  assert.equal(pose.sp, 0)

  // The stepped descend owns the derived fields on the persistent run.
  s.setPracticeSlope(30)
  const slope = { dx: 0, dz: -Math.tan(Math.PI / 6) }
  const frame = s.stepDescent(1 / 60, { forward: true, steer: 0, brake: false }, slope)
  assert.equal(frame.tuck, true)
  assert.equal(s.run.push, frame.push)
  assert.equal(s.run.lift, frame.lift)
  assert.equal(s.run.tuck, frame.tuck)
  const stepped = s.buildLocalPose(0, 0)
  assert.equal(stepped.h, frame.yaw)
  assert.equal(stepped.tk, 1)

  // Mode switches reset the presentation fields with the run.
  s.resetForModeSwitch(false)
  s.resetForModeSwitch(true)
  const fresh = s.buildLocalPose(0, 0)
  assert.equal(fresh.pu, 0)
  assert.equal(fresh.li, 0)
  assert.equal(fresh.tk, 0)
})

test('persistent snapshots round-trip every field and detach plain nested records', () => {
  const s = createSkierSession(true)
  const tour = { id: 'snapshot', real: true }
  s.update({
    tour,
    terrainSlope: { dx: 0.1, dz: -0.2, angle: 17 },
    running: false,
    manual: true,
    downhill: true,
    playback: 7,
    degrees: 27,
    turnStyle: 'wide',
    face: 1,
    heading: 1,
    requested: -1,
    pace: -0.5,
    stopped: true,
    t: 4.2,
    distance: 100,
    vertical: -20,
    arrived: true,
    arrivedTracked: true,
    manualView: true,
    followYaw: 2.3,
    state: { grade: 0.4, nested: { label: 'original' } },
    run: { ...s.run, speed: 8, yaw: 1.25 },
  })

  const snapshot = s.capture()
  assert.equal(snapshot.version, SESSION_SNAPSHOT_VERSION)
  assert.deepEqual(
    Object.keys(snapshot).sort(),
    [...SESSION_SNAPSHOT_FIELDS, 'version'].sort(),
    'capture must include the complete declared persistent schema',
  )

  s.update({
    tour: null,
    terrainSlope: null,
    running: true,
    manual: false,
    downhill: false,
    playback: 50,
    degrees: 1,
    turnStyle: 'short',
    face: 0,
    heading: 0,
    requested: 0,
    pace: 0,
    stopped: false,
    t: 0,
    distance: 0,
    vertical: 0,
    arrived: false,
    arrivedTracked: false,
    manualView: false,
    followYaw: 0,
    state: { grade: 0, nested: { label: 'changed' } },
    run: { ...s.run, speed: 99, yaw: 0 },
  })
  s.restoreSnapshot(snapshot)

  for (const field of SESSION_SNAPSHOT_FIELDS) {
    if (field === 'tour') assert.strictEqual(s[field], tour)
    else assert.deepEqual(s[field], snapshot[field], field)
  }
  assert.notStrictEqual(s.run, snapshot.run)
  assert.notStrictEqual(s.state, snapshot.state)
  assert.notStrictEqual(s.state.nested, snapshot.state.nested)

  snapshot.run.speed = 1234
  snapshot.state.nested.label = 'snapshot changed'
  assert.equal(s.run.speed, 8)
  assert.equal(s.state.nested.label, 'original')
})

test('session patches and snapshots reject unknown or incomplete data', () => {
  const s = createSkierSession()
  const snapshot = s.capture()
  const missing = { ...snapshot }
  delete missing.run
  assert.throws(() => s.restoreSnapshot(missing), /missing run/)
  assert.throws(() => s.restoreSnapshot({ ...snapshot, unexpected: true }), /Unknown.*unexpected/)
  assert.throws(() => s.restoreSnapshot({ ...snapshot, version: 999 }), /Unsupported/)
  assert.throws(() => s.update({ unexpected: true }), /Unknown session field/)
  assert.throws(() => s.updateRun({ unexpected: true }), /Unknown run field/)
})
