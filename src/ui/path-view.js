// @ts-check
// Draw Path view: an isolated Three.js scene with an orbit camera, terrain
// picking, and a transparent 2D overlay that projects route strokes, press
// trials and waypoint markers in screen space. Owned by path-editor.js; the
// sandbox (render/path-sandbox.js, untyped) supplies terrain shading and
// avalanche playback. Three.js objects stay `any` (the `three` module is
// ambient-untyped); the typed surface is the factory signature, the editor
// callbacks, and the sim data flowing through.
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { t } from '../i18n/i18n.js'
import { pathSandbox } from '../render/path-sandbox.js'
import { clearGround } from '../render/snow-patch.js'
import { likelihoodRamp } from '../sim/likelihood.js'
import { interpolate, segmentTravel, surfaceLine } from '../sim/path-score.js'

/** @typedef {import('../sim/path-score.js').LinePoint} LinePoint */
/** @typedef {import('../sim/path-score.js').PathForecast} PathForecast */
/** @typedef {import('../sim/path-score.js').PathPoint} PathPoint */
/** @typedef {import('../sim/path-score.js').ScoreResult} ScoreResult */
/** @typedef {import('../sim/path-mountain.js').PathMountain} PathMountain */

/**
 * One force-press trial produced by the sandbox. render/path-sandbox.js is
 * untyped, so the shape is declared structurally here; only the members the
 * view and the editor read are declared.
 * @typedef {object} PressTrial
 * @property {PathPoint} point pressed map position
 * @property {PathPoint} origin release source (the upslope target for remote triggers)
 * @property {number} force selected load (kg)
 * @property {number} total combined local + remote release probability
 * @property {boolean} uphill remote (upslope) trigger
 * @property {PathPoint[]} path propagation trace (empty for local releases)
 * @property {boolean} released whether the snow released
 */

/**
 * Editor callbacks the view calls back into (implemented by path-editor.js).
 * @typedef {object} PathViewEdit
 * @property {(trial: PressTrial) => void} outcome a press trial finished releasing
 * @property {(p: PathPoint) => void} add terrain tap: add a waypoint (or force press)
 * @property {(i: number, p: PathPoint) => void} preview waypoint drag moved
 * @property {(i: number, p: PathPoint | undefined, moved: boolean) => void} finish drag or tap ended
 * @property {() => void} cancel gesture cancelled
 */

/**
 * One projected route-stroke segment. Draft segments (draft) carry `steep`;
 * scored segments (draw) carry per-segment `ink`/`hot`. The optional members
 * reflect the two producers filling different subsets of one shared list.
 * @typedef {object} RouteSegment
 * @property {PathPoint} a segment start (LinePoint for drafts, a subtype)
 * @property {PathPoint} b segment end
 * @property {boolean} [steep] draft: exceeds the ascent steepness limits
 * @property {string} [ink] scored: segment stroke color
 * @property {boolean} [hot] scored: inside the worst 10 m window
 */

/**
 * One route polyline in the overlay's screen-space stroke list.
 * @typedef {object} Route
 * @property {RouteSegment[]} segments
 * @property {string} [ink] draft: leg color
 * @property {boolean} [preview] draft: dashed preview line
 * @property {boolean} [reference] scored: computer reference route
 */

/**
 * A waypoint marker span with its world position attached as an expando,
 * read by the pointer handlers and render().
 * @typedef {HTMLSpanElement & {point: PathPoint}} Pin
 */

/**
 * In-progress pointer gesture.
 * @typedef {object} Gesture
 * @property {number} id pointerId
 * @property {number} x start client x
 * @property {number} y start client y
 * @property {number} [index] dragged waypoint index (undefined: camera gesture)
 * @property {boolean} moved passed the 5 px drag threshold
 * @property {boolean} [multi] a second pointer joined
 */

/**
 * @param {HTMLElement} root the #pathScene container
 * @param {PathViewEdit} edit editor callbacks
 */
export function pathView(root, edit) {
  const renderer = new THREE.WebGLRenderer({ antialias: true })
  // WebGLRenderer.domElement is the renderer's canvas (three is ambient-untyped).
  const canvas = /** @type {HTMLCanvasElement} */ (renderer.domElement)
  root.append(canvas)
  const scene = new THREE.Scene(),
    camera = new THREE.PerspectiveCamera(42, 1, 1, 8000)
  scene.background = new THREE.Color('#b6d6e5')
  const orbit = new OrbitControls(camera, canvas)
  orbit.maxDistance = 3400
  orbit.minDistance = 15
  orbit.maxPolarAngle = 1.48
  orbit.screenSpacePanning = false
  const sandbox = pathSandbox(scene)
  const { terrain } = sandbox
  sandbox.ready.then(() => {
    dirty = true
  })
  const bar = document.getElementById('pathBar')
  const panel = document.getElementById('pathPanel')
  let fitted = true,
    previousTime = 0
  canvas.addEventListener('wheel', () => {
    fitted = false
  })
  /** @type {Route[]} */
  const routes = []
  const overlay = document.createElement('canvas')
  overlay.style.cssText = 'position:absolute;inset:0;pointer-events:none'
  root.append(overlay)
  const ctx = overlay.getContext('2d')

  const ray = new THREE.Raycaster()
  /** @type {Pin[]} */
  const pins = []
  /** @type {PathMountain | undefined} */
  let tour
  /** @type {Gesture | null | undefined} */
  let gesture
  let dirty = true
  /**
   * Raycast a pointer event onto the terrain mesh.
   * @param {PointerEvent} e
   * @returns {PathPoint | undefined} the map point inside the editable 500 m
   *   square, or undefined off the mesh / outside it
   */
  function pick(e) {
    const r = canvas.getBoundingClientRect()
    ray.setFromCamera(
      new THREE.Vector2(
        (2 * (e.clientX - r.left)) / r.width - 1,
        1 - (2 * (e.clientY - r.top)) / r.height,
      ),
      camera,
    )
    const p = ray.intersectObject(terrain)[0]?.point
    if (p && Math.max(Math.abs(p.x), Math.abs(p.z)) <= 500) return { x: p.x, z: p.z }
  }
  /**
   * @param {PointerEvent} e
   * @param {number} [index] dragged waypoint index; undefined for camera gestures
   */
  function begin(e, index) {
    if (e.button !== 0) {
      fitted = false
      return
    }
    if (gesture) {
      gesture.multi = true
      fitted = false
      return
    }
    gesture = { id: e.pointerId, x: e.clientX, y: e.clientY, index, moved: false }
    if (index !== undefined) {
      // The pointerdown listeners sit on the pin spans and the canvas, so the
      // event target is always an Element supporting pointer capture.
      const target = /** @type {Element} */ (e.target)
      target.setPointerCapture(e.pointerId)
    }
  }
  canvas.addEventListener('pointerdown', (e) => begin(e), true)
  root.addEventListener('pointermove', (e) => {
    if (!gesture || gesture.multi || gesture.id !== e.pointerId) return
    if (Math.hypot(e.clientX - gesture.x, e.clientY - gesture.y) > 5) gesture.moved = true
    if (gesture.moved && gesture.index === undefined) fitted = false
    if (gesture.moved && gesture.index !== undefined) {
      const p = pick(e)
      if (p) {
        pins[gesture.index + 2].point = p
        edit.preview(gesture.index, p)
      }
    }
  })
  root.addEventListener('pointerup', (e) => {
    if (gesture?.id !== e.pointerId) return
    const { index, moved, multi } = gesture
    gesture = null
    if (multi) {
      edit.cancel()
      return
    }
    if (index !== undefined) edit.finish(index, pick(e), moved)
    else if (!moved && e.isPrimary && e.target === canvas) {
      const p = pick(e)
      if (p) edit.add(p)
    }
  })
  root.addEventListener('pointercancel', () => {
    gesture = null
    edit.cancel()
  })
  orbit.addEventListener('change', () => {
    dirty = true
  })
  function fit() {
    fitted = true
    const base = tour.base,
      summit = tour.summit
    const top = bar.getBoundingClientRect().bottom
    const bottom = panel.getBoundingClientRect().top
    const available = Math.max(150, bottom - top - 58)
    const span = Math.hypot(
      summit.x - base.x,
      summit.z - base.z,
      tour.sample(summit.x, summit.z) - tour.sample(base.x, base.z),
    )
    const distance = Math.max(
      1050,
      (span * 1.25 * canvas.clientHeight) / available,
      (550 * canvas.clientHeight) / canvas.clientWidth,
    )
    orbit.target.set(
      (base.x + summit.x) / 2,
      (tour.sample(base.x, base.z) + tour.sample(summit.x, summit.z)) / 2,
      (base.z + summit.z) / 2,
    )
    camera.position.copy(orbit.target).addScaledVector(new THREE.Vector3(0, 0.82, 0.57), distance)
    orbit.update()
    // A reference detour can go far beyond the endpoints. Fit its projected
    // extent as well as the player's line inside the unobstructed viewport.
    camera.updateMatrixWorld()
    const mid = (top + bottom) / 2
    let scale = 1
    for (const { segments } of routes) {
      for (const { a } of segments) {
        project(a)
        const y = ((1 - v.y) * canvas.clientHeight) / 2
        scale = Math.max(scale, Math.abs(v.x) / 0.9, (Math.abs(y - mid) * 2) / available)
      }
    }
    if (scale > 1) {
      camera.position.sub(orbit.target).multiplyScalar(scale).add(orbit.target)
      orbit.update()
    }
    dirty = true
  }
  /** @param {PathMountain} next */
  function mountain(next) {
    gesture = null
    tour = next
    sandbox.mountain(tour)
    fit()
  }
  /**
   * @param {string} layer risk layer key ('' | 'slope' | a riskLayers key)
   * @param {PathForecast | null} forecast active leg forecast (null clears)
   */
  function paint(layer, forecast) {
    sandbox.paint(layer, forecast)
    dirty = true
  }
  /**
   * @param {PathPoint} point map position to center
   * @param {number} distance camera distance (m)
   */
  function focus(point, distance) {
    fitted = false
    const target = new THREE.Vector3(point.x, tour.sample(point.x, point.z), point.z)
    camera.position.sub(orbit.target).setLength(distance).add(target)
    orbit.target.copy(target)
    orbit.update()
    dirty = true
  }
  /**
   * Run one force-press trial on the sandbox and frame the release source.
   * @param {PathPoint} point pressed map position
   * @param {PathForecast} forecast active leg forecast
   * @param {number} force selected load (kg)
   * @returns {PressTrial}
   */
  function press(point, forecast, force) {
    // path-sandbox.js is untyped; the returned trial is cast to the
    // structural PressTrial the view and the editor read.
    const trial = /** @type {PressTrial} */ (sandbox.press(point, forecast, force))
    if (trial.released)
      focus(
        interpolate(point, trial.origin, 0.65),
        Math.max(195, (145 * canvas.clientHeight) / canvas.clientWidth),
      )
    dirty = true
    previousTime = performance.now()
    return trial
  }
  function resetPress() {
    sandbox.reset()
    dirty = true
  }
  function replay() {
    sandbox.replay()
    previousTime = performance.now()
    dirty = true
  }
  /**
   * Stroke the active press trial's propagation path and source marker.
   * @param {number} w overlay width (px)
   * @param {number} h overlay height (px)
   */
  function drawPress(w, h) {
    // sandbox.trial is untyped (render/path-sandbox.js); cast to PressTrial.
    const trial = /** @type {PressTrial | null} */ (sandbox.trial)
    if (!trial) return
    const { point, path, origin } = trial
    ctx.save()
    ctx.strokeStyle = '#c13e20'
    ctx.lineWidth = 3
    ctx.setLineDash([5, 4])
    ctx.beginPath()
    for (const p of path.slice(0, Math.ceil((path.length * sandbox.elapsed) / 0.72))) {
      project(p)
      ctx.lineTo(((v.x + 1) * w) / 2, ((1 - v.y) * h) / 2)
    }
    ctx.stroke()
    ctx.setLineDash([])
    if (trial.uphill && sandbox.elapsed >= 0.72) {
      project(origin)
      ctx.beginPath()
      ctx.arc(((v.x + 1) * w) / 2, ((1 - v.y) * h) / 2, 8, 0, Math.PI * 2)
      ctx.stroke()
    }
    project(point)
    const x = ((v.x + 1) * w) / 2,
      y = ((1 - v.y) * h) / 2
    ctx.fillStyle = '#10283c'
    ctx.strokeStyle = 'white'
    ctx.beginPath()
    ctx.arc(x, y, 13, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle = '#adf7e2'
    ctx.font = 'bold 20px system-ui'
    ctx.textAlign = 'center'
    ctx.fillText('↓', x, y + 6)
    if (sandbox.elapsed < 0.9) {
      ctx.globalAlpha = 1 - sandbox.elapsed / 0.9
      ctx.beginPath()
      ctx.arc(x, y, 15 + 50 * sandbox.elapsed, 0, Math.PI * 2)
      ctx.stroke()
    }
    ctx.restore()
  }
  function clear() {
    routes.length = 0
    dirty = true
  }
  /**
   * Queue the live draft strokes for one leg (solid line + dashed preview).
   * @param {PathPoint[]} points placed waypoints
   * @param {number} leg 0 ascent, 1 descent
   * @param {boolean} confirmed leg confirmed (the preview connection is solid)
   */
  function draft(points, leg, confirmed) {
    const start = leg ? tour.summit : tour.base
    const end = leg ? tour.base : tour.summit
    const ink = leg ? '#de6010' : '#006ca2'
    /**
     * @param {PathPoint[]} vertices waypoints in order
     * @param {boolean} preview dashed preview line
     */
    function addLine(vertices, preview) {
      const line = surfaceLine(tour, vertices)
      const segments = line.slice(1).map((b, i) => {
        const a = line[i]
        return { a, b, steep: leg === 0 && segmentTravel(tour, a, b, 0).steep }
      })
      routes.push({ segments, ink, preview })
    }
    addLine([start, ...points], false)
    addLine([points.at(-1), end], !confirmed)
  }
  /**
   * Queue the scored strokes for one leg of a submitted trip.
   * @param {ScoreResult} result scored trip (player or computer reference)
   * @param {number} leg 0 ascent, 1 descent
   * @param {boolean} [reference] draw as the computer reference route
   */
  function draw(result, leg, reference = false) {
    /** @type {RouteSegment[]} */
    const segments = []
    for (const s of result.samples) {
      if (s.leg !== leg) continue
      const cuts = [0, 1]
      for (const d of [result.from, result.to]) {
        const u = (d - s.distance) / s.length
        if (u > 0 && u < 1) cuts.push(u)
      }
      cuts.sort((a, b) => a - b)
      for (let i = 1; i < cuts.length; i++) {
        const d = s.distance + (s.length * (cuts[i - 1] + cuts[i])) / 2
        const hot = d >= result.from && d <= result.to
        const ink = hot
          ? '#ff00a6'
          : reference
            ? '#5c21c5'
            : likelihoodRamp[Math.min(5, Math.floor(s.point.totalProbability * 20))]
        segments.push({
          a: interpolate(s.a, s.b, cuts[i - 1]),
          b: interpolate(s.a, s.b, cuts[i]),
          ink,
          hot,
        })
      }
    }
    routes.push({ segments, reference })
    if (reference && fitted) fit()
  }
  // Stroke in screen space to keep crossings readable at every orbit distance.
  /**
   * Project a map point to normalized device coordinates through the shared
   * scratch vector `v`; callers read v.x/v.y/v.z immediately after calling.
   * @param {PathPoint} p
   */
  function project(p) {
    return v.set(p.x, tour.sample(p.x, p.z) + 0.6, p.z).project(camera)
  }
  /**
   * Redraw every queued route stroke on the 2D overlay.
   * @param {number} w overlay width (px)
   * @param {number} h overlay height (px)
   */
  function strokes(w, h) {
    if (overlay.width !== w || overlay.height !== h) {
      overlay.width = w
      overlay.height = h
    }
    ctx.clearRect(0, 0, w, h)
    ctx.lineCap = 'round'
    for (const { segments, reference, ink, preview } of routes) {
      if (reference || !segments.length) continue
      ctx.beginPath()
      let connected = false
      for (const { a, b } of segments) {
        if (Math.abs(project(a).z) > 1 || Math.abs(project(b).z) > 1) {
          connected = false
          continue
        }
        if (!connected) {
          project(a)
          ctx.moveTo(((v.x + 1) * w) / 2, ((1 - v.y) * h) / 2)
          connected = true
        }
        project(b)
        ctx.lineTo(((v.x + 1) * w) / 2, ((1 - v.y) * h) / 2)
      }
      if (preview) ctx.setLineDash([9, 12])
      ctx.strokeStyle = '#ffffffdf'
      ctx.lineWidth = 8
      ctx.stroke()
      if (ink) {
        ctx.strokeStyle = ink
        ctx.lineWidth = 5
        ctx.stroke()
      }
      if (segments.some((s) => s.steep)) {
        ctx.beginPath()
        let steepConnected = false
        for (const { a, b, steep } of segments) {
          if (!steep || Math.abs(project(a).z) > 1 || Math.abs(project(b).z) > 1) {
            steepConnected = false
            continue
          }
          if (!steepConnected) {
            project(a)
            ctx.moveTo(((v.x + 1) * w) / 2, ((1 - v.y) * h) / 2)
            steepConnected = true
          }
          project(b)
          ctx.lineTo(((v.x + 1) * w) / 2, ((1 - v.y) * h) / 2)
        }
        ctx.strokeStyle = '#ffe066'
        ctx.lineWidth = 9
        ctx.stroke()
        ctx.strokeStyle = '#e02424'
        ctx.lineWidth = 5
        ctx.stroke()
      }
      if (preview) ctx.setLineDash([])
    }
    for (const { segments, reference, ink: draftInk } of routes) {
      if (draftInk) continue
      for (const [i, { a, b, ink, hot }] of segments.entries()) {
        if (reference && !hot && i % 6 >= 3) continue
        if (Math.abs(project(a).z) > 1) continue
        ctx.beginPath()
        ctx.moveTo(((v.x + 1) * w) / 2, ((1 - v.y) * h) / 2)
        if (Math.abs(project(b).z) > 1) continue
        ctx.lineTo(((v.x + 1) * w) / 2, ((1 - v.y) * h) / 2)
        ctx.strokeStyle = ink
        ctx.lineWidth = hot ? 8 : reference ? 3 : 5
        ctx.stroke()
      }
    }
  }
  /**
   * Rebuild the waypoint marker pins (base, summit, placed points).
   * @param {PathPoint[]} points placed waypoints
   * @param {number | null} selected selected waypoint index (null: none)
   * @param {boolean} editable pins accept drag pointerdown
   */
  function markers(points, selected, editable) {
    for (const pin of pins) pin.remove()
    pins.length = 0
    for (const [i, p] of [tour.base, tour.summit, ...points].entries()) {
      // Markers carry their world position as an expando (see the Pin typedef).
      const pin = /** @type {Pin} */ (document.createElement('span'))
      pin.textContent = i === 0 ? t('path.base') : i === 1 ? t('path.summit') : String(i - 1)
      pin.className = i < 2 ? 'fixedPin' : 'pathPin'
      if (i >= 2 && editable) pin.onpointerdown = (e) => begin(e, i - 2)
      pin.classList.toggle('chosen', i >= 2 && i - 2 === selected)
      pin.point = p
      root.append(pin)
      pins.push(pin)
    }
    dirty = true
  }
  /**
   * Center the camera on the middle of a result's worst 10 m window.
   * @param {ScoreResult} result
   */
  function locate(result) {
    const s = result.samples.find((s) => s.distance + s.length >= (result.from + result.to) / 2)
    focus(s.a, 105)
  }
  /** @type {number | undefined} */
  let frameCenter
  const v = new THREE.Vector3()
  function render() {
    const w = canvas.clientWidth,
      h = canvas.clientHeight
    if (!w || !h) return
    const center = (bar.getBoundingClientRect().bottom + panel.getBoundingClientRect().top) / 2
    if (canvas.width !== w || canvas.height !== h || center !== frameCenter) {
      frameCenter = center
      renderer.setSize(w, h, false)
      camera.aspect = w / h
      camera.setViewOffset(w, h, 0, h / 2 - center, w, h)
      if (fitted && tour) fit()
      dirty = true
    }
    const now = performance.now()
    const released = sandbox.trial?.released
    const active = sandbox.advance(Math.min(0.05, (now - previousTime) / 1000))
    if (released && !sandbox.trial.released) edit.outcome(sandbox.trial)
    previousTime = now
    if (!dirty && !active) return
    // clearGround's height param is inferred from its `= flatGround` default
    // (a zero-arg sampler in untyped snow-patch.js); tour.sample takes (x, z).
    // Same runtime contract — a height function — so the cast is documented.
    clearGround(camera, orbit.target, /** @type {() => number} */ (tour.sample))
    renderer.render(scene, camera)
    ctx.globalAlpha = root.classList.contains('testing') ? 0.38 : 1
    strokes(w, h)
    ctx.globalAlpha = 1
    drawPress(w, h)
    for (const pin of pins) {
      const { x, z } = pin.point
      v.set(x, tour.sample(x, z), z).project(camera)
      pin.hidden = Math.abs(v.z) > 1
      pin.style.left = ((v.x + 1) * w) / 2 + 'px'
      pin.style.top = ((1 - v.y) * h) / 2 + 'px'
    }
    dirty = active
  }
  return {
    draft,
    press,
    replay,
    resetPress,
    mountain,
    paint,
    clear,
    draw,
    markers,
    fit,
    locate,
    render,
  }
}
