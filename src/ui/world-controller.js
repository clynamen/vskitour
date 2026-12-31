// @ts-check
// World switching, Real Tour streaming loader, procedural peaks, minimap teleport,
// and multiplayer room synchronization.
import { maps } from '../render/real.js'
import { CAMERA_FAR, CAMERA_FAR_REAL, CAMERA_NEAR, CAMERA_NEAR_REAL } from '../sim/graphics.js'
import { mountainTour } from '../sim/mountain.js'
import { limit, motion } from '../sim/slope.js'
import { $, dialog$, select$ } from './dom.js'
import { createTourParty } from './tour-party.js'
import { createWorldSelection } from './world-selection.js'
import { drawMap } from './minimap.js'
import { generateRandomName, loadSavedName, savePlayerName } from './multiplayer.js'
import { mpMapKey } from '../sim/protocol.js'

/** @typedef {import('../sim/session.js').TourTerrain} TourTerrain */
/** @typedef {ReturnType<typeof import('./game-modes.js').createGameModes>} GameModes */
/** @typedef {import('./facade-types.js').SnowFacade} SnowFacade */
/** @typedef {import('./facade-types.js').StrideFacade} StrideFacade */
/** @typedef {import('./facade-types.js').CompanionRigFacade} CompanionRigFacade */
/** @typedef {import('./facade-types.js').EffectsFacade} EffectsFacade */
/** @typedef {import('./facade-types.js').WeatherFacade} WeatherFacade */
/** @typedef {import('./facade-types.js').SceneFacade} SceneFacade */
/** @typedef {import('./facade-types.js').CameraFacade} CameraFacade */

/**
 * @param {object} deps
 * @param {ReturnType<typeof import('../sim/session.js').createSkierSession>} deps.session
 * @param {SceneFacade} deps.scene
 * @param {CameraFacade} deps.camera
 * @param {ReturnType<typeof import('./camera-rig.js').createCameraRig>} deps.cameraRig
 * @param {SnowFacade} deps.snow terrain/renderer facade
 * @param {StrideFacade} deps.stride skier rig
 * @param {CompanionRigFacade} deps.companionRig NPC rig factory
 * @param {EffectsFacade} deps.effects
 * @param {WeatherFacade} deps.weather
 * @param {{ waitingToStart?: boolean }} deps.loader
 * @param {import('./controls.js').DriveController} deps.drive
 * @param {ReturnType<typeof import('./telemetry.js').createTelemetry>} deps.telemetry
 * @param {ReturnType<typeof import('./multiplayer.js').createMultiplayer>} deps.multiplayer
 * @param {ReturnType<typeof import('./risk-ui.js').createRiskUI>} deps.riskUI
 * @param {ReturnType<typeof import('./skier-controller.js').createSkierController>} deps.skier
 * @param {ReturnType<typeof import('./hud-panel.js').createHudPanel>} deps.hud
 * @param {ReturnType<typeof import('./avalanche-controller.js').createAvalancheController>} deps.avalanches
 * @param {GameModes} deps.modes
 * @param {() => ReturnType<typeof import('./lazy-features.js').createLazyTutorial> | null} deps.getTutorial
 * @param {() => ReturnType<typeof import('./lazy-features.js').createLazyStudio> | null} deps.getStudio
 * @param {() => ReturnType<typeof import('./free-camera.js').createFreeCamera> | null} deps.getFreeCam
 */
export function createWorldController({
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
  modes,
  getTutorial,
  getStudio,
  getFreeCam,
}) {
  let playerName = loadSavedName()
  const party = createTourParty({ scene, snow, stride, companionRig })

  /** @param {string | undefined} [entered] */
  function setPlayerName(entered) {
    if (entered !== undefined) {
      const saved = savePlayerName(entered)
      playerName = saved || generateRandomName()
    } else if (!playerName) {
      playerName = generateRandomName()
    }
  }
  function syncMultiplayerWorld() {
    if (
      s.search ||
      loader.waitingToStart ||
      document.body.classList.contains('inspecting') ||
      document.body.classList.contains('tutorial')
    ) {
      multiplayer.join(null)
      return
    }
    multiplayer.join(mpMapKey(s.tour), playerName)
  }

  function resetParty() {
    party.resetParty(s.tour)
  }

  function readSurface() {
    // Practice mode (local_testing) has no tour — fall back to the pitch slider
    // (read through the HUD panel, which owns the #pitch/#angle DOM elements).
    if (!s.tour) {
      s.update({ degrees: hud.readPitchSlider() })
      hud.syncAngleLabel()
      return
    }
    const terrainSlope = s.tour.slope(-snow.offset.x, -snow.offset.y)
    const blocked = s.degrees >= limit
    s.update({ terrainSlope, degrees: terrainSlope.angle })
    if (s.downhill) hud.updateForward()
    if (blocked !== s.degrees >= limit && !s.turn && !s.caught) hud.updatePanel()
    hud.syncAngleLabel()
  }

  // Jump the skier to a world position picked on the enlarged map. The click
  // lands inside the map window, which matches the movement bounds, so no
  // extra clamping is needed here.
  /**
   * @param {number} x
   * @param {number} z
   * @returns {boolean} whether the teleport ran
   */
  function teleportTo(x, z) {
    if (!modes.allowWorldAction()) return false
    if (
      !s.tour ||
      !s.canInteract ||
      s.search ||
      loader.waitingToStart ||
      getTutorial()?.active ||
      getStudio()?.active ||
      getFreeCam()?.active
    ) {
      return false
    }
    skier.finishJump()
    skier.stopFollowing()
    drive.clear()
    snow.offset.set(-x, -z)
    snow.follow()
    readSurface()
    cameraRig.reset()
    return true
  }

  const { startWorld, selectReal, cancelSelection } = createWorldSelection({
    session: s,
    loader,
    applyWorld,
    selector: $('realMap'),
    realModeEl: $('realMode'),
    mapStatusEl: $('mapLoading'),
  })

  // `syncRoom: false` lets an internal caller (a Buried Search restore) suppress
  // this world-start room sync so it can rejoin exactly once itself, after it
  // has re-applied the rest of the saved state.
  /**
   * @param {TourTerrain | null} next
   * @param {{ syncRoom?: boolean }} [options]
   */
  function applyWorld(next, { syncRoom = true } = {}) {
    const previousMapId = s.tour?.id
    skier.finishJump()
    skier.stopFollowing()
    avalanches.clearEvent()
    drive.clear()
    s.update({ transition: null })
    hud.switchMode(false, false)
    skier.cancelKick()
    s.resetForWorld(next)
    try {
      telemetry.setContext({ world: s.worldTag, mode: 'ascent' })
      telemetry.track('world_start', {
        world: s.worldTag,
        seed: s.tour?.seed ?? null,
        real: !!s.tour?.real,
      })
      const real = !!s.tour?.real
      document.body.classList.toggle('real', real)
      for (const id of ['realSettings', 'mapInfo', 'menuMapRow']) $(id).hidden = !real
      camera.far = real ? CAMERA_FAR_REAL : CAMERA_FAR
      camera.near = real ? CAMERA_NEAR_REAL : CAMERA_NEAR
      camera.updateProjectionMatrix()
      $('summits').hidden = true
      $('generate').hidden = real
      $('route').setAttribute('aria-checked', 'false')
      $('realMode').setAttribute('aria-pressed', String(real))
      if (real) {
        const km = s.tour.size / 1000
        $('mapSize').textContent = `${km} × ${km} km`
        hud.controlMode(true)
        s.setPace(0)
      }
      effects.reset(false)
      snow.generate(s.tour)
      weather.reset(s.tour)
      resetParty()
      snow.lights.bindScene()
      $('tourMode').setAttribute('aria-pressed', String(!!s.tour && !real))
      $('local_testing').setAttribute('aria-pressed', String(!s.tour))
      $('navigator').hidden = !s.tour
      $('peakMarker').hidden = true
      hud.setPitchSliderEnabled(!s.tour)
      if (s.tour) {
        drawMap(s.tour)
        readSurface()
      } else {
        s.update({ degrees: hud.readPitchSlider() })
        snow.pitch(motion(s.degrees, 0).grade)
      }
      const bearing = s.tour?.resort && s.tour.route.find(([x, z]) => Math.hypot(x, z) > 20)
      skier.setDirection(bearing ? (Math.atan2(bearing[0], -bearing[1]) * 2) / Math.PI : 0)
      snow.move(0, 0)
      // A real map may declare a default wind (a windDirections key, named by
      // where it blows FROM). Apply it when switching to that map; restarting
      // the same map keeps the wind the skier picked themselves.
      if (s.tour?.real && s.tour.defaultWind && s.tour.id !== previousMapId)
        riskUI.applyState({ wind: s.tour.defaultWind })
      riskUI.syncWindBadge()
      riskUI.sampleSnow(false)
      cameraRig.reset()
      if (syncRoom) syncMultiplayerWorld()
      getFreeCam()?.syncFromCamera()
    } catch (error) {
      // Only the session's tour reference is rolled back; side effects already
      // applied above (the world_start telemetry event, the body class toggle
      // and the HUD DOM writes) stay in place. Rethrowing lets callers handle
      // the failure: boot falls back to a random map when s.tour is null, and
      // an interactive map pick reports "map unavailable".
      s.setTour(null)
      throw error
    }
  }

  function newPeak() {
    const seed = 1000 + Math.floor(Math.random() * 9000)
    startWorld(mountainTour(seed === s.tour?.seed ? 1000 + ((seed - 999) % 9000) : seed))
  }

  // --- Map & world switcher DOM bindings ---

  // User-facing world changes route through the mode policy so an owning
  // activity (a Buried Search, above all) keeps its terrain, debris, timer and
  // snapshot. Rejected actions are fully inert — the menu stays open and the
  // world, camera, round and connections are unchanged. Internal feature
  // operations (search setup/restore, tutorial chapters, boot, the map picker)
  // call startWorld/selectReal/newPeak directly and bypass this policy.
  $('generate').onclick = () => modes.requestWorldAction(newPeak)
  $('restart').onclick = () =>
    modes.requestWorldAction(() => {
      if (dialog$('menuDialog').open) dialog$('menuDialog').close()
      startWorld(s.tour)
    })
  $('local_testing').onclick = () =>
    modes.requestWorldAction(() => {
      dialog$('devMenu').close()
      if (s.tour) startWorld(null)
      else cancelSelection()
    })
  $('tourMode').onclick = () =>
    modes.requestWorldAction(() => {
      if (dialog$('menuDialog').open) dialog$('menuDialog').close()
      if (!s.tour || s.tour.real) newPeak()
      else cancelSelection()
    })
  for (const map of maps) select$('realMap').add(new Option(map.name, map.id))
  select$('realMap').value = 'sudelfeld'

  select$('realMap').onchange = () =>
    modes.requestWorldAction(() => {
      if (dialog$('menuDialog').open) dialog$('menuDialog').close()
      selectReal(false)
    })
  $('realMode').onclick = () =>
    modes.requestWorldAction(() => {
      if (dialog$('menuDialog').open) dialog$('menuDialog').close()
      if (!s.tour?.real) selectReal(false)
    })
  $('route').onclick = () => {
    const show = $('route').getAttribute('aria-checked') !== 'true'
    $('route').setAttribute('aria-checked', String(show))
    drawMap(s.tour, show)
    snow.route(show)
  }

  return {
    get playerLook() {
      return party.playerLook
    },
    get partyLooks() {
      return party.partyLooks
    },
    setPlayerLook: party.setPlayerLook,
    setPartyLooks: party.setPartyLooks,
    setPlayerName,
    syncMultiplayerWorld,
    resetParty,
    advanceParty: party.advanceParty,
    drawParty: party.drawParty,
    readSurface,
    teleportTo,
    startWorld,
    newPeak,
    selectReal,
  }
}
