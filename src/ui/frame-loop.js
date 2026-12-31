// @ts-check
import { gustMachine, treeWind } from '../render/real.js'

/** @param {{waitingToStart?: boolean, path?: boolean, diorama?: boolean, freeCamera?: boolean, studio?: boolean, covered?: boolean, gameOver?: boolean}} flags */
export function selectFrameView(flags) {
  if (flags.waitingToStart) return 'loading'
  if (flags.path) return 'path'
  if (flags.diorama) return 'diorama'
  if (flags.freeCamera) return 'freeCamera'
  if (flags.studio) return 'studio'
  if (flags.covered || flags.gameOver) return 'paused'
  return 'gameplay'
}

/**
 * @param {ReturnType<typeof import('../render/terrain.js').landscape>} snow
 * @param {ReturnType<typeof import('./risk-ui.js').createRiskUI>} riskUI
 * @param {ReturnType<typeof import('./tour-collisions.js').createTourCollisions>} collisions
 */
export function createAmbientTick(snow, riskUI, collisions) {
  const gustNext = gustMachine()
  return function tickAmbient(seconds) {
    const windVec = riskUI.wind
    // Random gusts shake the firs downwind, like the clouds.
    treeWind.time.value += seconds
    treeWind.gust.value = gustNext(seconds)
    treeWind.dir.value.set(windVec[0], windVec[1])
    // Integrate drift so changing wind steers existing clouds without teleporting them.
    snow.skyUniforms.drift.value.addScaledVector(treeWind.dir.value, seconds * 0.08)
    // Advance the wobble of the last tree hit.
    collisions.advanceEffects(seconds)
    return treeWind.gust.value
  }
}

/**
 * @param {object} app
 * @param {ReturnType<typeof import('../sim/session.js').createSkierSession>} app.session
 * @param {ReturnType<typeof import('./graphics-runtime.js').createGraphicsRuntime>} app.graphics
 * @param {ReturnType<typeof import('./loading.js').createLoader>} app.loader
 * @param {ReturnType<typeof import('./telemetry.js').createTelemetry>} app.telemetry
 * @param {ReturnType<typeof import('./mobile.js').mobileControls>} app.mobile
 * @param {ReturnType<typeof createAmbientTick>} app.tickAmbient
 * @param {ReturnType<typeof import('./lazy-features.js').createLazyStudio>} app.studio
 * @param {ReturnType<typeof import('./lazy-features.js').createLazyPath>} app.pathEditor
 * @param {ReturnType<typeof import('./lazy-features.js').createLazyTutorial>} app.tutorial
 * @param {ReturnType<typeof import('./free-camera.js').createFreeCamera>} app.freeCam
 * @param {ReturnType<typeof import('./lazy-features.js').createLazyBuriedSearch>} app.buriedSearch
 * @param {ReturnType<typeof import('./sound.js').createSound>} app.sound
 * @param {ReturnType<typeof import('./frame-gameplay.js').createGameplayFrame>} app.gameplay
 * @param {ReturnType<typeof import('./frame-presentation.js').createFramePresentation>} app.presentation
 */
export function createFrameLoop({
  session: s,
  graphics,
  loader,
  telemetry,
  mobile,
  tickAmbient,
  studio,
  pathEditor,
  tutorial,
  freeCam,
  buriedSearch,
  sound,
  gameplay,
  presentation,
}) {
  let last = performance.now()
  let frameDelta = 0

  function resetClock() {
    last = performance.now()
    presentation.resetFps(last)
  }

  function tick(now) {
    const seconds = Math.max(0, Math.min(0.1, (now - last) / 1000))
    last = now
    frameDelta = seconds
    const gust = tickAmbient(seconds)

    const view = selectFrameView({
      waitingToStart: loader.waitingToStart,
      path: pathEditor.active,
      diorama: tutorial.usesDiorama,
      freeCamera: freeCam.active,
      studio: studio.active,
      covered: mobile.covered,
      gameOver: s.gameOver,
    })
    sound.setActive(s.running && !s.transition && view === 'gameplay')
    if (view === 'loading') {
      if (graphics.resized) presentation.redraw()
      return
    }
    // Room synchronization is NOT driven from this loop: the world controller
    // owns syncMultiplayerWorld and the activities that change room eligibility
    // (world starts, search enter/restore, Studio inspection entry/exit) call it.
    telemetry.tick(
      seconds,
      !mobile.covered && !s.gameOver && (s.running || freeCam.active || studio.active),
    )
    if (view === 'path') {
      pathEditor.render()
      return
    }
    if (view === 'diorama') {
      tutorial.render(seconds, graphics.resized)
      graphics.clearResized()
      return
    }
    if (view === 'freeCamera') {
      freeCam.update(seconds, graphics.resized)
      graphics.clearResized()
      return
    }
    if (view === 'studio') {
      studio.render(seconds)
      return
    }
    // Resize clears the canvas even while a mobile panel pauses play.
    if (view === 'paused') {
      presentation.redraw()
      return
    }
    gameplay(seconds, now, gust)
    // Drive the Buried Search clock, receiver and HUD after the world step so
    // the reading reflects the player's current position.
    if (buriedSearch.active) buriedSearch.update(seconds)
  }

  function startLoop() {
    resetClock()
    graphics.renderer.setAnimationLoop(tick)
  }

  return {
    renderFrame: (slideEvent, now) => presentation.renderFrame(slideEvent, now, frameDelta),
    resetClock,
    start: startLoop,
  }
}
