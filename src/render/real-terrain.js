// @ts-check
import * as T from 'three'
import { lakeMap } from './resort.js'
import { pisteBearings, snowSurface } from '../sim/snowpack.js'
import { makeRandom } from '../sim/random.js'
import { segmentDistanceSq } from '../sim/math.js'

const { clamp } = T.MathUtils

// Map coordinates are metres east and south of the first fix, with absolute heights.
/**
 * @param {typeof import('./real.js').maps[number]} map
 * @param {number[][]} track
 * @param {Uint16Array} dem
 * @param {Uint8Array} mask
 * @param {Uint8Array | null} [zones]
 */
export function realTerrain(map, track, dem, mask, resort = null, zones = null) {
  const { size, spacing } = map,
    N = size / spacing,
    side = size / 4
  if (dem.length !== (N + 1) ** 2 || mask.length !== side * side) throw Error('Incomplete map')
  let low = Infinity,
    high = -Infinity
  for (let i = 0; i < dem.length; i++) {
    low = Math.min(low, dem[i])
    high = Math.max(high, dem[i])
  }
  const [ox, oz] = track[0],
    route = track.map(([x, z]) => [x - ox, z - oz])
  if (map.approach) route.splice(1, 0, ...map.approach)
  const [peak, endZ] = route.at(-1)
  if (resort && zones?.length !== mask.length) throw Error('Incomplete resort')
  const gridCell = (u, v) =>
    clamp(Math.floor(u / 4), 0, side - 1) + side * clamp(Math.floor(v / 4), 0, side - 1)
  const cell = (x, z) => gridCell(x + ox, z + oz)
  function interpolate(grid, x, z) {
    const u = clamp((x + ox) / spacing, 0, N - 1e-8),
      v = clamp((z + oz) / spacing, 0, N - 1e-8)
    const i = Math.floor(u),
      j = Math.floor(v),
      a = u - i,
      b = v - j,
      k = i + j * (N + 1)
    // Same diagonal as Three's PlaneGeometry.
    return a + b <= 1
      ? grid[k] * (1 - a - b) + grid[k + 1] * a + grid[k + N + 1] * b
      : grid[k + N + 2] * (a + b - 1) + grid[k + 1] * (1 - b) + grid[k + N + 1] * (1 - a)
  }
  const ground = (x, z) => interpolate(dem, x, z) * 0.1
  const bearings = zones ? pisteBearings(resort.pistes, zones, side, ox, oz, ground) : null
  const surface = snowSurface(dem, N, spacing, gridCell, zones, bearings)
  const sample = (x, z) => interpolate(surface, x, z)
  const snowDepth = (x, z) => sample(x, z) - ground(x, z)
  function slope(x, z) {
    const dx = (sample(x + 2, z) - sample(x - 2, z)) / 4,
      dz = (sample(x, z + 2) - sample(x, z - 2)) / 4
    return {
      dx,
      dz,
      angle: (Math.atan(Math.hypot(dx, dz)) * 180) / Math.PI,
      pisteYaw: bearings?.get(cell(x, z)),
    }
  }
  const cleared = (x, z) => !!zones?.[cell(x, z)]
  const piste = (x, z) => (zones?.[cell(x, z)] === 2 ? 1 : 0)
  const forest = (x, z) => (cleared(x, z) ? 0 : mask[cell(x, z)] / 255)
  let surfaceMap = null
  if (zones) {
    const data = new Uint8Array(zones.length * 4)
    for (let i = 0; i < zones.length; i++) if (zones[i] === 2) data[i * 4] = 255
    lakeMap(data, resort.lakes, ox, oz)
    surfaceMap = new T.DataTexture(data, side, side, T.RGBAFormat)
    surfaceMap.magFilter = surfaceMap.minFilter = T.LinearFilter
    surfaceMap.needsUpdate = true
  }
  const cells = new Map(),
    trees = []
  const rand = makeRandom(812)
  // Reserve room beside the recorded line without moving any ground vertices.
  const xs = route.map((p) => p[0]),
    zs = route.map((p) => p[1])
  const west = Math.min(...xs) - 2,
    east = Math.max(...xs) + 2,
    north = Math.min(...zs) - 2,
    south = Math.max(...zs) + 2
  function onTrack(x, z) {
    if (x < west || x > east || z < north || z > south) return false
    for (let i = 1; i < route.length; i++) {
      const [a, b] = route[i - 1]
      if (segmentDistanceSq(x, z, a, b, route[i][0], route[i][1]) < 4) return true
    }
    return false
  }
  for (let i = 0; i < size / 8; i++)
    for (let j = 0; j < size / 8; j++) {
      const x = (i + 0.18 + 0.64 * rand()) * 8 - ox,
        z = (j + 0.18 + 0.64 * rand()) * 8 - oz
      if (forest(x, z) < 0.49 || rand() > 0.69 || onTrack(x, z)) continue
      const h = 7 + rand() * 15
      const tree = { x, z, h, r: 0.44 + h * 0.012, rotation: rand() * Math.PI * 2 }
      cells.set(i * 1000 + j, tree)
      trees.push(tree)
    }
  function hit(x, z, X, Z) {
    let best = null
    const dx = X - x,
      dz = Z - z,
      d2 = dx * dx + dz * dz
    if (!d2) return null
    for (
      let i = Math.floor((Math.min(x, X) + ox - 1) / 8);
      i <= Math.floor((Math.max(x, X) + ox + 1) / 8);
      i++
    )
      for (
        let j = Math.floor((Math.min(z, Z) + oz - 1) / 8);
        j <= Math.floor((Math.max(z, Z) + oz + 1) / 8);
        j++
      ) {
        const tree = cells.get(i * 1000 + j)
        if (!tree) continue
        const u = x - tree.x,
          v = z - tree.z,
          b = u * dx + v * dz
        if (b >= 0) continue
        const disc = b * b - d2 * (u * u + v * v - tree.r * tree.r)
        if (disc < 0) continue
        const t = Math.max(0, (-b - Math.sqrt(disc)) / d2)
        if (t <= 1 && (!best || t < best.t)) best = { t, tree }
      }
    return best
  }
  return {
    ...map,
    real: true,
    resort,
    cleared,
    piste,
    surfaceMap,
    route,
    peak,
    endZ,
    ox,
    oz,
    trees,
    forest,
    hit,
    ground,
    snowDepth,
    sample,
    slope,
    minElevation: low * 0.1,
    maxElevation: high * 0.1,
    summit: sample(peak, endZ),
  }
}
