// @ts-check
import { t as tr } from '../i18n/i18n.js'
import { clearGround } from '../render/terrain.js'
import { $ } from './dom.js'

/**
 * @param {object} app
 * @param {ReturnType<typeof import('../sim/session.js').createSkierSession>} app.session
 * @param {unknown} app.scene
 * @param {Pick<import('./facade-types.js').CameraFacade, 'position' | 'updateMatrixWorld'>} app.camera
 * @param {ReturnType<typeof import('./camera-rig.js').createCameraRig>} app.cameraRig
 * @param {ReturnType<typeof import('./graphics-runtime.js').createGraphicsRuntime>} app.graphics
 * @param {ReturnType<typeof import('../render/terrain.js').landscape>} app.snow
 * @param {Awaited<ReturnType<typeof import('../render/skier.js').tourer>>} app.stride
 * @param {ReturnType<typeof import('./peak-labels.js').peakLabels>} app.labelPeaks
 * @param {ReturnType<typeof import('./perf-harness.js').createPerfHarness>} app.perf
 * @param {ReturnType<typeof import('./telemetry.js').createTelemetry>} app.telemetry
 * @param {ReturnType<typeof import('./multiplayer.js').createMultiplayer>} app.multiplayer
 * @param {ReturnType<typeof import('./hud-panel.js').createHudPanel>} app.hud
 * @param {ReturnType<typeof import('./world-controller.js').createWorldController>} app.world
 * @param {ReturnType<typeof import('./frame-arrival.js').createArrivalTracker>} app.updateArrival
 */
export function createFramePresentation({
  session: s,
  scene,
  camera,
  cameraRig,
  graphics,
  snow,
  stride,
  labelPeaks,
  perf,
  telemetry,
  multiplayer,
  hud,
  world,
  updateArrival,
}) {
  let start = performance.now()
  let frames = 0

  function resetFps(now) {
    start = now
    frames = 0
  }

  function syncMultiplayerPose(slideEvent, now, frameDelta) {
    // No pose until a world finished starting: a failed startWorld can leave
    // tour set while playerLook is still undefined.
    const look = world.playerLook
    const pose = look ? s.buildLocalPose(snow.offset.x, snow.offset.y) : null
    if (pose) {
      pose.look = look.id
      if (s.jump) pose.j = { h: s.jump.height, f: s.jump.flex }
    }
    multiplayer.sendPose(pose, now)
    multiplayer.update(frameDelta, s.tour, snow, slideEvent ? cameraRig.wideCamera : camera)
  }

  function renderFrame(slideEvent, now, frameDelta = 0) {
    perf.beginPhase('preRender')
    stride.contacts(snow.contact, snow.height)
    snow.tracks.refresh(snow.offset)
    snow.cull()
    // During a Buried Search the party, multiplayer pose, minimap and summit
    // pins are hidden so nothing gives the burial away. The inclinometer stays
    // live: it is planted at the skier's own feet and reads the slope under
    // them, which matters for travel in avalanche terrain and reveals nothing
    // about the transmitter.
    hud.updateGauge()
    if (!s.search) {
      world.drawParty(camera)
      syncMultiplayerPose(slideEvent, now, frameDelta)
      if (s.tour) updateArrival(slideEvent)
      labelPeaks(s.tour, snow.offset, slideEvent ? null : camera)
    }
    perf.endPhase('preRender')

    perf.beginPhase('render')
    const useRawPass = perf.active && (!graphics.lens || !graphics.lens.enabled)
    if (useRawPass) {
      perf.beginGpuFrame()
      perf.beginPass('scene')
    }
    if (slideEvent) {
      const view = cameraRig.frameSlide(slideEvent, snow)
      $('release').style.setProperty('--elapsed', `${slideEvent.time * 100}%`)
      graphics.present(scene, view)
    } else {
      graphics.present(scene, camera)
    }
    if (useRawPass) {
      perf.endPass('scene')
      perf.endGpuFrame()
      perf.recordRenderInfo()
    }
    perf.endPhase('render')

    frames++
    if (now - start >= 3000) {
      const fps = Math.round((frames * 1000) / (now - start))
      telemetry.setFps(fps)
      $('full').title = `${tr('footer.fullscreen')} · ${fps} fps`
      frames = 0
      start = now
    }
  }

  function redraw() {
    if (graphics.resized) {
      clearGround(camera, cameraRig.controls.target, snow.cameraGround)
      graphics.present(scene, camera)
    }
    graphics.clearResized()
  }

  return { renderFrame, resetFps, redraw }
}
