// @ts-check
// Draw Path computer search: lattice pathfinding and the reference trip.
// Headless and DOM-free; cancellation is a structural handle, not a DOM type.
import {
  analyzeLeg,
  ascentPitchLimit,
  ascentSlopeLimit,
  descentSlopeLimit,
  exposure,
  scoreTrip,
  segmentTravel,
  surfaceLine,
} from './path-score.js'

/** @typedef {import('./session.js').TerrainSlope} TerrainSlope */
/** @typedef {import('./path-score.js').LinePoint} LinePoint */
/** @typedef {import('./path-score.js').PathForecast} PathForecast */
/** @typedef {import('./path-score.js').PathPoint} PathPoint */
/** @typedef {import('./path-score.js').PathTerrain} PathTerrain */
/** @typedef {import('./path-score.js').ScoreResult} ScoreResult */

/**
 * Terrain contract for the reference search: the scoring members plus the
 * route endpoints, which must land on the 25 m lattice, and an unguarded
 * slope query (exposure reads it directly).
 * @typedef {PathTerrain & {base: PathPoint, summit: PathPoint, slope: (x: number, z: number) => TerrainSlope}} SearchTerrain
 */

/**
 * Minimal cancellation handle, structurally matched by AbortSignal so the
 * simulation stays free of DOM types.
 * @typedef {object} CancelSignal
 * @property {boolean} aborted
 * @property {() => void} throwIfAborted
 */

/**
 * One directed lattice edge with precomputed surface travel metrics.
 * @typedef {object} PathEdge
 * @property {number} u tail node index
 * @property {number} v head node index
 * @property {number} step lattice step length (m)
 * @property {number} time travel time across the edge (s)
 * @property {boolean} steep steepness-limit violation
 * @property {number} excess length-weighted steepness excess
 */

/**
 * Reference search options.
 * @typedef {object} ReferenceOptions
 * @property {number} [maxAscentTime] explicit ascent time cap (s); defaults to minAscentTime × ascentTimeFactor
 */

/**
 * A scored round trip with its route legs.
 * @typedef {ScoreResult & {legs: PathPoint[][]}} ScoredTrip
 */

/**
 * The computer reference trip: a scored round trip plus search metadata.
 * @typedef {ScoredTrip & {minAscentTime: number, ascentTimeLimit: number}} ReferenceResult
 */

/** @type {number} */
export const ascentTimeFactor = 1.5
/** @type {number} */
const descentTimeFactor = 1.8

// Fixed 25 m lattice. Linear minimum selection keeps equal costs in row order.
/**
 * Dijkstra on a size × size row-major lattice with 8-neighbour steps.
 * @param {number} size lattice nodes per side
 * @param {number} start start node index
 * @param {number} end goal node index
 * @param {(u: number, v: number) => number} cost edge cost between adjacent nodes
 * @returns {number[]} node indices from start to end; empty when unreachable
 */
export function shortestPath(size, start, end, cost) {
  const dist = new Float64Array(size * size).fill(Infinity)
  const parent = new Int32Array(dist.length).fill(-1)
  const done = new Uint8Array(dist.length)
  dist[start] = 0
  for (;;) {
    let u = -1,
      best = Infinity
    for (let i = 0; i < dist.length; i++)
      if (!done[i] && dist[i] < best) {
        u = i
        best = dist[i]
      }
    if (u < 0) return []
    if (u === end) break
    done[u] = 1
    for (let j = -1; j <= 1; j++)
      for (let i = -1; i <= 1; i++) {
        const x = (u % size) + i,
          z = Math.floor(u / size) + j,
          v = z * size + x
        if (x < 0 || x >= size || z < 0 || z >= size || done[v]) continue
        const next = best + Math.hypot(i, j) * cost(u, v)
        if (next < dist[v]) {
          dist[v] = next
          parent[v] = u
        }
      }
  }
  /** @type {number[]} */
  const path = []
  for (let i = end; i >= 0; i = parent[i]) path.push(i)
  return path.reverse()
}

// Binary-heap Dijkstra on directed adjacency lists for fast Lagrangian iterations.
/**
 * @param {number} count node count
 * @param {number} start start node index
 * @param {number} end goal node index
 * @param {PathEdge[][]} adj directed adjacency lists
 * @param {(e: PathEdge) => number} edgeCost edge cost; non-finite values skip the edge
 * @returns {number[]} node indices from start to end; empty when unreachable
 */
function directedShortestPath(count, start, end, adj, edgeCost) {
  const dist = new Float64Array(count).fill(Infinity)
  const parent = new Int32Array(count).fill(-1)
  const done = new Uint8Array(count)
  dist[start] = 0
  /** @type {number[]} */
  const heapDist = [0]
  /** @type {number[]} */
  const heapNode = [start]
  while (heapDist.length) {
    const best = heapDist[0],
      u = heapNode[0]
    // The while condition guarantees at least one heap entry, so both pops
    // return the last element (heapNode mirrors heapDist push-for-push).
    const lastD = /** @type {number} */ (heapDist.pop()),
      lastN = /** @type {number} */ (heapNode.pop())
    if (heapDist.length) {
      heapDist[0] = lastD
      heapNode[0] = lastN
      let i = 0
      for (;;) {
        const l = 2 * i + 1,
          r = l + 1
        let m = i
        if (l < heapDist.length && heapDist[l] < heapDist[m]) m = l
        if (r < heapDist.length && heapDist[r] < heapDist[m]) m = r
        if (m === i) break
        ;[heapDist[i], heapDist[m]] = [heapDist[m], heapDist[i]]
        ;[heapNode[i], heapNode[m]] = [heapNode[m], heapNode[i]]
        i = m
      }
    }
    if (done[u]) continue
    if (u === end) break
    done[u] = 1
    const list = adj[u]
    for (let k = 0; k < list.length; k++) {
      const e = list[k]
      if (done[e.v]) continue
      const c = edgeCost(e)
      if (!Number.isFinite(c)) continue
      const next = best + c
      if (next < dist[e.v]) {
        dist[e.v] = next
        parent[e.v] = u
        heapDist.push(next)
        heapNode.push(e.v)
        let i = heapDist.length - 1
        while (i > 0) {
          const p = (i - 1) >> 1
          if (heapDist[p] <= heapDist[i]) break
          ;[heapDist[i], heapDist[p]] = [heapDist[p], heapDist[i]]
          ;[heapNode[i], heapNode[p]] = [heapNode[p], heapNode[i]]
          i = p
        }
      }
    }
  }
  if (!Number.isFinite(dist[end])) return []
  /** @type {number[]} */
  const path = []
  for (let i = end; i >= 0; i = parent[i]) path.push(i)
  return path.reverse()
}

/**
 * Travel time and steepness excess along one lattice edge's surface line,
 * in one direction.
 * @param {PathTerrain} tour
 * @param {LinePoint[]} line surface line along the edge
 * @param {boolean} reverse traverse the line backwards
 * @param {number} leg 0 ascent, 1 descent
 * @returns {{time: number, steep: boolean, excess: number}}
 */
function measureEdge(tour, line, reverse, leg) {
  const slopeLimit = leg === 0 ? ascentSlopeLimit : descentSlopeLimit
  let time = 0,
    steep = false,
    excess = 0
  const n = line.length
  for (let i = 1; i < n; i++) {
    const a = reverse ? line[n - i] : line[i - 1]
    const b = reverse ? line[n - 1 - i] : line[i]
    const len = Math.abs(b.distance - a.distance)
    const m = segmentTravel(tour, a, b, leg)
    time += m.time
    if (m.steep) {
      steep = true
      const pOver = Math.max(0, m.pitch - ascentPitchLimit)
      const sOver = Math.max(0, m.angle - slopeLimit)
      excess += len * (pOver * pOver + sOver * sOver)
    }
  }
  return { time, steep, excess }
}

/**
 * Refine a route by moving interior vertices halfway toward their neighbours,
 * keeping the result only where every edge stays feasible and within the cap.
 * @param {PathTerrain} tour
 * @param {PathPoint[]} route
 * @param {number} leg 0 ascent, 1 descent
 * @param {number} timeLimit seconds
 * @returns {PathPoint[] | null} the smoothed route, or null when none is feasible
 */
function smoothFeasible(tour, route, leg, timeLimit) {
  if (route.length <= 2) return null
  const out = route.slice()
  let changed = false
  for (let i = 1; i < out.length - 1; i++) {
    const a = out[i - 1],
      p = out[i],
      b = out[i + 1]
    const mid = { x: (a.x + 2 * p.x + b.x) / 4, z: (a.z + 2 * p.z + b.z) / 4 }
    if (analyzeLeg(tour, [a, mid, b], leg).steepDistance === 0) {
      out[i] = mid
      changed = true
    }
  }
  if (!changed) return null
  const check = analyzeLeg(tour, out, leg)
  if (check.steepDistance > 0 || check.time > timeLimit) return null
  return out
}

/** @type {() => Promise<void>} */
const yieldFrame = () => new Promise((resolve) => setTimeout(resolve, 0))

/**
 * Computer reference search. Builds ascent and descent candidate routes on
 * the 41 × 41 lattice (25 m spacing) and scores every pair with the player's
 * scorer. Yields between batches; `signal` cancels obsolete searches.
 * @param {SearchTerrain} tour terrain with route endpoints on the lattice
 * @param {PathForecast[]} forecasts one forecast per leg (ascent, descent)
 * @param {CancelSignal} [signal] cancellation handle (an AbortSignal works)
 * @param {ReferenceOptions} [options]
 * @returns {Promise<ReferenceResult>}
 */
export async function referenceTrip(tour, forecasts, signal, options = {}) {
  const size = 41,
    count = size * size
  const grid = Array.from({ length: count }, (_, i) => ({
    x: (i % size) * 25 - 500,
    z: Math.floor(i / size) * 25 - 500,
  }))
  const base = grid.findIndex((p) => p.x === tour.base.x && p.z === tour.base.z)
  const summit = grid.findIndex((p) => p.x === tour.summit.x && p.z === tour.summit.z)

  // Precompute surface travel time and steepness limits once per undirected
  // lattice edge for both ascent (base → summit) and descent (summit → base).
  /** @type {PathEdge[][]} */
  const adjUp = Array.from({ length: count }, () => [])
  /** @type {PathEdge[][]} */
  const adjDown = Array.from({ length: count }, () => [])
  /** @type {PathEdge[][]} */
  const allUp = Array.from({ length: count }, () => [])
  /** @type {PathEdge[][]} */
  const allDown = Array.from({ length: count }, () => [])
  const halfDirs = [
    [1, 0],
    [0, 1],
    [1, 1],
    [-1, 1],
  ]
  for (let uz = 0; uz < size; uz++) {
    if (uz % 5 === 0) {
      await yieldFrame()
      signal?.throwIfAborted()
    }
    for (let ux = 0; ux < size; ux++) {
      const u = uz * size + ux
      for (const [di, dj] of halfDirs) {
        const vx = ux + di,
          vz = uz + dj
        if (vx < 0 || vx >= size || vz < 0 || vz >= size) continue
        const v = vz * size + vx
        const step = Math.hypot(di, dj)
        const line = surfaceLine(tour, [grid[u], grid[v]])
        const upF = measureEdge(tour, line, false, 0)
        const upR = measureEdge(tour, line, true, 0)
        const dnF = measureEdge(tour, line, false, 1)
        const dnR = measureEdge(tour, line, true, 1)
        const eUpF = { u, v, step, ...upF }
        const eUpR = { u: v, v: u, step, ...upR }
        const eDnF = { u, v, step, ...dnF }
        const eDnR = { u: v, v: u, step, ...dnR }
        allUp[u].push(eUpF)
        allUp[v].push(eUpR)
        allDown[u].push(eDnF)
        allDown[v].push(eDnR)
        if (!upF.steep) adjUp[u].push(eUpF)
        if (!upR.steep) adjUp[v].push(eUpR)
        if (!dnF.steep) adjDown[u].push(eDnF)
        if (!dnR.steep) adjDown[v].push(eDnR)
      }
    }
  }

  /**
   * @param {number} leg 0 ascent, 1 descent
   * @param {PathForecast} forecast
   * @param {number} start start node index
   * @param {number} end goal node index
   * @param {PathEdge[][]} strictAdj strictly feasible edges
   * @param {PathEdge[][]} fallbackAdj all edges, steepness-penalized
   * @returns {Promise<{lines: PathPoint[][], minTime: number, timeLimit: number}>}
   */
  async function buildCandidates(leg, forecast, start, end, strictAdj, fallbackAdj) {
    /** @type {number[]} */
    const risks = []
    for (const { x, z } of grid) {
      if (risks.length % 200 === 0) {
        await yieldFrame()
        signal?.throwIfAborted()
      }
      risks.push(exposure(tour, forecast, x, z).totalProbability)
    }

    // Prefer strictly feasible edges; fall back to steepness-penalized edges
    // only on custom terrains where no strictly feasible 25 m route exists.
    let adj = strictAdj
    let strict = true
    let fast = directedShortestPath(count, start, end, adj, (e) => e.time)
    if (!fast.length) {
      adj = fallbackAdj
      strict = false
      fast = directedShortestPath(count, start, end, adj, (e) => e.time + 1000 * e.excess)
    }

    /** @type {(idxs: number[]) => number} */
    const edgeTime = (idxs) => {
      let total = 0
      for (let i = 1; i < idxs.length; i++) {
        const edge = adj[idxs[i - 1]].find((e) => e.v === idxs[i])
        if (edge) total += edge.time
      }
      return total
    }

    const minTime = edgeTime(fast)
    const timeLimit =
      leg === 0
        ? Math.max(minTime, options.maxAscentTime ?? minTime * ascentTimeFactor)
        : minTime * descentTimeFactor

    /** @type {Set<string>} */
    const seen = new Set()
    /** @type {PathPoint[][]} */
    const lines = []
    /** @type {(pts: PathPoint[]) => void} */
    const addRoute = (pts) => {
      const key = pts.map((p) => `${p.x},${p.z}`).join(';')
      if (seen.has(key)) return
      seen.add(key)
      lines.push(pts)
    }

    const direct = [grid[start], grid[end]]
    const directInfo = analyzeLeg(tour, direct, leg)
    if ((!strict || directInfo.steepDistance === 0) && directInfo.time <= timeLimit)
      addRoute(direct)
    addRoute(fast.map((i) => grid[i]))

    for (const weight of [0, 30, 200]) {
      await yieldFrame()
      signal?.throwIfAborted()
      /** @type {(e: PathEdge) => number} */
      const penalty = strict ? () => 0 : (e) => 1000 * e.excess
      /** @type {(e: PathEdge) => number} */
      const riskCost = (e) => {
        const p = (risks[e.u] + risks[e.v]) / 2
        return e.step * (p + weight * p * p) + penalty(e)
      }
      const pure = directedShortestPath(count, start, end, adj, (e) => riskCost(e) + 1e-8 * e.time)
      if (pure.length && edgeTime(pure) <= timeLimit) {
        addRoute(pure.map((i) => grid[i]))
        continue
      }
      // Lagrangian relaxation: bracket the time multiplier geometrically and
      // bisect to find the lowest-risk route staying within timeLimit.
      let lo = 0,
        hi = 1e-7,
        bestPath = fast
      for (; hi < 1e4; hi *= 4) {
        const candidate = directedShortestPath(
          count,
          start,
          end,
          adj,
          (e) => riskCost(e) + hi * e.time,
        )
        if (candidate.length && edgeTime(candidate) <= timeLimit) {
          bestPath = candidate
          break
        }
        lo = hi
      }
      for (let it = 0; it < 10; it++) {
        const mid = (lo + hi) / 2
        const candidate = directedShortestPath(
          count,
          start,
          end,
          adj,
          (e) => riskCost(e) + mid * e.time,
        )
        if (candidate.length && edgeTime(candidate) <= timeLimit) {
          bestPath = candidate
          hi = mid
        } else {
          lo = mid
        }
      }
      addRoute(bestPath.map((i) => grid[i]))
    }

    // Refine the most promising detour halfway toward its neighbours only where
    // every smoothed edge remains feasible and within the time cap.
    let lowest = Infinity
    /** @type {PathPoint[] | undefined} */
    let preferred
    for (const route of lines) {
      await yieldFrame()
      signal?.throwIfAborted()
      const result = scoreTrip(tour, [route], [forecast])
      if (result.score < lowest) {
        lowest = result.score
        preferred = route
      }
    }
    const smoothed = preferred && strict ? smoothFeasible(tour, preferred, leg, timeLimit) : null
    if (smoothed) addRoute(smoothed)
    return { lines, minTime, timeLimit }
  }

  const up = await buildCandidates(0, forecasts[0], base, summit, adjUp, allUp)
  const down = await buildCandidates(1, forecasts[1], summit, base, adjDown, allDown)

  /** @type {ScoredTrip | undefined} */
  let best
  for (const upRoute of up.lines)
    for (const downRoute of down.lines) {
      await yieldFrame()
      signal?.throwIfAborted()
      const legs = [upRoute, downRoute]
      const result = scoreTrip(tour, legs, forecasts)
      if (!best || result.score < best.score) best = { ...result, legs }
    }
  // buildCandidates always adds at least one route per leg (the addRoute(fast…)
  // call is unconditional), so the pair loop above runs at least once.
  const winner = /** @type {ScoredTrip} */ (best)
  return { ...winner, minAscentTime: up.minTime, ascentTimeLimit: up.timeLimit }
}
