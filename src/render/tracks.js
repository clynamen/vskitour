// @ts-check
import * as T from 'three'

// One byte per 3.125 cm square. Allocate 4 m tiles only where a ski or pole touched
// the snow. The GPU sees a moving window, independent of total tour length.
const scale = 32,
  tile = 128,
  size = 2048
export function skiTracks() {
  const tiles = new Map(),
    pixels = new Uint8Array(size * size)
  const texture = new T.DataTexture(pixels, size, size, T.RedFormat)
  texture.magFilter = texture.minFilter = T.LinearFilter
  const origin = new T.Vector2()
  let left,
    top,
    dirty = false
  const pairs = []

  function refresh(offset, view) {
    const x = ((view?.x ?? 0) - offset.x) * scale,
      z = ((view?.z ?? 0) - offset.y) * scale
    if (
      left === undefined ||
      Math.abs(x - left - size / 2) > tile * 2 ||
      Math.abs(z - top - size / 2) > tile * 2
    ) {
      left = Math.round(x / tile) * tile - size / 2
      top = Math.round(z / tile) * tile - size / 2
      origin.set(left / scale, top / scale)
      pixels.fill(0)
      for (let j = 0; j < size; j += tile)
        for (let i = 0; i < size; i += tile) {
          const entry = tiles.get((left + i) / tile + ',' + (top + j) / tile)
          if (!entry) continue
          const block = entry.data
          for (let row = 0; row < tile; row++)
            pixels.set(block.subarray(row * tile, (row + 1) * tile), (j + row) * size + i)
        }
      dirty = true
    }
    if (dirty) texture.needsUpdate = true
    dirty = false
  }
  function groove(x, z, X, Z, width) {
    x *= scale
    z *= scale
    X *= scale
    Z *= scale
    const dx = X - x,
      dz = Z - z,
      // Point-to-segment projection. Kept inline (not segmentDistanceSq from
      // sim/math.js) because d2 is hoisted out of the per-cell loop below;
      // the formula itself matches the shared helper exactly.
      d2 = dx * dx + dz * dz || 1
    const radius = width * scale + 0.55
    const minX = Math.floor(Math.min(x, X) - radius),
      maxX = Math.ceil(Math.max(x, X) + radius)
    const minZ = Math.floor(Math.min(z, Z) - radius),
      maxZ = Math.ceil(Math.max(z, Z) + radius)
    let entry, block, rows, tx, tz
    for (let j = minZ; j <= maxZ; j++)
      for (let i = minX; i <= maxX; i++) {
        const u = i + 0.5 - x,
          v = j + 0.5 - z,
          t = Math.max(0, Math.min(1, (u * dx + v * dz) / d2))
        const weight = radius - Math.sqrt((u - t * dx) ** 2 + (v - t * dz) ** 2)
        if (weight <= 0) continue
        const a = Math.floor(i / tile),
          b = Math.floor(j / tile)
        if (a !== tx || b !== tz) {
          tx = a
          tz = b
          const key = a + ',' + b
          entry = tiles.get(key)
          if (!entry)
            tiles.set(
              key,
              (entry = { data: new Uint8Array(tile * tile), rows: new Uint8Array(tile), count: 0 }),
            )
          block = entry.data
          rows = entry.rows
        }
        const ry = j - b * tile,
          k = ry * tile + i - a * tile,
          value = Math.round(255 * Math.min(1, weight))
        if (value <= block[k]) continue
        if (!block[k]) {
          rows[ry]++
          entry.count++
        }
        block[k] = value
        const col = i - left,
          row = j - top
        if (col >= 0 && col < size && row >= 0 && row < size) {
          pixels[row * size + col] = value
          dirty = true
        }
      }
  }
  // Sample only marked pixels in tiles intersecting this step of the slide.
  // Clear the backing tiles too, including those outside the texture window.
  function erase(minX, minZ, maxX, maxZ, affected) {
    if (!tiles.size || minX > maxX) return
    const x0 = Math.floor(minX * scale),
      z0 = Math.floor(minZ * scale)
    const x1 = Math.ceil(maxX * scale),
      z1 = Math.ceil(maxZ * scale)
    const invScale = 1 / scale
    for (let b = Math.floor(z0 / tile); b <= Math.floor(z1 / tile); b++)
      for (let a = Math.floor(x0 / tile); a <= Math.floor(x1 / tile); a++) {
        const key = a + ',' + b
        const entry = tiles.get(key)
        if (!entry) continue
        const block = entry.data,
          rows = entry.rows
        const startX = Math.max(x0, a * tile),
          endX = Math.min(x1, (a + 1) * tile)
        const startZ = Math.max(z0, b * tile),
          endZ = Math.min(z1, (b + 1) * tile)
        for (let j = startZ; j < endZ; j++) {
          const ry = j - b * tile
          if (!rows[ry]) continue
          const row = ry * tile - a * tile,
            wz = (j + 0.5) * invScale,
            line = j - top
          const inY = line >= 0 && line < size
          for (let i = startX; i < endX; i++) {
            if (!block[row + i] || !affected((i + 0.5) * invScale, wz)) continue
            block[row + i] = 0
            rows[ry]--
            entry.count--
            if (inY) {
              const col = i - left
              if (col >= 0 && col < size) {
                pixels[line * size + col] = 0
                dirty = true
              }
            }
          }
        }
        if (!entry.count) tiles.delete(key)
      }
  }
  // A turn or lifted ski breaks the sweep for that skier alone. All pairs
  // still write to the same tiles, including off-screen tracks and crossings.
  function pair(id) {
    if (pairs[id]) return pairs[id]
    const previous = [null, null]
    const planted = [false, false]
    return (pairs[id] = {
      imprint: imprint.bind(null, previous),
      pole(index, x, z, grounded) {
        // Stamp once per plant so a swinging shaft never draws a line.
        if (grounded && !planted[index]) groove(x, z, x, z, 0.04)
        planted[index] = grounded
      },
      interrupt(index) {
        if (index === undefined) {
          previous.fill(null)
          planted.fill(false)
        } else previous[index] = null
      },
    })
  }
  function reset() {
    tiles.clear()
    for (const skis of pairs) skis?.interrupt()
    left = undefined
  }
  // Snapshot/restore the persistent track tiles so a mode that swaps the world
  // (Buried Search) can hand the original snow back unchanged on exit. The
  // visible pixel window is derived from the tiles on the next refresh.
  function snapshot() {
    const copy = new Map()
    for (const [key, entry] of tiles)
      copy.set(key, { data: entry.data.slice(), rows: entry.rows.slice(), count: entry.count })
    return copy
  }
  function restore(snap) {
    tiles.clear()
    if (snap) {
      for (const [key, entry] of snap)
        tiles.set(key, { data: entry.data.slice(), rows: entry.rows.slice(), count: entry.count })
    }
    for (const skis of pairs) skis?.interrupt()
    left = undefined
  }
  // Sweep both running surfaces between physics steps, including at 50×.
  function imprint(previous, index, x, z, fx, fz, width) {
    const last = previous[index]
    const distance = last ? Math.hypot(x - last.x, z - last.z) : 0
    const steps = last && distance < 2 ? Math.max(1, Math.ceil(distance / 0.075)) : 1
    for (let i = 1; i <= steps; i++) {
      const k = i / steps
      const a = steps === 1 ? x : last.x + (x - last.x) * k
      const b = steps === 1 ? z : last.z + (z - last.z) * k
      const u = steps === 1 ? fx : last.fx + (fx - last.fx) * k
      const v = steps === 1 ? fz : last.fz + (fz - last.fz) * k
      groove(a - 0.66 * u, b - 0.66 * v, a + 0.68 * u, b + 0.68 * v, width)
    }
    previous[index] = { x, z, fx, fz }
  }
  return {
    texture,
    origin,
    span: size / scale,
    refresh,
    reset,
    snapshot,
    restore,
    pair,
    ...pair(0),
    groove,
    erase,
  }
}
