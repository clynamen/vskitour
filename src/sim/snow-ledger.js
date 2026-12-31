// @ts-check
// Spatial 0.5 m snow-depth ledger tracking bed cuts, moving parcels, and deposits.
import { BoxLayer, CELL, ChunkLayer, INV_CELL } from './snow-grid.js'
import { practiceDepth } from './snowpack.js'

export { snowTransport } from './snow-transport.js'

/** @param {(x: number, z: number) => number} [initialDepth] */
export function snowLedger(initialDepth = () => practiceDepth) {
  const bed = new ChunkLayer(),
    moving = new BoxLayer(),
    deposit = new BoxLayer(),
    recent = new BoxLayer()
  function depthCell(i, j) {
    return bed.getCell(i, j) + moving.getCell(i, j) + deposit.getCell(i, j)
  }
  function fillRow(out, i0, j, count) {
    out.fill(0, 0, count)
    bed.addRowTo(out, i0, j, count)
    moving.addRowTo(out, i0, j, count)
    deposit.addRowTo(out, i0, j, count)
  }
  function depth(x, z) {
    if (bed.empty && moving.empty && deposit.empty) return 0
    const u = x * INV_CELL,
      v = z * INV_CELL,
      i = Math.floor(u),
      j = Math.floor(v),
      a = u - i,
      b = v - j
    return bed.sampleTri(i, j, a, b) + moving.sampleTri(i, j, a, b) + deposit.sampleTri(i, j, a, b)
  }
  // depth() is the signed displacement of the surface. The original pack
  // counts toward erodible snow, never toward burial of the skier.
  function thickness(x, z) {
    return Math.max(0, initialDepth(x, z) + depth(x, z))
  }
  function cover(x, z) {
    if (moving.empty && deposit.empty && recent.empty) return 0
    const u = x * INV_CELL,
      v = z * INV_CELL,
      i = Math.floor(u),
      j = Math.floor(v),
      a = u - i,
      b = v - j
    return (
      moving.sampleTri(i, j, a, b) + deposit.sampleTri(i, j, a, b) + recent.sampleTri(i, j, a, b)
    )
  }
  function bounds() {
    let minI = Infinity,
      maxI = -Infinity,
      minJ = Infinity,
      maxJ = -Infinity
    if (!bed.empty) {
      minI = bed.minI
      maxI = bed.maxI
      minJ = bed.minJ
      maxJ = bed.maxJ
    }
    if (!moving.empty) {
      if (moving.minI < minI) minI = moving.minI
      if (moving.maxI > maxI) maxI = moving.maxI
      if (moving.minJ < minJ) minJ = moving.minJ
      if (moving.maxJ > maxJ) maxJ = moving.maxJ
    }
    if (!deposit.empty) {
      if (deposit.minI < minI) minI = deposit.minI
      if (deposit.maxI > maxI) maxI = deposit.maxI
      if (deposit.minJ < minJ) minJ = deposit.minJ
      if (deposit.maxJ > maxJ) maxJ = deposit.maxJ
    }
    return { minI, maxI, minJ, maxJ }
  }
  // Inspector readings use the same half-metre cells as the terrain mesh.
  function inspect() {
    if (moving.empty && deposit.empty && recent.empty) return { peak: 0, step: 0, x: 0, z: 0 }
    let minI = Infinity,
      maxI = -Infinity,
      minJ = Infinity,
      maxJ = -Infinity
    for (const layer of [moving, deposit, recent]) {
      if (layer.empty) continue
      if (layer.minI < minI) minI = layer.minI
      if (layer.maxI > maxI) maxI = layer.maxI
      if (layer.minJ < minJ) minJ = layer.minJ
      if (layer.maxJ > maxJ) maxJ = layer.maxJ
    }
    let peak = 0,
      peakI = 0,
      peakJ = 0,
      step = 0
    const amount = (i, j) => moving.getCell(i, j) + deposit.getCell(i, j) + recent.getCell(i, j)
    for (let j = minJ; j <= maxJ; j++)
      for (let i = minI; i <= maxI; i++) {
        const d = amount(i, j)
        if (!d) continue
        if (d > peak) {
          peak = d
          peakI = i
          peakJ = j
        }
        const s = Math.max(
          d - amount(i - 1, j),
          d - amount(i + 1, j),
          d - amount(i, j - 1),
          d - amount(i, j + 1),
        )
        if (s > step) step = s
      }
    return { peak, step, x: peakI * CELL, z: peakJ * CELL }
  }
  function reset() {
    bed.clear()
    moving.clear()
    deposit.clear()
    recent.clear()
  }
  function commit() {
    recent.copyFrom(deposit)
    bed.addLayer(moving)
    bed.addLayer(deposit)
    moving.clear()
    deposit.clear()
  }
  return {
    bed,
    moving,
    deposit,
    recent,
    initialDepth,
    thickness,
    depth,
    depthCell,
    fillRow,
    bounds,
    reset,
    commit,
    cover,
    inspect,
    begin() {
      recent.clear()
    },
    revision: 0,
  }
}
