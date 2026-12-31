// @ts-check
// Lazy feature creation for the composition root. Creates the lazy-loaded
// feature wrappers (Studio, Tutorial, Free Camera, Draw Path, Buried Search)
// after the initial world is loaded. Only the composition root knows the wide
// snapshot dependency object; lazy features receive the narrow capture/restore
// port below.

import { createFreeCamera } from '../free-camera.js'
import {
  createLazyBuriedSearch,
  createLazyPath,
  createLazyStudio,
  createLazyTutorial,
} from '../lazy-features.js'
import { compact } from '../mobile.js'
import { createTourSnapshotBoundary } from '../tour-snapshot.js'

/** @typedef {import('./types.js').CompositionDeps} CompositionDeps */

/**
 * Creates all lazy-loaded feature wrappers.
 *
 * @param {CompositionDeps} deps boot-phase objects created by main.js
 * @param {ReturnType<typeof import('./controllers.js').composeControllers>} controllers wired runtime controllers
 */
export function composeFeatures(deps, controllers) {
  const {
    session: s,
    cameraRig,
    graphics,
    scene,
    camera,
    snow,
    slideFX,
    stride,
    labelPeaks,
    multiplayer,
    loader,
  } = deps
  const {
    gameModes,
    appVisibility,
    soundPreference,
    drive,
    telemetry,
    skier,
    hud,
    riskUI,
    avalanches,
    world,
  } = controllers

  // Only the composition root knows the wide snapshot dependency object.
  // Lazy features receive the narrow capture/restore port below.
  const tourSnapshot = createTourSnapshotBoundary({
    session: s,
    snow,
    world,
    skier,
    hud,
    cameraRig,
    camera,
    drive,
    riskUI,
  })

  const studio = createLazyStudio({
    graphics,
    controls: cameraRig.controls,
    drive,
    snow,
    getLastRelease: () => s.lastRelease,
    modes: gameModes,
    // Studio inspection entry/exit sync the room through the world controller,
    // the single owner of room synchronization.
    syncWorld: world.syncMultiplayerWorld,
  })

  const tutorial = createLazyTutorial(
    () => ({
      scene,
      graphics,
      camera,
      controls: cameraRig.controls,
      snow,
      slideFX,
      stride,
      drive,
      riskUI,
      session: s,
      tourSnapshot,
      exitFreeCam: () => freeCam?.exit(),
      startWorld: world.startWorld,
      clearEvent: avalanches.clearEvent,
      switchMode: hud.switchMode,
      setPlayback: hud.setPlayback,
      cancelKick: skier.cancelKick,
      readSurface: world.readSurface,
      updatePanel: hud.updatePanel,
      uphillBearing: skier.uphillBearing,
      kick: skier.kick,
      driveAscent: skier.driveAscent,
      triggerSlide: avalanches.triggerSlide,
      controlMode: hud.controlMode,
      setManualFlag: hud.setManualFlag,
      reset: cameraRig.reset,
    }),
    gameModes,
  )

  const freeCam = createFreeCamera({
    graphics,
    scene,
    camera,
    controls: cameraRig.controls,
    drive,
    snow,
    compact,
    telemetry,
    canEnter: () => !s.gameOver && !studio.active,
    onRender(seconds, view, target) {
      snow.tracks.refresh(snow.offset, target)
      labelPeaks(s.tour, snow.offset, view)
      world.drawParty(view)
      multiplayer.update(seconds, s.tour, snow, view)
    },
  })

  // Buried Search loads on demand; the wrapper is created now so the frame loop
  // and the shortcut router can reach it, but the module imports on first entry.
  // Feature entry for all four lazy features routes through the game-mode
  // coordinator, so eligibility is decided in one place.
  const pathEditor = createLazyPath(cameraRig.controls, drive, gameModes)
  const buriedSearch = createLazyBuriedSearch(
    () => ({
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
      appVisibility,
      soundPreference,
      tourSnapshot,
      getTutorial: () => tutorial,
      getStudio: () => studio,
      getFreeCam: () => freeCam,
    }),
    gameModes,
  )

  return { studio, tutorial, freeCam, pathEditor, buriedSearch }
}
