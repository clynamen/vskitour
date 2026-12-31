// @ts-check
// Shared sanitizers for the multiplayer wire and telemetry ingestion, used by
// both the client (src/ui/) and the Cloudflare Worker (worker/index.js).

/**
 * Round to a fixed number of decimal digits.
 * @param {number} n
 * @param {number} digits
 * @returns {number}
 */
export function round(n, digits) {
  const f = 10 ** digits
  return Math.round(n * f) / f
}

/**
 * Trim a string and cap its length; null for non-strings and empty results.
 * @param {any} value
 * @param {number} max
 * @returns {string | null}
 */
export function clampText(value, max) {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed ? trimmed.slice(0, max) : null
}

/**
 * Coerce to a finite number clamped into [min, max]; null when not finite.
 * @param {any} value
 * @param {number} min
 * @param {number} max
 * @returns {number | null}
 */
export function finiteNumber(value, min, max) {
  const n = typeof value === 'number' ? value : Number.NaN
  if (!Number.isFinite(n)) return null
  return Math.min(max, Math.max(min, n))
}

const FX_KINDS = new Set(['auto', 'slab', 'loose', 'pocket', 'wide', 'glide'])

// Multiplayer effect events (avalanches triggered by a player). Keep the
// whitelist tight: everything here is replayed into the slide simulator
// on every other client.
export function sanitizeFx(raw) {
  if (!raw || typeof raw !== 'object') return null
  if (raw.k !== 'slide') return null
  const deg = finiteNumber(raw.deg, 1, 60)
  const x = finiteNumber(raw.x, -10000, 10000)
  const z = finiteNumber(raw.z, -10000, 10000)
  const yaw = finiteNumber(raw.yaw, -7, 7)
  if (deg === null || x === null || z === null || yaw === null) return null
  const kind = FX_KINDS.has(raw.kind) ? raw.kind : 'auto'
  const scenario = clampText(raw.scenario, 24) || 'drifted'
  const seed = finiteNumber(raw.seed, 0, 4294967295)
  const wind = Array.isArray(raw.wind)
    ? [finiteNumber(raw.wind[0], -1, 1), finiteNumber(raw.wind[1], -1, 1)]
    : [null, null]
  const out = {
    k: 'slide',
    deg: round(deg, 1),
    x: round(x, 2),
    z: round(z, 2),
    yaw: round(yaw, 3),
    kind,
    scenario,
  }
  if (seed !== null) out.seed = Math.floor(seed)
  if (wind[0] !== null && wind[1] !== null) {
    out.wind = [round(wind[0], 3), round(wind[1], 3)]
  }
  return out
}
