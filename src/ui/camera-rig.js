// @ts-check
// Gameplay camera rig: OrbitControls, view presets/reset, animated mode-switch
// spherical transitions, fall-line follow tracking, and avalanche wide framing.
import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { clearGround } from '../render/terrain.js'
import { skiLine, wrapAngle } from '../sim/descent.js'
import { currentViewYaw, faceYaw, limit } from '../sim/slope.js'
import { $, input$ } from './dom.js'

/** @typedef {import('./facade-types.js').CameraFacade} CameraFacade */
/** @typedef {import('./facade-types.js').SnowFacade} SnowFacade */

/**
 * @param {object} deps
 * @param {CameraFacade} deps.camera gameplay camera (Three.PerspectiveCamera)
 * @param {any} deps.domElement renderer canvas for the orbit controls (pass-through to OrbitControls; no members read)
 * @param {ReturnType<typeof import('../sim/session.js').createSkierSession>} deps.session
 * @param {() => void} [deps.onTransitionDone] runs when a mode transition finishes
 */
export function createCameraRig({ camera, domElement, session: s, onTransitionDone }) {
  let transitionDone = onTransitionDone
  let transitionDoneBound = onTransitionDone !== undefined
  const controls = new OrbitControls(camera, domElement)
  controls.enablePan = false
  controls.enableDamping = true
  controls.dampingFactor = 0.105
  controls.minDistance = 1.48
  controls.maxDistance = 32

  const upAxis = new T.Vector3(0, 1, 0)
  const wideCamera = camera.clone()
  const focus = new T.Vector3()
  const arc = new T.Spherical()

  /** Bind the boot-time callback once its HUD dependency exists. */
  /** @param {() => void} callback */
  function setOnTransitionDone(callback) {
    if (transitionDoneBound) throw new Error('Camera transition callback is already bound')
    transitionDone = callback
    transitionDoneBound = true
  }

  function reset() {
    if (s.transition) s.updateTransition({ orbit: false })
    const steep = !s.tour && Number(input$('pitch').value) >= limit
    if (s.downhill) {
      const pitch = ((s.tour ? s.degrees : Number(input$('pitch').value)) * Math.PI) / 180
      camera.position.set(-0.65, 2.1 + 4.4 * Math.sin(pitch), -4.4 * Math.cos(pitch))
      s.setFollowYaw(skiLine(s.tour ? s.terrainSlope : null))
      camera.position.applyAxisAngle(upAxis, s.followYaw)
      controls.target.set(0, 0.96, 0)
    } else if (s.tour) {
      camera.position.set(0.76, 1.34, 5.25)
      controls.target.set(0.18, 1.53, 0)
      if (s.tour.real) {
        // Preset framing uses the plain facing yaw (no turn.viewYaw).
        s.setFollowYaw(faceYaw(s.face))
        camera.position
          .sub(controls.target)
          .applyAxisAngle(upAxis, s.followYaw)
          .add(controls.target)
      }
    } else if (steep) {
      camera.position.set(4.84, 1.47, 1.76)
      controls.target.set(0, 1.06, 0)
    } else {
      camera.position.set(0.99, 1.08, 4.43)
      controls.target.set(0.29, 1.32, 0)
    }
    controls.update()
  }

  controls.addEventListener('start', () => {
    s.setManualView(true)
    $('hint').style.opacity = String(0)
  })

  function captureOrbit() {
    const fromTarget = controls.target.clone()
    const from = new T.Spherical().setFromVector3(camera.position.clone().sub(fromTarget))
    return { fromTarget, from }
  }

  /**
   * @param {{fromTarget: any, from: any}} savedOrbit captured orbit (fromTarget/from)
   * @param {(u: number) => void} blend stride-pose blend
   */
  function beginModeTransition(savedOrbit, blend) {
    const target = controls.target.clone()
    const to = new T.Spherical().setFromVector3(camera.position.clone().sub(target))
    s.update({
      transition: {
        from: savedOrbit.from,
        to,
        target,
        fromTarget: savedOrbit.fromTarget,
        blend,
        elapsed: 0,
        orbit: true,
      },
    })
    controls.target.copy(savedOrbit.fromTarget)
    camera.position.setFromSpherical(savedOrbit.from).add(savedOrbit.fromTarget)
  }

  /** @param {number} seconds */
  function update(seconds) {
    if (s.transition) {
      const change = s.transition
      s.updateTransition({ elapsed: change.elapsed + seconds })
      const u = T.MathUtils.smoothstep(change.elapsed, 0, 1.35)
      change.blend(u)
      if (change.orbit && !s.manualView) {
        const { from, to, target, fromTarget } = change
        controls.target.lerpVectors(fromTarget, target, u)
        arc.set(
          T.MathUtils.lerp(from.radius, to.radius, u) + 0.65 * Math.sin(Math.PI * u),
          T.MathUtils.lerp(from.phi, to.phi, u) - 0.19 * Math.sin(Math.PI * u),
          from.theta + wrapAngle(to.theta - from.theta) * u,
        )
        camera.position.setFromSpherical(arc).add(controls.target)
      }
      if (u === 1) {
        s.update({ transition: null })
        transitionDone?.()
      }
    } else if (s.tour && (s.downhill || s.tour.real) && !s.manualView && s.running && !s.caught) {
      // Follow broad bends in the fall line without swinging around each ski turn.
      const delta = wrapAngle(
        (s.downhill ? skiLine(s.terrainSlope, s.followYaw) : currentViewYaw(s)) - s.followYaw,
      )
      const rotation = T.MathUtils.clamp(
        delta * (1 - Math.exp(-4 * seconds)),
        -2 * seconds,
        2 * seconds,
      )
      s.setFollowYaw(s.followYaw + rotation)
      camera.position.sub(controls.target).applyAxisAngle(upAxis, rotation).add(controls.target)
    }
    controls.update()
  }

  /**
   * @param {any} event slide event with zoom/focus/yaw (render-owned payload)
   * @param {SnowFacade} snow terrain/renderer facade
   */
  function frameSlide(event, snow) {
    if (!event) return camera
    // Leave OrbitControls untouched so the original view returns after the slide.
    const { zoom } = event
    wideCamera.copy(camera)
    wideCamera.position.addScaledVector(
      focus.subVectors(camera.position, controls.target),
      zoom * 0.94,
    )
    wideCamera.position.y += zoom * 3.65
    focus.copy(controls.target)
    const amount = zoom * T.MathUtils.clamp(event.focus, -1.7, 2.1)
    focus.x += amount * Math.sin(event.yaw)
    focus.z += amount * Math.cos(event.yaw)
    focus.y += snow.height(focus.x, focus.z)
    clearGround(wideCamera, focus, snow.cameraGround)
    return wideCamera
  }

  reset()

  return {
    controls,
    wideCamera,
    reset,
    captureOrbit,
    beginModeTransition,
    setOnTransitionDone,
    update,
    frameSlide,
  }
}
