// @ts-check
// HUD panel, mode/speed controls, 3D inclinometer gauge readout, and toolbar bindings.
import { onLanguageChange, t as tr } from '../i18n/i18n.js'
import { gaugeColor } from '../render/inclinometer.js'
import { finishProjection } from '../render/projection.js'
import { descend, drivingPitch, skateLimit } from '../sim/descent.js'
import { currentViewYaw, limit, skiPitch, SPRINT_MULTIPLIER } from '../sim/slope.js'
import { $, button$, input$, output$ } from './dom.js'

/** @typedef {import('./facade-types.js').SnowFacade} SnowFacade */
/** @typedef {import('./facade-types.js').StrideFacade} StrideFacade */
/** @typedef {import('./facade-types.js').EffectsFacade} EffectsFacade */
/** @typedef {import('./facade-types.js').FeetFacade} FeetFacade */
/** @typedef {import('./facade-types.js').GaugeFacade} GaugeFacade */
/** @typedef {import('./facade-types.js').CameraFacade} CameraFacade */
/** @typedef {import('./facade-types.js').CameraRigFacade} CameraRigFacade */
/** @typedef {import('./facade-types.js').SkierFacade} SkierFacade */

const SVG_NS = 'http://www.w3.org/2000/svg'
const STYLES = ['short', 'auto', 'wide']

const speedKey = (mode) => `vskitour.speed.${mode}`
const legacySpeedKey = (mode) => `vtour.speed.${mode}`

function setPlayIcon(running) {
  const svg = $('play').querySelector('svg')
  const path = document.createElementNS(SVG_NS, 'path')
  if (running) {
    path.setAttribute('d', 'M8 5v14M16 5v14')
    path.setAttribute('stroke-width', '4')
  } else {
    path.setAttribute('d', 'M6 4v16l14-8z')
    path.setAttribute('fill', 'white')
  }
  svg.replaceChildren(path)
}

/** Synchronize playback state and its accessible control. */
export function setRunningState(s, running) {
  s.setRunning(running)
  $('play').title = `${running ? tr('status.pause') : tr('status.play')} (P)`
  $('play').setAttribute('aria-label', running ? tr('status.pause') : tr('status.play'))
  setPlayIcon(running)
}

function setInstructions(lines) {
  const nodes = []
  for (let i = 0; i < lines.length; i++) {
    if (i > 0) nodes.push(document.createElement('br'))
    nodes.push(document.createTextNode(lines[i]))
  }
  $('instructions').replaceChildren(...nodes)
}

/**
 * @param {object} deps
 * @param {ReturnType<typeof import('../sim/session.js').createSkierSession>} deps.session
 * @param {CameraFacade} deps.camera
 * @param {CameraRigFacade} deps.cameraRig camera controller
 * @param {SnowFacade} deps.snow terrain/renderer facade
 * @param {GaugeFacade} deps.gauge inclinometer
 * @param {StrideFacade} deps.stride skier rig
 * @param {EffectsFacade} deps.effects
 * @param {FeetFacade} deps.feet
 * @param {{matches: boolean}} deps.compact
 * @param {import('./controls.js').DriveController} deps.drive
 * @param {ReturnType<typeof import('./telemetry.js').createTelemetry>} deps.telemetry
 * @param {SkierFacade} deps.skier maneuver controller
 * @param {() => void} deps.clearEvent
 */
export function createHudPanel({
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
  clearEvent,
}) {
  const buttons = [button$('left'), button$('up'), button$('right')]
  // Keep both playback settings in memory even when browser storage is unavailable.
  const rates = { Ascent: 1, Downhill: 1 }
  // A mode (Buried Search) can temporarily own playback: while the override
  // is set, ski-mode switches keep the override instead of the user's saved
  // per-mode rate, and the speed slider never writes the override into the
  // saved rates or localStorage — the user's preference survives the mode.
  /** @type {number | null} */
  let playbackOverride = null
  for (const mode of Object.keys(rates)) {
    try {
      for (const key of [speedKey(mode), legacySpeedKey(mode)]) {
        const value = Number(localStorage.getItem(key))
        if (Number.isInteger(value) && value >= 1 && value <= 50) {
          rates[mode] = value
          break
        }
      }
    } catch {
      // Storage may be unavailable (private browsing); the default rates apply.
    }
  }

  /** @param {boolean} value */
  function setManualFlag(value) {
    s.setManual(value)
    $('manual').setAttribute('aria-pressed', String(s.manual))
    $('demo').setAttribute('aria-pressed', String(!s.manual))
  }

  /** @param {boolean} locked */
  function lockMovement(locked) {
    for (const b of buttons) b.disabled = locked || !!s.turn
    button$('kick').disabled = locked || !!s.turn || s.slip !== null
    button$('autoFollow').disabled = locked || s.slip !== null
  }

  /** @param {string} text */
  function note(text) {
    if ($('status').textContent !== text) $('status').textContent = text
  }

  /** @returns {boolean} */
  function skatingTerrain() {
    return drivingPitch(s.degrees, s.tour ? s.terrainSlope : null) <= skateLimit
  }

  /** @param {number} speed playback rate (1-50) */
  function setPlayback(speed) {
    s.setPlayback(speed)
    input$('timeScale').value = String(speed)
    output$('rate').value = `${speed}×`
  }

  /** Re-apply the saved rate for the current ski mode (or the override). */
  function restoreSpeed() {
    const mode = s.downhill ? 'Downhill' : 'Ascent'
    $('rateLabel').textContent =
      mode === 'Downhill' ? tr('drive.downhillSpeed') : tr('drive.ascentSpeed')
    setPlayback(playbackOverride ?? rates[mode])
  }

  /**
   * Temporarily own playback (Buried Search forces 1×). `null` releases the
   * override and re-applies the user's saved rate for the current ski mode.
   * @param {number | null} speed
   */
  function setPlaybackOverride(speed) {
    playbackOverride = speed
    if (speed === null) restoreSpeed()
    else setPlayback(speed)
  }

  /**
   * @param {number} metres
   * @param {number} climb
   * @param {boolean} [actual] count travel on tours too (collision sweeps)
   */
  function travel(metres, climb, actual = false) {
    if (s.tour && !actual) return
    if (!s.caught && s.slip === null && s.jump?.phase !== 'air') {
      s.addTravel(metres, 0, true, false)
    }
    if (!s.manual) return
    s.addTravel(metres, climb, false, true)
    const label =
      s.distance.toFixed(1) +
      ' m · ' +
      (s.vertical >= 0 ? '+' : '') +
      s.vertical.toFixed(1) +
      tr('status.vertical')
    if ($('distance').textContent !== label) $('distance').textContent = label
  }

  /** Refresh the forward/brake/steer button labels for the current mode. */
  function updateForward() {
    const forward = /** @type {HTMLElement} */ (document.querySelector('[data-drive="forward"]'))
    const action = s.downhill
      ? skatingTerrain()
        ? tr('drive.skate')
        : tr('drive.tuck')
      : tr('drive.forward')
    if (forward.getAttribute('aria-label') === action && s.downhill) return
    forward.title = s.downhill ? action : tr('drive.moveForward')
    forward.setAttribute('aria-label', action)
    if (s.downhill) {
      setInstructions([
        `A / D ${tr('drive.steer').trim()}`,
        `W ${action.toLowerCase()} · S ${tr('drive.brake').toLowerCase()}`,
      ])
    } else if (s.follower) {
      setInstructions([`WASD · M ${tr('drive.manual')}`, `J ${SPRINT_MULTIPLIER}×`])
    } else {
      setInstructions([`W · S · A / D · J ${SPRINT_MULTIPLIER}×`])
    }
  }

  /** Refresh the whole panel from session state. */
  function updatePanel() {
    const blocked = s.degrees >= limit
    buttons.forEach((b, i) =>
      b.setAttribute('aria-pressed', String(i - 1 === (s.slip === null ? s.heading : 0))),
    )
    button$('kick').disabled = !!s.caught || !!s.turn || s.slip !== null
    $('autoFollow').hidden = !s.tour?.real || s.downhill
    button$('autoFollow').disabled = !!s.caught || s.slip !== null
    $('up').dataset.blocked = String(blocked)
    $('up').title = blocked ? tr('status.tryUphill') : tr('status.climbStraight')
    $('status').textContent =
      s.slip !== null
        ? tr('status.lostGrip')
        : blocked
          ? tr('status.traverseOnly')
          : s.heading
            ? tr('status.traversing')
            : tr('status.climbing')
    for (const style of STYLES) $(style).setAttribute('aria-pressed', String(s.turnStyle === style))
    if (s.downhill) {
      const period = descend(
        { ...s.run },
        s.degrees,
        s.turnStyle,
        0,
        null,
        s.tour ? s.terrainSlope : null,
      ).period
      $('status').textContent =
        s.degrees === 0 && skatingTerrain()
          ? tr('status.flatCoasting')
          : tr('status.linkedTurns', { period: period.toFixed(1) })
    }
    $('climbPanel').hidden = s.downhill || s.manual || !!s.tour
    $('skiPanel').querySelector('nav').hidden = s.manual
    $('distance').hidden = !s.manual
    travel(0, 0)
    updateForward()
    const brakeButton = /** @type {HTMLElement} */ (document.querySelector('[data-drive="brake"]'))
    brakeButton.title = s.downhill ? tr('drive.brake') : tr('drive.back.hint')
    brakeButton.setAttribute('aria-label', s.downhill ? tr('drive.stop') : tr('drive.back'))
    for (const side of ['left', 'right']) {
      const button = /** @type {HTMLElement} */ (document.querySelector(`[data-drive="${side}"]`))
      button.title = (s.downhill ? tr('drive.steer') : tr('drive.rotate')) + side
      button.setAttribute('aria-label', button.title)
    }
    output$('angle').value = `${Math.round(s.degrees)}°`
    $('pitch').setAttribute('aria-valuetext', `${s.degrees} degrees`)
  }

  /** Toggle the kick-turn warning lamp. */
  function updateKickWarn() {
    const hidden = s.downhill || !!s.caught || !!s.transition
    const pitch = skiPitch(s.degrees, s.face, skier.uphillBearing())
    const warning =
      !hidden &&
      !s.follower &&
      !s.turn &&
      s.slip === null &&
      s.degrees >= limit &&
      pitch >= limit * 0.75
    $('kick').classList.toggle('warn', warning)
  }

  // Camera-facing 3D inclinometer plus its frontal 2D number, projected from
  // the anchor above the dial. The reported angle is the pitch ALONG the skis
  // (the same value climbInput compares against the 30° limit).
  function updateGauge() {
    const value = $('gaugeValue')
    if (!s.tour) {
      gauge.update(feet, s.degrees, false, camera)
      value.hidden = true
      return
    }
    const skiHeading = s.turn
      ? (-currentViewYaw(s) * 2) / Math.PI // yaw back to quarter turns, negated
      : s.face
    const pitch = skiPitch(s.degrees, skiHeading, skier.uphillBearing())
    const anchor = gauge.update(feet, pitch, !s.downhill && !s.caught && !s.transition, camera)
    if (!anchor) {
      value.hidden = true
      return
    }
    const pos = finishProjection(camera, anchor.x, anchor.y, anchor.z, innerWidth, innerHeight)
    if (pos.angle !== null) {
      value.hidden = true
      return
    }
    value.hidden = false
    value.style.left = `${pos.x}px`
    value.style.top = `${pos.y}px`
    value.textContent = `${Math.round(pitch)}°`
    value.style.color = gaugeColor(pitch)
  }

  /**
   * @param {boolean} value true = downhill, false = ascent
   * @param {boolean} [animate] run the camera/stride transition
   */
  function switchMode(value, animate = true) {
    if (value === s.downhill) return
    skier.finishJump()
    skier.stopFollowing()
    const savedOrbit = animate ? cameraRig.captureOrbit() : null
    const blend = animate ? stride.capture() : null
    clearEvent()
    drive.clear()
    skier.cancelKick()
    s.resetForModeSwitch(value)
    telemetry.setContext({ mode: value ? 'downhill' : 'ascent' })
    if (animate) telemetry.track('mode_switch', { mode: value ? 'downhill' : 'ascent' })
    restoreSpeed()
    snow.tracks.interrupt()
    effects.reset(value)
    $('climbPanel').hidden = value
    $('kick').hidden = value
    $('jump').querySelector('kbd').textContent = 'Space'
    $('jump').setAttribute('aria-keyshortcuts', 'Space')
    $('jump').title = tr('drive.jump.hint')
    $('skiPanel').hidden = !value
    $('ascent').setAttribute('aria-pressed', String(!value))
    $('descent').setAttribute('aria-pressed', String(value))
    cameraRig.reset()
    if (animate) {
      cameraRig.beginModeTransition(savedOrbit, blend)
      if (!value) s.setPace(0)
    }
    updatePanel()
  }

  /** @param {boolean} enabled true = manual control, false = demo/auto */
  function controlMode(enabled) {
    if (enabled) skier.stopFollowing()
    if (enabled === s.manual || (s.tour?.real && !enabled)) return
    drive.clear()
    s.setManualMode(enabled)
    if (!s.manual && !s.turn && !s.caught && s.slip === null) {
      skier.setDirection(Math.sign(s.heading))
    }
    $('manual').setAttribute('aria-pressed', String(s.manual))
    $('demo').setAttribute('aria-pressed', String(!s.manual))
    telemetry.track('control_mode', { manual: s.manual })
    updatePanel()
  }

  // --- Toolbar & panel event bindings ---

  const setRunning = (running) => setRunningState(s, running)
  $('play').onclick = () => setRunning(!s.running)
  $('view').onclick = () => {
    if (compact.matches) return
    const hidden = document.body.classList.toggle('scenic')
    const label = hidden ? tr('footer.showPanels') : tr('footer.hidePanels')
    $('view').title = `${label} (H)`
    $('view').setAttribute('aria-label', label)
  }
  $('reset').onclick = () => {
    s.setManualView(false)
    cameraRig.reset()
  }
  $('full').onclick = () =>
    document.fullscreenElement
      ? document.exitFullscreen()
      : document.documentElement.requestFullscreen()

  for (const style of STYLES) {
    $(style).onclick = () => {
      s.setTurnStyle(style)
      updatePanel()
    }
  }
  $('ascent').onclick = () => switchMode(false)
  $('descent').onclick = () => switchMode(true)
  $('demo').onclick = () => controlMode(false)
  $('manual').onclick = () => controlMode(true)
  $('demo').setAttribute('aria-pressed', String(!s.manual))
  $('manual').setAttribute('aria-pressed', String(s.manual))

  // JS-rendered strings refresh on language switch; data-i18n elements are
  // handled by i18n.js itself, and tutorial.js re-renders its own step card.
  onLanguageChange(() => {
    updatePanel()
    $('jump').querySelector('span').textContent = tr('drive.jump')
  })

  restoreSpeed()
  $('timeScale').oninput = () => {
    // While a mode owns playback, keep its rate and never persist the
    // override into the user's saved preferences.
    if (playbackOverride !== null) {
      setPlayback(playbackOverride)
      return
    }
    const mode = s.downhill ? 'Downhill' : 'Ascent'
    rates[mode] = Number(input$('timeScale').value)
    setPlayback(rates[mode])
    try {
      localStorage.setItem(speedKey(mode), String(rates[mode]))
      localStorage.removeItem(legacySpeedKey(mode))
    } catch {
      // Persistence is best-effort; the rate still applies for the session.
    }
  }
  $('timeScale').addEventListener('pointerup', () => $('timeScale').blur())
  // --- Pitch slider & angle output ownership ---
  // The #pitch slider and #angle output are HUD DOM elements. This panel owns
  // them: world-controller and other non-HUD modules read the practice pitch
  // and sync the angle label through these functions instead of querying the
  // DOM element ids directly.

  /** Practice-mode pitch from the #pitch slider (source of truth when no tour
   *  is loaded — the slider is hidden and disabled while a tour is active). */
  function readPitchSlider() {
    return Number(input$('pitch').value)
  }

  /** Sync the #angle output label from the session's current degrees. Skips
   *  the DOM write when the label is already correct. */
  function syncAngleLabel() {
    const label = `${Math.round(s.degrees)}°`
    if (output$('angle').value !== label) output$('angle').value = label
  }

  /** Show/enable the #pitch slider (practice mode) or hide/disable it (tour).
   *  @param {boolean} enabled true = practice mode (slider active) */
  function setPitchSliderEnabled(enabled) {
    input$('pitch').hidden = !enabled
    input$('pitch').disabled = !enabled
  }

  // Preserve arrow-key slider adjustment for Tab users, but release focus
  // after a pointer drag so the next arrow press goes to the skier.
  $('pitch').addEventListener('pointerup', () => $('pitch').blur())
  let pendingPitch = false
  $('pitch').oninput = () => {
    if (pendingPitch || s.tour) return
    pendingPitch = true
    requestAnimationFrame(() => {
      pendingPitch = false
      if (s.tour) return
      const steep = s.degrees >= limit
      skier.finishJump()
      clearEvent()
      s.update({ degrees: Number(input$('pitch').value) })
      if (!s.manualView && (s.downhill || steep !== s.degrees >= limit)) cameraRig.reset()
      skier.setDirection(s.requested)
      snow.pitch(s.state.grade)
    })
  }

  return {
    setManualFlag,
    setRunning,
    lockMovement,
    note,
    skatingTerrain,
    setPlayback,
    setPlaybackOverride,
    restoreSpeed,
    travel,
    updateForward,
    updatePanel,
    updateKickWarn,
    updateGauge,
    switchMode,
    controlMode,
    readPitchSlider,
    syncAngleLabel,
    setPitchSliderEnabled,
  }
}
