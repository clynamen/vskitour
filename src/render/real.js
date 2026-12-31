// @ts-check
import * as T from 'three'
import { buildHorizon } from './horizon.js'
import { buildResort } from './resort.js'
import { buildTerrainTiles } from './terrain/tiles.js'
import { forestLight, treeBatches, treeGrid } from './trees.js'

export { loadMap } from './map-loader.js'
export { realTerrain } from './real-terrain.js'
export { buildTerrainTiles }
export {
  treeWind,
  gustMachine,
  treeShake,
  branchPushes,
  crownProfile,
  fir,
  firTrunk,
  treeGrid,
  firMaterial,
  firSnowMaterial,
  firBarkMaterial,
} from './trees.js'

// Gameplay threshold in simulated m/s, independent of the playback rate.
export const treeImpact = (speed) => (speed >= 3 ? 'fall' : 'stop')
export const maps = [
  {
    id: 'duempfel',
    east: 727770,
    north: 5288190,
    name: 'Dümpfel West',
    short: 'Dümpfel W',
    size: 4000,
    spacing: 5,
  },
  {
    id: 'sudelfeld',
    east: 726400,
    north: 5285900,
    name: 'Sudelfeld · Grafenherberg',
    short: 'Sudelfeld',
    size: 4000,
    spacing: 5,
    hasResort: true,
  },
  {
    id: 'brendlkar',
    east: 645000,
    north: 5251900,
    name: 'Brendlkar · Ehrwalder Alm',
    short: 'Brendlkar',
    size: 6000,
    spacing: 5,
    hasResort: true,
    localSummits: true,
    credit: 'Datenquelle: Land Tirol - data.tirol.gv.at · CC BY 4.0 · modified',
    // Guide the first 84 m gap between fixes past the shed and Gasthof.
    approach: [
      [29.494, -10.291],
      [60.494, 4.209],
      [80.494, 4.209],
    ],
  },
  {
    id: 'vincent',
    east: 409200,
    north: 5085400,
    name: 'Piramide Vincent · Monte Rosa',
    short: 'Vincent',
    size: 4000,
    spacing: 5,
    hasResort: true,
    localSummits: true,
    credit:
      'Tarquini S., I. Isola, M. Favalli, A. Battistini, G. Dotta (2023), TINITALY 1.1 · CC BY 4.0 · modified; Copernicus GLO-30 void fill',
    // Prevailing southerly wind; named by where it blows FROM, like the
    // risk panel's wind selector (see windDirections in sim/likelihood.js).
    defaultWind: 'S',
    // The start node lies north of the Punta Indren station buildings, so no
    // guide bend is needed on the first leg.
    approach: [],
  },
]

/**
 * Sample a route for its render curve. Consecutive duplicate fixes are valid
 * GPS data, but have no segment direction and must not produce a 0/0 point.
 * Seeding the first point separately preserves the existing point order for
 * every non-degenerate route.
 *
 * @param {{route: number[][], sample: (x: number, z: number) => number}} tour
 */
export function routeCurvePoints(tour) {
  const points = []
  if (!tour.route.length) return points
  const append = (x, z) => points.push(new T.Vector3(x, tour.sample(x, z) + 0.13, z))
  const [firstX, firstZ] = tour.route[0]
  append(firstX, firstZ)
  for (let i = 1; i < tour.route.length; i++) {
    const [x, z] = tour.route[i - 1],
      [X, Z] = tour.route[i]
    const dx = X - x,
      dz = Z - z,
      n = Math.ceil(Math.hypot(dx, dz))
    if (n === 0) continue
    for (let k = 1; k <= n; k++) {
      const a = x + (dx * k) / n,
        b = z + (dz * k) / n
      append(a, b)
    }
  }
  return points
}

export function buildReal(tour, surface, sun, origin, rock, hutMaps, lodQuality = undefined) {
  const grid = treeGrid(tour)
  const forest = forestLight(tour, sun, origin, grid)
  const group = new T.Group()
  group.add(buildTerrainTiles(tour, surface))
  group.add(buildHorizon(tour.panorama, sun, rock))
  if (tour.resort) group.add(buildResort(tour, hutMaps))
  const nearbyFirs = [],
    updateTrees = treeBatches(group, tour, nearbyFirs, grid, lodQuality)
  const points = routeCurvePoints(tour)
  const geometry =
    points.length > 1
      ? new T.TubeGeometry(new T.CatmullRomCurve3(points), points.length, 0.105, 5)
      : new T.BufferGeometry()
  const line = new T.Mesh(geometry, new T.MeshBasicMaterial({ color: 0xff571e }))
  line.visible = false
  group.add(line)
  return {
    group,
    line,
    origin,
    nearbyFirs,
    shadows: forest.texture,
    trees: updateTrees,
    update(x, z) {
      forest.refresh(-x, -z)
      updateTrees(x, z)
    },
  }
}
