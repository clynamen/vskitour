// @ts-check
import { mapLength, halfWidth } from '../sim/mountain.js'
import { pisteColors } from '../render/resort.js'

/**
 * The resort members the minimap draws, as resort.json actually stores them.
 * Narrows the shared TourResort typedef (session.js): piste `grade` is typed
 * as `keyof typeof pisteColors` here (the sim typedef keeps it as `string` to
 * avoid a sim→render type dependency), which is why the resort is cast once at
 * the boundary below.
 * @typedef {object} MinimapResort
 * @property {{path: number[][], grade?: keyof typeof pisteColors, area?: boolean}[]} [pistes]
 * @property {{path: number[][]}[]} [lakes]
 * @property {number[][]} [buildings] [x, z, w, d] footprints
 * @property {{path: number[][]}[]} [lifts]
 */

/**
 * The map also reads bounds and shading data supplied by individual tour types.
 * @typedef {import('../sim/session.js').TourTerrain & MapDetails} MinimapTour
 * @typedef {object} MapDetails
 * @property {{ox: number, oz: number, spanX: number, spanZ: number}} [riskExtent] risk-map grid extent (m)
 * @property {(x: number, z: number) => number} [forest] forest cover sample (1 | 0)
 * @property {(x: number, z: number) => number} [piste] groomed-piste sample (1 | 0)
 * @property {number} [minElevation] real-map minimum elevation (m)
 * @property {number} [maxElevation] real-map maximum elevation (m)
 * @property {number} [baseElev] tutorial base elevation (m)
 * @property {string} [short] real-map short name
 */

/** @param {MinimapTour} tour */
export function mapBounds(tour) {
  const ext = tour.riskExtent
  return {
    left: ext ? ext.ox : tour.real ? tour.ox : halfWidth + 8,
    top: ext ? ext.oz : tour.real ? tour.oz : mapLength + 8,
    width: ext ? ext.spanX : tour.real ? tour.size : 160,
    height: ext ? ext.spanZ : tour.real ? tour.size : 144,
  }
}

/**
 * Paint the static north-up terrain and optional route in one canvas pass.
 * @param {HTMLCanvasElement} map
 * @param {MinimapTour} tour
 * @param {ReturnType<typeof mapBounds>} bounds
 * @param {boolean} show
 */
export function paintTerrain(map, tour, bounds, show) {
  const ctx = map.getContext('2d')
  const { left, top, width, height } = bounds
  const real = tour.real
  const w = (map.width = real ? 560 : 320),
    h = (map.height = real ? 560 : 288)
  const img = ctx.createImageData(w, h)
  const minY = real ? tour.minElevation : tour.tutorial ? tour.baseElev : 0
  const spanY = Math.max(1, (real ? tour.maxElevation : tour.summit) - minY)
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const x = (i * width) / w - left,
        z = (j * height) / h - top
      const y = tour.sample(x, z)
      const { dx, dz } = tour.slope(x, z)
      const relief = (dx * 0.75 + dz * 0.4 + 0.5) / Math.hypot(1, dx, dz)
      const step = real ? 50 : 5
      const contour = Math.abs(y - step * Math.round(y / step)) < (real ? 2 : 0.145)
      const trees = tour.forest ? tour.forest(x, z) : 0
      const piste = tour.piste ? tour.piste(x, z) : 0
      const tone = 48 + (126 * (y - minY)) / spanY + 64 * relief - (contour ? 34 : 0)
      const k = 4 * (j * w + i)
      img.data[k] = piste ? tone + 24 : tone - 40 * trees
      img.data[k + 1] = piste ? tone + 44 : tone + 35 - 14 * trees
      img.data[k + 2] = piste ? tone + 72 : tone + 54 - 47 * trees
      img.data[k + 3] = 255
    }
  ctx.putImageData(img, 0, 0)
  if (tour.resort) {
    // Cast once to the minimap's narrower resort shape: MinimapResort types
    // piste `grade` as `keyof typeof pisteColors` (a subtype of the shared
    // TourResort's `string`), so the two do not overlap enough for a direct cast.
    const resort = /** @type {MinimapResort} */ (/** @type {unknown} */ (tour.resort))
    ctx.save()
    ctx.scale(w / width, h / height)
    ctx.translate(left, top)
    ctx.lineJoin = 'round'
    /** @param {number[][]} path polyline as [x, z] pairs */
    function trace(path) {
      ctx.beginPath()
      for (const [x, z] of path) ctx.lineTo(x, z)
    }
    for (const { path, grade, area } of resort.pistes) {
      trace(path)
      ctx.strokeStyle = ctx.fillStyle = '#' + pisteColors[grade].toString(16)
      ctx.lineWidth = 12
      if (area) ctx.fill()
      else ctx.stroke()
    }
    ctx.fillStyle = '#3ac6ee'
    for (const { path } of resort.lakes) {
      trace(path)
      ctx.fill()
    }
    ctx.fillStyle = '#724b33'
    for (const [x, z, w, d] of resort.buildings) ctx.fillRect(x - w / 2, z - d / 2, w, d)
    ctx.strokeStyle = ctx.fillStyle = '#142336'
    ctx.lineWidth = 10
    for (const { path } of resort.lifts) {
      trace(path)
      ctx.stroke()
      for (const [x, z] of [path[0], path.at(-1)]) ctx.fillRect(x - 14, z - 14, 28, 28)
    }
    ctx.restore()
  }
  if (real && show) {
    ctx.beginPath()
    for (const [x, z] of tour.route) ctx.lineTo(((x + left) * w) / width, ((z + top) * h) / height)
    ctx.lineJoin = 'round'
    ctx.strokeStyle = '#263346'
    ctx.lineWidth = 10
    ctx.stroke()
    ctx.strokeStyle = '#ffae57'
    ctx.lineWidth = 6
    ctx.stroke()
  }
}
