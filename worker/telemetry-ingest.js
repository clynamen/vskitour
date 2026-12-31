// @ts-check
import { clampText, finiteNumber } from '../src/sim/multiplayer-fx.js'
import { MAX_BODY_BYTES, MAX_EVENTS_PER_BATCH } from '../src/sim/protocol.js'
import { createTelemetryStore } from './telemetry-store.js'

/** @typedef {import('./index.js').WorkerRequest} WorkerRequest */
/** @typedef {import('./index.js').WorkerEnv} WorkerEnv */
/** @typedef {import('../src/sim/protocol.js').TelemetryPayload} TelemetryPayload */

const MAX_ACTIVE_SECONDS_DELTA = 300
const SESSION_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/
const EVENT_TYPE_RE = /^[a-z][a-z0-9_]{0,31}$/

/**
 * Read a request body as text, capped at maxBytes. Returns null when the
 * declared or actual size exceeds the cap.
 * @param {Request} request
 * @param {number} maxBytes
 * @returns {Promise<string | null>}
 */
async function readBoundedText(request, maxBytes) {
  const declared = Number(request.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > maxBytes) return null
  if (!request.body) return ''
  const reader = request.body.getReader()
  const chunks = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel()
        return null
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const merged = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.byteLength
  }
  return new TextDecoder().decode(merged)
}

/**
 * Validate and normalize one untrusted telemetry batch — the trust boundary
 * for /api/events. Returns null when the session id is missing or invalid;
 * every other field is clamped or dropped rather than rejected.
 * @param {any} raw untrusted parsed JSON body
 * @param {string | null} country coarse country from request.cf (untrusted)
 * @returns {TelemetryPayload | null} normalized payload, or null when rejected
 */
export function normalizePayload(raw, country) {
  if (!raw || typeof raw !== 'object') return null
  const sessionId =
    typeof raw.sessionId === 'string' && SESSION_ID_RE.test(raw.sessionId) ? raw.sessionId : null
  if (!sessionId) return null

  const activeSeconds = finiteNumber(raw.activeSeconds, 0, MAX_ACTIVE_SECONDS_DELTA) ?? 0
  // Only allocate up to the accepted session delta, even for malformed clients.
  let remaining = activeSeconds
  const activeByWorld = []
  for (const item of Array.isArray(raw.activeByWorld) ? raw.activeByWorld.slice(0, 100) : []) {
    if (!item || typeof item !== 'object') continue
    const seconds = finiteNumber(item.seconds, 0, MAX_ACTIVE_SECONDS_DELTA) ?? 0
    const accepted = Math.min(seconds, remaining)
    if (accepted > 0)
      activeByWorld.push({ world: clampText(item.world, 48) ?? '', seconds: accepted })
    remaining -= accepted
  }
  const device = raw.device === 'phone' ? 'phone' : 'desktop'
  const viewport = clampText(raw.viewport, 24)
  const world = clampText(raw.world, 48)
  const mode = clampText(raw.mode, 32)
  const avgFps = finiteNumber(raw.avgFps, 0, 240)
  const safeCountry = clampText(country, 8)

  const rawEvents = Array.isArray(raw.events) ? raw.events.slice(0, MAX_EVENTS_PER_BATCH) : []
  const events = []
  for (const item of rawEvents) {
    if (!item || typeof item !== 'object') continue
    if (typeof item.type !== 'string' || !EVENT_TYPE_RE.test(item.type)) continue
    /** @type {string | null} */
    let data = null
    if (item.data !== undefined && item.data !== null) {
      try {
        const serialized = JSON.stringify(item.data)
        if (serialized && serialized.length <= 1024) data = serialized
      } catch {
        // Defensive only: item.data comes from JSON.parse, which cannot
        // produce circular references or BigInt, so stringify cannot throw;
        // dropping the optional data field is the fallback if it ever does.
        data = null
      }
    }
    const ts =
      typeof item.ts === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(item.ts)
        ? item.ts.slice(0, 32)
        : null
    events.push({
      type: item.type,
      ts,
      world: clampText(item.world, 48) ?? world,
      mode: clampText(item.mode, 32) ?? mode,
      data,
    })
  }

  return {
    sessionId,
    activeSeconds,
    activeByWorld,
    device,
    viewport,
    world,
    mode,
    avgFps,
    country: safeCountry,
    events,
  }
}

// One store instance per isolate owns the prune schedule (closure state, not
// module-level mutable state).
const telemetryStore = createTelemetryStore()

/**
 * POST /api/events handler: validate → normalize → store.
 * @param {WorkerRequest} request incoming request (the runtime attaches `cf`)
 * @param {WorkerEnv} env worker bindings
 * @param {any} ctx execution context (waitUntil drives the scheduled prune)
 * @returns {Promise<Response>}
 */
export async function handleEvents(request, env, ctx) {
  // Validate: method, bounded body read, JSON parse.
  if (request.method !== 'POST') {
    return Response.json(
      { error: 'Method not allowed' },
      { status: 405, headers: { Allow: 'POST' } },
    )
  }

  const rawText = await readBoundedText(request, MAX_BODY_BYTES)
  if (rawText === null) {
    return Response.json({ error: 'Payload too large' }, { status: 413 })
  }

  let parsed
  try {
    parsed = rawText ? JSON.parse(rawText) : null
  } catch {
    return Response.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  // Normalize.
  const payload = normalizePayload(parsed, request.cf?.country ?? null)
  if (!payload) {
    return Response.json({ error: 'Invalid telemetry payload' }, { status: 400 })
  }

  // Store: batched D1 writes, then the scheduled retention prune.
  await telemetryStore.store(env, payload, new Date().toISOString())
  telemetryStore.schedulePrune(env, ctx)
  return new Response(null, { status: 204 })
}
