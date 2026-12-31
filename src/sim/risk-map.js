// @ts-check
import { MathUtils } from 'three'
import { defaultWind, normalizeWind } from './risk-wind.js'

const { clamp, smoothstep } = MathUtils

// Precompute terrain susceptibility factors on a regular grid for CPU and GPU.
// This headless sim module returns raw RGBA pixels plus metadata only; the
// render layer wraps the pixels in a GPU DataTexture (see render/risk-texture.js).
// Channels:
// R: upwind shelter / lee deposition [-1, 1] (Winstral Sx)
// G: terrain shape [-1, 1] (negative = ridge/rib, positive = bowl/gully or convex roll)
// B: anchoring [0, 1] (dense forest canopy or groomed piste)
// A: overhead / runout exposure [0, 1] (alpha-angle sightline to steep terrain upslope)
export function buildRiskMap(tour, wind = defaultWind) {
  const rows = riskMapRows(tour, wind)
  let step = rows.next()
  while (!step.done) step = rows.next()
  return step.value
}

// Draw Path can yield between rows on a large square. Normal tours exhaust
// this iterator synchronously so existing callers still receive a ready map.
export function* riskMapRows(tour, wind = defaultWind) {
  const real = !!tour.real,
    ext = tour.riskExtent
  const ox = ext ? ext.ox : real ? tour.ox : 80
  const oz = ext ? ext.oz : real ? tour.oz : 136
  const spanX = ext ? ext.spanX : real ? tour.size : 160
  const spanZ = ext ? ext.spanZ : real ? tour.size : 144
  const width = ext ? ext.width : real ? Math.ceil(spanX / 10) : 80
  const height = ext ? ext.height : real ? Math.ceil(spanZ / 10) : 72
  const stepX = spanX / width
  const stepZ = spanZ / height
  const count = width * height
  const heights = new Float32Array(count)
  const slopes = new Float32Array(count)
  const upX = new Float32Array(count)
  const upZ = new Float32Array(count)
  const anchors = new Float32Array(count)
  const data = new Uint8Array(count * 4)

  let minY = Infinity,
    maxY = -Infinity
  for (let j = 0; j < height; j++) {
    if (j % 8 === 0) yield
    const z = (j + 0.5) * stepZ - oz
    for (let i = 0; i < width; i++) {
      const x = (i + 0.5) * stepX - ox
      const y = tour.sample(x, z)
      const k = j * width + i
      heights[k] = y
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
  }
  const elevMid = (minY + maxY) * 0.5
  const elevInvSpan = 2 / Math.max(real ? 80 : 20, maxY - minY)

  function sampleGrid(arr, x, z) {
    const u = clamp((x + ox) / stepX - 0.5, 0, width - 1.0001)
    const v = clamp((z + oz) / stepZ - 0.5, 0, height - 1.0001)
    const i = Math.floor(u),
      j = Math.floor(v),
      a = u - i,
      b = v - j
    const k = j * width + i
    const top = arr[k] * (1 - a) + arr[k + 1] * a
    const bot = arr[k + width] * (1 - a) + arr[k + width + 1] * a
    return top * (1 - b) + bot * b
  }

  // Pass 1: gradient, terrain curvature (G), and forest/piste anchoring (B).
  const curvDist = ext?.curvDist ?? (real ? 15 : 6)
  for (let j = 0; j < height; j++) {
    if (j % 8 === 0) yield
    const z = (j + 0.5) * stepZ - oz
    const j0 = Math.max(0, j - 1),
      j1 = Math.min(height - 1, j + 1)
    const dzSpan = (j1 - j0) * stepZ
    for (let i = 0; i < width; i++) {
      const x = (i + 0.5) * stepX - ox
      const i0 = Math.max(0, i - 1),
        i1 = Math.min(width - 1, i + 1)
      const dxSpan = (i1 - i0) * stepX
      const k = j * width + i
      const h0 = heights[k]
      const gx = (heights[j * width + i1] - heights[j * width + i0]) / dxSpan
      const gz = (heights[j1 * width + i] - heights[j0 * width + i]) / dzSpan
      const grad = Math.hypot(gx, gz)
      slopes[k] = (Math.atan(grad) * 180) / Math.PI
      if (grad > 1e-4) {
        upX[k] = gx / grad
        upZ[k] = gz / grad
      }
      // Profile curvature (convex rollover > 0) and cross-slope plan curvature
      // (concave bowl/gully > 0, convex ridge/rib < 0).
      let shape = 0
      if (grad > 1e-3) {
        const dx = -upX[k],
          dz = -upZ[k]
        const cx = -dz,
          cz = dx
        const hUp = sampleGrid(heights, x - curvDist * dx, z - curvDist * dz)
        const hDown = sampleGrid(heights, x + curvDist * dx, z + curvDist * dz)
        const hLeft = sampleGrid(heights, x - curvDist * cx, z - curvDist * cz)
        const hRight = sampleGrid(heights, x + curvDist * cx, z + curvDist * cz)
        const prof = (2 * h0 - hUp - hDown) / curvDist
        const plan = (hLeft + hRight - 2 * h0) / curvDist
        // A true convex rollover steepens downhill (hUp > h0 > hDown).
        // When both sides drop below h0, we are on a ridge crest (safer).
        const onCrest = hUp <= h0 && hDown <= h0
        const rollover = onCrest ? 0 : Math.max(0, prof)
        const crest = onCrest ? -Math.max(0, prof) : 0
        shape = clamp(2.2 * plan + 1.8 * rollover + 1.8 * crest - 0.6 * Math.max(0, -prof), -1, 1)
      } else {
        // On flat crests or basin bottoms, use isotropic Laplacian: basin > 0, crest < 0.
        const hAvg =
          0.25 *
          (sampleGrid(heights, x - curvDist, z) +
            sampleGrid(heights, x + curvDist, z) +
            sampleGrid(heights, x, z - curvDist) +
            sampleGrid(heights, x, z + curvDist))
        shape = clamp((2.4 * (hAvg - h0)) / curvDist, -1, 1)
      }
      data[k * 4 + 1] = Math.round((shape * 0.5 + 0.5) * 255)

      let anchor = 0
      if (tour.forest) {
        let canopy = 0
        const fs = ext?.forestStep ?? 6
        for (const dzf of [-fs, 0, fs])
          for (const dxf of [-fs, 0, fs]) canopy += tour.forest(x + dxf, z + dzf)
        anchor = smoothstep(canopy / 9, 0.3, 0.85) * 0.9
      }
      if (tour.piste?.(x, z) > 0) anchor = Math.max(anchor, 0.96)
      anchors[k] = anchor
      data[k * 4 + 2] = Math.round(anchor * 255)
    }
  }

  // Pass 2: alpha-angle overhead / runout exposure (A).
  const traceStep = ext?.traceStep ?? (real ? 10 : 3)
  const traceSteps = 16
  for (let j = 0; j < height; j++) {
    if (j % 8 === 0) yield
    const z0 = (j + 0.5) * stepZ - oz
    for (let i = 0; i < width; i++) {
      const x0 = (i + 0.5) * stepX - ox
      const k = j * width + i
      const h0 = heights[k]
      let x = x0,
        z = z0,
        maxExp = 0
      for (let s = 1; s <= traceSteps; s++) {
        const ux = sampleGrid(upX, x, z),
          uz = sampleGrid(upZ, x, z)
        const len = Math.hypot(ux, uz)
        if (len < 0.1) break
        x += (traceStep * ux) / len
        z += (traceStep * uz) / len
        const dist = Math.hypot(x - x0, z - z0)
        if (dist < traceStep * 0.5) break
        const dh = sampleGrid(heights, x, z) - h0
        if (dh <= 2) continue
        const alpha = (Math.atan2(dh, dist) * 180) / Math.PI
        if (alpha < 17) continue
        const upSlope = sampleGrid(slopes, x, z)
        if (upSlope < 28) continue
        const upAnchor = sampleGrid(anchors, x, z)
        const exp =
          smoothstep(upSlope, 28, 36) *
          (1 - smoothstep(upSlope, 45, 58)) *
          smoothstep(alpha, 17, 25) *
          (1 - 0.7 * upAnchor)
        if (exp > maxExp) maxExp = exp
      }
      data[k * 4 + 3] = Math.round(clamp(maxExp, 0, 1) * 255)
    }
  }

  // Pass 3 (and dynamic update): Winstral upwind shelter Sx (R).
  const windRadii = ext?.windRadii ?? (real ? [12, 24, 42, 68] : [6, 12, 20, 32])
  let currentWind = normalizeWind(wind)
  function updateWind(nextWind) {
    currentWind = normalizeWind(nextWind)
    const [wx, wz] = currentWind
    for (let j = 0; j < height; j++) {
      const z = (j + 0.5) * stepZ - oz
      for (let i = 0; i < width; i++) {
        const x = (i + 0.5) * stepX - ox
        const k = j * width + i
        const h0 = heights[k]
        let sum = 0
        for (let r = 0; r < windRadii.length; r++) {
          const dist = windRadii[r]
          const hUp = sampleGrid(heights, x - dist * wx, z - dist * wz)
          sum += Math.atan2(hUp - h0, dist)
        }
        const shelter = clamp(sum / windRadii.length / 0.32, -1, 1)
        data[k * 4] = Math.round((shelter * 0.5 + 0.5) * 255)
      }
    }
  }
  updateWind(currentWind)

  function sample(x, z) {
    const u = (x + ox) / spanX,
      v = (z + oz) / spanZ
    if (u < 0 || u > 1 || v < 0 || v > 1)
      return { shelter: 0, shape: 0, anchor: 0, runout: 0, inside: false }
    const gx = clamp(u * width - 0.5, 0, width - 1.0001)
    const gy = clamp(v * height - 0.5, 0, height - 1.0001)
    const i = Math.floor(gx),
      j = Math.floor(gy),
      a = gx - i,
      b = gy - j
    const k00 = (j * width + i) * 4,
      k10 = k00 + 4,
      k01 = k00 + width * 4,
      k11 = k01 + 4
    const read = (ch) => {
      const top = data[k00 + ch] * (1 - a) + data[k10 + ch] * a
      const bot = data[k01 + ch] * (1 - a) + data[k11 + ch] * a
      return (top * (1 - b) + bot * b) / 255
    }
    return {
      shelter: read(0) * 2 - 1,
      shape: read(1) * 2 - 1,
      anchor: read(2),
      runout: read(3),
      inside: true,
    }
  }

  return {
    width,
    height,
    ox,
    oz,
    spanX,
    spanZ,
    elevMid,
    elevInvSpan,
    data,
    sample,
    updateWind,
    get wind() {
      return currentWind
    },
  }
}
