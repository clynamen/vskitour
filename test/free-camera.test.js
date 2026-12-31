// Free-camera lifecycle integration tests (acceptance matrix row: "Enter free
// camera, move, exit via Escape and repeat via C").
//
// Drives the real free-camera controller (src/ui/free-camera.js) and the real
// frame loop (src/ui/frame-loop.js) over stubbed DOM/graphics boundaries: real
// OrbitControls over a stubbed domElement, real Three.js cameras, and the real
// clearGround over a stubbed height function. main.js's wiring is mirrored:
// the C shortcut clicks #freeCamera, and onRender forwards to the multiplayer
// remote-peer update with the explorer view, so "remote updates continue" is
// asserted at the same boundary the production wiring uses.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as T from 'three'
import { createFrameLoop } from '../src/ui/frame-loop.js'
import { installGlobals } from './helpers/dom-stub.js'

async function createFreeCamFixture(t) {
  const windowTarget = new EventTarget()
  const { el, document: doc } = installGlobals(t, { window: windowTarget })
  const calls = {
    driveClear: 0,
    telemetry: [],
    renders: 0,
    remoteUpdates: [],
    gameplay: 0,
  }
  const camera = new T.PerspectiveCamera(49, 1.5, 0.12, 2100)
  camera.position.set(10, 5, 10)
  camera.lookAt(0, 0, 0)
  const controls = { enabled: true, target: new T.Vector3(0, 0, 0) }
  const snow = { cameraGround: () => 0, offset: new T.Vector2(3, -7) }
  const session = { running: true, gameOver: false, transition: null, search: null }

  // Imported after the DOM globals are installed (the module binds window
  // listeners and element handlers at creation time).
  const { createFreeCamera } = await import('../src/ui/free-camera.js')
  const freeCam = createFreeCamera({
    scene: new T.Scene(),
    graphics: { domElement: el('rendererCanvas'), present: () => calls.renders++ },
    camera,
    controls,
    drive: { clear: () => calls.driveClear++ },
    snow,
    compact: { matches: false },
    telemetry: { track: (name) => calls.telemetry.push(name) },
    canEnter: () => true,
    // Mirrors main.js onRender: remote peers keep updating with the explorer
    // view while the skier camera stays untouched.
    onRender(seconds, view) {
      calls.remoteUpdates.push(view)
    },
  })

  // The real frame loop routes frames while the free camera is active.
  let tickFn = null
  const graphics = {
    resized: false,
    clearResized() {
      this.resized = false
    },
    renderer: {
      setAnimationLoop(fn) {
        tickFn = fn
      },
    },
  }
  const loop = createFrameLoop({
    session,
    graphics,
    loader: { waitingToStart: false },
    telemetry: { tick() {} },
    mobile: { covered: false },
    tickAmbient: () => 0,
    studio: { active: false },
    pathEditor: { active: false },
    tutorial: { usesDiorama: false, render() {} },
    freeCam,
    buriedSearch: { active: false, update() {} },
    sound: { setActive() {} },
    gameplay: () => calls.gameplay++,
    presentation: { resetFps() {}, redraw() {}, renderFrame() {} },
  })
  loop.start()

  let now = performance.now()
  const frame = (dtMs = 16.7) => {
    now += dtMs
    tickFn(now)
  }
  const key = (code, type = 'keydown') => {
    const event = new Event(type, { cancelable: true })
    event.code = code
    windowTarget.dispatchEvent(event)
    return event
  }
  const fireEvent = (type) => windowTarget.dispatchEvent(new Event(type))
  return { freeCam, camera, controls, snow, calls, el, doc, frame, key, fireEvent }
}

test('enter, move and exit via Escape keep the skier fixed and the original camera usable', async (t) => {
  const f = await createFreeCamFixture(t)
  const cameraStart = f.camera.position.clone()
  const offsetBefore = { x: f.snow.offset.x, y: f.snow.offset.y }

  // Enter through the button binding (what the C shortcut clicks in main.js).
  f.el('freeCamera').onclick()
  assert.equal(f.freeCam.active, true)
  assert.equal(f.controls.enabled, false, 'the explorer took over the controls')
  assert.equal(f.doc.body.classList.contains('exploring'), true)
  assert.equal(f.el('cameraBar').hidden, false)
  assert.deepEqual(f.calls.telemetry, ['free_camera'])
  assert.equal(f.calls.driveClear, 1, 'held drive input was cleared on entry')

  // Frames route to the free camera: no gameplay simulation, and remote
  // updates continue through the explorer view.
  f.frame()
  f.frame()
  assert.equal(f.calls.gameplay, 0, 'no gameplay simulation while flying')
  assert.equal(f.calls.remoteUpdates.length, 2, 'remote peers keep updating')
  assert.equal(f.calls.remoteUpdates[0], f.freeCam.camera, 'with the explorer view')

  // Move: hold W and step a frame.
  const explorerStart = f.freeCam.camera.position.clone()
  f.key('KeyW')
  f.frame()
  assert.ok(f.freeCam.camera.position.distanceTo(explorerStart) > 0.01, 'the explorer camera moved')
  // The skier and the original camera stay fixed.
  assert.deepEqual({ x: f.snow.offset.x, y: f.snow.offset.y }, offsetBefore)
  assert.ok(f.camera.position.distanceTo(cameraStart) < 1e-12, 'the original camera is untouched')
  assert.equal(f.calls.gameplay, 0)

  // Exit via Escape (the capture-phase window listener).
  const esc = f.key('Escape')
  assert.equal(esc.defaultPrevented, true)
  assert.equal(f.freeCam.active, false)
  assert.equal(f.controls.enabled, true, 'the original controls are usable again')
  assert.equal(f.doc.body.classList.contains('exploring'), false)
  assert.equal(f.el('cameraBar').hidden, true)
  assert.equal(f.el('freeCamera').focused, true, 'focus returns to the free-camera button')

  // Gameplay frames resume on the original camera.
  f.frame()
  assert.equal(f.calls.gameplay, 1)
})

test('no key stays held after exit and the cycle repeats via C', async (t) => {
  const f = await createFreeCamFixture(t)

  // Enter, hold a movement key, and exit via Escape without a keyup.
  f.el('freeCamera').onclick()
  f.key('KeyW')
  f.frame()
  f.key('Escape')
  assert.equal(f.freeCam.active, false)

  // Re-enter: the held key must not still be latched — with no new keydown
  // the explorer does not move.
  f.el('freeCamera').onclick()
  assert.equal(f.freeCam.active, true)
  const start = f.freeCam.camera.position.clone()
  f.frame()
  assert.ok(
    f.freeCam.camera.position.distanceTo(start) < 1e-9,
    'no movement key stays held after the exit',
  )
  f.key('KeyW', 'keyup')

  // Move again, then exit via C (the repeat path).
  f.key('KeyD')
  f.frame()
  assert.ok(f.freeCam.camera.position.distanceTo(start) > 0.01, 'the explorer moved again')
  const c = f.key('KeyC')
  assert.equal(c.defaultPrevented, true)
  assert.equal(f.freeCam.active, false, 'C exits the free camera')
  assert.equal(f.controls.enabled, true)
  assert.equal(f.doc.body.classList.contains('exploring'), false)
  assert.equal(f.el('cameraBar').hidden, true)

  // The original camera remains usable for gameplay frames.
  f.frame()
  assert.equal(f.calls.gameplay, 1)
})

test('a window blur releases every held camera key', async (t) => {
  const f = await createFreeCamFixture(t)
  f.el('freeCamera').onclick()
  f.key('KeyW')
  f.key('KeyE')
  // Blur clears the held keys without exiting.
  f.fireEvent('blur')
  assert.equal(f.freeCam.active, true)
  const start = f.freeCam.camera.position.clone()
  f.frame()
  assert.ok(f.freeCam.camera.position.distanceTo(start) < 1e-9, 'blur released the held keys')
  f.key('Escape')
})

test('the free camera cannot enter when canEnter refuses', async (t) => {
  const windowTarget = new EventTarget()
  const { el } = installGlobals(t, { window: windowTarget })
  const { createFreeCamera } = await import('../src/ui/free-camera.js')
  const camera = new T.PerspectiveCamera()
  const freeCam = createFreeCamera({
    scene: new T.Scene(),
    graphics: { domElement: el('rendererCanvas'), present() {} },
    camera,
    controls: { enabled: true, target: new T.Vector3() },
    drive: { clear() {} },
    snow: { cameraGround: () => 0 },
    compact: { matches: false },
    telemetry: { track() {} },
    canEnter: () => false,
    onRender() {},
  })
  el('freeCamera').onclick()
  assert.equal(freeCam.active, false, 'a refused entry never starts the explorer')
  assert.equal(freeCam.camera, null)
})
