// @ts-check
// Startup sequence for the composition root. Loads the initial world and runs
// the post-load startup: shader validation, quality control binding, LOD
// controls, snow report, and the loading-screen finish handler that routes
// into the selected game mode.

import { t as tr } from '../../i18n/i18n.js'
import { clearGround } from '../../render/terrain.js'
import { $ } from '../dom.js'
import { bindLodControls } from '../lod-settings.js'
import { nextFrame } from '../loading.js'
import { bindStartupMenus } from '../startup-menus.js'

/** @typedef {import('./types.js').CompositionDeps} CompositionDeps */

/**
 * Loads the initial world: selects the real tour map, or generates a new
 * peak if no tour is active.
 *
 * @param {ReturnType<typeof import('../world-controller.js').createWorldController>} world
 * @param {CompositionDeps['session']} s
 * @param {CompositionDeps['loader']} loader
 */
export async function loadInitialWorld(world, s, loader) {
  await world.selectReal(true)
  if (!s.tour) {
    loader.setLoad(88, tr('load.status.generating'))
    await nextFrame()
    world.newPeak()
  }
}

/**
 * Runs the post-load startup sequence and starts the frame loop.
 *
 * @param {CompositionDeps} deps boot-phase objects created by main.js
 * @param {ReturnType<typeof import('./controllers.js').composeControllers>} controllers wired runtime controllers
 * @param {ReturnType<typeof import('./features.js').composeFeatures>} features lazy feature wrappers
 * @param {ReturnType<typeof import('../frame-loop.js').createFrameLoop>} frameLoop the frame loop
 */
export async function startTour(deps, controllers, features, frameLoop) {
  const {
    loader: { setLoad, finishLoad },
    session: s,
    cameraRig,
    camera,
    graphics,
    snow,
    perf,
  } = deps
  const { freeCam, tutorial } = features
  const { avalanches, mobile, hud, world, drive, telemetry } = controllers

  const mapSelect = bindStartupMenus(telemetry, perf, world)
  setLoad(96, tr('load.status.shaders'))
  await nextFrame()
  cameraRig.controls.update()
  snow.refreshDepth()
  clearGround(camera, cameraRig.controls.target, snow.cameraGround)
  graphics.validateInitial(() => frameLoop.renderFrame(undefined, performance.now()))
  graphics.bindQualityControl({
    getCamera: () => freeCam.camera ?? camera,
    onAfterChange: frameLoop.resetClock,
  })
  bindLodControls({
    snow,
    lodPrefs: graphics.lodPrefs,
    onAfterChange: frameLoop.resetClock,
  })
  avalanches.updateSnowReport()
  mobile.update(s.downhill, s.manual, s.running, !!s.follower)
  hud.updateKickWarn()
  await nextFrame()
  finishLoad((mode) => {
    const playerName = /** @type {HTMLInputElement} */ ($('playerName'))
    world.setPlayerName(playerName?.value)
    drive.clear()
    frameLoop.resetClock()
    world.syncMultiplayerWorld()
    telemetry.start()
    telemetry.track('session_start', { world: s.worldTag, manual: s.manual, mode })
    if (mode === 'tour') mapSelect.open()
    else if (mode === 'learning') tutorial?.enter(1)
    else if (mode === 'buriedSearch') $('openBuriedSearch')?.click()
    else if (mode === 'drawPath') $('openPath')?.click()
  })

  frameLoop.start()
}
