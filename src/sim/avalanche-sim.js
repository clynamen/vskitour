// @ts-check
// Pure avalanche release sizing, 2D runout routing, collision, fall and burial physics.
import * as T from 'three'
import { practiceDepth } from './snowpack.js'
import { t as tr } from '../i18n/core.js'

const { smoothstep, clamp } = T.MathUtils

// Slide routes sample the path every 2 m out to station ROUTE_STATIONS. The
// path buffer stores two floats (centre, half-width) per station plus the
// origin pair, so it holds 2 * (ROUTE_STATIONS + 1) floats. Shared with
// snow-transport.js, which iterates the same buffer.
export const ROUTE_STATIONS = 40

// Conditional on a release. Dimensions are in metres. These are game
// distributions, not fitted forecasts or destructive-size classifications.
/**
 * @param {number} degrees
 * @param {{
 *   scenario?: string,
 *   kind?: string,
 *   yaw?: number,
 *   wind?: number[],
 *   random?: () => number,
 *   maxWidth?: number,
 *   releaseDepth?: number,
 *   packDepth?: number,
 *   size?: number
 * }} [options]
 */
export function release(
  degrees,
  {
    scenario = 'drifted',
    kind = 'auto',
    yaw = 0,
    wind = [0.8, 0.6],
    random = Math.random,
    maxWidth = Infinity,
    releaseDepth = undefined,
    packDepth = practiceDepth,
    size = 1,
  } = {},
) {
  const pitch = (degrees * Math.PI) / 180
  const load = { settled: 0.18, drifted: 0.57, storm: 0.91, spring: 0.45 }[scenario] ?? 0.57
  const lee = wind[0] * Math.sin(yaw) + wind[1] * Math.cos(yaw)
  const cohesion = clamp(load + 0.18 * lee + 0.26 * (random() - 0.5), 0, 1)
  const steep = smoothstep(degrees, 25, 38)
  const propagation = cohesion * steep * (1 - 0.65 * smoothstep(degrees, 43, 60))
  // Wet spring snow can creep on smooth grass or rock slabs and release
  // its full depth. Only spring conditions add this draw to the natural mix.
  if (kind === 'auto' && scenario === 'spring' && random() < 0.34 * smoothstep(degrees, 24, 34))
    kind = 'glide'
  if (kind === 'auto')
    kind = random() < 0.46 * (1 - cohesion) + 0.32 * smoothstep(degrees, 42, 55) ? 'loose' : 'slab'
  if (kind === 'slab') kind = random() < propagation * 0.83 ? 'wide' : 'pocket'
  const loose = kind === 'loose',
    wide = kind === 'wide',
    glide = kind === 'glide'
  const scale = smoothstep(degrees, 16, 32)
  const span = loose
    ? 0.55 + random() * 0.8
    : wide
      ? 18 + 30 * random() + 12 * propagation
      : glide
        ? 7 + 12 * random() + 4 * propagation
        : 4 + 10 * random() + 3 * propagation
  // Compress broad releases on the smaller practice mesh. `size` scales the
  // slab footprint (length derives from width, and volume/strength/runout
  // recompute from it); depth is left alone so burial cover stays valid across
  // the whole Buried Search size range. size = 1 reproduces the base release.
  const width = scale * (wide ? span * Math.min(1, maxWidth / 60) : span) * size
  const length = loose
    ? width * 0.55
    : glide
      ? width * (0.42 + 0.3 * random())
      : width * (0.23 + 0.36 * random())
  // Always consume the depth draw so changing the inspector setting keeps
  // the seeded footprint, fracture and subsequent random draws aligned.
  const generatedDepth =
    scale * (loose ? 0.07 + 0.09 * random() : 0.15 + 0.35 * cohesion + 0.25 * random())
  // `typeof … === 'number' &&` is redundant at runtime (Number.isFinite is
  // true only for finite primitive numbers) but lets the checker narrow
  // releaseDepth to number inside the `override` branch below.
  const override = typeof releaseDepth === 'number' && Number.isFinite(releaseDepth)
  // A glide slab shears at the ground, so the entire snowpack is always
  // involved: its depth equals the snow height and the inspector override
  // cannot detach a partial layer. Other kinds honour the override.
  const fullDepth = glide
  // Use the trigger depth for the runout estimate. Transport samples every
  // parcel separately so a glide slab can follow an uneven bed.
  const depth = scale
    ? glide
      ? packDepth
      : Math.min(packDepth, override ? Math.max(0.01, releaseDepth) : generatedDepth)
    : 0
  const volume = width * length * depth * 0.8
  const strength =
    scale *
    clamp((loose ? 0.32 : glide ? 0.4 : 0.44) + Math.log1p(volume) * 0.083 + 0.12 * steep, 0, 1)
  // Wet, dense debris runs slowly and stops short.
  const runout =
    scale *
    (loose
      ? 10 + 19 * random()
      : glide
        ? 9 + Math.sqrt(volume) * 2.1 + random() * width * 0.5
        : 13 + Math.sqrt(volume) * 3.5 + random() * width) *
    (0.55 + 0.55 * steep)
  return {
    kind,
    width,
    length,
    depth,
    fullDepth,
    volume,
    strength,
    runout,
    pitch,
    yaw,
    name: loose
      ? tr('studio.avalanche.looseSnow')
      : wide
        ? tr('studio.avalanche.wideSlab')
        : glide
          ? tr('studio.avalanche.glideSlab')
          : tr('studio.avalanche.slabPocket'),
    spread: loose ? 0.2 + random() * 0.23 : glide ? 0.03 + random() * 0.08 : 0.05 + random() * 0.14,
    skew: (random() - 0.5) * (loose ? 0.22 : 0.42),
    phase: random() * 6.28,
    // A glide crack opens for a few seconds before the slab lets go.
    creep: glide ? 2.6 : 0,
    gap: glide ? 0.45 + 0.45 * strength : 0,
    blocks: Math.round((loose ? 220 : glide ? 250 : 235) * strength),
    clouds: Math.round((loose ? 155 : glide ? 26 : 132) * strength),
  }
}

// Integrate kinetic energy per unit mass in 2 m horizontal steps. Gravity
// adds energy on drops, friction and speed-dependent drag dissipate it.
// Each station holds the centre and half-width used by rendering and contact.
export function routeSlide(slide, height) {
  const { width, pitch, runout, kind, spread, skew, phase } = slide
  const loose = kind === 'loose'
  const project = Math.cos(pitch)
  const reach = runout * project
  const end = height ? Math.min(80, reach) : 26 * Math.tanh(reach / 26)
  const bed = height || ((x, z) => -z * Math.tan(pitch))
  const path = new Float32Array(2 * (ROUTE_STATIONS + 1)),
    times = [0]
  let center = 0,
    drift = 0,
    energy = 0,
    speed = 0,
    dist = 0
  path[1] = width * 0.5
  const friction = loose
    ? 0.43
    : kind === 'glide'
      ? 0.5 - 0.08 * slide.strength
      : 0.42 - 0.14 * slide.strength
  for (let i = 1; i <= ROUTE_STATIONS && dist < end; i++) {
    const step = Math.min(2, end - dist)
    const z = dist + step
    const y = bed(center, dist)
    const left = bed(center - 2, z),
      right = bed(center + 2, z)
    drift = clamp(0.76 * drift + (0.24 * (left - right)) / 4, -0.78, 0.78)
    const next = center + step * drift
    const floor = bed(next, z)
    const drop = y - floor
    const length = Math.hypot(step, next - center, drop)
    const work = 9.81 * (drop - friction * Math.hypot(step, next - center))
    const remaining = energy + work - 0.034 * energy * length
    // Stop partway through a flattening runout, without reversing uphill.
    const fraction = remaining < 0 && energy > 0 ? energy / (energy - remaining) : 1
    if (remaining <= 0 && !energy && drop <= 0) break
    energy = Math.max(0, remaining)
    // Deposition exhausts the moving mass near the volume-limited toe.
    const velocity = Math.sqrt(2 * energy * (1 - smoothstep(z / end, 0.72, 1)))
    times.push(times[i - 1] + (2 * length * fraction) / Math.max(1.6, speed + velocity))
    speed = velocity
    dist += step * fraction
    center = next
    const confinement = clamp(1 - 0.24 * ((left + right) * 0.5 - floor), 0.56, 1.3)
    const radius = (width * 0.5 + spread * z) * confinement
    path[2 * i] = center + skew * radius * Math.min(1, z / 5)
    path[2 * i + 1] = radius * (1 + 0.09 * Math.sin(z * 0.48 + phase))
    if (remaining <= 0) break
  }
  for (let i = times.length; i <= ROUTE_STATIONS; i++) {
    path[i * 2] = path[i * 2 - 2]
    path[i * 2 + 1] = path[i * 2 - 1]
  }
  // The route clock starts after any glide creep. Nothing moves until then.
  const creep = slide.creep || 0
  const moving = times.at(-1) + creep
  return { path, times, dist, project, moving, creep, duration: moving + 1.6 }
}

export function profile(path, z, component) {
  const p = clamp(z * 0.5, 0, ROUTE_STATIONS),
    i = Math.min(ROUTE_STATIONS - 1, Math.floor(p))
  return T.MathUtils.lerp(path[2 * i + component], path[2 * i + 2 + component], p - i)
}
export function distanceAt(route, age) {
  const { times, dist } = route
  age -= route.creep || 0
  if (age <= 0) return 0
  let i = 1
  while (i < times.length && times[i] < age) i++
  if (i === times.length) return dist
  const u = clamp((age - times[i - 1]) / (times[i] - times[i - 1]), 0, 1)
  const eased =
    times.length === 2
      ? smoothstep(u, 0, 1)
      : i === 1
        ? u * u
        : i === times.length - 1
          ? u * (2 - u)
          : u
  return T.MathUtils.lerp((i - 1) * 2, Math.min(i * 2, dist), eased)
}
export function crown(side, phase) {
  return 0.8 - 0.25 * side * side + 0.13 * Math.sin(6 * side + phase) + 0.055 * Math.sin(19 * side)
}

// The downhill fracture bows out near the trigger and retreats at the flanks.
// Use the release phase so the plates and the exposed bed share a contour.
export function slabToe(side, { length, phase }) {
  return (
    Math.min(length, 18) *
    (0.12 -
      0.31 * side * side +
      0.075 * Math.sin(6 * side + phase * 1.7) +
      0.035 * Math.cos(15 * side - phase))
  )
}

// Upper body probes (head, chest, backpack) underneath newly deposited snow
// ends the run. A powder cloud, a buried ski or the hillside itself cannot.
export function burial(probes, height, cover) {
  let covered = 0,
    upperCovered = 0,
    upperTotal = 0,
    clearance = Infinity
  for (const p of probes) {
    const above = Math.min(cover(p.x, p.z), height(p.x, p.z) - p.y)
    if (above > 0.01) {
      covered++
      if (p.upper) upperCovered++
    }
    if (p.upper) upperTotal++
    clearance = Math.min(clearance, above)
  }
  return {
    fraction: covered / probes.length,
    clearance,
    full: covered === probes.length && covered > 0,
    upperFull: upperTotal > 0 && upperCovered === upperTotal,
  }
}

// Only moving debris carries the skier. The airborne haze extends farther.
export function intersectsSlide(event, feet) {
  const { age, time, front, x0, z0, width, project } = event
  if (
    !width ||
    age < (event.creep || 0) + 0.16 ||
    (event.path ? age > event.moving + 0.16 : time >= 0.8)
  )
    return false
  const angle = event.yaw || 0,
    c = Math.cos(angle),
    s = Math.sin(angle)
  const dx = feet.x - x0,
    dz = feet.z - z0
  if (event.path) {
    const z = dx * s + dz * c
    const lateral = dx * c - dz * s
    const radius = profile(event.path, z, 1)
    const side = (lateral - profile(event.path, z, 0)) / radius
    const head = front * project * (1 - 0.24 * side * side)
    const back = event.length * crown(side, event.phase)
    return (
      Math.abs(side) <= 1 &&
      Math.abs(side) * width * 0.5 <= event.open &&
      z >= head * 0.32 - back &&
      z <= head + 0.28
    )
  }
  const side = Math.abs(dx * c - dz * s) / (0.31 * width + 0.19 * front)
  const along = (dx * s + dz * c) / project
  const flow = front * (1 - 0.32 * side * side)
  return side <= 1 && along >= 0.24 * flow - 0.208 * width && along <= 1.12 * flow + 0.103 * width
}

export function startFall(event) {
  return { elapsed: 0, front: event.front, offset: 0, strength: event.strength }
}

export function advanceFall(fall, dt) {
  const previous = fall.offset
  fall.elapsed += dt
  const { elapsed, strength } = fall
  const recover =
    fall.settled === undefined ? 0 : smoothstep(elapsed, fall.settled, fall.settled + 1.2)
  const drop = smoothstep(elapsed, 0, 0.62) * (1 - recover)
  fall.offset = strength * 0.72 * smoothstep(elapsed, 0.08, 1.1) * (1 - recover)
  return {
    drop,
    shift: fall.offset - previous,
    offset: fall.offset,
    brace: smoothstep(elapsed, 0, 0.32) * (1 - recover),
    recover,
    elapsed,
  }
}

export function carry(fall, event) {
  if (!event) {
    fall.settled ??= fall.elapsed + 0.5
    return 0
  }
  const distance = Math.max(0, event.front - fall.front) * 0.74
  if (event.path) {
    const from = fall.along ?? fall.front * event.project
    fall.along = from + distance * event.project
    fall.lateral = profile(event.path, fall.along, 0) - profile(event.path, from, 0)
  }
  fall.front = event.front
  return distance
}
