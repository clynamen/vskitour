// @ts-check
// Seeded Buried Search scenario: a generated mountain, one completed avalanche
// advanced through settlement on a headless snow ledger, a concealed burial
// site inside the deposit, and a reachable player start below the debris.
// Everything is deterministic — identical seeds reproduce the deposit, the
// burial pose and the start. The UI replays the same slide parameters through
// the live effects pipeline, which is the same code path, so the settled
// debris matches this headless preview exactly.
import { release, routeSlide } from './avalanche-sim.js'
import { fallLine } from './descent.js'
import { mountainTour } from './mountain.js'
import { makeRandom } from './random.js'
import { snowLedger, snowTransport } from './snow-ledger.js'

// Playable bounds of a generated mountain (matches clampTourOffset /
// the minimap window), kept slightly inset so the search stays comfortable.
const BOUNDS = { minX: -70, maxX: 70, minZ: -128, maxZ: 0 }

export const SCENARIO = {
  minCover: 0.5, // metres of new snow needed to conceal the NPC
  minBurialDepth: 0.4,
  maxBurialDepth: 1.1,
  minStartDistance: 7, // player start at least this far from the target (m)
  // At most this far (10x the original 20 m). Map bounds and the walkable
  // slope/path checks cap the achieved distance (~125 m), and starts beyond
  // the 30 m signal cutoff spawn with no signal until the player approaches.
  maxStartDistance: 200,
  maxStartSlope: 25, // degrees — the start must be comfortably walkable
  maxSiteSlope: 30, // degrees — the search area must be walkable
  maxPathSlope: 34, // degrees — steepest tolerated pitch on the approach
  maxAttempts: 20,
  fallbackSeed: 4242, // tested known-good seed
  slideKind: 'wide', // a substantial debris field to search
  scenario: 'drifted',
  wind: [0.8, 0.6],
}

const inBounds = (x, z) =>
  x >= BOUNDS.minX && x <= BOUNDS.maxX && z >= BOUNDS.minZ && z <= BOUNDS.maxZ

/** Settled surface elevation (absolute tour coords) including the deposit. */
function settledHeight(tour, ledger, x, z) {
  return tour.sample(x, z) + ledger.depth(x, z)
}

/** Slope angle of the settled surface at (x, z), in degrees. */
function settledSlope(tour, ledger, x, z) {
  const dx = (settledHeight(tour, ledger, x + 1, z) - settledHeight(tour, ledger, x - 1, z)) * 0.5
  const dz = (settledHeight(tour, ledger, x, z + 1) - settledHeight(tour, ledger, x, z - 1)) * 0.5
  return (Math.atan(Math.hypot(dx, dz)) * 180) / Math.PI
}

/**
 * Run one avalanche headlessly on a fresh ledger for `tour`.
 * Replicates slideFX.trigger's release()/routeSlide()/snowTransport() calls
 * exactly (same maxWidth, packDepth and seeded random stream) so the live
 * replay settles identically. Returns null when the release fizzles.
 */
function runSlide(tour, point, slideSeed, size = 1) {
  const { x: rx, z: rz, degrees } = point
  const slope = tour.slope(rx, rz)
  const yaw = fallLine(slope)
  const rand = makeRandom(slideSeed)
  const ledger = snowLedger((x, z) => tour.snowDepth(x, z))
  const packDepth = tour.snowDepth(rx, rz)
  const model = release(degrees, {
    maxWidth: 60,
    random: rand,
    kind: SCENARIO.slideKind,
    scenario: SCENARIO.scenario,
    wind: SCENARIO.wind,
    yaw,
    packDepth,
    size,
  })
  if (model.strength < 0.04) return null
  const c = Math.cos(yaw),
    s = Math.sin(yaw)
  // routeSlide only reads differences of this height, so the constant
  // reference offset the renderer subtracts cancels out.
  const height = (u, v) => tour.sample(rx + c * u + s * v, rz - s * u + c * v)
  const slide = Object.assign(model, routeSlide(model, height))
  if (!slide.dist) return null
  const transport = snowTransport(slide, ledger, rx, rz, null)
  transport.advance(slide.duration, slide.dist)
  ledger.commit()
  return { slide, ledger, yaw }
}

/**
 * Choose a burial site inside the settled deposit and a reachable start.
 * Returns null when no valid site/start pair exists.
 */
function selectBurialSite(tour, ledger, rand) {
  const bounds = ledger.bounds()
  if (!Number.isFinite(bounds.minI)) return null
  // Sample the deposit footprint on a 1 m grid.
  const i0 = Math.max(BOUNDS.minX, bounds.minI * 0.5)
  const i1 = Math.min(BOUNDS.maxX, bounds.maxI * 0.5)
  const j0 = Math.max(BOUNDS.minZ, bounds.minJ * 0.5)
  const j1 = Math.min(BOUNDS.maxZ, bounds.maxJ * 0.5)
  /** @type {{x:number,z:number,cover:number}[]} */
  const candidates = []
  for (let x = Math.ceil(i0); x <= i1; x += 1) {
    for (let z = Math.ceil(j0); z <= j1; z += 1) {
      const cover = ledger.cover(x, z)
      if (cover < SCENARIO.minCover) continue
      if (settledSlope(tour, ledger, x, z) > SCENARIO.maxSiteSlope) continue
      candidates.push({ x, z, cover })
    }
  }
  if (!candidates.length) return null
  // Uniform random pick over the candidates that passed the cover and slope
  // filters above.
  const site = candidates[Math.floor(rand() * candidates.length)]
  const burialDepth = Math.min(
    SCENARIO.maxBurialDepth,
    Math.max(SCENARIO.minBurialDepth, site.cover * 0.6),
  )
  const surfaceY = settledHeight(tour, ledger, site.x, site.z)

  // Player start: downhill of the site, on walkable ground outside the deep
  // debris, with a walkable approach path to the target.
  const downhill = fallLine(tour.slope(site.x, site.z))
  const baseBearing = Math.atan2(Math.sin(downhill), Math.cos(downhill))
  /** @type {{x:number,z:number}|null} */
  let start = null
  for (let attempt = 0; attempt < 40 && !start; attempt++) {
    const bearing = baseBearing + (rand() - 0.5) * 2.4 // mostly downhill, some spread
    const distance =
      SCENARIO.minStartDistance + rand() * (SCENARIO.maxStartDistance - SCENARIO.minStartDistance)
    const sx = site.x + Math.sin(bearing) * distance
    const sz = site.z + Math.cos(bearing) * distance
    if (!inBounds(sx, sz)) continue
    if (settledSlope(tour, ledger, sx, sz) > SCENARIO.maxStartSlope) continue
    if (ledger.cover(sx, sz) > SCENARIO.minCover) continue // start outside deep debris
    // Walk the approach path; reject if it crosses terrain too steep to climb.
    let steep = 0
    for (let t = 0.15; t <= 1; t += 0.17) {
      const px = sx + (site.x - sx) * t
      const pz = sz + (site.z - sz) * t
      if (settledSlope(tour, ledger, px, pz) > SCENARIO.maxPathSlope) steep++
    }
    if (steep > 1) continue
    start = { x: sx, z: sz }
  }
  if (!start) return null

  // Face the player toward the burial site (quarter-turn heading convention).
  const heading = (Math.atan2(site.x - start.x, -(site.z - start.z)) * 2) / Math.PI
  // Seeded antenna orientation: tilted from vertical so signals stay strong.
  const tilt = (rand() * 50 * Math.PI) / 180
  const azimuth = rand() * 2 * Math.PI
  const axis = {
    x: Math.sin(tilt) * Math.sin(azimuth),
    y: Math.cos(tilt),
    z: Math.sin(tilt) * Math.cos(azimuth),
  }
  return {
    burial: {
      x: site.x,
      z: site.z,
      depth: burialDepth,
      surfaceY,
      transmitterY: surfaceY - burialDepth,
      axis,
    },
    start: { x: start.x, z: start.z, heading },
  }
}

/**
 * Build a complete, deterministic Buried Search scenario for `seed`.
 * Tries seeded candidate release points; falls back to a tested seed when a
 * seed cannot produce a valid search. Throws when neither seed yields a
 * playable scenario.
 * `options.size` scales the avalanche footprint (1 = base size); it is passed
 * to runSlide() here (which forwards it to release()) and echoed in
 * slide.options so the live replay matches.
 */
export function createBuriedScenario(seed, options = {}) {
  const size = options.size ?? 1
  const attempt = (trySeed, depth) => {
    const tour = mountainTour(trySeed)
    const rand = makeRandom((trySeed ^ 0x85ebca6b) >>> 0)
    // Candidate release points on the upper flanks, drawn from the seed.
    for (let i = 0; i < SCENARIO.maxAttempts; i++) {
      const n = 26 + rand() * 32 // along the crest, upper mountain
      const side = rand() < 0.5 ? -1 : 1
      const d = 8 + rand() * 16 // distance out onto the flank
      const rx = tour.ridge(n) + side * d
      const rz = -n
      if (!inBounds(rx, rz)) continue
      const slope = tour.slope(rx, rz)
      if (slope.angle < 28 || slope.angle > 44) continue
      const slideSeed = (Math.floor(rand() * 4294967296) ^ 0x9e3779b9) >>> 0
      const result = runSlide(tour, { x: rx, z: rz, degrees: slope.angle }, slideSeed, size)
      if (!result) continue
      const site = selectBurialSite(tour, result.ledger, rand)
      if (!site) continue
      const ledger = result.ledger
      return {
        seed: trySeed,
        size,
        tour,
        // Settled-surface samplers over the headless ledger, for tests and for
        // verifying the live replay matches. World coordinates in, metres out.
        coverAt: (x, z) => ledger.cover(x, z),
        settledHeightAt: (x, z) => settledHeight(tour, ledger, x, z),
        slide: {
          degrees: slope.angle,
          yaw: result.yaw,
          origin: { x: rx, z: rz },
          seed: slideSeed,
          options: {
            kind: SCENARIO.slideKind,
            scenario: SCENARIO.scenario,
            wind: SCENARIO.wind,
            terrain: true,
            seed: slideSeed,
            size,
          },
        },
        burial: site.burial,
        start: site.start,
      }
    }
    // Bounded retry with the tested fallback seed (once) so this always ends.
    if (depth === 0 && trySeed !== SCENARIO.fallbackSeed) {
      return attempt(SCENARIO.fallbackSeed, depth + 1)
    }
    return null
  }
  const scenario = attempt(seed >>> 0, 0)
  if (!scenario) throw new Error(`Buried Search: no valid scenario for seed ${seed}`)
  return scenario
}
