// Shared integration fixture for tutorial-bridge controller tests.
//
// Real modules under test: the tutorial bridge (src/ui/tutorial/bridge.js),
// the tutorial chapter router (src/ui/tutorial.js), the diorama stage
// (src/ui/tutorial/stage.js — real Three.js scene graph, real OrbitControls
// over a stubbed domElement, real diorama props built over the absorbing
// canvas stub), the pins/lab effects, the skier session
// (src/sim/session.js) and the likelihood evaluation behind the Trigger Lab
// stats (real risk map built from the real tutorial terrain).
//
// Stubbed at their boundaries: the DOM (installed before the bridge module is
// imported and driven — src/ui/minimap.js resolves its DOM refs lazily on
// first use, so the stub must be in place before any controller call), rendering
// (graphics.present records; nothing is drawn), audio (none involved), network
// (none involved) and the injected app deps (startWorld, switchMode,
// setPlayback, controlMode, drive, slideFX, stride, riskUI). The app stubs
// mirror the production mutations that the restore assertions rely on:
// startWorld assigns session.tour, switchMode resets the session for the mode
// switch, setPlayback/controlMode/setManualFlag assign the session flags, and
// the #play button toggles session.running like the real HUD handler.
//
// The fixture does not enter the tutorial — tests drive enter(), the chapter
// buttons, the step navigation and the exit themselves.

import * as T from 'three'
import { buildRiskMap, defaultFactors, windDirections } from '../../src/sim/likelihood.js'
import { snowLedger } from '../../src/sim/snow-ledger.js'
import { skiTracks } from '../../src/render/tracks.js'
import { createSkierSession } from '../../src/sim/session.js'
import { tutorialTerrain } from '../../src/ui/tutorial/terrain.js'
import { createTourSnapshotBoundary } from '../../src/ui/tour-snapshot.js'
import { installGlobals, stubElement } from './dom-stub.js'

/** Chapter buttons the tutorial router wires at creation (#tutParts button). */
function chapterButtons(el) {
  const buttons = []
  for (let ch = 1; ch <= 5; ch++) {
    const b = stubElement(`tutPart${ch}`)
    b.dataset.ch = String(ch)
    buttons.push(b)
  }
  return buttons
}

/**
 * Build the tutorial-bridge fixture. Installs the absorbing DOM globals
 * (restored via t.after), then imports the real bridge and wires it to the
 * real session, stage and terrain over the stubbed boundaries.
 */
export async function createTutorialFixture(t) {
  const buttons = chapterButtons()
  // The tutorial is created below (after the dynamic import); the closure
  // lets onBeforeRestore dispose it BEFORE installGlobals restores the
  // previous globals, so removeEventListener targets the same window stub
  // that received the addEventListener.
  let tutorial = null
  const { el, document: documentStub } = installGlobals(t, {
    querySelectorAll: (selector) => {
      if (selector === '#tutParts button') return buttons
      return []
    },
    onBeforeRestore: () => tutorial?.dispose(),
  })

  const calls = {
    startWorld: [],
    switchMode: [],
    setPlayback: [],
    controlMode: [],
    setManualFlag: [],
    applyState: [],
    slideTrigger: [],
    slideAdvance: [],
    pitch: [],
    exitFreeCam: 0,
    clearEvent: 0,
    cancelKick: 0,
    updatePanel: 0,
    reset: 0,
    readSurface: 0,
    driveClear: 0,
    slideStop: 0,
    tracksReset: 0,
    follow: 0,
    refreshDepth: 0,
    cull: 0,
    sampleSnow: 0,
    rewind: 0,
    render: 0,
    kick: 0,
    driveAscent: 0,
    triggerSlide: 0,
  }

  // --- Real session with distinctive pre-tutorial state ---
  const s = createSkierSession()
  const originalTour = {
    real: false,
    id: 'fixture-tour',
    seed: 77,
    sample: (x, z) => 50 + 0.1 * x - 0.1 * z,
  }
  s.tour = originalTour
  s.running = false
  s.downhill = true
  s.manual = true
  s.degrees = 33
  s.turnStyle = 'wide'

  // --- Real tutorial terrain + risk map behind the Trigger Lab stats ---
  const terrain = tutorialTerrain()
  const riskState = {
    mapMode: 1,
    scenario: 'storm',
    wind: 'W',
    layer: 'combined',
    view: 0,
    factors: { ...defaultFactors },
  }
  const riskUI = {
    getState: () => riskState,
    applyState: (next) => {
      calls.applyState.push(next)
      Object.assign(riskState, next)
    },
    sampleSnow: () => calls.sampleSnow++,
  }

  const snow = {
    mountainMesh: new T.Object3D(),
    cameraGround: () => 0,
    offset: new T.Vector2(0, 0),
    riskMap: buildRiskMap(terrain, windDirections.NW),
    pitch: (grade) => calls.pitch.push(grade),
    ledger: snowLedger(),
    tracks: skiTracks(),
    refreshDepth: () => calls.refreshDepth++,
    cull: () => calls.cull++,
    baseHeight: () => 0,
    moveRocks: () => {},
    rewind: () => calls.rewind++,
    follow: () => calls.follow++,
    height: () => 0,
  }

  const slideFX = {
    trigger: (degrees, origin, yaw, options) => {
      calls.slideTrigger.push({ degrees, options })
      return { name: 'Test slide', dist: 40, length: 15, width: 25, duration: 3 }
    },
    advance: (seconds) => {
      calls.slideAdvance.push(seconds)
      return null
    },
    stop: () => calls.slideStop++,
    flow: {},
  }

  const domElement = stubElement('rendererCanvas')
  const app = {
    scene: new T.Scene(),
    graphics: { domElement, present: () => calls.render++ },
    camera: new T.PerspectiveCamera(49, 1.5, 0.12, 2100),
    controls: { enabled: true, target: new T.Vector3() },
    snow,
    slideFX,
    stride: { root: { visible: true } },
    drive: { clear: () => calls.driveClear++ },
    riskUI,
    session: s,
    exitFreeCam: () => calls.exitFreeCam++,
    // Mirrors the production world start: assigns the session tour.
    startWorld: (tour) => {
      calls.startWorld.push(tour)
      s.resetForWorld(tour)
      snow.offset.set(0, 0)
      snow.ledger.reset()
      snow.tracks.reset()
    },
    clearEvent: () => calls.clearEvent++,
    // Mirrors hud-panel switchMode: resets the session for the mode switch.
    switchMode: (value, animate) => {
      calls.switchMode.push([value, animate])
      if (value !== s.downhill) s.resetForModeSwitch(value)
    },
    setPlayback: (speed) => {
      calls.setPlayback.push(speed)
      s.playback = speed
    },
    cancelKick: () => calls.cancelKick++,
    setManualFlag: (value) => {
      calls.setManualFlag.push(value)
      s.manual = value
    },
    updatePanel: () => calls.updatePanel++,
    uphillBearing: () => 0,
    kick: () => calls.kick++,
    driveAscent: () => calls.driveAscent++,
    triggerSlide: () => calls.triggerSlide++,
    controlMode: (value) => {
      calls.controlMode.push(value)
      s.manual = value
    },
    reset: () => calls.reset++,
    readSurface: () => calls.readSurface++,
  }

  app.world = {
    startWorld: app.startWorld,
    readSurface: app.readSurface,
    playerLook: { id: 'player' },
    partyLooks: [{ id: 'party' }],
    setPlayerLook() {},
    setPartyLooks() {},
    syncMultiplayerWorld() {},
  }
  app.skier = { finishJump() {}, stopFollowing() {}, setDirection: (value) => s.setHeading(value) }
  app.hud = {
    switchMode: app.switchMode,
    controlMode: app.controlMode,
    setPlayback: app.setPlayback,
    setRunning: (value) => {
      s.running = value
    },
    updatePanel: app.updatePanel,
  }
  app.cameraRig = {
    captureOrbit: () => ({ from: new T.Spherical(12, 1, 0.6), fromTarget: new T.Vector3() }),
    controls: { target: new T.Vector3(), update() {} },
  }
  app.tourSnapshot = createTourSnapshotBoundary(app)

  // The real play/pause button handler toggles s.running (hud-panel.js).
  el('play').onclick = () => {
    s.running = !s.running
  }

  // The real bridge, imported only after the DOM globals are installed
  // (src/ui/minimap.js resolves #topo's 2D context lazily on first use).
  const { createTutorialBridge } = await import('../../src/ui/tutorial/bridge.js')
  tutorial = createTutorialBridge(app)

  return {
    tutorial,
    s,
    app,
    calls,
    el,
    buttons,
    document: documentStub,
    riskState,
    riskUI,
    snow,
    originalTour,
    terrain,
    /** The chapter button for `ch` (1–5), as wired by the tutorial router. */
    chapterButton: (ch) => buttons[ch - 1],
  }
}
