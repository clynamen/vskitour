// @ts-check
import { trail, finishRadius } from './navigation.js'
import { limit, stepTurn } from './slope.js'

const half = Math.PI / 2
const gap = (a, b) => Math.hypot(b.x - a.x, b.z - a.z)
const bearing = (a, b) => Math.atan2(b.x - a.x, a.z - b.z) / half
// Round-based two-argument heading difference. Verified numerically equivalent
// to wrapQuarterTurns(a - b) from slope.js over a dense [-8, 8] range, but
// kept as-is: it is a distinct round-based formula (differs on signed-zero
// edges) and changing it here is out of scope for a behavior-preserving pass.
const difference = (a, b) => a - b - 4 * Math.round((a - b) / 4)
const horizon = 16
const maxRise = Math.tan(((limit - 2) * Math.PI) / 180)

// Keep the original order through hairpins. Pick the longest short chord
// that stays within a metre of the corresponding points on the GPX line.
function nextFix(path, start) {
  const a = path.at(start),
    samples = []
  let end = start
  for (let i = 1; i <= horizon && end < path.total; i++) {
    const d = Math.min(path.total, start + i),
      b = path.at(d)
    if (
      samples.some((p, j) => {
        const t = (j + 1) / (d - start)
        return Math.hypot(p.x - a.x - t * (b.x - a.x), p.z - a.z - t * (b.z - a.z)) > 1
      })
    )
      break
    samples.push(b)
    end = d
  }
  return end
}

// Usually the chord itself is walkable. Where it isn't, search a small
// neighbourhood for connected traverses, favouring long, steady bearings.
function plan(from, heading, goal, clear) {
  if (clear(from, goal)) return [goal]
  // On a sustained pitch, intersect two long diagonals on either side
  // of the route. Try continuing the current traverse before reversing.
  const d = gap(from, goal),
    u = (goal.x - from.x) / d,
    v = (goal.z - from.z) / d
  const side = Math.sign(u * Math.cos(heading * half) + v * Math.sin(heading * half)) || 1
  for (let width = 2; width <= 12; width += 2) {
    for (const offset of [side * width, -side * width]) {
      const bend = { x: (from.x + goal.x) / 2 + v * offset, z: (from.z + goal.z) / 2 - u * offset }
      if (clear(from, bend) && clear(bend, goal)) return [bend, goal]
    }
  }
  // Broken terrain and obstacles can require asymmetric turns.
  const open = [{ ...from, heading, cost: 0, score: 0 }],
    visited = new Set()
  for (let n = 0; n < 160 && open.length; n++) {
    let best = 0
    for (let i = 1; i < open.length; i++) if (open[i].score < open[best].score) best = i
    const a = open[best]
    open[best] = open[open.length - 1]
    open.pop()
    const key = Math.round(a.x) * 10000 + Math.round(a.z)
    if (visited.has(key)) continue
    visited.add(key)
    // A temporary waypoint on the way back to the GPX can fall inside
    // a boulder. Replan nearby instead of trying to stand on that point.
    const nearby = goal.intermediate && gap(a, goal) < d / 2
    if (nearby || clear(a, goal)) {
      const legs = nearby ? [] : [goal]
      for (let node = a; node.parent; node = node.parent) legs.push(node)
      return legs.reverse()
    }
    const direct = bearing(a, goal)
    for (let i = -8; i < 8; i++) {
      const h = direct + i / 4
      const b = { x: a.x + 3 * Math.sin(h * half), z: a.z - 3 * Math.cos(h * half) }
      if (!clear(a, b)) continue
      const cost = a.cost + 3 + Math.abs(difference(a.heading, h)) * 2
      open.push({ ...b, parent: a, heading: h, cost, score: cost + 1.4 * gap(b, goal) })
    }
  }
  return []
}

export function autoFollow(tour, x, z, rockHit) {
  const path = trail(tour),
    finish = path.at(path.total)
  let progress = path.nearest(x, z),
    legs = [],
    detour = false
  let checked = false,
    justKicked = false

  function clear(a, b) {
    if (b.x < -tour.ox || b.x > tour.size - tour.ox || b.z < -tour.oz || b.z > tour.size - tour.oz)
      return false
    const u = b.x - a.x,
      v = b.z - a.z,
      d = gap(a, b)
    // Project the terrain gradient onto the skis, just as skiPitch does.
    // Sample between the endpoints too, leaving some room for a kick step.
    const count = Math.max(1, Math.ceil(d / 0.4))
    for (let i = 0; i <= count; i++) {
      const { dx, dz } = tour.slope(a.x + (u * i) / count, a.z + (v * i) / count)
      if (Math.abs(dx * u + dz * v) > maxRise * d) return false
    }
    return !tour.hit(a.x, a.z, b.x, b.z) && !rockHit(a.x, a.z, b.x, b.z)
  }

  function command(x, z, face, pivot, degrees, uphill, dt) {
    const here = { x, z }
    if (gap(here, finish) <= finishRadius) return { action: 'finish' }
    if (legs.length && gap(here, legs[0]) < 0.16) {
      legs.shift()
      checked = justKicked = false
    }
    if (!legs.length) {
      const onTrack = path.at(progress)
      const off = gap(here, onTrack)
      // Rejoin from the current position in short legs even after a long
      // manual excursion. Do not advance to a different branch mid-detour.
      const reach = Math.min(horizon, 12 / Math.tan((degrees * Math.PI) / 180))
      if (off < 1) progress = Math.min(nextFix(path, progress), progress + reach)
      const target = path.at(progress)
      const goal =
        off > reach
          ? {
              x: x + ((target.x - x) * reach) / off,
              z: z + ((target.z - z) * reach) / off,
              intermediate: true,
            }
          : target
      legs = plan(here, face, goal, clear)
      detour = legs.length > 1 || off >= 1
      checked = true
    }
    // A kick transfers weight a little uphill. Validate the new line from
    // the planted skis, including when a turn ends close to an obstacle.
    if (!checked && legs.length && !clear(here, legs[0]))
      legs = plan(here, face, legs.at(-1), clear)
    checked = true
    if (!legs.length) return { action: 'blocked' }
    const target = bearing(here, legs[0]),
      delta = difference(face, target)
    const across = (h) => Math.sin((h - uphill) * half)
    const reverse = across(face) * across(target) < -1e-8
    if (!pivot && !justKicked && reverse && (degrees >= limit || Math.abs(delta) > 1)) {
      checked = false
      justKicked = true
      return { action: 'kick' }
    }
    const input = { forward: true, steer: Math.sign(delta), bearing: target }
    const cmd = stepTurn(pivot, input, degrees, face, dt, uphill)
    if (cmd.action === 'slip') return { action: 'blocked' }
    return { ...cmd, detour }
  }
  return { command }
}
