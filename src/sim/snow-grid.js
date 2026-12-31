// @ts-check
// Fixed 0.5 m spatial snow-grid containers (dense BoxLayer and sparse 32x32 ChunkLayer).

export const CELL = 0.5
export const INV_CELL = 2
export const CELL_AREA = CELL * CELL
const ROW_SIZE = 65536

function keyJ(key) {
  return Math.floor(key / ROW_SIZE + 0.5)
}

// Contiguous dense layer for single-slide grids (moving, deposit, recent, changed).
// Supports Map-compatible accessors while storing active cells in a flat Float64Array.
export class BoxLayer {
  constructor() {
    this.data = new Float64Array(0)
    this.ox = 0
    this.oy = 0
    this.w = 0
    this.h = 0
    this.minI = Infinity
    this.maxI = -Infinity
    this.minJ = Infinity
    this.maxJ = -Infinity
    this.empty = true
  }
  reserve(i0, j0, i1, j1, pad = 0) {
    if (this.w && i0 >= this.ox && i1 < this.ox + this.w && j0 >= this.oy && j1 < this.oy + this.h)
      return
    const loI = (this.empty ? i0 : Math.min(this.minI, i0)) - pad
    const hiI = (this.empty ? i1 : Math.max(this.maxI, i1)) + pad
    const loJ = (this.empty ? j0 : Math.min(this.minJ, j0)) - pad
    const hiJ = (this.empty ? j1 : Math.max(this.maxJ, j1)) + pad
    const nw = hiI - loI + 1,
      nh = hiJ - loJ + 1
    if (this.empty && nw * nh <= this.data.length) {
      this.ox = loI
      this.oy = loJ
      this.w = nw
      this.h = nh
      return
    }
    const next = new Float64Array(nw * nh)
    if (!this.empty) {
      const old = this.data,
        ow = this.w,
        oox = this.ox,
        ooy = this.oy
      const c0 = this.minI - oox,
        c1 = this.maxI - oox + 1,
        dc = this.minI - loI
      for (let j = this.minJ; j <= this.maxJ; j++) {
        const sr = (j - ooy) * ow
        next.set(old.subarray(sr + c0, sr + c1), (j - loJ) * nw + dc)
      }
    }
    this.data = next
    this.ox = loI
    this.oy = loJ
    this.w = nw
    this.h = nh
  }
  ensure(i0, j0, i1, j1) {
    if (!this.w || i0 < this.ox || i1 >= this.ox + this.w || j0 < this.oy || j1 >= this.oy + this.h)
      this.reserve(i0, j0, i1, j1, 16)
    if (i0 < this.minI) this.minI = i0
    if (i1 > this.maxI) this.maxI = i1
    if (j0 < this.minJ) this.minJ = j0
    if (j1 > this.maxJ) this.maxJ = j1
    this.empty = false
  }
  clear() {
    if (this.empty) return
    const data = this.data,
      w = this.w
    const c0 = this.minI - this.ox,
      c1 = this.maxI - this.ox + 1
    const r0 = this.minJ - this.oy,
      r1 = this.maxJ - this.oy
    if (c0 === 0 && c1 === w) data.fill(0, r0 * w, (r1 + 1) * w)
    else for (let r = r0; r <= r1; r++) data.fill(0, r * w + c0, r * w + c1)
    this.minI = Infinity
    this.maxI = -Infinity
    this.minJ = Infinity
    this.maxJ = -Infinity
    this.empty = true
  }
  getCell(i, j) {
    if (this.empty || i < this.minI || i > this.maxI || j < this.minJ || j > this.maxJ) return 0
    return this.data[(j - this.oy) * this.w + (i - this.ox)]
  }
  addCell(i, j, v) {
    if (!v) return
    this.ensure(i, j, i, j)
    this.data[(j - this.oy) * this.w + (i - this.ox)] += v
  }
  setCell(i, j, v) {
    if (!v) {
      if (!this.empty && i >= this.minI && i <= this.maxI && j >= this.minJ && j <= this.maxJ)
        this.data[(j - this.oy) * this.w + (i - this.ox)] = 0
      return
    }
    this.ensure(i, j, i, j)
    this.data[(j - this.oy) * this.w + (i - this.ox)] = v
  }
  copyFrom(src) {
    this.clear()
    if (src.empty) return
    this.ensure(src.minI, src.minJ, src.maxI, src.maxJ)
    const sData = src.data,
      sw = src.w,
      sox = src.ox,
      soy = src.oy
    const dData = this.data,
      dw = this.w,
      dox = this.ox,
      doy = this.oy
    const c0 = src.minI - sox,
      c1 = src.maxI - sox + 1,
      dc = src.minI - dox
    for (let j = src.minJ; j <= src.maxJ; j++) {
      const sr = (j - soy) * sw
      dData.set(sData.subarray(sr + c0, sr + c1), (j - doy) * dw + dc)
    }
  }
  addRowTo(out, i0, j, count) {
    if (this.empty || j < this.minJ || j > this.maxJ) return
    const c0 = this.minI > i0 ? this.minI - i0 : 0
    const end = this.maxI - i0 + 1
    const c1 = end < count ? end : count
    if (c0 >= c1) return
    const d = this.data,
      row = (j - this.oy) * this.w + (i0 - this.ox)
    for (let k = c0; k < c1; k++) out[k] += d[row + k]
  }
  sampleTri(i, j, a, b) {
    if (this.empty || i + 1 < this.minI || i > this.maxI || j + 1 < this.minJ || j > this.maxJ)
      return 0
    if (!a && !b)
      return i >= this.minI && i <= this.maxI && j >= this.minJ && j <= this.maxJ
        ? this.data[(j - this.oy) * this.w + (i - this.ox)]
        : 0
    const lx = i - this.ox,
      ly = j - this.oy,
      w = this.w
    if (lx >= 0 && lx + 1 < w && ly >= 0 && ly + 1 < this.h) {
      const d = this.data,
        k = ly * w + lx
      return a + b <= 1
        ? d[k] * (1 - a - b) + d[k + 1] * a + d[k + w] * b
        : d[k + w + 1] * (a + b - 1) + d[k + 1] * (1 - b) + d[k + w] * (1 - a)
    }
    return a + b <= 1
      ? this.getCell(i, j) * (1 - a - b) + this.getCell(i + 1, j) * a + this.getCell(i, j + 1) * b
      : this.getCell(i + 1, j + 1) * (a + b - 1) +
          this.getCell(i + 1, j) * (1 - b) +
          this.getCell(i, j + 1) * (1 - a)
  }
  get(key) {
    const j = keyJ(key)
    return this.getCell(key - j * ROW_SIZE, j)
  }
  set(key, v) {
    const j = keyJ(key)
    this.setCell(key - j * ROW_SIZE, j, v)
    return this
  }
  get size() {
    if (this.empty) return 0
    const d = this.data,
      w = this.w,
      ox = this.ox,
      oy = this.oy
    let n = 0
    for (let j = this.minJ; j <= this.maxJ; j++) {
      const row = (j - oy) * w - ox
      for (let i = this.minI; i <= this.maxI; i++) if (d[row + i] !== 0) n++
    }
    return n
  }
  *keys() {
    if (this.empty) return
    const d = this.data,
      w = this.w,
      ox = this.ox,
      oy = this.oy
    for (let j = this.minJ; j <= this.maxJ; j++) {
      const row = (j - oy) * w - ox,
        rk = j * ROW_SIZE
      for (let i = this.minI; i <= this.maxI; i++) if (d[row + i] !== 0) yield rk + i
    }
  }
  *values() {
    if (this.empty) return
    const d = this.data,
      w = this.w,
      ox = this.ox,
      oy = this.oy
    for (let j = this.minJ; j <= this.maxJ; j++) {
      const row = (j - oy) * w - ox
      for (let i = this.minI; i <= this.maxI; i++) {
        const v = d[row + i]
        if (v !== 0) yield v
      }
    }
  }
  *[Symbol.iterator]() {
    if (this.empty) return
    const d = this.data,
      w = this.w,
      ox = this.ox,
      oy = this.oy
    for (let j = this.minJ; j <= this.maxJ; j++) {
      const row = (j - oy) * w - ox,
        rk = j * ROW_SIZE
      for (let i = this.minI; i <= this.maxI; i++) {
        const v = d[row + i]
        if (v !== 0) yield [rk + i, v]
      }
    }
  }
}

// Sparse 32x32 chunked dense layer for the persistent bed so distant slides
// across a multi-kilometre tour never allocate one huge bounding box.
export class ChunkLayer {
  constructor() {
    this.chunks = new Map()
    this.count = 0
    this.lastCi = 0x7fffffff
    this.lastCj = 0x7fffffff
    this.lastChunk = null
    this.minI = Infinity
    this.maxI = -Infinity
    this.minJ = Infinity
    this.maxJ = -Infinity
  }
  get empty() {
    return this.count === 0
  }
  get size() {
    return this.count
  }
  chunk(ci, cj, create) {
    if (ci === this.lastCi && cj === this.lastCj && (this.lastChunk || !create))
      return this.lastChunk
    const ck = cj * ROW_SIZE + ci
    let c = this.chunks.get(ck)
    if (!c && create) {
      c = new Float64Array(1024)
      this.chunks.set(ck, c)
    }
    this.lastCi = ci
    this.lastCj = cj
    this.lastChunk = c || null
    return this.lastChunk
  }
  getCell(i, j) {
    if (!this.count || i < this.minI || i > this.maxI || j < this.minJ || j > this.maxJ) return 0
    const ci = i >> 5,
      cj = j >> 5
    const c = ci === this.lastCi && cj === this.lastCj ? this.lastChunk : this.chunk(ci, cj, false)
    return c ? c[((j & 31) << 5) | (i & 31)] : 0
  }
  addCell(i, j, v) {
    if (!v) return
    const ci = i >> 5,
      cj = j >> 5
    const c =
      ci === this.lastCi && cj === this.lastCj && this.lastChunk
        ? this.lastChunk
        : this.chunk(ci, cj, true)
    const idx = ((j & 31) << 5) | (i & 31)
    const prev = c[idx],
      next = prev + v
    c[idx] = next
    if (prev === 0 && next !== 0) this.count++
    else if (prev !== 0 && next === 0) this.count--
    if (i < this.minI) this.minI = i
    if (i > this.maxI) this.maxI = i
    if (j < this.minJ) this.minJ = j
    if (j > this.maxJ) this.maxJ = j
  }
  setCell(i, j, v) {
    const ci = i >> 5,
      cj = j >> 5
    if (!v) {
      if (!this.count) return
      const c =
        ci === this.lastCi && cj === this.lastCj ? this.lastChunk : this.chunk(ci, cj, false)
      if (!c) return
      const idx = ((j & 31) << 5) | (i & 31)
      if (c[idx] !== 0) {
        c[idx] = 0
        this.count--
      }
      return
    }
    const c =
      ci === this.lastCi && cj === this.lastCj && this.lastChunk
        ? this.lastChunk
        : this.chunk(ci, cj, true)
    const idx = ((j & 31) << 5) | (i & 31)
    if (c[idx] === 0) this.count++
    c[idx] = v
    if (i < this.minI) this.minI = i
    if (i > this.maxI) this.maxI = i
    if (j < this.minJ) this.minJ = j
    if (j > this.maxJ) this.maxJ = j
  }
  addLayer(box) {
    if (box.empty) return
    const d = box.data,
      w = box.w,
      ox = box.ox,
      oy = box.oy
    for (let j = box.minJ; j <= box.maxJ; j++) {
      const row = (j - oy) * w - ox
      for (let i = box.minI; i <= box.maxI; i++) {
        const v = d[row + i]
        if (v !== 0) this.addCell(i, j, v)
      }
    }
  }
  addRowTo(out, i0, j, count) {
    if (!this.count || j < this.minJ || j > this.maxJ) return
    const c0 = this.minI > i0 ? this.minI - i0 : 0
    const end = this.maxI - i0 + 1
    const c1 = end < count ? end : count
    if (c0 >= c1) return
    const cj = j >> 5,
      ljRow = (j & 31) << 5
    let k = c0
    while (k < c1) {
      const i = i0 + k,
        ci = i >> 5,
        li = i & 31
      const step = Math.min(32 - li, c1 - k)
      const c =
        ci === this.lastCi && cj === this.lastCj ? this.lastChunk : this.chunk(ci, cj, false)
      if (c) {
        const base = ljRow | li
        for (let t = 0; t < step; t++) out[k + t] += c[base + t]
      }
      k += step
    }
  }
  sampleTri(i, j, a, b) {
    if (!this.count || i + 1 < this.minI || i > this.maxI || j + 1 < this.minJ || j > this.maxJ)
      return 0
    if (!a && !b) return this.getCell(i, j)
    return a + b <= 1
      ? this.getCell(i, j) * (1 - a - b) + this.getCell(i + 1, j) * a + this.getCell(i, j + 1) * b
      : this.getCell(i + 1, j + 1) * (a + b - 1) +
          this.getCell(i + 1, j) * (1 - b) +
          this.getCell(i, j + 1) * (1 - a)
  }
  clear() {
    this.chunks.clear()
    this.count = 0
    this.lastCi = 0x7fffffff
    this.lastCj = 0x7fffffff
    this.lastChunk = null
    this.minI = Infinity
    this.maxI = -Infinity
    this.minJ = Infinity
    this.maxJ = -Infinity
  }
  get(key) {
    const j = keyJ(key)
    return this.getCell(key - j * ROW_SIZE, j)
  }
  set(key, v) {
    const j = keyJ(key)
    this.setCell(key - j * ROW_SIZE, j, v)
    return this
  }
  *keys() {
    for (const [ck, c] of this.chunks) {
      const cj = keyJ(ck),
        ci = ck - cj * ROW_SIZE,
        bi = ci << 5,
        bj = cj << 5
      for (let lj = 0; lj < 32; lj++) {
        const row = lj << 5,
          rk = (bj + lj) * ROW_SIZE + bi
        for (let li = 0; li < 32; li++) if (c[row | li] !== 0) yield rk + li
      }
    }
  }
  *values() {
    for (const c of this.chunks.values()) {
      for (let k = 0; k < 1024; k++) if (c[k] !== 0) yield c[k]
    }
  }
  *[Symbol.iterator]() {
    for (const [ck, c] of this.chunks) {
      const cj = keyJ(ck),
        ci = ck - cj * ROW_SIZE,
        bi = ci << 5,
        bj = cj << 5
      for (let lj = 0; lj < 32; lj++) {
        const row = lj << 5,
          rk = (bj + lj) * ROW_SIZE + bi
        for (let li = 0; li < 32; li++) {
          const v = c[row | li]
          if (v !== 0) yield [rk + li, v]
        }
      }
    }
  }
}

export function gridDepth(grid, x, z) {
  if (!grid || grid.empty) return 0
  const u = x * INV_CELL,
    v = z * INV_CELL,
    i = Math.floor(u),
    j = Math.floor(v)
  return grid.sampleTri(i, j, u - i, v - j)
}
