// @ts-check
import * as T from 'three'
import { buildingShadows } from '../buildings.js'

const { clamp } = T.MathUtils

// Bucket map trees into 64 m spatial cells so nearby queries avoid scanning
// tens of thousands of trees across the entire map.
export function treeGrid(tour, cellSize = 64) {
  const { ox, oz, size, trees } = tour
  const cols = Math.max(1, Math.ceil(size / cellSize))
  const buckets = new Array(cols * cols)
  for (const tree of trees) {
    const ci = clamp(Math.floor((tree.x + ox) / cellSize), 0, cols - 1)
    const cj = clamp(Math.floor((tree.z + oz) / cellSize), 0, cols - 1)
    const k = ci + cj * cols
    let cell = buckets[k]
    if (!cell) buckets[k] = cell = []
    cell.push(tree)
  }
  function forEachInBox(cx, cz, radius, fn) {
    const i0 = clamp(Math.floor((cx - radius + ox) / cellSize), 0, cols - 1)
    const i1 = clamp(Math.floor((cx + radius + ox) / cellSize), 0, cols - 1)
    const j0 = clamp(Math.floor((cz - radius + oz) / cellSize), 0, cols - 1)
    const j1 = clamp(Math.floor((cz + radius + oz) / cellSize), 0, cols - 1)
    for (let j = j0; j <= j1; j++) {
      const row = j * cols
      for (let i = i0; i <= i1; i++) {
        const cell = buckets[row + i]
        if (!cell) continue
        for (let n = 0; n < cell.length; n++) fn(cell[n])
      }
    }
  }
  return { cellSize, cols, forEachInBox }
}

// Project the nearby conifers into a moving, map-aligned shadow texture.
// The close shadow map handles individual branches around the skier.
export function forestLight(tour, sun, origin, grid) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1024
  const ctx = canvas.getContext('2d')
  const texture = new T.CanvasTexture(canvas)
  texture.flipY = false
  const angle = Math.atan2(-sun.z, -sun.x),
    horizontal = Math.hypot(sun.x, sun.z)
  const dx = -sun.x / horizontal,
    dz = -sun.z / horizontal
  origin.set(Infinity, Infinity)
  function refresh(x, z) {
    if (Math.abs(x - origin.x) < 20 && Math.abs(z - origin.y) < 20) return
    origin.set(Math.round(x / 32) * 32, Math.round(z / 32) * 32)
    ctx.resetTransform()
    ctx.clearRect(0, 0, 1024, 1024)
    grid.forEachInBox(origin.x, origin.y, 210, (tree) => {
      const u = tree.x - origin.x,
        v = tree.z - origin.y
      if (Math.abs(u) > 210 || Math.abs(v) > 210) return
      const slope = tour.slope(tree.x, tree.z)
      const reach = tree.h / clamp(sun.y / horizontal + dx * slope.dx + dz * slope.dz, 0.24, 1.55)
      ctx.setTransform(4, 0, 0, 4, 512 + 4 * u, 512 + 4 * v)
      ctx.rotate(angle)
      ctx.fillStyle = 'rgba(0,0,0,.42)'
      ctx.beginPath()
      ctx.ellipse(0.5, 0, tree.h * 0.17, tree.h * 0.12, 0, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = 'rgba(0,0,0,.78)'
      ctx.beginPath()
      ctx.moveTo(0, -0.12)
      for (const side of [-1, 1]) {
        for (let j = 0; j < 20; j++) {
          const t = side < 0 ? j : 19 - j
          const a = 0.11 + 0.044 * t
          const w =
            tree.h * 0.18 * (1 - a) * (0.88 + 0.21 * Math.sin(t * 7 + tree.rotation * 3 + side))
          ctx.lineTo((a + 0.022) * reach, side * w * 0.53)
          ctx.lineTo(a * reach, side * w)
        }
        ctx.lineTo(side < 0 ? reach : 0, 0.12)
      }
      ctx.fill()
    })
    if (tour.resort) buildingShadows(ctx, tour, sun, origin)
    texture.needsUpdate = true
  }
  return { texture, refresh }
}
