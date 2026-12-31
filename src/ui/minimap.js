// @ts-check
// 2D contour minimap: north-up map canvas with a heading-up (GPS-style)
// rotation mode, skier locator with heading arrow, summit/finish marker and
// probe readouts. The heading-up transform spins #mapSpin about the map
// center; this module is the only writer of the --map-spin/--map-zoom-inv
// properties read by slope.css.
import { t as tr } from '../i18n/i18n.js'
import { mapLength } from '../sim/mountain.js'
import { finishProjection } from '../render/projection.js'
import { finishRadius } from '../sim/navigation.js'
import { button$ } from './dom.js'
import { minimapTransform, rotateVector } from './minimap-math.js'
import { mapBounds, paintTerrain } from './minimap-terrain.js'

/** @typedef {import('./minimap-terrain.js').MinimapTour} MinimapTour */

// The app shares one HUD. Each controller owns its bounds, markers, heading,
// rotation preference and DOM subscriptions from first use through disposal.
export function createMinimap() {
  /** @type {HTMLCanvasElement} */ let map
  /** @type {HTMLElement} */ let flag
  /** @type {HTMLElement} */ let dot
  /** @type {HTMLElement} */ let marker
  /** @type {HTMLElement} */ let arrow
  /** @type {HTMLElement | null} */ let frame
  /** @type {HTMLElement | null} */ let clip
  /** @type {HTMLElement | null} */ let spin
  /** @type {HTMLButtonElement | null} */ let rotateBtn
  /** @type {ResizeObserver | null} */ let resizeObserver = null
  let initialized = false
  /** @type {ReturnType<typeof mapBounds> | null} */
  let bounds = null
  /** @type {number | null} */
  let lastX = null
  /** @type {number | null} */
  let lastZ = null
  let heading = 0,
    probeMode = false
  let rotateMode = false
  /** @type {{heading:number, scale:number, tx:number, ty:number, w:number, h:number} | null} */
  let applied = null

  /**
   * Position a marker element over the map by world x/z.
   * @param {HTMLElement} element
   * @param {number} x east
   * @param {number} z south
   */
  function place(element, x, z) {
    if (!bounds) return
    const { left, top, width, height } = bounds
    element.style.left = ((x + left) / width) * 100 + '%'
    element.style.top = ((z + top) / height) * 100 + '%'
  }
  // Swing the heading arrow around the locator dot as the player moves.
  // The map is north-up: world +x runs right and world +z runs down, so the
  // screen bearing of a world delta (dx,dz) is atan2(dx,-dz).
  /**
   * @param {number} x east
   * @param {number} z south
   * @param {number | null} bearing true facing (radians, clockwise from north);
   *   null falls back to the travel direction between the last two positions
   */
  function headTowards(x, z, bearing) {
    if (bearing != null) {
      // Trust the skier's true facing over the travel direction: it keeps
      // rotating through in-place steering and sweeps through kick turns,
      // where the position barely moves or pivots off the facing.
      heading = bearing
      arrow.hidden = false
    } else if (lastX !== null) {
      const dx = x - lastX,
        dz = z - lastZ,
        dist = Math.hypot(dx, dz)
      // Skip teleports (world switches, probe jumps) and sub-millimeter noise;
      // a stationary player keeps their last heading.
      if (dist > 1e-4 && dist < 5) {
        heading = Math.atan2(dx, -dz)
        arrow.hidden = false
      }
    }
    lastX = x
    lastZ = z
    place(arrow, x, z)
    arrow.style.setProperty('--heading', (heading * 180) / Math.PI + 'deg')
    applyRotation()
  }

  // Heading-up (GPS-style) mode: the frame stays fixed and the map content
  // (#mapSpin) rotates about the map center, zooming with heading obliqueness
  // (coverScale via minimapTransform) so the rotated map covers the frame with
  // no corner bands, and panning just enough to keep the skier marker inside the
  // frame near map boundaries. #mapClip clips the content; markers counter-scale
  // via --map-zoom-inv to keep their screen size, and the screen-fixed north and
  // wind overlays read --map-spin (slope.css). This module is the only writer of
  // these properties.
  function applyRotation() {
    if (!frame || !spin) return
    if (!rotateMode || probeMode || !bounds) {
      clearRotation()
      return
    }
    const { left, top, width, height } = bounds
    const w = spin.clientWidth || 1,
      h = spin.clientHeight || 1
    const lx = lastX === null ? null : ((lastX + left) / width) * w
    const ly = lastZ === null ? null : ((lastZ + top) / height) * h
    const { scale: k, tx, ty } = minimapTransform(heading, w, h, lx, ly)
    // Skip the style writes when neither the heading, pan, nor box size changed.
    if (
      applied &&
      heading === applied.heading &&
      tx === applied.tx &&
      ty === applied.ty &&
      w === applied.w &&
      h === applied.h
    )
      return
    applied = { heading, scale: k, tx, ty, w, h }
    spin.style.transformOrigin = '50% 50%'
    spin.style.transform =
      (tx || ty ? 'translate(' + tx + 'px,' + ty + 'px) ' : '') +
      'rotate(' +
      -heading +
      'rad) scale(' +
      k +
      ')'
    frame.style.setProperty('--map-spin', heading + 'rad')
    frame.style.setProperty('--map-zoom-inv', String(1 / k))
  }

  function clearRotation() {
    if (!applied) return
    spin.style.transform = ''
    spin.style.transformOrigin = ''
    frame.style.removeProperty('--map-spin')
    frame.style.removeProperty('--map-zoom-inv')
    applied = null
  }

  function syncRotateBtn() {
    if (rotateBtn) rotateBtn.setAttribute('aria-checked', String(rotateMode))
  }

  /** @param {MouseEvent} e */
  function onRotateClick(e) {
    // The switch sits inside #mapFrame, whose click/dblclick handlers enlarge
    // the map and offer teleports; keep those from firing.
    e.stopPropagation()
    rotateMode = !rotateMode
    try {
      localStorage.setItem('vskitour.mapRotate', rotateMode ? '1' : '0')
    } catch {
      // Persistence is best-effort; the mode still applies for the session.
    }
    syncRotateBtn()
    applyRotation()
    // Release mouse/touch focus so a focus outline does not sit over the map.
    if (e.detail) rotateBtn.blur()
  }

  /** @param {MouseEvent} e */
  function onRotateDblclick(e) {
    e.stopPropagation()
  }

  // Bind only when a map is used. Importing the module requires no DOM.
  function getRefs() {
    if (initialized) return
    initialized = true
    map = /** @type {HTMLCanvasElement} */ (document.getElementById('topo'))
    flag = document.getElementById('summitFlag')
    dot = document.getElementById('locator')
    marker = document.getElementById('peakMarker')
    arrow = document.getElementById('headingArrow')
    frame = document.getElementById('mapFrame')
    clip = document.getElementById('mapClip')
    spin = document.getElementById('mapSpin')
    rotateBtn = button$('mapRotate')
    try {
      rotateMode = localStorage.getItem('vskitour.mapRotate') === '1'
    } catch {
      // Storage may be unavailable (private browsing); the map stays north-up.
    }
    rotateBtn?.addEventListener('click', onRotateClick)
    rotateBtn?.addEventListener('dblclick', onRotateDblclick)
    // Re-apply the heading-up transform whenever the map box changes size
    // (enlarged mapOpen mode, window resizes, orientation changes, tour
    // switches). The per-frame locate() call pauses while a panel covers the
    // screen, so the transform origin and cover scale must not depend on it.
    if (spin && typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => applyRotation())
      resizeObserver.observe(spin)
    }
    syncRotateBtn()
  }

  function disposeMinimap() {
    if (!initialized) return
    rotateBtn?.removeEventListener('click', onRotateClick)
    rotateBtn?.removeEventListener('dblclick', onRotateDblclick)
    resizeObserver?.disconnect()
    clearRotation()
    resizeObserver = null
    bounds = null
    lastX = lastZ = null
    heading = 0
    probeMode = rotateMode = false
    initialized = false
  }

  /**
   * Redraw the contour map for a tour and reset the locator state.
   * @param {MinimapTour} tour
   * @param {boolean} [show] draw the GPX route (real tours)
   */
  function drawMap(tour, show = false) {
    getRefs()
    bounds = mapBounds(tour)
    lastX = lastZ = null
    paintTerrain(map, tour, bounds, show)
    flag.hidden = !!tour.tutorial
    place(flag, tour.peak, tour.endZ ?? -mapLength)
    document.getElementById('seed').textContent = tour.tutorial
      ? tr('nav.learningMassif')
      : tour.real
        ? tour.short
        : tr('nav.randomSeed', { seed: tour.seed })
    map.setAttribute('aria-label', tr(tour.tutorial ? 'nav.ariaProbe' : 'nav.ariaFinish'))
    // The tour switch may have resized the map (real vs random navigator
    // widths); re-apply the heading-up transform for the new box immediately
    // instead of waiting for the next per-frame locate() call.
    applyRotation()
  }

  // Inverse of place(): viewport point -> world x/z plus frame fractions
  // (fx/fz and frameX/frameY) for positioning UI inside the screen-fixed
  // #mapFrame at the clicked spot. Null before the first drawMap() or if the
  // click lands outside the rotated map bounds.
  /**
   * @param {number} clientX viewport x (px)
   * @param {number} clientY viewport y (px)
   * @returns {{x: number, z: number, fx: number, fz: number, frameX: number, frameY: number} | null}
   *   world x/z plus map fractions (fx/fz) and frame fractions (frameX/frameY)
   */
  function mapToWorld(clientX, clientY) {
    if (!bounds) return null
    const { left, top, width, height } = bounds
    if (applied && frame && spin) {
      // Invert translate(tx, ty) rotate(-heading) scale(k) about the map center.
      const r = (clip || frame).getBoundingClientRect()
      if (!r.width || !r.height) return null
      const ox = r.left + r.width / 2,
        oy = r.top + r.height / 2
      const v = rotateVector(clientX - ox - applied.tx, clientY - oy - applied.ty, applied.heading)
      const w = spin.clientWidth || 1,
        h = spin.clientHeight || 1
      const mx = (w / 2 + v.x / applied.scale) / w,
        mz = (h / 2 + v.y / applied.scale) / h
      if (mx < 0 || mx > 1 || mz < 0 || mz > 1) return null
      const frameX = Math.max(0, Math.min(1, (clientX - r.left) / r.width)),
        frameY = Math.max(0, Math.min(1, (clientY - r.top) / r.height))
      return { x: mx * width - left, z: mz * height - top, fx: frameX, fz: frameY, frameX, frameY }
    }
    const r = map.getBoundingClientRect()
    if (!r.width || !r.height) return null
    const fx = (clientX - r.left) / r.width,
      fz = (clientY - r.top) / r.height
    return { x: fx * width - left, z: fz * height - top, fx, fz, frameX: fx, frameY: fz }
  }

  /**
   * Show the terrain probe (tutorial diorama) instead of the skier locator.
   * @param {number} x east
   * @param {number} z south
   * @param {number} y surface elevation (m)
   */
  function locateProbe(x, z, y) {
    getRefs()
    probeMode = true
    if (rotateBtn && !rotateBtn.hidden) rotateBtn.hidden = true
    place(dot, x, z)
    arrow.hidden = true
    lastX = lastZ = null
    document.getElementById('remaining').textContent = tr('nav.elevation', { n: Math.round(y) })
    marker.hidden = true
    applyRotation()
  }
  /**
   * Per-frame locator update: place the skier dot and heading arrow, update the
   * distance/elevation readouts and the off-screen finish marker.
   * @param {MinimapTour} tour
   * @param {number} x skier east
   * @param {number} z skier south
   * @param {number} y skier elevation (m)
   * @param {any} camera Three.PerspectiveCamera (the `three` module is
   *   ambient-untyped); only forwarded to finishProjection, which reads its
   *   matrixWorldInverse/projectionMatrix
   * @param {number | null} bearing true facing (radians); null uses travel direction
   * @returns {boolean} whether the finish/peak is reached
   */
  function locate(tour, x, z, y, camera, bearing) {
    getRefs()
    probeMode = false
    if (rotateBtn && rotateBtn.hidden) rotateBtn.hidden = false
    place(dot, x, z)
    headTowards(x, z, bearing)
    if (tour.tutorial) {
      document.getElementById('remaining').textContent = tr('nav.elevation', {
        n: Math.round(y + (tour.elevOffset || 0)),
      })
      marker.hidden = true
      return false
    }
    const dx = tour.peak - x,
      dz = (tour.endZ ?? -mapLength) - z
    const distance = Math.hypot(dx, dz)
    const reached = distance <= (tour.real ? finishRadius : 2)
    const message = reached
      ? tr(tour.real ? 'nav.finished' : 'nav.summitReached')
      : tr(tour.real ? 'nav.toFinish' : 'nav.toPeak', { n: Math.ceil(distance) })
    if (document.getElementById('remaining').textContent !== message)
      document.getElementById('remaining').textContent = message
    if (tour.real) {
      const value = tr('nav.elevation', { n: Math.round(y) })
      if (document.getElementById('elevation').textContent !== value)
        document.getElementById('elevation').textContent = value
    }
    marker.hidden = reached
    if (!reached) {
      const pos = finishProjection(camera, dx, tour.summit - y, dz, innerWidth, innerHeight)
      if (tour.real && pos.angle !== null && !document.body.classList.contains('phone')) {
        // Keep the off-screen arrow and its caption between the desktop panels
        // and above the footer. Preserve the actual bearing.
        const side = Math.min(innerWidth * 0.36, innerWidth * 0.033 + 258 + 72)
        pos.x = Math.max(side, Math.min(innerWidth - side, pos.x))
        pos.y = Math.min(innerHeight * 0.953 - 72, pos.y)
      }
      const label = tr(tour.real ? 'nav.markerFinish' : 'nav.markerPeak', {
        n: Math.ceil(distance),
      })
      if (marker.dataset.label !== label) marker.dataset.label = label
      marker.style.setProperty(
        '--shift',
        Math.max(72 - pos.x, Math.min(0, innerWidth - 72 - pos.x)) + 'px',
      )
      marker.style.left = pos.x + 'px'
      marker.style.top = pos.y + 'px'
      marker.classList.toggle('offscreen', pos.angle !== null)
      marker.classList.toggle('below', pos.y < 46)
      if (pos.angle !== null) marker.style.setProperty('--bearing', pos.angle + 'rad')
    }
    return reached
  }

  return { drawMap, mapToWorld, locateProbe, locate, disposeMinimap }
}

export const { drawMap, mapToWorld, locateProbe, locate, disposeMinimap } = createMinimap()
