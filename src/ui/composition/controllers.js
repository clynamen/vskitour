// @ts-check
// Runtime controller creation for the composition root. Creates and wires the
// core runtime controllers (game modes, input, telemetry, HUD, world,
// avalanches) in behavior-critical order. Created before the first map load;
// several factories receive closures that read controllers assigned later.

import { createAppVisibility } from '../app-visibility.js'
import { createAvalancheController } from '../avalanche-controller.js'
import { bindControls } from '../controls.js'
import { $ } from '../dom.js'
import { createGameModes } from '../game-modes.js'
import { createHudPanel } from '../hud-panel.js'
import { compact, mobileControls } from '../mobile.js'
import { createRiskUI } from '../risk-ui.js'
import { createSkierController } from '../skier-controller.js'
import { createSoundPreference } from '../sound-preference.js'
import { createTelemetry } from '../telemetry.js'
import { createTourCollisions } from '../tour-collisions.js'
import { dispatchTourShortcut } from '../tour-shortcuts.js'
import { createWindowSwitches } from '../windows.js'
import { createWorldController } from '../world-controller.js'

/** @typedef {import('./types.js').CompositionDeps} CompositionDeps */
/** @typedef {import('./types.js').FeatureSlots} FeatureSlots */

/**
 * Creates and wires all core runtime controllers.
 *
 * Creation order is behavior-critical: gameModes is created BEFORE bindControls;
 * appVisibility is created exactly once and injected into bindControls/telemetry;
 * cameraRig (created in main.js's boot phase) already exists before hud;
 * skier → hud → riskUI → avalanches → world are assigned in that order.
 *
 * @param {CompositionDeps} deps boot-phase objects created by main.js
 * @param {FeatureSlots} features late-bound feature slots (populated after loadInitialWorld)
 */
export function composeControllers(deps, features) {
  const {
    loader,
    scene,
    camera,
    session: s,
    cameraRig,
    perf,
    snow,
    gauge,
    stride,
    companionRig,
    multiplayer,
    slideFX,
    feet,
    effects,
    weather,
  } = deps

  // These callbacks are registered before world loading and may run before
  // the optional views exist. Read feature slots at the point of use.
  /** @type {ReturnType<typeof createRiskUI>} */
  let riskUI = null
  /** @type {ReturnType<typeof createSkierController>} */
  let skier = null
  /** @type {ReturnType<typeof createHudPanel>} */
  let hud = null
  /** @type {ReturnType<typeof createAvalancheController>} */
  let avalanches = null
  /** @type {ReturnType<typeof createWorldController>} */
  let world = null

  // Centralized game-mode policy: decides which user-facing world changes and
  // direct input actions (jump, sprint) may run given who currently owns the
  // controls and world. Created before the control wiring that queries it, with
  // late-bound feature getters so it can gate the menu handlers.
  const gameModes = createGameModes({
    session: s,
    loader,
    getTutorial: () => features.tutorial,
    getStudio: () => features.studio,
    getFreeCam: () => features.freeCam,
    getPathEditor: () => features.pathEditor,
    getBuriedSearch: () => features.buriedSearch,
  })

  // Single owner of the document visibilitychange listener. Every consumer
  // (controls, Buried Search, sound, telemetry) subscribes here instead of
  // registering its own listener, so hidden/visible transitions dispatch from
  // exactly one place.
  const appVisibility = createAppVisibility()
  const soundPreference = createSoundPreference()

  const drive = bindControls({
    jumpButton: /** @type {HTMLButtonElement | null} */ ($('jump')),
    startJump: () => skier.startJump(),
    appVisibility,
    // Held J and the phone sprint latch are direct controls that never reach
    // the shortcut router, so the drive controller asks the coordinator's input
    // policy before reporting or toggling sprint (a Buried Search blocks jump
    // and sprint there; handleShortcut stays pure key dispatch).
    sprintAllowed: () => gameModes.allowInputAction(),
    takeOver() {
      if (s.gameOver || features.tutorial?.usesDiorama) return
      hud.controlMode(true)
      if (!s.running) $('play').click()
    },
    shortcut(code) {
      if (s.gameOver || features.tutorial?.usesDiorama) return false
      // During a Buried Search the mode owns B (mark) and blocks the shortcuts
      // that would break the scenario; movement controls (ascent/downhill,
      // kick turns, pause) fall through to the normal map below.
      if (features.buriedSearch?.active && features.buriedSearch.handleShortcut(code)) return true
      if (features.tutorial?.active) {
        // Chapter 4 = Ascent (kick turn), Chapter 5 = Descent (trigger avalanche).
        if (features.tutorial.chapter === 4 && code === 'KeyK') {
          skier.kick()
          return true
        }
        if (features.tutorial.chapter === 5 && code === 'KeyV') {
          avalanches.triggerSlide('slab')
          return true
        }
        return false
      }
      return dispatchTourShortcut(code, s, (id) => $(id).click())
    },
  })

  const mobile = mobileControls(drive, (x, z) => world.teleportTo(x, z))
  // Retire the on-screen WASD pad and its hint once a movement key was pressed.
  window.addEventListener('keydown', (e) => {
    if (e.code === 'KeyW' || e.code === 'KeyA' || e.code === 'KeyS' || e.code === 'KeyD') {
      document.body.classList.add('wasdUsed')
    }
  })
  createWindowSwitches()
  const telemetry = createTelemetry({
    device: () => (compact.matches ? 'phone' : 'desktop'),
    startPaused: true,
    appVisibility,
  })

  skier = createSkierController({
    session: s,
    snow,
    drive,
    compact,
    // The coordinator's input policy owns the loading, search and game-over
    // gates; the tutorial, Studio, free-camera and covered-map gates stay here
    // with their own controllers.
    canStartJump: () =>
      gameModes.allowInputAction() &&
      !features.tutorial?.active &&
      !features.studio?.active &&
      !features.freeCam?.active &&
      !mobile.covered,
    getHud: () => hud,
  })

  hud = createHudPanel({
    session: s,
    camera,
    cameraRig,
    snow,
    gauge,
    stride,
    effects,
    feet,
    compact,
    drive,
    telemetry,
    skier,
    clearEvent: () => avalanches.clearEvent(),
  })
  cameraRig.setOnTransitionDone(hud.updatePanel)

  riskUI = createRiskUI({
    snow,
    getContext: () => ({
      tour: s.tour,
      tutorial: features.tutorial,
      feet,
      terrainSlope: s.terrainSlope,
      degrees: s.degrees,
      caught: s.caught,
      stepLength: s.stepLength,
      sliding: s.sliding,
    }),
    onAutoTrigger: (kind, assessment, remote, contact) => {
      // No new releases during a Buried Search.
      if (features.buriedSearch?.active) return
      avalanches.triggerSlide(kind, false, assessment, remote, contact)
    },
    onChange: () => features.tutorial?.refreshLabStats(),
  })
  avalanches = createAvalancheController({
    session: s,
    snow,
    slideFX,
    stride,
    effects,
    feet,
    compact,
    drive,
    telemetry,
    multiplayer,
    riskUI,
    skier,
    hud,
    getTutorial: () => features.tutorial,
    startWorld: (next) => world.startWorld(next),
  })
  multiplayer.setOnFx(avalanches.remoteFx)

  world = createWorldController({
    session: s,
    scene,
    camera,
    cameraRig,
    snow,
    stride,
    companionRig,
    effects,
    weather,
    loader,
    drive,
    telemetry,
    multiplayer,
    riskUI,
    skier,
    hud,
    avalanches,
    modes: gameModes,
    getTutorial: () => features.tutorial,
    getStudio: () => features.studio,
    getFreeCam: () => features.freeCam,
  })
  perf.bindControllers({ riskUI, world, hud, avalanches, cameraRig })

  const collisions = createTourCollisions({
    session: s,
    weather,
    snow,
    effects,
    telemetry,
    skier,
    hud,
    avalanches,
    world,
  })

  return {
    gameModes,
    appVisibility,
    soundPreference,
    drive,
    mobile,
    telemetry,
    skier,
    hud,
    riskUI,
    avalanches,
    world,
    collisions,
  }
}
