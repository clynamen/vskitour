// @ts-check
// Camera ground-clearance helper and incremental 76x76 m (0.5 m step) snow-patch updater.
import * as T from 'three'

const flatGround = () => 0
const lensCorner = new T.Vector3()

// Apply after orbit, pan and camera effects. Include the near plane so
// the bottom of the view cannot cut through a steep bank.
/**
 * @param {any} camera Three camera (the three module is ambient-untyped)
 * @param {any} target orbit target (ambient-untyped)
 * @param {(x: number, z: number) => number} [height] ground-height sampler
 * @param {boolean} [free] also lift the target (free camera)
 */
export function clearGround(camera, target, height = flatGround, free = false) {
  const p = camera.position
  const lift = Math.max(0, height(p.x, p.z) + 0.24 - p.y)
  p.y += lift
  if (free) target.y += lift
  camera.lookAt(target)
  let extra = 0
  for (let i = 0; i < 4; i++) {
    lensCorner
      .set(i & 1 ? 1 : -1, i & 2 ? 1 : -1, -1)
      .applyMatrix4(camera.projectionMatrixInverse)
      .applyQuaternion(camera.quaternion)
      .add(p)
    extra = Math.max(extra, height(lensCorner.x, lensCorner.z) + 0.03 - lensCorner.y)
  }
  if (extra > 0) {
    p.y += extra
    if (free) target.y += extra
    camera.lookAt(target)
  }
}

// Fast incremental heightfield updater for the 76x76 m (0.5 m step) snow patch.
// Exploits exact alignment with snowLedger's 0.5 m cells and closed-form
// area-weighted vertex normals identical to PlaneGeometry.computeVertexNormals().
const PATCH_SEG = 152,
  PATCH_W = PATCH_SEG + 1,
  PATCH_HALF = PATCH_SEG / 2
const fadeTables = new Map()
function fadeTableFor(radius) {
  let table = fadeTables.get(radius)
  if (!table) {
    table = new Float32Array(PATCH_HALF + 1)
    for (let d = 0; d <= PATCH_HALF; d++)
      table[d] = 1 - T.MathUtils.smoothstep(d * 0.5, radius - 3, radius)
    fadeTables.set(radius, table)
  }
  return table
}
export function snowPatch(geometry, ledger, surfaceNormal = null) {
  const verts = geometry.attributes.position
  const normals = geometry.attributes.normal
  const vertArr = verts.array,
    normArr = normals.array
  let baseHeights = new Float32Array(verts.count)
  let baseScratch = new Float32Array(verts.count)
  const pack = new T.BufferAttribute(new Float32Array(verts.count), 1)
  let packScratch = new Float32Array(verts.count)
  geometry.setAttribute('snowBase', pack)
  const displacements = new T.BufferAttribute(new Float32Array(verts.count), 1)
  const dispArr = displacements.array
  const rowDepths = new Float64Array(PATCH_W)
  geometry.setAttribute('snowDelta', displacements)
  let prevX,
    prevZ,
    prevOI,
    prevOJ,
    prevRadius,
    baseValid = false,
    normalsValid = false,
    revision,
    prevForced = false
  let visibleCount = 0
  let dirtyR0 = PATCH_W,
    dirtyR1 = -1,
    dirtyC0 = PATCH_W,
    dirtyC1 = -1
  let needsFullUpload = true
  verts.onUpload(() => {
    needsFullUpload = false
  })

  function updateNormals(r0, r1, c0, c1) {
    const startR = Math.max(1, r0),
      endR = Math.min(PATCH_SEG - 1, r1)
    const startC = Math.max(1, c0),
      endC = Math.min(PATCH_SEG - 1, c1)
    for (let r = startR; r <= endR; r++) {
      const rowBase = r * PATCH_W
      for (let c = startC; c <= endC; c++) {
        const k = rowBase + c
        // Preserve the coarse mesh lighting on untouched snow around a slide.
        if (
          surfaceNormal &&
          !dispArr[k] &&
          !dispArr[k + 1] &&
          !dispArr[k - 1] &&
          !dispArr[k + PATCH_W] &&
          !dispArr[k - PATCH_W] &&
          !dispArr[k - PATCH_W + 1] &&
          !dispArr[k + PATCH_W - 1]
        ) {
          surfaceNormal(
            (c - PATCH_HALF + prevOI) * 0.5,
            (r - PATCH_HALF + prevOJ) * 0.5,
            normals,
            k,
          )
          continue
        }
        const yE = vertArr[(k + 1) * 3 + 1],
          yW = vertArr[(k - 1) * 3 + 1]
        const yS = vertArr[(k + PATCH_W) * 3 + 1],
          yN = vertArr[(k - PATCH_W) * 3 + 1]
        const yNE = vertArr[(k - PATCH_W + 1) * 3 + 1],
          ySW = vertArr[(k + PATCH_W - 1) * 3 + 1]
        const nx = -(2 * (yE - yW) + (yS - ySW) + (yNE - yN))
        const nz = -(2 * (yS - yN) + (yE - yNE) + (ySW - yW))
        const inv = 1 / Math.sqrt(nx * nx + 9 + nz * nz)
        const o = k * 3
        normArr[o] = nx * inv
        normArr[o + 1] = 3 * inv
        normArr[o + 2] = nz * inv
      }
    }
  }
  function reset() {
    prevX = prevZ = prevOI = prevOJ = prevRadius = undefined
    baseValid = normalsValid = prevForced = false
    revision = undefined
    visibleCount = 0
    dispArr.fill(0)
    dirtyR0 = PATCH_W
    dirtyR1 = -1
    dirtyC0 = PATCH_W
    dirtyC1 = -1
    needsFullUpload = true
  }
  function refresh(oI, oJ, radius, keyX, keyZ, sampleBase, shiftable, forceVisible = false) {
    const updateBase = prevX !== keyX || prevZ !== keyZ || prevRadius !== radius
    if (!updateBase && revision === ledger.revision && forceVisible === prevForced) return null
    prevX = keyX
    prevZ = keyZ
    revision = ledger.revision
    prevForced = forceVisible
    const lim = (radius + 1) * 2,
      lo = PATCH_HALF - lim,
      hi = PATCH_HALF + lim
    const fade = fadeTableFor(radius)
    const fillRow = ledger.fillRow
    if (updateBase) {
      const span = hi - lo + 1
      const canShift =
        shiftable &&
        baseValid &&
        prevRadius === radius &&
        Math.abs(oI - prevOI) < span &&
        Math.abs(oJ - prevOJ) < span
      const di = oI - prevOI,
        dj = oJ - prevOJ
      const copyC0 = Math.max(lo, lo - di),
        copyC1 = Math.min(hi, hi - di)
      for (let r = lo; r <= hi; r++) {
        const rowBase = r * PATCH_W,
          z = (r - PATCH_HALF + oJ) * 0.5
        const copy = canShift && r + dj >= lo && r + dj <= hi
        for (let c = lo; c <= hi; c++) {
          if (copy && c === copyC0) {
            const start = (r + dj) * PATCH_W + c + di,
              end = start + copyC1 - c + 1
            baseScratch.set(baseHeights.subarray(start, end), rowBase + c)
            packScratch.set(pack.array.subarray(start, end), rowBase + c)
            c = copyC1
            continue
          }
          const x = (c - PATCH_HALF + oI) * 0.5
          baseScratch[rowBase + c] = sampleBase(x, z)
          packScratch[rowBase + c] = ledger.initialDepth(x, z)
        }
      }
      const swap = baseHeights
      baseHeights = baseScratch
      baseScratch = swap
      const oldPack = pack.array
      pack.array = packScratch
      packScratch = oldPack
      pack.needsUpdate = true
      baseValid = true
      normalsValid = false
      needsFullUpload = true
      prevOI = oI
      prevOJ = oJ
      prevRadius = radius
      visibleCount = 0
      let nR0 = PATCH_W,
        nR1 = -1,
        nC0 = PATCH_W,
        nC1 = -1
      const rowI0 = lo - PATCH_HALF + oI
      for (let r = lo; r <= hi; r++) {
        const rowBase = r * PATCH_W,
          dr = Math.abs(r - PATCH_HALF)
        fillRow(rowDepths, rowI0, r - PATCH_HALF + oJ, span)
        for (let c = lo; c <= hi; c++) {
          const k = rowBase + c,
            dc = Math.abs(c - PATCH_HALF)
          const dz = Math.fround(rowDepths[c - lo] * fade[dr > dc ? dr : dc])
          dispArr[k] = dz
          vertArr[k * 3 + 1] = baseHeights[k] + dz
          if (dz !== 0) {
            if (r < nR0) nR0 = r
            if (r > nR1) nR1 = r
            if (c < nC0) nC0 = c
            if (c > nC1) nC1 = c
            if (dz > 0.001 || dz < -0.001) visibleCount++
          }
        }
      }
      dirtyR0 = nR0
      dirtyR1 = nR1
      dirtyC0 = nC0
      dirtyC1 = nC1
      const visible = visibleCount > 0 || forceVisible
      if (visible) {
        updateNormals(lo, hi, lo, hi)
        normalsValid = true
        displacements.clearUpdateRanges()
        verts.clearUpdateRanges()
        normals.clearUpdateRanges()
        displacements.needsUpdate = verts.needsUpdate = normals.needsUpdate = true
      }
      return visible
    }
    // Incremental update: union previous non-zero patch bounds with current ledger bounds.
    const b = ledger.bounds()
    let ur0 = dirtyR0,
      ur1 = dirtyR1,
      uc0 = dirtyC0,
      uc1 = dirtyC1
    if (b.minI <= b.maxI) {
      const lr0 = b.minJ - oJ + PATCH_HALF,
        lr1 = b.maxJ - oJ + PATCH_HALF
      const lc0 = b.minI - oI + PATCH_HALF,
        lc1 = b.maxI - oI + PATCH_HALF
      if (lr0 < ur0) ur0 = lr0
      if (lr1 > ur1) ur1 = lr1
      if (lc0 < uc0) uc0 = lc0
      if (lc1 > uc1) uc1 = lc1
    }
    if (ur0 < lo) ur0 = lo
    if (ur1 > hi) ur1 = hi
    if (uc0 < lo) uc0 = lo
    if (uc1 > hi) uc1 = hi
    if (ur0 > ur1 || uc0 > uc1) {
      const visible = visibleCount > 0 || forceVisible
      if (visible && !normalsValid) {
        updateNormals(lo, hi, lo, hi)
        normalsValid = true
        displacements.clearUpdateRanges()
        verts.clearUpdateRanges()
        normals.clearUpdateRanges()
        displacements.needsUpdate = verts.needsUpdate = normals.needsUpdate = true
      }
      return visible
    }
    let nR0 = PATCH_W,
      nR1 = -1,
      nC0 = PATCH_W,
      nC1 = -1
    let chgR0 = PATCH_W,
      chgR1 = -1,
      chgC0 = PATCH_W,
      chgC1 = -1
    const rowI0 = uc0 - PATCH_HALF + oI,
      rowLen = uc1 - uc0 + 1
    for (let r = ur0; r <= ur1; r++) {
      const rowBase = r * PATCH_W,
        dr = Math.abs(r - PATCH_HALF)
      fillRow(rowDepths, rowI0, r - PATCH_HALF + oJ, rowLen)
      for (let c = uc0; c <= uc1; c++) {
        const k = rowBase + c,
          dc = Math.abs(c - PATCH_HALF)
        const dz = Math.fround(rowDepths[c - uc0] * fade[dr > dc ? dr : dc])
        if (dz !== 0) {
          if (r < nR0) nR0 = r
          if (r > nR1) nR1 = r
          if (c < nC0) nC0 = c
          if (c > nC1) nC1 = c
        }
        const oldDz = dispArr[k]
        if (dz === oldDz) continue
        if (oldDz > 0.001 || oldDz < -0.001) visibleCount--
        if (dz > 0.001 || dz < -0.001) visibleCount++
        dispArr[k] = dz
        vertArr[k * 3 + 1] = baseHeights[k] + dz
        if (r < chgR0) chgR0 = r
        if (r > chgR1) chgR1 = r
        if (c < chgC0) chgC0 = c
        if (c > chgC1) chgC1 = c
      }
    }
    dirtyR0 = nR0
    dirtyR1 = nR1
    dirtyC0 = nC0
    dirtyC1 = nC1
    const visible = visibleCount > 0 || forceVisible
    if (visible && (chgR0 <= chgR1 || !normalsValid)) {
      if (!normalsValid) {
        updateNormals(lo, hi, lo, hi)
        normalsValid = true
        needsFullUpload = true
      } else {
        const nr0 = Math.max(lo, chgR0 - 1),
          nr1 = Math.min(hi, chgR1 + 1)
        const nc0 = Math.max(lo, chgC0 - 1),
          nc1 = Math.min(hi, chgC1 + 1)
        updateNormals(nr0, nr1, nc0, nc1)
        if (!needsFullUpload) {
          const vStart = chgR0 * PATCH_W,
            vCount = (chgR1 - chgR0 + 1) * PATCH_W
          const nStart = nr0 * PATCH_W * 3,
            nCount = (nr1 - nr0 + 1) * PATCH_W * 3
          displacements.addUpdateRange(vStart, vCount)
          verts.addUpdateRange(vStart * 3, vCount * 3)
          normals.addUpdateRange(nStart, nCount)
        }
      }
      if (needsFullUpload) {
        displacements.clearUpdateRanges()
        verts.clearUpdateRanges()
        normals.clearUpdateRanges()
      }
      displacements.needsUpdate = verts.needsUpdate = normals.needsUpdate = true
    } else if (!visible && chgR0 <= chgR1) {
      needsFullUpload = true
      normalsValid = false
    }
    return visible
  }
  return { refresh, reset, displacements }
}
