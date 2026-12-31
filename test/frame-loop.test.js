import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as T from 'three'
import { createFrameLoop, selectFrameView } from '../src/ui/frame-loop.js'
import { stepSimulation } from '../src/ui/frame-gameplay.js'
import { createArrivalTracker } from '../src/ui/frame-arrival.js'
import { createFramePresentation } from '../src/ui/frame-presentation.js'
import { createSkierSession } from '../src/sim/session.js'

test('overlapping views select exactly one scene in priority order', () => {
  const order = ['waitingToStart', 'path', 'diorama', 'freeCamera', 'studio', 'covered', 'gameOver']
  const flags = Object.fromEntries(order.map((key) => [key, true]))
  for (const [i, view] of [
    'loading',
    'path',
    'diorama',
    'freeCamera',
    'studio',
    'paused',
    'paused',
  ].entries()) {
    assert.equal(selectFrameView(flags), view)
    flags[order[i]] = false
  }
  assert.equal(selectFrameView(flags), 'gameplay')
})

test('the loop caps elapsed time, consumes resizes selectively and updates search after play', () => {
  const calls = []
  let tick
  const graphics = {
    resized: true,
    clearResized() {
      this.resized = false
    },
    renderer: {
      setAnimationLoop(fn) {
        tick = fn
      },
    },
  }
  const pathEditor = { active: true, render: () => calls.push('path') }
  const tutorial = { usesDiorama: true, render: (dt, resize) => calls.push(['lesson', dt, resize]) }
  const session = { running: true }
  const loop = createFrameLoop({
    session,
    graphics,
    pathEditor,
    tutorial,
    loader: {},
    mobile: {},
    freeCam: {},
    studio: { active: false },
    telemetry: { tick() {} },
    tickAmbient: () => 0,
    sound: { setActive: (on) => calls.push(on) },
    presentation: { resetFps() {}, renderFrame: (_, now, dt) => calls.push(['direct', now, dt]) },
    gameplay: (dt) => calls.push(['play', dt]),
    buriedSearch: { active: true, update: (dt) => calls.push(['search', dt]) },
  })
  loop.start()
  const now = Math.ceil(performance.now()) + 500
  tick(now)
  assert.equal(graphics.resized, true)
  pathEditor.active = false
  tick(now + 200)
  assert.equal(graphics.resized, false)
  tutorial.usesDiorama = false
  tick(now + 220)
  loop.renderFrame(undefined, now + 221)
  assert.deepEqual(calls, [
    false,
    'path',
    false,
    ['lesson', 0.1, true],
    true,
    ['play', 0.02],
    ['search', 0.02],
    ['direct', now + 221, 0.02],
  ])
})

test('simulation keeps an earlier impact, returns the last event and stops on game over', () => {
  const s = { playback: 4 }
  const steps = []
  const simulator = {
    step(dt, last) {
      steps.push([dt, last])
      s.impactContact = steps.length === 2 ? 'rock' : null
      return steps.length
    },
  }
  assert.deepEqual(stepSimulation(s, simulator, 0.04), { event: 4, hit: 'rock' })
  assert.deepEqual(steps, [
    [0.01, false],
    [0.01, false],
    [0.01, false],
    [0.01, true],
  ])
  s.transition = true
  stepSimulation(s, simulator, 0.04)
  assert.deepEqual(steps.slice(4), [[0.04, true]])
  s.transition = false
  const result = stepSimulation(
    s,
    {
      step() {
        s.gameOver = true
        return 'stop'
      },
    },
    0.04,
  )
  assert.equal(result.event, 'stop')
  assert.equal(stepSimulation(s, simulator, 0.04).event, undefined)
  assert.equal(steps.length, 5)
})

test('arrival uses map coordinates and facing, and records the goal only once', () => {
  const session = createSkierSession()
  session.update({
    face: 1,
    tour: { sample: (x, z) => x + z },
    distance: 18.37,
    vertical: 8.13,
  })
  const bearings = [],
    events = []
  const camera = { updateMatrixWorld() {} }
  const update = createArrivalTracker({
    session,
    camera,
    snow: { offset: { x: -2, y: 5 } },
    compact: { matches: false },
    hud: { note() {} },
    telemetry: { track: (...args) => events.push(args), flush: () => events.push('flush') },
    locate(tour, x, z, y, view, bearing) {
      assert.equal(tour, session.tour)
      assert.equal(view, camera)
      assert.deepEqual([x, z, y], [2, -5, -3])
      bearings.push(bearing)
      return true
    },
  })
  update()
  session.turn = { viewYaw: 0.4 }
  update()
  session.turn = null
  session.downhill = true
  update()
  assert.deepEqual(bearings, [Math.PI / 2, -0.4, null])
  assert.deepEqual(events, [
    ['goal_reached', { world: 'tour', distance: 18.4, vertical: 8.1 }],
    'flush',
  ])
})

test('Buried Search renders terrain and gauge without revealing party or navigation', () => {
  const calls = []
  const record = (key) => () => calls.push(key)
  const session = { search: true, tour: {} }
  const { renderFrame } = createFramePresentation({
    session,
    graphics: { present: record('render') },
    snow: { tracks: { refresh: record('tracks') }, cull: record('cull') },
    stride: { contacts: record('contacts') },
    hud: { updateGauge: record('gauge') },
    world: { drawParty: record('party') },
    multiplayer: { sendPose: record('pose'), update: record('peers') },
    updateArrival: record('arrival'),
    labelPeaks: record('labels'),
    perf: { beginPhase() {}, endPhase() {} },
  })
  renderFrame(null, 0)
  assert.deepEqual(calls, ['contacts', 'tracks', 'cull', 'gauge', 'render'])
  calls.length = 0
  session.search = false
  renderFrame(null, 10)
  assert.deepEqual(calls, [
    'contacts',
    'tracks',
    'cull',
    'gauge',
    'party',
    'pose',
    'peers',
    'arrival',
    'labels',
    'render',
  ])
})

// Acceptance matrix row: "Cover gameplay on a compact viewport, resize and
// uncover". Drives the real frame loop and the real presentation redraw over
// recording boundaries: a covered canvas (mobile panel open) selects the
// paused view, so no gameplay simulation runs; the paused-view redraw consumes
// a pending resize with exactly one render; and uncovering resumes with one
// normal gameplay step — the loop caps the frame delta, so even a long
// frameless cover cannot produce a large time jump.
test('a covered viewport pauses simulation, consumes the resize on redraw and resumes without a time jump', () => {
  const calls = { gameplay: [], renders: 0, ticks: [] }
  let tick
  const graphics = {
    resized: false,
    clearResized() {
      this.resized = false
    },
    renderer: {
      setAnimationLoop(fn) {
        tick = fn
      },
    },
    present: () => calls.renders++,
  }
  const mobile = { covered: false }
  const session = { running: true, gameOver: false, transition: null, search: null }
  // The real presentation redraw (src/ui/frame-presentation.js) over recording
  // boundaries — redraw() is what consumes graphics.resized in the paused view.
  const presentation = createFramePresentation({
    session,
    scene: new T.Scene(),
    camera: new T.PerspectiveCamera(49, 1.5, 0.12, 2100),
    cameraRig: { controls: { target: new T.Vector3() } },
    graphics,
    snow: {
      cameraGround: () => 0,
      offset: new T.Vector2(0, 0),
      tracks: { refresh() {} },
      cull() {},
      contact: () => null,
      height: () => 0,
    },
    stride: { contacts() {} },
    labelPeaks() {},
    perf: { beginPhase() {}, endPhase() {}, active: false },
    telemetry: { setFps() {}, tick: (dt, active) => calls.ticks.push(active) },
    multiplayer: { sendPose() {}, update() {} },
    hud: { updateGauge() {} },
    world: { drawParty() {}, playerLook: null },
    updateArrival() {},
  })
  const loop = createFrameLoop({
    session,
    graphics,
    loader: { waitingToStart: false },
    telemetry: { tick: (dt, active) => calls.ticks.push(active) },
    mobile,
    tickAmbient: () => 0,
    studio: { active: false },
    pathEditor: { active: false },
    tutorial: { usesDiorama: false, render() {} },
    freeCam: { active: false },
    buriedSearch: { active: false, update() {} },
    sound: { setActive() {} },
    gameplay: (seconds) => calls.gameplay.push(seconds),
    presentation,
  })
  loop.start()

  let now = Math.ceil(performance.now())
  const step = (dtMs = 16.7) => {
    now += dtMs
    tick(now)
  }

  // Normal gameplay frame.
  step()
  assert.equal(calls.gameplay.length, 1)
  assert.ok(calls.gameplay[0] > 0 && calls.gameplay[0] <= 0.1)

  // Cover the gameplay (a compact-viewport panel opens over the canvas).
  mobile.covered = true
  step()
  step()
  step()
  assert.equal(calls.gameplay.length, 1, 'no simulation while covered')
  assert.equal(calls.renders, 0, 'no redraw render without a pending resize')
  assert.deepEqual(
    calls.ticks.slice(-3),
    [false, false, false],
    'telemetry reports inactive while covered',
  )

  // Resize while covered: the paused-view redraw consumes it with one render.
  graphics.resized = true
  step()
  assert.equal(graphics.resized, false, 'the redraw consumed the resize')
  assert.equal(calls.renders, 1, 'exactly one render for the pending resize')
  step()
  assert.equal(calls.renders, 1, 'no further render without a new resize')
  assert.equal(calls.gameplay.length, 1, 'still no simulation while covered')

  // Uncover: exactly one normal gameplay step resumes.
  mobile.covered = false
  step()
  assert.equal(calls.gameplay.length, 2, 'one gameplay step resumes')
  const resumed = calls.gameplay.at(-1)
  assert.ok(resumed > 0 && resumed <= 0.1, `the resumed step is a normal frame (dt=${resumed})`)

  // A long frameless cover (no ticks at all) still cannot jump the clock: the
  // loop caps the frame delta at 0.1 s.
  mobile.covered = true
  now += 5000 // five seconds pass with no frames
  mobile.covered = false
  step()
  assert.equal(calls.gameplay.length, 3)
  assert.equal(calls.gameplay.at(-1), 0.1, 'the frame delta is capped, not the covered span')
})
