// @ts-check
// Mass-conserving avalanche parcel sampling, B-spline scatter, and linear-time flow filtering.
import * as T from 'three'
import { crown, distanceAt, profile, ROUTE_STATIONS, slabToe } from './avalanche-sim.js'
import { BoxLayer, CELL, CELL_AREA, gridDepth, INV_CELL } from './snow-grid.js'

const { smoothstep, clamp } = T.MathUtils

// A quadratic B-spline spreads one parcel over neighbouring cells. Its
// weights sum to one even across negative coordinates and grid boundaries.
function weight(distance) {
  const d = Math.abs(distance)
  return d < 0.5 ? 0.75 - d * d : 0.5 * (1.5 - d) ** 2
}

function scatter1(grid, x, z, depth) {
  const u = x * INV_CELL,
    v = z * INV_CELL
  const ic = Math.floor(u + 0.5),
    jc = Math.floor(v + 0.5)
  const du = u - ic,
    dv = v - jc
  const x0 = 0.5 * (0.5 - du) * (0.5 - du),
    x1 = 0.75 - du * du,
    x2 = 0.5 * (0.5 + du) * (0.5 + du)
  const y0 = 0.5 * (0.5 - dv) * (0.5 - dv) * depth,
    y1 = (0.75 - dv * dv) * depth,
    y2 = 0.5 * (0.5 + dv) * (0.5 + dv) * depth
  grid.ensure(ic - 1, jc - 1, ic + 1, jc + 1)
  const d = grid.data,
    w = grid.w,
    r0 = (jc - 1 - grid.oy) * w + (ic - 1 - grid.ox),
    r1 = r0 + w,
    r2 = r1 + w
  d[r0] += y0 * x0
  d[r0 + 1] += y0 * x1
  d[r0 + 2] += y0 * x2
  d[r1] += y1 * x0
  d[r1 + 1] += y1 * x1
  d[r1 + 2] += y1 * x2
  d[r2] += y2 * x0
  d[r2 + 1] += y2 * x1
  d[r2 + 2] += y2 * x2
}

// wxBuf is the caller's scratch row of B-spline weights, scoped to the
// snowTransport factory closure (like flowFilter's tmp/colSum) so this hot
// path allocates nothing per call and coexisting transports share no
// mutable state.
function scatter(wxBuf, grid, x, z, depth, changed, scale = 1) {
  const u = x * INV_CELL,
    v = z * INV_CELL,
    radius = 1.5 * scale
  const i0 = Math.ceil(u - radius),
    i1 = Math.ceil(u + radius) - 1
  const j0 = Math.ceil(v - radius),
    j1 = Math.ceil(v + radius) - 1
  if (i0 > i1 || j0 > j1) return
  // Integer dilation preserves the partition of unity on each axis.
  const share = depth / (scale * scale),
    invScale = 1 / scale,
    countI = i1 - i0 + 1
  for (let k = 0; k < countI; k++) wxBuf[k] = weight((u - (i0 + k)) * invScale)
  grid.ensure(i0, j0, i1, j1)
  const gData = grid.data,
    gW = grid.w,
    gOx = grid.ox,
    gOy = grid.oy
  if (changed) {
    changed.ensure(i0, j0, i1, j1)
    const cData = changed.data,
      cW = changed.w,
      cOx = changed.ox,
      cOy = changed.oy
    for (let j = j0; j <= j1; j++) {
      const w = share * weight((v - j) * invScale)
      const gRow = (j - gOy) * gW + (i0 - gOx),
        cRow = (j - cOy) * cW + (i0 - cOx)
      for (let k = 0; k < countI; k++) {
        const value = w * wxBuf[k]
        gData[gRow + k] += value
        cData[cRow + k] += value
      }
    }
  } else {
    for (let j = j0; j <= j1; j++) {
      const w = share * weight((v - j) * invScale)
      const gRow = (j - gOy) * gW + (i0 - gOx)
      for (let k = 0; k < countI; k++) gData[gRow + k] += w * wxBuf[k]
    }
  }
}

// Spread the moving layer in-place before it reaches the terrain mesh. Three
// normalized box filters approximate the settled footprint in linear time.
// Padding keeps the entire volume, including snow beyond the outer cells.
function flowFilter(radius) {
  let tmp = new Float64Array(0),
    colSum = new Float64Array(0)
  const invSpan = 1 / (2 * radius + 1)
  return (grid) => {
    if (!radius || grid.empty) return
    const pad = 3 * radius
    const left = grid.minI - pad,
      right = grid.maxI + pad
    const top = grid.minJ - pad,
      bottom = grid.maxJ + pad
    const w = right - left + 1,
      h = bottom - top + 1
    grid.ensure(left, top, right, bottom)
    if (tmp.length < w * h) tmp = new Float64Array(w * h)
    if (colSum.length < w) colSum = new Float64Array(w)
    const gData = grid.data,
      gW = grid.w,
      xOff = left - grid.ox,
      yOff = top - grid.oy
    const hMidEnd = w - radius,
      vMidEnd = h - radius
    for (let pass = 0; pass < 3; pass++) {
      const lastPass = pass === 2
      // Horizontal pass: gData sub-rect -> tmp (tight stride w).
      for (let j = 0; j < h; j++) {
        const sBase = (yOff + j) * gW + xOff,
          dBase = j * w
        let sum = 0
        for (let i = 0; i < radius; i++) sum += gData[sBase + i]
        for (let i = 0; i <= radius; i++) {
          sum += gData[sBase + i + radius]
          tmp[dBase + i] = sum * invSpan
        }
        for (let i = radius + 1; i < hMidEnd; i++) {
          sum += gData[sBase + i + radius] - gData[sBase + i - radius - 1]
          tmp[dBase + i] = sum * invSpan
        }
        for (let i = hMidEnd; i < w; i++) {
          sum -= gData[sBase + i - radius - 1]
          tmp[dBase + i] = sum * invSpan
        }
      }
      // Vertical pass (row-major using running column sums): tmp -> gData sub-rect.
      colSum.fill(0, 0, w)
      for (let j = 0; j < radius; j++) {
        const row = j * w
        for (let i = 0; i < w; i++) colSum[i] += tmp[row + i]
      }
      for (let j = 0; j <= radius; j++) {
        const addRow = (j + radius) * w,
          dBase = (yOff + j) * gW + xOff
        for (let i = 0; i < w; i++) {
          const s = colSum[i] + tmp[addRow + i]
          colSum[i] = s
          const val = s * invSpan
          gData[dBase + i] = lastPass && val <= 1e-14 ? 0 : val
        }
      }
      for (let j = radius + 1; j < vMidEnd; j++) {
        const addRow = (j + radius) * w,
          subRow = (j - radius - 1) * w,
          dBase = (yOff + j) * gW + xOff
        for (let i = 0; i < w; i++) {
          const s = colSum[i] + tmp[addRow + i] - tmp[subRow + i]
          colSum[i] = s
          const val = s * invSpan
          gData[dBase + i] = lastPass && val <= 1e-14 ? 0 : val
        }
      }
      for (let j = vMidEnd; j < h; j++) {
        const subRow = (j - radius - 1) * w,
          dBase = (yOff + j) * gW + xOff
        for (let i = 0; i < w; i++) {
          const s = colSum[i] - tmp[subRow + i]
          colSum[i] = s
          const val = s * invSpan
          gData[dBase + i] = lastPass && val <= 1e-14 ? 0 : val
        }
      }
    }
  }
}

function rotatedBounds(c, s, maxLat, minAlong, maxAlong) {
  const ax = -maxLat * c + minAlong * s,
    bx = maxLat * c + minAlong * s,
    cx = -maxLat * c + maxAlong * s,
    dx = maxLat * c + maxAlong * s
  const az = maxLat * s + minAlong * c,
    bz = -maxLat * s + minAlong * c,
    cz = maxLat * s + maxAlong * c,
    dz = -maxLat * s + maxAlong * c
  return {
    xMin: Math.min(ax, bx, cx, dx),
    xMax: Math.max(ax, bx, cx, dx),
    zMin: Math.min(az, bz, cz, dz),
    zMax: Math.max(az, bz, cz, dz),
  }
}

function sampleParcels(slide, ledger, x0, z0, c, s, maxLat, backfill, loose, glide, creep) {
  const { path, dist, width, length, depth, phase, strength } = slide
  const drySlab = !loose && !glide
  const { bed } = ledger
  const parcels = []
  // Sample the jagged slab footprint and the shallower, erodible corridor.
  // Reserve only what is left in the local snowpack after previous slides.
  const extent = Math.ceil((width * 0.7 + length + dist * 1.6 + 3) / CELL)
  const ix = Math.round(x0 / CELL),
    iz = Math.round(z0 / CELL)
  const minAlong = -length * 1.1,
    maxAlong = dist * 0.88
  const box = rotatedBounds(c, s, maxLat, minAlong, maxAlong)
  const iStart = Math.max(ix - extent, Math.min(ix, Math.floor((x0 + box.xMin) / CELL) - 1))
  const iEnd = Math.min(ix + extent, Math.max(ix, Math.ceil((x0 + box.xMax) / CELL) + 1))
  const jStart = Math.max(iz - extent, Math.min(iz, Math.floor((z0 + box.zMin) / CELL) - 1))
  const jEnd = Math.min(iz + extent, Math.max(iz, Math.ceil((z0 + box.zMax) / CELL) + 1))
  for (let j = jStart; j <= jEnd; j++) {
    const z = j * CELL - z0,
      zC = z * c,
      zS = z * s
    for (let i = iStart; i <= iEnd; i++) {
      const x = i * CELL - x0
      // Sub-cell point releases always include the trigger cell.
      const source = i === ix && j === iz
      const along = source ? 0 : x * s + zC
      if (along < minAlong || along > maxAlong) continue
      const across = source ? 0 : x * c - zS
      const pCenter = profile(path, along, 0),
        pRadius = profile(path, along, 1)
      const side = (across - pCenter) / pRadius
      const flank = glide
        ? 1 -
          0.12 * (0.5 + 0.5 * Math.sin(along * 0.75 + phase * 1.3 + Math.sign(side) * 2.1)) -
          0.07 * (0.5 + 0.5 * Math.cos(along * 1.9 - phase)) -
          0.14 * Math.max(0, (along + length * 0.25) / (length * 0.85)) ** 2
        : 1
      if (Math.abs(side) > flank) continue
      const stauch = glide
        ? length *
          (0.04 -
            0.16 * side * side +
            0.08 * Math.sin(side * 4.6 + phase * 1.7) +
            0.04 * Math.cos(side * 11 - phase))
        : drySlab
          ? slabToe(side, slide)
          : 0
      const slab = along <= stauch
      if (slab && along < -length * crown(side, phase)) continue
      const variation =
        1 + 0.14 * Math.sin(i * 0.62 + j * 0.33 + phase) + 0.09 * Math.sin(j * 0.92 - i * 0.21)
      const looseCut =
        Math.min(0.22, (0.05 + 0.68 * depth) * (0.6 + 0.4 * strength)) *
        Math.pow(Math.max(0, 1 - side * side), 1.15) *
        (0.45 + 0.55 * smoothstep(along, 0, dist * 0.3)) *
        (1 - smoothstep(along, dist * 0.66, dist * 0.92))
      let cut = slab
        ? depth * Math.min(1, (width * length) / CELL_AREA)
        : loose
          ? looseCut
          : Math.min(0.12, 0.027 + 0.11 * depth) * (0.4 + 0.6 * strength) * (1 - side * side)
      // Taper the detached layer into the shallow scrape over the last few cells.
      if (drySlab && slab) {
        cut *= 0.15 + 0.85 * smoothstep(stauch - along, 0, clamp(length * 0.14, CELL * 1.5, 2))
      }
      // A glide slab shears at the ground across the whole release, leaving
      // bare grass and rock instead of a patchy residual layer.
      const available = Math.max(0, ledger.initialDepth(i * CELL, j * CELL) + bed.getCell(i, j))
      const amount =
        slab && slide.fullDepth
          ? available
          : Math.min(slab && glide ? cut : cut * variation, available)
      if (amount < 0.0001) continue
      if (!slab && along >= dist * (1 - 0.24 * side * side)) continue
      const crownLen = length * crown(side, phase)
      const row = slab
        ? clamp((along + crownLen) / Math.max(0.5, crownLen + stauch), 0, 1)
        : Math.max(0, along) / dist
      // Slower margins settle higher up. The core piles up as the front
      // decelerates. Preserve the longitudinal order of the slab fragments.
      const texture = 0.5 + 0.5 * Math.sin(i * 12.41 + j * 72.13 + phase)
      const lobe = loose
        ? 0.08 * Math.sin(side * 7.5 + phase * 1.7) + 0.045 * Math.cos(side * 13 - phase)
        : 0
      const reach = clamp(
        (loose ? 0.79 : 0.74) +
          (row - 0.5) * 0.32 -
          (loose ? 0.18 : 0.14) * side * side +
          lobe +
          0.058 * (texture - 0.5),
        0.36,
        0.98,
      )
      const stop = Math.max(along, dist * reach - (slab ? backfill * (1 - row) : 0))
      const stopCenter = profile(path, stop, 0)
      const target =
        stopCenter +
        side *
          profile(path, stop, 1) *
          (loose ? 0.68 + 0.22 * Math.abs(side) : 0.5 + 0.18 * Math.abs(side))
      // The front reaches its stop first. If every parcel arrives when
      // head == stop, then along + (stop-along)*t collapses onto the head.
      const arrival = slab ? Math.max(stop, dist * (1 - 0.18 * row)) : stop + 0.65 * (dist - stop)
      const launch = slab ? 0 : Math.max(0, along) / (1 - 0.24 * side * side)
      const stopAt = Math.max(arrival, launch + 0.15)
      parcels.push({
        i,
        j,
        slab,
        amount,
        along,
        stop,
        lat0: across - pCenter,
        lat1: target - stopCenter,
        // Shallow snow below a recessed flank must also wait for the fracture.
        delay:
          creep + (slab || (drySlab && along <= 0) ? Math.abs(across) / (17 + 22 * strength) : 0),
        launch,
        invSpan: 1 / (stopAt - launch),
        released: false,
        settled: false,
      })
    }
  }
  return parcels
}

export function snowTransport(slide, ledger, x0, z0, tracks) {
  const { path, dist, width, length, depth, yaw, moving, kind } = slide
  const c = Math.cos(yaw),
    s = Math.sin(yaw)
  ledger.begin()
  const { bed, deposit } = ledger
  // Thick debris fans out as it stops. On a short runout, leave more
  // of the rear of the slab uphill instead of squeezing it into the toe.
  const loose = kind === 'loose',
    glide = kind === 'glide'
  const creep = slide.creep || 0
  // Wet glide debris sets up in heavy lumps instead of spreading thinly.
  const spread = loose
    ? 2
    : Math.round(
        clamp(
          glide ? 1 + depth * 2.5 + length * 0.08 : 1 + depth * 4 + length * 0.1,
          1,
          glide ? 5 : 7,
        ),
      )
  const radius = Math.floor(spread / 2)
  const spreadFlow = flowFilter(radius)
  // Scratch row of B-spline weights for scatter(), scoped to this transport
  // instance (one small allocation per snowTransport() call, reused across
  // every advance() frame) instead of shared module-level mutable state.
  const wxBuf = new Float64Array(32)
  const backfill = Math.max(0, length * 0.75 - dist * 0.32)
  const packing = loose ? 0.76 : glide ? 0.88 : 0.82
  const stats = { released: 0, entrained: 0, moving: 0, deposited: 0, packing }

  let maxLat = width * 0.5
  for (let k = 0; k < 2 * (ROUTE_STATIONS + 1); k += 2) {
    const reach = Math.abs(path[k]) + path[k + 1]
    if (reach > maxLat) maxLat = reach
  }
  const parcels = sampleParcels(slide, ledger, x0, z0, c, s, maxLat, backfill, loose, glide, creep)

  // Pre-size dense buffers for the full slide footprint + filter/scatter margin.
  const fullBox = rotatedBounds(c, s, maxLat, -length * 1.1, dist)
  const bufPad = Math.ceil(1.5 * spread) + 3 * radius + 4
  const rI0 = Math.floor((x0 + fullBox.xMin) * INV_CELL) - bufPad,
    rI1 = Math.ceil((x0 + fullBox.xMax) * INV_CELL) + bufPad
  const rJ0 = Math.floor((z0 + fullBox.zMin) * INV_CELL) - bufPad,
    rJ1 = Math.ceil((z0 + fullBox.zMax) * INV_CELL) + bufPad
  ledger.moving.reserve(rI0, rJ0, rI1, rJ1)
  deposit.reserve(rI0, rJ0, rI1, rJ1)
  // Count cuts and fresh deposits positively so refilling a cut cannot
  // preserve a groove. Ignore older deposits that can now carry new tracks.
  const changed = tracks ? new BoxLayer() : null
  if (changed) changed.reserve(rI0, rJ0, rI1, rJ1)
  const affected = (x, z) => {
    const u = x * INV_CELL,
      v = z * INV_CELL,
      i = Math.floor(u),
      j = Math.floor(v),
      a = u - i,
      b = v - j
    // `affected` is only invoked from tracks?.erase below, and `changed`
    // exists exactly when tracks does, so it is never null here.
    const changedDepth = /** @type {BoxLayer} */ (changed).sampleTri(i, j, a, b)
    return changedDepth + ledger.moving.sampleTri(i, j, a, b) > 0.0001
  }
  // Sample dense moving snow only. The path tangent turns the horizontal
  // front speed into map coordinates, including bends in the runout.
  let last = -1,
    speed = 0
  function flow(x, z) {
    const thickness = gridDepth(ledger.moving, x, z)
    if (thickness < 0.015 || !speed) return null
    const along = (x - x0) * s + (z - z0) * c
    const bend = (profile(path, along + 1, 0) - profile(path, along - 1, 0)) * 0.5
    return { depth: thickness, vx: speed * (s + c * bend), vz: speed * (c - s * bend) }
  }
  function advance(age, head) {
    if (age <= 0 || age === last) return stats
    last = age
    ledger.revision++
    const final = age >= moving
    speed = final
      ? 0
      : (distanceAt(slide, age + 0.025) - distanceAt(slide, Math.max(0, age - 0.025))) / 0.05
    changed?.clear()
    let minX = Infinity,
      minZ = Infinity,
      maxX = -Infinity,
      maxZ = -Infinity
    ledger.moving.clear()
    stats.moving = 0
    for (let idx = 0; idx < parcels.length; idx++) {
      const p = parcels[idx]
      if (p.settled) continue
      if (!p.released) {
        if (!final && (age < p.delay || head < p.launch)) continue
        bed.addCell(p.i, p.j, -p.amount)
        if (changed) {
          changed.addCell(p.i, p.j, p.amount)
          const px = p.i * CELL,
            pz = p.j * CELL
          if (px < minX) minX = px
          if (px > maxX) maxX = px
          if (pz < minZ) minZ = pz
          if (pz > maxZ) maxZ = pz
        }
        stats[p.slab ? 'released' : 'entrained'] += p.amount * CELL_AREA
        p.released = true
      }
      const t = final ? 1 : clamp((head - p.launch) * p.invSpan, 0, 1)
      const z = p.along + (p.stop - p.along) * t
      const lateral = p.lat0 + (p.lat1 - p.lat0) * t
      const x = profile(path, z, 0) + lateral
      p.settled = t >= 1
      const d = p.amount * (p.settled ? packing : 1)
      const X = x0 + x * c + z * s,
        Z = z0 - x * s + z * c
      if (p.settled) {
        scatter(wxBuf, deposit, X, Z, d, changed, spread)
        stats.deposited += d * CELL_AREA
      } else {
        scatter1(ledger.moving, X, Z, d)
        stats.moving += d * CELL_AREA
      }
      if (X < minX) minX = X
      if (X > maxX) maxX = X
      if (Z < minZ) minZ = Z
      if (Z > maxZ) maxZ = Z
    }
    spreadFlow(ledger.moving)
    // Include the widest footprint plus one cell of triangle interpolation.
    const pad = (2.5 + 3 * radius) * CELL
    if (minX <= maxX) tracks?.erase(minX - pad, minZ - pad, maxX + pad, maxZ + pad, affected)
    return stats
  }
  return { advance, stats, flow }
}
