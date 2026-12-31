// @ts-check
// Free-camera flight mode that leaves the skier camera untouched while exploring.
import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { clearGround } from '../render/terrain.js'
import { $ } from './dom.js'

/** @typedef {import('./facade-types.js').SceneFacade} SceneFacade */
/** @typedef {import('./facade-types.js').PresentationFacade} PresentationFacade */
/** @typedef {import('./facade-types.js').CameraFacade} CameraFacade */
/** @typedef {import('./facade-types.js').ControlsFacade} ControlsFacade */
/** @typedef {import('./facade-types.js').SnowFacade} SnowFacade */

/**
 * @param {object} deps
 * @param {SceneFacade} deps.scene
 * @param {PresentationFacade} deps.graphics
 * @param {CameraFacade} deps.camera gameplay camera (Three.PerspectiveCamera)
 * @param {ControlsFacade} deps.controls gameplay OrbitControls
 * @param {import('./controls.js').DriveController} deps.drive
 * @param {SnowFacade} deps.snow terrain/renderer facade
 * @param {{matches: boolean}} deps.compact
 * @param {ReturnType<typeof import('./telemetry.js').createTelemetry>} deps.telemetry
 * @param {() => boolean} deps.canEnter live policy: may the free camera open now
 * @param {(seconds: number, view: any, target: any) => void} deps.onRender per-frame hook while exploring
 */
export function createFreeCamera({
  scene,
  graphics,
  camera,
  controls,
  drive,
  snow,
  compact,
  telemetry,
  canEnter,
  onRender,
}) {
  /** @type {Set<string>} held flight keys */
  const cameraKeys = new Set()
  const travelVector = new T.Vector3()
  /** @type {any} the explorer OrbitControls, null when not exploring */
  let explorer = null

  function enter() {
    if (!canEnter() || explorer) return
    drive.clear()
    controls.enabled = false
    const orbit = new OrbitControls(camera.clone(), graphics.domElement)
    orbit.target.copy(controls.target)
    orbit.minDistance = 0.5
    orbit.maxDistance = 250
    orbit.zoomSpeed = 1.6
    orbit.enableDamping = true
    orbit.update()
    explorer = orbit
    document.body.classList.add('exploring')
    $('cameraBar').hidden = false
    $('exitCamera').focus()
    telemetry.track('free_camera')
  }

  function exit() {
    if (!explorer) return
    explorer.dispose()
    explorer = null
    cameraKeys.clear()
    controls.enabled = true
    document.body.classList.remove('exploring')
    $('cameraBar').hidden = true
    $(compact.matches ? 'settingsButton' : 'freeCamera').focus()
  }

  $('freeCamera').onclick = enter
  $('exitCamera').onclick = exit

  window.addEventListener(
    'keydown',
    (e) => {
      if (!explorer) return
      // The focus exclusion only reads Element.matches; the documented
      // downcast keeps it checked while optional chaining preserves the exact
      // runtime behavior for non-Element targets (see controls.js).
      const target = /** @type {EventTarget & {matches?: (selector: string) => boolean}} */ (
        e.target
      )
      if (target?.matches?.('input,select,textarea')) return
      e.stopImmediatePropagation()
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (e.code === 'Escape' || e.code === 'KeyC') {
        e.preventDefault()
        if (!e.repeat) exit()
      } else if (e.code === 'KeyL' || e.code === 'KeyO') {
        e.preventDefault()
        if (!e.repeat) $(e.code === 'KeyL' ? 'risk' : 'overlay').click()
      } else cameraKeys.add(e.code)
    },
    true,
  )
  window.addEventListener('keyup', (e) => cameraKeys.delete(e.code))
  window.addEventListener('blur', () => cameraKeys.clear())

  function syncFromCamera() {
    if (!explorer) return
    explorer.object.far = camera.far
    explorer.object.near = camera.near
    explorer.object.position.copy(camera.position)
    explorer.object.updateProjectionMatrix()
    explorer.target.copy(controls.target)
    explorer.update()
  }

  /**
   * @param {number} seconds
   * @param {boolean} resized
   */
  function update(seconds, resized) {
    const view = explorer.object
    if (resized) {
      view.aspect = camera.aspect
      view.fov = camera.fov
      view.updateProjectionMatrix()
    }
    /** @param {string} code */
    const held = (code) => Number(cameraKeys.has(code))
    const speed = held('ShiftLeft') || held('ShiftRight') ? 30 : 6
    travelVector
      .set(held('KeyD') - held('KeyA'), 0, held('KeyS') - held('KeyW'))
      .applyQuaternion(view.quaternion)
    travelVector.y += held('KeyE') - held('KeyQ')
    travelVector.normalize().multiplyScalar(speed * seconds)
    view.position.add(travelVector)
    explorer.target.add(travelVector)
    explorer.update()
    clearGround(view, explorer.target, snow.cameraGround, true)
    onRender(seconds, view, explorer.target)
    graphics.present(scene, view)
  }

  return {
    enter,
    exit,
    syncFromCamera,
    update,
    get active() {
      return !!explorer
    },
    get camera() {
      return explorer?.object ?? null
    },
  }
}
