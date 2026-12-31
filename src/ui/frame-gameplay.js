// @ts-check
import { clearGround } from '../render/terrain.js'
import { simulationSteps } from '../sim/slope.js'

/**
 * @param {ReturnType<typeof import('../sim/session.js').createSkierSession>} s
 * @param {ReturnType<typeof import('./skier-simulator.js').createSkierSimulator>} simulator
 * @param {number} seconds
 */
export function stepSimulation(s, simulator, seconds) {
  const { count } = simulationSteps(s.transition ? 0 : seconds, s.playback)
  let event, hit
  for (let i = 0; i < count && !s.gameOver; i++) {
    event = simulator.step(seconds / count, i === count - 1)
    if (s.impactContact) hit = s.impactContact
  }

  return { event, hit }
}

/**
 * @param {object} app
 * @param {ReturnType<typeof import('../sim/session.js').createSkierSession>} app.session
 * @param {ReturnType<typeof import('./skier-simulator.js').createSkierSimulator>} app.simulator
 * @param {ReturnType<typeof import('./sound.js').createSound>} app.sound
 * @param {ReturnType<typeof import('./lazy-features.js').createLazyTutorial>} app.tutorial
 * @param {ReturnType<typeof import('./camera-rig.js').createCameraRig>} app.cameraRig
 * @param {ReturnType<typeof import('./perf-harness.js').createPerfHarness>} app.perf
 * @param {ReturnType<typeof import('../render/terrain.js').landscape>} app.snow
 * @param {{updateMatrixWorld: () => void}} app.camera
 * @param {ReturnType<typeof import('../render/spindrift.js').spindrift>} app.weather
 * @param {ReturnType<typeof import('./risk-ui.js').createRiskUI>} app.riskUI
 * @param {ReturnType<typeof import('./graphics-runtime.js').createGraphicsRuntime>} app.graphics
 * @param {ReturnType<typeof import('./frame-presentation.js').createFramePresentation>['renderFrame']} app.renderFrame
 * @param {ReturnType<typeof import('./avalanche-controller.js').createAvalancheController>} app.avalanches
 * @param {ReturnType<typeof import('./mobile.js').mobileControls>} app.mobile
 * @param {ReturnType<typeof import('./hud-panel.js').createHudPanel>} app.hud
 */
export function createGameplayFrame({
  session: s,
  simulator,
  sound,
  tutorial,
  cameraRig,
  perf,
  snow,
  camera,
  weather,
  riskUI,
  graphics,
  renderFrame,
  avalanches,
  mobile,
  hud,
}) {
  return function stepGameplay(seconds, now, gust) {
    graphics.clearResized()
    perf.beginFrame(now)
    perf.beginPhase('simulate')
    const { event, hit } = stepSimulation(s, simulator, seconds)
    sound.update(s, event, hit)
    tutorial.clearDemoDrive()
    if (tutorial.active) tutorial.updateSkier(seconds)
    cameraRig.update(seconds)
    perf.endPhase('simulate')

    perf.beginPhase('refreshDepth')
    snow.refreshDepth(s.slideFocus?.x, s.slideFocus?.z)
    clearGround(camera, cameraRig.controls.target, snow.cameraGround)
    perf.endPhase('refreshDepth')

    perf.beginPhase('weather')
    // Keep short-lived weather readable even during time-lapse ascents.
    weather.update(
      s.running && !s.transition ? seconds : 0,
      camera,
      riskUI.wind,
      graphics.profile.level,
      tutorial.active || perf.hideWeather,
      gust,
    )
    perf.endPhase('weather')

    renderFrame(event, now, seconds)

    perf.beginPhase('ui')
    avalanches.updateSnowReport()
    mobile.update(s.downhill, s.manual, s.running, !!s.follower)
    hud.updateKickWarn()
    perf.endPhase('ui')
    perf.endFrame(now)
  }
}
