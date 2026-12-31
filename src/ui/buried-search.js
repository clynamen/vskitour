// @ts-check
// Buried Search mode controller: enters a seeded avalanche scenario on a
// generated mountain, runs the LVS receiver + clock + scoring, drives the
// search HUD and optional field views, and restores the previous tour —
// position, look, camera, movement mode and snow state — on exit.
// The pure rules live in src/sim/buried-search.js, the field model in
// src/sim/lvs.js and the scenario in src/sim/buried-scenario.js.
import * as T from 'three'
import { createBuriedField } from '../render/buried-field.js'
import { createBuriedSearch as createRound } from '../sim/buried-search.js'
import { createBuriedScenario } from '../sim/buried-scenario.js'
import { createLvsReceiver } from '../sim/lvs.js'
import { createAppVisibility } from './app-visibility.js'
import { createBuriedSearchView } from './buried-search-view.js'
import { $, dialog$ } from './dom.js'
import { defaultSoundPreference } from './sound-preference.js'

/** @typedef {import('../sim/buried-search.js').FieldView} FieldView */
/** @typedef {import('../sim/session.js').TourTerrain} TourTerrain */
/** @typedef {ReturnType<typeof createBuriedScenario>} Scenario */
/** @typedef {ReturnType<typeof createRound>} SearchRound */
/** @typedef {import('./facade-types.js').SnowFacade} SnowFacade */
/** @typedef {import('./facade-types.js').SceneFacade} SceneFacade */
/** @typedef {import('./facade-types.js').SlideFXFacade} SlideFXFacade */
/** @typedef {import('./tour-snapshot.js').TourSnapshot} TourSnapshot */
/** @typedef {import('./tour-snapshot.js').TourSnapshotBoundary} TourSnapshotBoundary */

const RECEIVER_HEIGHT = 1.0 // device held this far above the snow surface (m)

/**
 * @param {object} app late-bound app adapter wired by composition.js
 * @param {ReturnType<typeof import('../sim/session.js').createSkierSession>} app.session
 * @param {TourSnapshotBoundary} app.tourSnapshot capture/restore port for the previous tour
 * @param {SnowFacade} app.snow terrain/renderer facade
 * @param {ReturnType<typeof import('./world-controller.js').createWorldController>} app.world
 * @param {ReturnType<typeof import('./skier-controller.js').createSkierController>} app.skier
 * @param {ReturnType<typeof import('./hud-panel.js').createHudPanel>} app.hud
 * @param {ReturnType<typeof import('./camera-rig.js').createCameraRig>} app.cameraRig
 * @param {SceneFacade} app.scene
 * @param {import('./controls.js').DriveController} app.drive
 * @param {SlideFXFacade} app.slideFX avalanche render facade
 * @param {ReturnType<typeof import('./avalanche-controller.js').createAvalancheController>} app.avalanches
 * @param {ReturnType<typeof import('./multiplayer.js').createMultiplayer>} app.multiplayer
 * @param {ReturnType<typeof import('./telemetry.js').createTelemetry>} app.telemetry
 * @param {{waitingToStart?: boolean}} app.loader
 * @param {() => {active?: boolean} | null | undefined} app.getTutorial
 * @param {() => {active?: boolean} | null | undefined} app.getStudio
 * @param {() => {active?: boolean} | null | undefined} app.getFreeCam
 * @param {import('./app-visibility.js').AppVisibility} [app.appVisibility] shared
 *   visibility coordinator (created once in composition.js). When omitted, a private
 *   coordinator is created over the global document — sufficient for isolated
 *   test fixtures.
 * @param {() => number} [app.now] injectable round clock (seconds) for integration tests
 * @param {ReturnType<typeof import('./sound-preference.js').createSoundPreference>} [app.soundPreference]
 *   shared preference store; isolated fixtures may inject their own instance
 */
export function createBuriedSearch(app) {
  const {
    session: s,
    snow,
    world,
    skier,
    hud,
    cameraRig,
    scene,
    drive,
    slideFX,
    avalanches,
    multiplayer,
    telemetry,
    loader,
  } = app
  const visibility = app.appVisibility ?? createAppVisibility()
  const soundPreference = app.soundPreference ?? defaultSoundPreference

  const field = createBuriedField({ scene })
  let active = false
  /** @type {SearchRound | null} */
  let round = null
  /** @type {(Scenario & {transmitter?: any}) | null} */
  let scenario = null
  /** @type {ReturnType<typeof createLvsReceiver> | null} */
  let receiver = null
  /** @type {TourSnapshot | null} */
  let saved = null
  let seed = 0
  let lastBeep = 0
  let finishDone = false // one-shot guard: dialog + telemetry fire once per round

  // --- Sound (dedicated beeper, honors the global sound switch) ---
  /** @type {AudioContext | null} */
  let audioCtx = null
  let soundOn = soundPreference.soundEnabled()

  function unlockAudio() {
    if (!audioCtx && window.AudioContext) {
      try {
        audioCtx = new AudioContext()
      } catch {
        // The browser can refuse an AudioContext (blocked audio, too many
        // live contexts); the search stays silent but fully playable.
        audioCtx = null
      }
    }
    if (audioCtx && audioCtx.state !== 'running')
      audioCtx.resume().catch(() => {
        // The autoplay policy can still reject resume; the next gesture retries.
      })
  }

  /**
   * @param {number} freq
   * @param {number} duration
   * @param {number} [gain]
   */
  function beep(freq, duration, gain = 0.16) {
    if (!audioCtx || !soundOn || audioCtx.state !== 'running') return
    const osc = audioCtx.createOscillator()
    const level = audioCtx.createGain()
    osc.type = 'square'
    osc.frequency.value = freq
    const now = audioCtx.currentTime
    level.gain.setValueAtTime(0, now)
    level.gain.linearRampToValueAtTime(gain, now + 0.005)
    level.gain.exponentialRampToValueAtTime(0.0001, now + duration)
    osc.connect(level).connect(audioCtx.destination)
    osc.start(now)
    osc.stop(now + duration + 0.02)
  }

  // --- Snapshot / restore of the previous tour ---
  // Captured exactly once on entry (enter() guards re-entry while active) and
  // deliberately NOT re-captured by retry()/New scenario: every exit — after
  // any number of retries — restores this same pre-search state.
  function snapshot() {
    saved = app.tourSnapshot.capture()
  }

  function restore() {
    if (!saved) return
    const snap = saved
    saved = null
    try {
      app.tourSnapshot.restore(snap)
    } catch (err) {
      console.error('Buried Search: restore failed', err)
    }
  }

  // --- Scenario setup on the live world ---
  /**
   * @param {number} wx world x
   * @param {number} wz world z
   */
  function surfaceHeight(wx, wz) {
    return s.tour.sample(wx, wz) + snow.ledger.depth(wx, wz)
  }

  /** @param {Scenario} sc */
  function setupScenario(sc) {
    scenario = sc
    // The room stays suspended across setup and retries: enter() left it once
    // before setup, so the world-start room sync is suppressed here.
    world.startWorld(sc.tour, { syncRoom: false })
    // Replay the seeded slide through the live pipeline and settle it at once
    // (no camera, catch logic or particle playback), so the debris matches the
    // headless preview exactly.
    const origin = new T.Vector3(sc.slide.origin.x, 0, sc.slide.origin.z)
    const slide = slideFX.trigger(sc.slide.degrees, origin, sc.slide.yaw, sc.slide.options)
    if (!slide) return false
    slideFX.advance(slide.duration + 0.1, false)
    avalanches.clearEvent()
    snow.refreshDepth()
    // Transmitter in absolute world coords, recomputed against the live ledger.
    const liveSurfaceY = surfaceHeight(sc.burial.x, sc.burial.z)
    const transmitter = {
      position: { x: sc.burial.x, y: liveSurfaceY - sc.burial.depth, z: sc.burial.z },
      axis: sc.burial.axis,
    }
    scenario.transmitter = transmitter
    field.setScenario(transmitter, surfaceHeight)
    field.setView('off')
    // Place the player below the debris, facing the search area.
    skier.finishJump()
    skier.stopFollowing()
    drive.clear()
    snow.offset.set(-sc.start.x, -sc.start.z)
    snow.follow()
    world.readSurface()
    skier.setDirection(sc.start.heading)
    cameraRig.reset()
    // Fresh round + receiver. `app.now` optionally injects the round clock
    // (seconds) for integration tests; undefined keeps the simulation default.
    round = createRound({ now: app.now })
    finishDone = false
    round.setTarget(sc.burial.x, sc.burial.z)
    receiver = createLvsReceiver()
    return true
  }

  // --- Round lifecycle ---
  // Four-digit seed for a fresh scenario.
  function randomSeed() {
    return 1000 + Math.floor(Math.random() * 9000)
  }

  /**
   * Shared round-start tail once a scenario is set up: hand control to the
   * search, force 1× playback, show the HUD and start the clock.
   * @param {Scenario} sc the freshly set-up scenario
   * @param {object} [opts]
   * @param {boolean} [opts.firstEntry] true on first entry (not a retry):
   *   track the round-start telemetry event
   */
  function startRound(sc, { firstEntry = false } = {}) {
    s.setSearch(round)
    // Force manual control and real-time playback for precise movement. The
    // playback override keeps 1× across ski-mode switches mid-search and
    // never overwrites the user's saved per-mode speed (restored on exit).
    hud.controlMode(true)
    hud.setPlaybackOverride(1)
    if (!s.running) $('play').click()
    view.show(round, soundOn)
    if (firstEntry) telemetry.track('buried_search_start', { seed: sc.seed, size: sc.size })
    // Start the clock now that the scene is ready and the player has control.
    round.begin()
    pauseReasons.hidden = visibility.isHidden()
    syncPause()
    lastBeep = performance.now()
  }

  /** @returns {boolean} whether the search started */
  function enter() {
    if (active) return false
    if (loader.waitingToStart || s.gameOver) return false
    if (app.getTutorial()?.active || app.getStudio()?.active || app.getFreeCam()?.active)
      return false
    if (document.body.classList.contains('inspecting')) return false
    unlockAudio()
    seed = randomSeed()
    snapshot()
    multiplayer.join(null) // suspend pose sharing for the single-player search
    // Mark the session as searching up-front so the scenario's startWorld does
    // not rejoin a multiplayer room mid-setup.
    s.setSearch(true)
    let sc
    try {
      sc = createBuriedScenario(seed, { size: view.currentSize() })
      if (!setupScenario(sc)) throw new Error('Scenario replay failed')
    } catch (err) {
      console.error('Buried Search scenario failed:', err)
      s.setSearch(null)
      restore()
      return false
    }
    active = true
    startRound(sc, { firstEntry: true })
    return true
  }

  function cleanup() {
    // Hide the overlay but keep the field instance reusable across rounds.
    field.setView('off')
    view.hide()
    // Release the playback override so the restore below re-applies the
    // user's saved per-mode speed.
    hud.setPlaybackOverride(null)
    s.setSearch(null)
    round = null
    receiver = null
    scenario = null
    active = false
  }

  function exit() {
    if (!active) return
    cleanup()
    restore()
    telemetry.track('buried_search_exit')
  }

  function finish() {
    // Mark-triggered and frame-triggered expiry both route through here; the
    // guard keeps the result dialog and telemetry to exactly one presentation
    // even if both paths race.
    if (finishDone || !round) return
    finishDone = true
    // Freeze movement and silence the receiver; the modal blocks further input.
    drive.clear()
    s.setPace(0)
    const found = round.phase === 'found'
    telemetry.track('buried_search_end', {
      found,
      assisted: round.assisted,
      elapsed: Math.round(round.elapsed()),
      error: round.finalError,
    })
    view.showResult()
  }

  function mark() {
    if (!active || !round || round.phase !== 'searching') return
    const px = -snow.offset.x,
      pz = -snow.offset.y
    const result = round.mark(px, pz)
    if (!result.accepted) {
      // A mark landing just past the deadline expires the round inside
      // round.mark(); route it through the same one-shot finish as a frame
      // expiry so the dialog, telemetry and clock display still update.
      if (result.reason === 'expired') {
        view.updateClock()
        finish()
      }
      return
    }
    if (result.hit) {
      finish()
    } else {
      // Neutral feedback: no bearing, no error distance.
      view.showMiss()
      beep(320, 0.09, 0.1)
    }
  }

  /** @param {boolean} sameSeed retry with the current seed */
  function retry(sameSeed) {
    view.closeResult()
    if (!sameSeed) seed = randomSeed()
    // Tear down the finished round, keep the snapshot, and set up again.
    field.setView('off')
    let sc
    try {
      sc = createBuriedScenario(seed, { size: view.currentSize() })
      if (!setupScenario(sc)) throw new Error('Scenario replay failed')
    } catch (err) {
      console.error('Buried Search scenario failed:', err)
      exit()
      return
    }
    startRound(sc)
  }

  // --- Round clock pause reasons ---
  // Distinct flags, combined in syncPause: the clock resumes only when the
  // FINAL reason clears, so clearing one reason (e.g. showing the document)
  // never resumes while another (menu open, game paused) still holds.
  // `hidden` is event-driven — a hidden tab stops rAF, so no frame would ever
  // evaluate the pause and the round's monotonic clock would charge the
  // hidden time; menu and manual are polled from their live sources.
  const pauseReasons = { hidden: false, menu: false, manual: false }

  function syncPause() {
    if (!active || !round) return
    pauseReasons.menu = dialog$('menuDialog').open
    pauseReasons.manual = !s.running
    const want = pauseReasons.hidden || pauseReasons.menu || pauseReasons.manual
    if (want && round.phase === 'searching') round.pause()
    else if (!want && round.phase === 'paused') round.resume()
  }

  // Pause the clock the moment the document hides, even when no frame arrives.
  // Subscribed through the single shared visibility coordinator (not a private
  // visibilitychange listener); the subscription stays active across
  // enter/exit/retry — the controller is an app-lifetime singleton in
  // production and must keep pausing the clock on every round. Captured so
  // dispose() can unsubscribe.
  const offVisibilityChange = visibility.onChange((hidden) => {
    pauseReasons.hidden = hidden
    syncPause()
  })

  /** @param {number} seconds */
  function update(seconds) {
    if (!active || !round) return
    syncPause()
    view.tick(seconds, s.downhill)

    if (round.finished) return
    round.update()
    if (round.phase === 'expired') {
      view.updateClock()
      finish()
      return
    }
    if (round.phase !== 'searching' && round.phase !== 'paused') return

    view.updateClock()

    // Receiver pose in absolute world coords.
    const px = -snow.offset.x,
      pz = -snow.offset.y
    const surfaceY = surfaceHeight(px, pz)
    const yaw = s.downhill
      ? (s.run.yaw ?? Math.PI - (s.face * Math.PI) / 2) + s.run.angle
      : Math.PI - (s.face * Math.PI) / 2
    const forward = { x: Math.sin(yaw), z: Math.cos(yaw) }
    const reading = receiver.update(seconds, scenario.transmitter, {
      position: { x: px, y: surfaceY + RECEIVER_HEIGHT, z: pz },
      forward,
    })
    view.updateLcd(reading)

    // Beeps from the same filtered reading; accelerate as the range falls.
    const now = performance.now()
    if (reading.active && soundOn && round.phase === 'searching') {
      const range = reading.range ?? 99
      const interval = reading.fine ? 90 : Math.max(90, Math.min(1300, range * 38))
      if (now - lastBeep >= interval) {
        lastBeep = now
        const freq = reading.fine ? 880 + (3 - Math.min(3, range)) * 220 : 620
        beep(freq, reading.fine ? 0.05 : 0.07, reading.fine ? 0.12 : 0.15)
      }
    }

    // Re-anchor the optional field overlay to the moving terrain offset.
    if (field.view !== 'off') {
      field.update(snow.offset.x, snow.offset.y, s.tour.sample(px, pz))
    }
  }

  // --- Input wiring ---
  const view = createBuriedSearchView({
    mark,
    exit,
    retry,
    toggleSound: () => soundPreference.setSoundEnabled(!soundOn),
    selectField(mode) {
      if (!round || round.finished) return
      round.setField(mode)
      field.setView(mode)
    },
  })
  const offSoundChange = soundPreference.onSoundChange((value) => {
    soundOn = value
    view.syncSoundButton(soundOn)
    if (soundOn && active) unlockAudio()
  })

  /** Handle a gameplay shortcut while searching. Returns true if consumed.
   *  Unhandled keys fall through to the normal shortcut map in composition.js, so
   *  movement controls — ascent/downhill (X), kick turns (K), pause (P) —
   *  keep working during a search. Only what would break the scenario or
   *  take control away is blocked: releases, reset, follow modes, free
   *  camera, overlays and jumps. This is key dispatch only: the policy
   *  "may jump/sprint run right now" lives in the game-mode coordinator
   *  (decideInputAction in game-modes.js), not here.
   *  @param {string} code keyboard event.code
   *  @returns {boolean} whether the search consumed the shortcut
   */
  function handleShortcut(code) {
    if (!active) return false
    if (code === 'KeyB') {
      mark()
      return true
    }
    return ['KeyV', 'KeyC', 'KeyO', 'KeyL', 'KeyM', 'KeyR', 'Space', 'KeyJ'].includes(code)
  }

  // Final teardown for test fixtures that create fresh controller instances
  // per test. Never called in production (the controller is an app-lifetime
  // singleton); removes the visibility, sound and view listeners
  // registered above so they do not accumulate across tests. Idempotent. Does
  // not alter round or session state — exit() owns the enter/exit lifecycle.
  let disposed = false
  function dispose() {
    if (disposed) return
    disposed = true
    offVisibilityChange()
    view.dispose()
    offSoundChange()
  }

  return {
    enter,
    exit,
    update,
    mark,
    handleShortcut,
    dispose,
    get active() {
      return active
    },
  }
}
