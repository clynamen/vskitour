// @ts-check
import { MathUtils } from 'three'
import { mapLength } from './mountain.js'
import { halfStance, skiTravel } from './slope.js'

export const finishRadius = 5

// Distances along the polyline, independent of how often the GPS recorded fixes.
export function trail(tour) {
  const north = -(tour.endZ ?? -mapLength)
  const route = tour.real
    ? tour.route
    : Array.from({ length: north + 1 }, (_, i) => [tour.ridge(i), -i])
  const legs = []
  let total = 0
  for (let i = 1; i < route.length; i++) {
    const [x, z] = route[i - 1],
      [u, v] = route[i]
    const d = Math.hypot(u - x, v - z)
    if (d < 1e-6) continue
    legs.push({ x, z, dx: (u - x) / d, dz: (v - z) / d, start: total })
    total += d
  }
  function at(distance) {
    let lo = 0,
      hi = legs.length
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1
      if (legs[mid].start <= distance) lo = mid
      else hi = mid
    }
    const { x, z, dx, dz, start } = legs[lo]
    const d = MathUtils.clamp(distance, 0, total) - start
    return { x: x + dx * d, z: z + dz * d }
  }
  // Only project onto the whole track when joining it. Once on a traverse,
  // an adjacent return leg can be closer than the one we're following.
  function nearest(x, z) {
    let best = Infinity,
      distance = 0
    for (let i = 0; i < legs.length; i++) {
      const leg = legs[i],
        end = legs[i + 1]?.start ?? total
      const u = x - leg.x,
        v = z - leg.z
      const along = MathUtils.clamp(u * leg.dx + v * leg.dz, 0, end - leg.start)
      const gap = (u - along * leg.dx) ** 2 + (v - along * leg.dz) ** 2
      if (gap < best) {
        best = gap
        distance = leg.start + along
      }
    }
    return distance
  }
  return { at, nearest, total }
}

export function touringParty(tour, random = Math.random, tracks) {
  const path = trail(tour),
    count = tour.real ? 8 : 4
  const walkers = Array.from({ length: count }, (_, i) => ({
    rest: 0,
    distance:
      i === 0
        ? 9 + 6 * random()
        : i === 1
          ? 23 + 10 * random()
          : 38 + ((path.total - 46) * (i - 2 + 0.15 + 0.7 * random())) / (count - 2),
    pace: 0.52 + 0.32 * random(),
    phase: random() * Math.PI * 2,
    lane: (i % 2 ? 1 : -1) * (0.5 + 0.32 * random()),
    skis: null,
    printed: 0,
    moving: true,
  }))
  function position(w, d = w.distance) {
    const a = path.at(d - 1.6),
      b = path.at(d + 1.6)
    const angle = Math.atan2(b.x - a.x, a.z - b.z)
    const c = Math.cos(angle),
      s = Math.sin(angle)
    const p = path.at(d)
    const lane = w.lane + Math.sign(w.lane) * 1.1 * MathUtils.smoothstep(w.rest, 0, 3)
    const x = p.x + c * lane,
      z = p.z + s * lane
    const { dx, dz } = tour.slope(x, z)
    const rise = dx * s - dz * c,
      bank = -dx * c - dz * s
    const reach = 0.31 / (1 + 0.95 * Math.abs(rise) + 0.3 * Math.abs(bank))
    return {
      x,
      z,
      heading: (angle * 2) / Math.PI,
      rise,
      bank,
      reach,
      grade: Math.hypot(dx, dz),
      pace: MathUtils.smoothstep(path.total - d, 0, 1.2),
    }
  }
  function print(w, d, phase, state) {
    const angle = (state.heading * Math.PI) / 2,
      s = Math.sin(angle),
      c = Math.cos(angle)
    const projection = 1 / Math.hypot(1, state.rise)
    for (let i = 0; i < 2; i++) {
      const across = i ? halfStance : -halfStance
      const along = -state.reach * state.pace * skiTravel(phase + (i ? 0 : Math.PI))
      w.skis.imprint(
        i,
        state.x + c * across + s * along,
        state.z + s * across - c * along,
        s * projection,
        -c * projection,
        0.05,
      )
    }
    w.printed = d
  }
  if (tracks)
    walkers.forEach((w, i) => {
      w.skis = tracks.pair(i + 1)
      // The first two walkers started here. Limit the approach for distant
      // walkers so loading a long tour doesn't require tracing kilometres.
      const approach = i < 2 ? w.distance : Math.min(w.distance, 9)
      const steps = Math.ceil(approach / 0.15)
      for (let j = steps; j >= 0; j--) {
        const d = Math.max(0, w.distance - j * 0.15),
          state = position(w, d)
        print(w, d, w.phase - ((w.distance - d) * Math.PI) / (2 * state.reach), state)
      }
    })
  function advance(dt) {
    if (!dt) return
    for (let i = walkers.length - 1; i >= 0; i--) {
      const w = walkers[i]
      if (w.distance >= path.total) {
        w.rest += dt
        w.moving = false
        continue
      }
      const { rise, reach } = position(w)
      const speed = w.pace / (1 + 1.5 * Math.max(0, rise))
      const ahead = walkers[i + 1]
      const maxDistance = !ahead || ahead.rest >= 3 ? path.total : ahead.distance - 3
      const step = Math.max(0, Math.min(maxDistance - w.distance, dt * speed))
      w.distance = Math.min(path.total, w.distance + step)
      w.phase += (step * Math.PI) / (2 * reach)
      w.moving = step > 0
      // Avoid repainting a 1.34 m ski for every millimetre of travel.
      if (w.skis && step > 0 && (w.distance - w.printed >= 0.09 || w.distance === path.total))
        print(w, w.distance, w.phase, position(w))
    }
  }
  return { walkers, advance, position }
}
