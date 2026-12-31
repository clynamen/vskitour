// @ts-check
import { MathUtils } from 'three'

const { clamp, smoothstep } = MathUtils
export const practiceDepth = 1.15
export const groomedPitch = 11

// Heights are vertical metres. Generate at the DEM vertices once so every
// consumer (including the tile mesh) can use the same triangular surface.
export function snowSurface(dem, n, spacing, cell, zones, bearings) {
  const stride = n + 1,
    surface = new Float32Array(dem.length)
  const reach = Math.round(20 / spacing)
  for (let j = 0, k = 0; j <= n; j++) {
    const z = j * spacing
    for (let i = 0; i <= n; i++, k++) {
      const x = i * spacing,
        y = dem[k] * 0.1
      // Higher ground receives more snow. Broad drifts collect in the lee of
      // ridges, with less cover on exposed faces and more in shallow hollows.
      const west = dem[k - Math.min(i, reach)],
        east = dem[k + Math.min(n - i, reach)]
      const north = dem[k - stride * Math.min(j, reach)],
        south = dem[k + stride * Math.min(n - j, reach)]
      const shelter = clamp(((west + north) * 0.05 - y) * 0.018, -0.22, 0.22)
      const hollow = clamp(((west + north + east + south) * 0.025 - y) * 0.05, -0.3, 0.3)
      const drift = 0.15 * Math.sin(x * 0.024 + z * 0.016) + 0.09 * Math.sin(z * 0.049 - x * 0.032)
      const depth = 0.83 + clamp((y - 900) * 0.00072, -0.15, 0.95) + shelter + hollow + drift
      surface[k] = y + clamp(depth, 0.32, 2.4)
    }
  }
  if (!zones) return surface

  // Grade each strip along the mapped run, including traverses that cut
  // across the natural fall line. Relax short dips by redistributing snow
  // between adjacent stations. Bound the depth even on long, level runouts.
  const stations = [],
    grade = Math.tan((groomedPitch * Math.PI) / 180)
  // Fade grading out on already steep faces. Raising the edge of a banked
  // traverse to force a longitudinal grade can otherwise form a snow wall.
  const weight = new Uint8Array(dem.length)
  for (let j = 1; j < n; j++)
    for (let i = 1; i < n; i++) {
      const id = cell(i * spacing, j * spacing)
      if (zones[id] !== 2) continue
      const yaw = bearings.get(id),
        x = Math.sin(yaw),
        z = Math.cos(yaw)
      const scale = 1 / Math.max(Math.abs(x), Math.abs(z))
      const k = j * stride + i,
        across = Math.abs(x) > Math.abs(z)
      const slope =
        (Math.hypot(dem[k + 1] - dem[k - 1], dem[k + stride] - dem[k - stride]) * 0.05) / spacing
      weight[k] = Math.round(255 * (1 - smoothstep(slope, 0.28, 0.55)))
      if (!weight[k]) continue
      const a = k + (across ? Math.sign(x) : Math.sign(z) * stride)
      const b = a + (across ? Math.sign(z) * stride : Math.sign(x))
      const f = scale * Math.min(Math.abs(x), Math.abs(z))
      stations.push({ k, a, b, f, drop: grade * spacing * scale })
    }
  function adjust(k, amount) {
    if (!weight[k]) return
    const ground = dem[k] * 0.1
    surface[k] = clamp(surface[k] + (amount * weight[k]) / 255, ground + 0.45, ground + 3.25)
  }
  for (let pass = 0; pass < 12; pass++) {
    for (const { k, a, b, f, drop } of stations) {
      const deficit = drop + surface[a] * (1 - f) + surface[b] * f - surface[k]
      if (deficit <= 0) continue
      const move = deficit * 0.45
      adjust(k, move)
      adjust(a, -move * (1 - f))
      if (f) adjust(b, -move * f)
    }
  }
  return surface
}

// The zone mask includes junctions, beginner areas and lift crossings. Only
// pixels marked as groomed may inherit a direction from a nearby centreline.
export function pisteBearings(pistes, zones, side, ox, oz, ground) {
  const bearings = new Map(),
    best = new Float32Array(zones.length).fill(Infinity)
  for (const { path, width, area } of pistes) {
    if (area) continue
    // OSM ways can be digitised uphill.
    const sign = ground(...path[0]) >= ground(...path.at(-1)) ? 1 : -1
    const radius = width * 0.5 + 5
    for (let i = 1; i < path.length; i++) {
      const [x, z] = path[i - 1],
        [u, v] = path[i],
        dx = u - x,
        dz = v - z
      const d2 = dx * dx + dz * dz
      if (!d2) continue
      // Some long ways cross a pass and include a separate downhill leg
      // on either side. Reverse a sustained climb, ignoring small DEM dips.
      const drop = sign * (ground(x, z) - ground(u, v))
      const downhill = drop < -Math.max(2, 0.035 * Math.sqrt(d2)) ? -sign : sign
      const yaw = Math.atan2(downhill * dx, downhill * dz)
      const left = Math.max(0, Math.floor((Math.min(x, u) + ox - radius) / 4))
      const right = Math.min(side - 1, Math.floor((Math.max(x, u) + ox + radius) / 4))
      const top = Math.max(0, Math.floor((Math.min(z, v) + oz - radius) / 4))
      const bottom = Math.min(side - 1, Math.floor((Math.max(z, v) + oz + radius) / 4))
      for (let j = top; j <= bottom; j++)
        for (let a = left; a <= right; a++) {
          const k = j * side + a
          if (zones[k] !== 2) continue
          const X = a * 4 + 2 - ox - x,
            Z = j * 4 + 2 - oz - z,
            t = clamp((X * dx + Z * dz) / d2, 0, 1)
          const d = (X - t * dx) ** 2 + (Z - t * dz) ** 2
          if (d > radius * radius || d >= best[k]) continue
          best[k] = d
          bearings.set(k, yaw)
        }
    }
  }
  // Area polygons have no centreline. Use the broader hillside so a small
  // hollow in the elevation grid cannot turn the skier back uphill.
  for (let k = 0; k < zones.length; k++) {
    if (zones[k] !== 2 || bearings.has(k)) continue
    const x = (k % side) * 4 + 2 - ox,
      z = Math.floor(k / side) * 4 + 2 - oz
    bearings.set(
      k,
      Math.atan2(ground(x - 25, z) - ground(x + 25, z), ground(x, z - 25) - ground(x, z + 25)),
    )
  }
  return bearings
}
