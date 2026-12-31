// @ts-check
// Isolines of equal estimated LVS range (marching squares over a regular
// grid). Pure and headless-testable: the caller supplies a `sample(x, z)`
// function returning the estimated range at a horizontal position, so the
// contours carry whatever distortions that sample includes (antenna
// orientation, terrain height, device height). The render layer drapes the
// resulting segments over the settled surface.

/**
 * Extract contour segments for each level from a sampled grid.
 * @param {(x: number, z: number) => number} sample estimated range at (x, z)
 * @param {{cx: number, cz: number, half: number, step: number, levels: number[]}} opts
 *   grid centre, half-extent, grid step and the contour levels to extract
 * @returns {{level: number, segments: number[]}[]} per level, flat [x1,z1,x2,z2,…]
 */
export function contourLevels(sample, { cx, cz, half, step, levels }) {
  const n = Math.round((half * 2) / step) + 1
  const x0 = cx - half
  const z0 = cz - half
  // Sample the grid once; non-finite values clamp to a large finite range so
  // edge interpolation stays stable at the grid border.
  const val = new Float64Array(n * n)
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const v = sample(x0 + i * step, z0 + j * step)
      val[j * n + i] = Number.isFinite(v) ? v : 1e9
    }
  }
  const out = []
  for (const level of levels) {
    const segments = []
    for (let j = 0; j < n - 1; j++) {
      for (let i = 0; i < n - 1; i++) {
        const xa = x0 + i * step,
          xb = xa + step
        const za = z0 + j * step,
          zb = za + step
        const a = val[j * n + i] // top-left
        const b = val[j * n + i + 1] // top-right
        const c = val[(j + 1) * n + i + 1] // bottom-right
        const d = val[(j + 1) * n + i] // bottom-left
        const idx =
          (a > level ? 1 : 0) | (b > level ? 2 : 0) | (c > level ? 4 : 0) | (d > level ? 8 : 0)
        if (idx === 0 || idx === 15) continue
        // Edge crossing points (linear interpolation along each cell edge).
        const top = () => [xa + ((level - a) / (b - a)) * step, za]
        const right = () => [xb, za + ((level - b) / (c - b)) * step]
        const bottom = () => [xa + ((level - d) / (c - d)) * step, zb]
        const left = () => [xa, za + ((level - a) / (d - a)) * step]
        const push = (p, q) => segments.push(p[0], p[1], q[0], q[1])
        switch (idx) {
          case 1:
          case 14:
            push(left(), top())
            break
          case 2:
          case 13:
            push(top(), right())
            break
          case 3:
          case 12:
            push(left(), right())
            break
          case 4:
          case 11:
            push(right(), bottom())
            break
          case 6:
          case 9:
            push(top(), bottom())
            break
          case 7:
          case 8:
            push(left(), bottom())
            break
          case 5: {
            // Saddle: disambiguate with the cell-centre average.
            const center = (a + b + c + d) / 4
            if (center > level) {
              push(top(), right())
              push(left(), bottom())
            } else {
              push(left(), top())
              push(right(), bottom())
            }
            break
          }
          case 10: {
            const center = (a + b + c + d) / 4
            if (center > level) {
              push(left(), top())
              push(right(), bottom())
            } else {
              push(top(), right())
              push(left(), bottom())
            }
            break
          }
        }
      }
    }
    out.push({ level, segments })
  }
  return out
}
