// @ts-check
// Capture the state that world regeneration destroys when entering a mode.
import * as T from 'three'
import { motion } from '../sim/slope.js'
import { input$ } from './dom.js'

/**
 * @typedef {object} TourSnapshotApp
 * @property {ReturnType<typeof import('../sim/session.js').createSkierSession>} session
 * @property {import('./facade-types.js').SnowFacade} snow
 * @property {ReturnType<typeof import('./world-controller.js').createWorldController>} world
 * @property {ReturnType<typeof import('./skier-controller.js').createSkierController>} skier
 * @property {ReturnType<typeof import('./hud-panel.js').createHudPanel>} hud
 * @property {ReturnType<typeof import('./camera-rig.js').createCameraRig>} cameraRig
 * @property {import('./facade-types.js').CameraFacade} camera
 * @property {import('./controls.js').DriveController} drive
 * @property {ReturnType<typeof import('./risk-ui.js').createRiskUI>} riskUI
 */

/** @param {TourSnapshotApp} app */
export function captureTour(app) {
  const { session: s, snow, world, cameraRig, riskUI } = app
  const ledger = snow.ledger
  const risk = riskUI?.getState()
  return {
    tour: s.tour,
    offset: { x: snow.offset.x, y: snow.offset.y },
    look: world.playerLook,
    partyLooks: world.partyLooks,
    camera: cameraRig.captureOrbit(),
    risk: risk ? { ...risk, factors: { ...risk.factors } } : null,
    session: s.capture(),
    ledger: {
      revision: ledger.revision,
      bed: [...ledger.bed],
      moving: [...ledger.moving],
      deposit: [...ledger.deposit],
      recent: [...ledger.recent],
    },
    tracks: snow.tracks.snapshot(),
  }
}

/** @param {TourSnapshotApp} app @param {ReturnType<typeof captureTour>} snap */
export function restoreTour(app, snap) {
  const { session: s, snow, world, skier, hud, cameraRig, camera, drive, riskUI } = app
  world.startWorld(snap.tour, { syncRoom: false })
  for (const name of /** @type {const} */ (['bed', 'moving', 'deposit', 'recent'])) {
    const layer = snow.ledger[name]
    layer.clear()
    for (const [key, value] of snap.ledger[name]) layer.set(key, value)
  }
  snow.ledger.revision = snap.ledger.revision
  snow.tracks.restore(snap.tracks)
  if (snap.session.downhill !== s.downhill) hud.switchMode(snap.session.downhill, false)
  hud.controlMode(snap.session.manual)
  hud.setPlayback(snap.session.playback)
  hud.setRunning(snap.session.running)
  if (snap.look) world.setPlayerLook(snap.look)
  world.setPartyLooks(snap.partyLooks)
  skier.finishJump()
  skier.stopFollowing()
  drive.clear()
  snow.offset.set(snap.offset.x, snap.offset.y)
  snow.follow()
  snow.refreshDepth()
  world.readSurface()
  skier.setDirection(snap.session.heading)
  s.restoreSnapshot(snap.session)
  if (!snap.tour) {
    input$('pitch').value = String(snap.session.degrees)
    snow.pitch(motion(snap.session.degrees, 0).grade)
  }
  if (snap.risk) {
    riskUI.applyState(snap.risk)
    riskUI.syncWindBadge?.()
  }
  hud.updatePanel()
  cameraRig.controls.target.copy(snap.camera.fromTarget)
  camera.position
    .copy(snap.camera.fromTarget)
    .add(new T.Vector3().setFromSpherical(snap.camera.from))
  cameraRig.controls.update()
  world.syncMultiplayerWorld()
}

/** @typedef {ReturnType<typeof captureTour>} TourSnapshot */

/**
 * Narrow snapshot port consumed by lazy features. The composition root owns
 * the wide runtime object; features only see these two operations.
 * @typedef {object} TourSnapshotBoundary
 * @property {() => TourSnapshot} capture
 * @property {(snap: TourSnapshot) => void} restore
 */

/**
 * Create the snapshot port for a feature adapter.
 * @param {TourSnapshotApp} app runtime objects needed by capture and restore
 * @returns {TourSnapshotBoundary}
 */
export function createTourSnapshotBoundary(app) {
  return {
    capture: () => captureTour(app),
    restore: (snap) => restoreTour(app, snap),
  }
}
