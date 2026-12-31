// @ts-check
// Shared ski-geometry constants and segment-distance math. Used by the
// headless pose-based detector in kickturn.js (detectSkiCrossing) and by the
// rendered-rig detector in render/ski-crossing.js (detectRigSkiCrossing), so
// the two cannot drift. Pure math: the 3D helpers operate on vector-like
// objects through their own methods, so this module imports nothing and stays
// DOM-free and headless-testable.

// Ski centerline extents in metres (local +Z runs toward the tail) and the
// physical ski width used as the default crossing clearance.
export const SKI_TIP = -0.98,
  SKI_TAIL = 0.82,
  SKI_WIDTH = 0.11

// Minimum 2D horizontal distance between two segments.
export function segDist2D(ax, az, bx, bz, cx, cz, dx, dz) {
  const ux = bx - ax,
    uz = bz - az,
    vx = dx - cx,
    vz = dz - cz
  const cross = (p, q, r, s) => p * s - q * r
  const d = cross(ux, uz, vx, vz)
  if (Math.abs(d) > 1e-10) {
    const t = cross(cx - ax, cz - az, vx, vz) / d
    const u = cross(cx - ax, cz - az, ux, uz) / d
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return 0
  }
  const ptSeg = (px, pz, x1, z1, x2, z2) => {
    const dx1 = x2 - x1,
      dz1 = z2 - z1,
      l2 = dx1 * dx1 + dz1 * dz1 || 1
    const t = Math.max(0, Math.min(1, ((px - x1) * dx1 + (pz - z1) * dz1) / l2))
    return Math.hypot(px - (x1 + t * dx1), pz - (z1 + t * dz1))
  }
  return Math.min(
    ptSeg(ax, az, cx, cz, dx, dz),
    ptSeg(bx, bz, cx, cz, dx, dz),
    ptSeg(cx, cz, ax, az, bx, bz),
    ptSeg(dx, dz, ax, az, bx, bz),
  )
}

// Exact closest points between two 3D line segments P0->P1 and Q0->Q1.
export function segDist3D(p0, p1, q0, q1) {
  const u = p1.clone().sub(p0),
    v = q1.clone().sub(q0),
    w = p0.clone().sub(q0)
  const a = u.dot(u),
    b = u.dot(v),
    c = v.dot(v),
    d = u.dot(w),
    e = v.dot(w)
  const D = a * c - b * b
  let sN,
    sD = D,
    tN,
    tD = D
  if (D < 1e-10) {
    sN = 0
    sD = 1
    tN = e
    tD = c
  } else {
    sN = b * e - c * d
    tN = a * e - b * d
    if (sN < 0) {
      sN = 0
      tN = e
      tD = c
    } else if (sN > sD) {
      sN = sD
      tN = e + b
      tD = c
    }
  }
  if (tN < 0) {
    tN = 0
    if (-d < 0) sN = 0
    else if (-d > a) sN = sD
    else {
      sN = -d
      sD = a
    }
  } else if (tN > tD) {
    tN = tD
    if (-d + b < 0) sN = 0
    else if (-d + b > a) sN = sD
    else {
      sN = -d + b
      sD = a
    }
  }
  const sc = Math.abs(sN) < 1e-10 ? 0 : sN / sD
  const tc = Math.abs(tN) < 1e-10 ? 0 : tN / tD
  const ptL = p0.clone().addScaledVector(u, sc)
  const ptR = q0.clone().addScaledVector(v, tc)
  return { dist3D: ptL.distanceTo(ptR), sc, tc, ptL, ptR }
}

// Classify a position along the ski centerline (SKI_TIP..SKI_TAIL).
export function skiPart(s) {
  return s < -0.32 ? 'tip' : s > 0.28 ? 'tail' : 'waist'
}
