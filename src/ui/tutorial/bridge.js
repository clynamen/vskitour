// @ts-check
// Adapter bridging the interactive tutorial chapters to the main game runtime.
import { newRun } from '../../sim/descent.js'
import { sampleKick } from '../../sim/kickturn.js'
import { defaultFactors } from '../../sim/likelihood.js'
import { locateProbe } from '../minimap.js'
import { motion, skiPitch } from '../../sim/slope.js'
import { massifRiskState } from './content.js'
import { createTutorial } from './index.js'
import { $, input$ } from '../dom.js'

/** @typedef {import('../../sim/session.js').TourTerrain} TourTerrain */
/** @typedef {import('../facade-types.js').SceneFacade} SceneFacade */
/** @typedef {import('../facade-types.js').PresentationFacade} PresentationFacade */
/** @typedef {import('../facade-types.js').CameraFacade} CameraFacade */
/** @typedef {import('../facade-types.js').ControlsFacade} ControlsFacade */
/** @typedef {import('../facade-types.js').SnowFacade} SnowFacade */
/** @typedef {import('../facade-types.js').SlideFXFacade} SlideFXFacade */
/** @typedef {import('../facade-types.js').StrideFacade} StrideFacade */
/** @typedef {import('../tour-snapshot.js').TourSnapshot} TourSnapshot */
/** @typedef {import('../tour-snapshot.js').TourSnapshotBoundary} TourSnapshotBoundary */

/**
 * @typedef {object} StageOptions
 * @property {boolean} [manual]
 * @property {number} [heading]
 * @property {number} [pace]
 * @property {string} [turnStyle]
 * @property {number} [speed]
 * @property {number} [mapMode]
 * @property {string} [scenario]
 */

/**
 * Assign a numeric slider value. The value IDL is a string and the browser
 * coerces numbers on assignment, but the headless DOM stub keeps the raw
 * value — which the chapter-lifecycle tests assert — so the number passes
 * through this documented cast instead of a String() wrap.
 * @param {string} id
 * @param {number} value
 */
function setSliderValue(id, value) {
  input$(id).value = /** @type {any} */ (value)
}

/**
 * @param {object} app late-bound app adapter wired by composition.js
 * @param {SceneFacade} app.scene
 * @param {PresentationFacade} app.graphics
 * @param {CameraFacade} app.camera
 * @param {ControlsFacade} app.controls gameplay OrbitControls
 * @param {SnowFacade} app.snow terrain/renderer facade
 * @param {SlideFXFacade} app.slideFX avalanche render facade
 * @param {StrideFacade} app.stride skier rig
 * @param {import('../controls.js').DriveController} app.drive
 * @param {ReturnType<typeof import('../risk-ui.js').createRiskUI>} app.riskUI
 * @param {ReturnType<typeof import('../../sim/session.js').createSkierSession>} app.session
 * @param {TourSnapshotBoundary} app.tourSnapshot capture/restore port for the previous tour
 * @param {() => void} app.exitFreeCam
 * @param {(next: TourTerrain | null) => void} app.startWorld
 * @param {() => void} app.clearEvent
 * @param {(value: boolean, animate?: boolean) => void} app.switchMode
 * @param {(speed: number) => void} app.setPlayback
 * @param {() => void} app.cancelKick
 * @param {() => void} app.readSurface
 * @param {() => void} app.updatePanel
 * @param {() => number} app.uphillBearing
 * @param {() => void} app.kick
 * @param {(input: {forward?: boolean, steer?: number, brake?: boolean}, dt: number, realDt: number) => void} app.driveAscent
 * @param {(kind: string, manualTrigger?: boolean, assessment?: any, remote?: any, contact?: any) => void} app.triggerSlide
 * @param {(enabled: boolean) => void} app.controlMode
 * @param {(value: boolean) => void} app.setManualFlag
 * @param {() => void} app.reset
 */
export function createTutorialBridge(app) {
  const { scene, graphics, camera, controls, snow, slideFX, stride, drive, riskUI, session } = app
  let demoDrive = null

  /**
   * Shared setup for the live-skier chapter stages. The ascent/descent
   * setupSlope and setupMassif twins repeated the same skeleton — clear the
   * demo drive, restart the world, show the rig, reset input and slip state,
   * apply the risk state, refresh the panel and reset the view — with
   * mode-specific inserts, so the skeleton lives here once, parameterized by
   * mode and stage kind. Statement order within each variant is unchanged
   * from the original twins.
   * @param {'ascent' | 'descent'} mode
   * @param {'slope' | 'massif'} kind
   * @param {object} args
   * @param {number} [args.deg] slope pitch in degrees (slope kind)
   * @param {StageOptions} [args.opts] slope options (slope kind)
   * @param {TourTerrain} [args.tutTour] massif terrain (massif kind)
   * @param {number} [args.startX] massif start x (massif kind)
   * @param {number} [args.startZ] massif start z (massif kind)
   */
  function setupLiveStage(mode, kind, args) {
    const descent = mode === 'descent'
    demoDrive = null
    if (descent) app.clearEvent()
    if (kind === 'slope') {
      if (session.tour) app.startWorld(null)
    } else {
      app.startWorld(args.tutTour)
    }
    if (descent) app.switchMode(true, false)
    stride.root.visible = true
    controls.enabled = true
    if (!descent) app.cancelKick()
    drive.clear()
    if (!descent) session.clearSlip()
    if (kind === 'slope') {
      const deg = args.deg
      const opts = args.opts ?? {}
      session.setPracticeSlope(deg)
      setSliderValue('pitch', deg)
      snow.pitch(motion(deg, 0).grade)
      app.setManualFlag(!!opts.manual)
      if (descent) {
        if (opts.turnStyle) session.setTurnStyle(opts.turnStyle)
        const nextRun = newRun()
        nextRun.speed = opts.speed ?? 0
        session.configureRun({
          run: nextRun,
          stopped: !!opts.manual && nextRun.speed === 0,
        })
      } else {
        session.setHeading(opts.heading ?? 0, opts.pace ?? (opts.manual ? 0 : 1))
      }
      snow.tracks.reset()
      riskUI.applyState(
        descent
          ? {
              mapMode: opts.mapMode ?? 0,
              scenario: opts.scenario ?? 'drifted',
              layer: 'combined',
              view: 0,
            }
          : { mapMode: 0 },
      )
    } else {
      app.setManualFlag(true)
      snow.offset.set(-args.startX, -args.startZ)
      snow.follow()
      app.readSurface()
      if (descent) {
        const nextRun = newRun()
        nextRun.speed = 2.5
        session.configureRun({ run: nextRun, stopped: false })
      } else {
        session.setHeading(app.uphillBearing() + 75 / 90, 0)
      }
      riskUI.applyState(massifRiskState())
    }
    app.updatePanel()
    session.setManualView(false)
    app.reset()
  }

  const tutorial = createTutorial({
    scene,
    graphics,
    camera,
    domElement: graphics.domElement,
    mountainMesh: snow.mountainMesh,
    cameraGround: snow.cameraGround,
    snow,
    slideFX,
    getState: riskUI.getState,
    applyState: riskUI.applyState,
    capture: () => app.tourSnapshot.capture(),
    /** @param {TourTerrain} tutTour tutorial diorama terrain */
    enterDiorama(tutTour) {
      demoDrive = null
      app.exitFreeCam()
      drive.clear()
      controls.enabled = false
      stride.root.visible = false
      app.startWorld(tutTour)
      $('peakMarker').hidden = true
    },
    /**
     * @param {number} deg
     * @param {string} [scenario]
     */
    enterTypeStage(deg, scenario) {
      demoDrive = null
      app.clearEvent()
      app.exitFreeCam()
      drive.clear()
      controls.enabled = false
      stride.root.visible = false
      app.startWorld(null)
      session.setPracticeSlope(deg)
      setSliderValue('pitch', deg)
      snow.pitch(motion(deg, 0).grade)
      riskUI.applyState({
        mapMode: 0,
        scenario: scenario || 'drifted',
        layer: 'combined',
        view: 0,
        factors: { ...defaultFactors },
      })
      $('peakMarker').hidden = true
    },
    ascent: {
      enter() {
        demoDrive = null
        app.exitFreeCam()
        drive.clear()
        stride.root.visible = true
        controls.enabled = true
        app.switchMode(false, false)
        app.setPlayback(1)
        if (!session.running) $('play').click()
      },
      /**
       * @param {number} deg
       * @param {StageOptions} [opts]
       */
      setupSlope(deg, opts = {}) {
        setupLiveStage('ascent', 'slope', { deg, opts })
      },
      /**
       * @param {TourTerrain} tutTour
       * @param {number} startX
       * @param {number} startZ
       */
      setupMassif(tutTour, startX, startZ) {
        setupLiveStage('ascent', 'massif', { tutTour, startX, startZ })
      },
      triggerSlip() {
        app.cancelKick()
        drive.clear()
        session.forceSlip(app.uphillBearing())
        app.updatePanel()
      },
      triggerKick() {
        session.clearSlip()
        const up = app.uphillBearing()
        if (Math.abs(Math.sin(((session.face - up) * Math.PI) / 2)) < 0.2) {
          session.setHeading(up + 75 / 90)
        }
        app.kick()
      },
      /**
       * @param {number} seconds
       * @returns {boolean} whether the skier slipped
       */
      nudgeTurnTowardFallLine(seconds) {
        if (session.slip !== null) return true
        const up = app.uphillBearing()
        const steer = session.face > up ? 1 : -1
        app.driveAscent({ forward: false, steer, brake: false }, seconds, seconds)
        return session.slip !== null
      },
      telemetry: () => ({
        degrees: session.degrees,
        pitch: skiPitch(session.degrees, session.face, app.uphillBearing()),
        slipping: session.slip !== null,
        turning: !!session.turn,
        phase: session.turn ? sampleKick(session.turn).phase : null,
        heading: session.face,
        manual: session.manual,
      }),
    },
    descent: {
      enter() {
        demoDrive = null
        app.exitFreeCam()
        drive.clear()
        stride.root.visible = true
        controls.enabled = true
        app.setPlayback(1)
        if (!session.running) $('play').click()
      },
      /**
       * @param {number} deg
       * @param {StageOptions} [opts]
       */
      setupSlope(deg, opts = {}) {
        setupLiveStage('descent', 'slope', { deg, opts })
      },
      /**
       * @param {TourTerrain} tutTour
       * @param {number} startX
       * @param {number} startZ
       */
      setupMassif(tutTour, startX, startZ) {
        setupLiveStage('descent', 'massif', { tutTour, startX, startZ })
      },
      /** @param {string} style */
      setTurnStyle(style) {
        session.setTurnStyle(style)
        app.updatePanel()
      },
      /** @param {string} [kind] */
      triggerAvalanche(kind = 'slab') {
        app.triggerSlide(kind, true)
      },
      /** @param {{forward?: boolean, steer?: number, brake?: boolean}} cmd */
      driveDemo(cmd) {
        demoDrive = { ...cmd }
        if (cmd.forward || cmd.steer) session.setStopped(false)
      },
      telemetry: () => ({
        degrees: session.degrees,
        turnStyle: session.turnStyle,
        speed: session.run.speed,
        caught: !!session.caught,
        manual: session.manual,
      }),
    },
    /** @param {{x: number, z: number}} pt probe point in tour coordinates */
    onProbe(pt) {
      if (session.tour?.tutorial && tutorial.usesDiorama) {
        locateProbe(pt.x, pt.z, session.tour.sample(pt.x, pt.z) + (session.tour.elevOffset || 0))
      }
      riskUI.sampleSnow(false)
    },
    /** @param {TourSnapshot} saved state captured on entry */
    restore(saved) {
      demoDrive = null
      slideFX.stop()
      stride.root.visible = true
      controls.enabled = true
      app.tourSnapshot.restore(saved)
    },
  })

  // Forward demoDrive live: Object.assign would snapshot the getter's value
  // (null at creation), so skier-simulator would never see demo input.
  Object.defineProperty(tutorial, 'demoDrive', {
    get: () => demoDrive,
    configurable: true,
  })
  tutorial.clearDemoDrive = () => {
    demoDrive = null
  }
  return tutorial
}
