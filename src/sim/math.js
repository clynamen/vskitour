// @ts-check
// Shared headless math helpers. Leaf module: imports only three math
// primitives, keeping src/sim/ DOM-free and acyclic.
import { MathUtils } from 'three'

const { clamp } = MathUtils

/**
 * Squared distance from point (px, pz) to the segment (ax, az)-(bx, bz) in
 * the XZ plane. The projection parameter divides by (length² || 1), so a
 * degenerate (zero-length) segment projects onto its start point. Returns
 * the squared distance so callers can compare against squared thresholds
 * without a square root; sites needing the true distance via Math.hypot
 * (resort.js) or with a hoisted denominator in a hot loop (tracks.js) keep
 * their inline forms — see those files.
 * @param {number} px point x
 * @param {number} pz point z
 * @param {number} ax segment start x
 * @param {number} az segment start z
 * @param {number} bx segment end x
 * @param {number} bz segment end z
 * @returns {number} squared distance in m²
 */
export function segmentDistanceSq(px, pz, ax, az, bx, bz) {
  const dx = bx - ax,
    dz = bz - az
  const t = clamp(((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz || 1), 0, 1)
  return (px - ax - t * dx) ** 2 + (pz - az - t * dz) ** 2
}
