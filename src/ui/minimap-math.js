// @ts-check
// Heading-up (GPS-style) minimap screen math: pure rotation, coverage-scale
// and pan helpers for the rotate mode in ui/minimap.js. Presentation math,
// not simulation — moved out of sim/navigation.js in the section-3 layering
// pass. Pure and headless-testable.
import { MathUtils } from 'three'

// Rotate a screen-space vector by angle (radians), following the CSS
// rotate() convention: screen y runs down, so positive angles turn
// clockwise. Pure and headless-testable; used to invert minimap rotation.
export function rotateVector(vx, vy, angle) {
  const c = Math.cos(angle),
    s = Math.sin(angle)
  return { x: vx * c - vy * s, y: vx * s + vy * c }
}

// Scale about the center that lets a w×h map, rotated by `heading`, still
// cover its w×h frame (no exposed bands). 1 when axis-aligned; grows with
// obliqueness up to √2 (square, 45°) or the aspect ratio (sideways rectangle).
// Pure and headless-testable; used by the heading-up minimap.
export function coverScale(heading, w, h) {
  const c = Math.cos(heading),
    s = Math.sin(heading)
  let k = 1
  for (const qx of [-w / 2, w / 2])
    for (const qy of [-h / 2, h / 2]) {
      // A frame corner is covered iff, rotated back into map axes, it fits
      // inside the scaled map rectangle.
      const px = qx * c - qy * s,
        py = qx * s + qy * c
      k = Math.max(k, Math.abs(px) / (w / 2), Math.abs(py) / (h / 2))
    }
  return k
}

// Compute the heading-up minimap transform (scale + minimal pan) for a w×h
// frame. Uses coverScale (with a 6% seam margin) so the rotated map covers the
// frame without corner bands when centered, and adds just enough translation
// (tx, ty) to keep the skier marker (lx, ly) inside the visible frame — and
// clear of the bottom-right wind badge — when near a map boundary (e.g.
// random-peak starts/summits or tour edges). Pure and headless-testable.
export function minimapTransform(heading, w, h, lx = null, ly = null) {
  const scale = 1 + (coverScale(heading, w, h) - 1) * 1.06
  if (lx == null || ly == null) return { scale, tx: 0, ty: 0 }
  const rel = rotateVector(lx - w / 2, ly - h / 2, -heading)
  const sx = w / 2 + scale * rel.x
  const sy = h / 2 + scale * rel.y
  const minDim = Math.min(w, h)
  const edgeClear = Math.max(0, Math.min(lx, w - lx, ly, h - ly))
  const t = Math.min(1, (scale - 1) / 0.15)
  const basePad = Math.min(0.11 * minDim, Math.max(0.055 * minDim, edgeClear))
  const pad = basePad + (0.11 * minDim - basePad) * t
  // Smoothly add extra bottom clearance in the bottom-right corner when rotated
  // so the skier marker stays visible above #windBadge instead of hiding behind it.
  const windZone = MathUtils.smoothstep(sx, w * 0.48, w * 0.62) * t
  const bottomPad = pad + 0.11 * minDim * windZone
  const tx = Math.round((MathUtils.clamp(sx, pad, w - pad) - sx) * 100) / 100
  const ty = Math.round((MathUtils.clamp(sy, pad, h - bottomPad) - sy) * 100) / 100
  return { scale, tx, ty }
}
