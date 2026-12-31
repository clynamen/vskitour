// @ts-check
// Shared wire-protocol constants for the multiplayer room (TourRoom Durable
// Object in worker/index.js) and its clients (src/ui/multiplayer.js), plus the
// telemetry batch limits shared with /api/events (src/ui/telemetry.js).
// Leaf module: imports nothing. Values are protocol — change them only as a
// coordinated client+server decision.

// Message `type` strings on the multiplayer wire.
export const MSG_WELCOME = 'welcome'
export const MSG_JOIN = 'join'
export const MSG_LEAVE = 'leave'
export const MSG_RENAME = 'rename'
export const MSG_STATE = 'state'
export const MSG_FX = 'fx'
export const MSG_FULL = 'full'
export const MSG_PING = 'ping'
export const MSG_PONG = 'pong'

// WebSocket close code sent when a room is at capacity.
export const CLOSE_CODE_ROOM_FULL = 4000

// Room capacity and frame/batch limits enforced by the worker.
export const MAX_ROOM_PLAYERS = 10
export const MAX_EVENTS_PER_BATCH = 50
export const MAX_WS_BYTES = 1024
export const MAX_BODY_BYTES = 64 * 1024

// Client-side protocol timing and batch sizes.
export const POSE_SEND_INTERVAL_MS = 125 // 8 Hz pose throttle while moving
export const PING_INTERVAL_MS = 15000 // keepalive; hibernation auto-responds pong
export const TELEMETRY_FLUSH_SECONDS = 30
export const TELEMETRY_FLUSH_QUEUE = 15

// Multiplayer room key for a tour: real maps join by id, generated tours by
// seed. Returns null when there is no tour or during the tutorial, which never
// joins a room. Pure and DOM-free so the client (world-controller.js) and any
// headless test derive the same key without pulling in UI modules.
export function mpMapKey(tour) {
  if (!tour || tour.tutorial) return null
  return tour.real ? 'real:' + tour.id : 'tour:' + tour.seed
}

// --- Wire shapes (JSDoc typedefs only; no runtime exports) ---
// These describe the trust-boundary shapes exchanged between clients and the
// TourRoom worker. They are referenced through JSDoc import() type queries,
// which the module-graph checker skips as comments — so they add no runtime
// import edges and keep this module a leaf.

/**
 * Sanitized pose on the wire: the output of the worker's sanitizePose() and
 * the `s` field of `state` messages. Every field is validated and clamped by
 * the room before storage or broadcast; receivers must still treat incoming
 * poses as untrusted input.
 * @typedef {object} WirePose
 * @property {number} x world x (m, ±10000, rounded to 0.01)
 * @property {number} z world z (m, ±10000, rounded to 0.01)
 * @property {number} h heading: quarter turns wrapped into [-2, 2) for a/k/f
 *   modes, yaw radians wrapped into [-π, π] for d (the worker canonicalizes
 *   per mode via wrapQuarterTurns/wrapAngle; receivers wrap again)
 * @property {'a' | 'd' | 'k' | 'f'} m mode: ascent, downhill, kick turn, fall
 * @property {number} p signed pace [-1, 1] (negative = reverse stepping)
 * @property {number} ph stride phase wrapped into [0, 2π)
 * @property {number} [look] outfit index into looks[]
 * @property {{h: number, f: number}} [j] jump height (m) and flex [0, 1]
 * @property {number} [sp] downhill speed (m/s, mode d)
 * @property {number} [an] downhill steering angle (radians, mode d)
 * @property {number} [ed] ski edge [-1.6, 1.6] (mode d)
 * @property {number} [pu] skating push [0, 1] (mode d)
 * @property {number} [ps] pushing ski side: -1, 0 or 1 (mode d)
 * @property {number} [li] lifted ski [0, 1] (mode d)
 * @property {number} [tk] tuck: 0 or 1 (mode d)
 * @property {{rel: number, gr: number, y: number, el: number}} [kt] kick-turn progress (mode k)
 */

/**
 * One parsed client message on the multiplayer socket. Every field is
 * UNTRUSTED: the room validates each one before use (sanitizePose,
 * sanitizePlayerName, sanitizeFx), so the members are deliberately typed
 * `any` — the typedef documents the expected shape, not a guarantee.
 * @typedef {object} ClientMessage
 * @property {any} type message type string (MSG_STATE / MSG_RENAME / MSG_FX)
 * @property {any} [s] raw pose object (state messages)
 * @property {any} [name] requested player name (rename messages)
 * @property {any} [fx] raw avalanche fx object (fx messages)
 */

/**
 * One normalized telemetry event (an element of TelemetryPayload.events).
 * @typedef {object} TelemetryEvent
 * @property {string} type validated event type
 * @property {string | null} ts ISO timestamp or null
 * @property {string | null} world world tag
 * @property {string | null} mode movement mode
 * @property {string | null} data serialized JSON (≤ 1024 chars) or null
 */

/**
 * Normalized telemetry batch: the output of the worker's normalizePayload()
 * and the input to the D1 store. Clients POST a raw superset of this shape;
 * every field is validated and clamped during normalization.
 * @typedef {object} TelemetryPayload
 * @property {string} sessionId validated session id
 * @property {number} activeSeconds accepted active seconds [0, 300]
 * @property {{world: string, seconds: number}[]} activeByWorld per-world deltas
 * @property {'phone' | 'desktop'} device
 * @property {string | null} viewport
 * @property {string | null} world
 * @property {string | null} mode
 * @property {number | null} avgFps
 * @property {string | null} country coarse country code
 * @property {TelemetryEvent[]} events validated events (≤ MAX_EVENTS_PER_BATCH)
 */
