// @ts-check
// Anonymous, cookieless gameplay telemetry batched to /api/events.
// Fails silently when served from a static local dev server without /api/events.
import { createAppVisibility } from './app-visibility.js'
import {
  MAX_EVENTS_PER_BATCH,
  TELEMETRY_FLUSH_QUEUE,
  TELEMETRY_FLUSH_SECONDS,
} from '../sim/protocol.js'

/** @typedef {import('./app-visibility.js').AppVisibility} AppVisibility */

function makeSessionId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID()
  const bytes = new Uint8Array(16)
  if (globalThis.crypto?.getRandomValues) crypto.getRandomValues(bytes)
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

const OPTOUT_KEY = 'vskitour.telemetryOptOut'
const LEGACY_OPTOUT_KEY = 'vtour.telemetryOptOut'

function isTelemetryOptedOut() {
  try {
    return (
      typeof localStorage !== 'undefined' &&
      (localStorage.getItem(OPTOUT_KEY) === '1' || localStorage.getItem(LEGACY_OPTOUT_KEY) === '1')
    )
  } catch {
    // Storage may be unavailable (private browsing); telemetry stays on and
    // the user can still opt out for the session.
    return false
  }
}

/**
 * @param {object} [options]
 * @param {() => string} [options.device]
 * @param {string} [options.endpoint]
 * @param {number} [options.flushSeconds]
 * @param {boolean} [options.startPaused]
 * @param {AppVisibility} [options.appVisibility] shared visibility coordinator
 *   (created once in composition.js). When omitted and a document exists, a private
 *   coordinator is created. Headless (no document): visibility tracking is
 *   skipped entirely.
 */
export function createTelemetry({
  device,
  endpoint = '/api/events',
  flushSeconds = TELEMETRY_FLUSH_SECONDS,
  startPaused = false,
  appVisibility,
} = {}) {
  const visibility =
    appVisibility ?? (typeof document !== 'undefined' ? createAppVisibility() : null)
  const sessionId = makeSessionId()
  const queue = []
  let optedOut = isTelemetryOptedOut()
  let paused = !!startPaused
  let enabled = typeof fetch === 'function' && !optedOut && !paused
  let pendingSeconds = 0
  const worldSeconds = new Map()
  let sinceFlush = 0
  let world = null
  let mode = 'ascent'
  let fpsSum = 0
  let fpsSamples = 0

  function syncEnabled() {
    enabled = typeof fetch === 'function' && !optedOut && !paused
  }

  function start() {
    paused = false
    syncEnabled()
  }

  function setOptOut(next) {
    optedOut = !!next
    try {
      if (typeof localStorage !== 'undefined') {
        if (optedOut) {
          localStorage.setItem(OPTOUT_KEY, '1')
          localStorage.removeItem(LEGACY_OPTOUT_KEY)
        } else {
          localStorage.removeItem(OPTOUT_KEY)
          localStorage.removeItem(LEGACY_OPTOUT_KEY)
        }
      }
    } catch {
      // Persistence is best-effort; the in-memory opt-out still applies.
    }
    if (optedOut) {
      enabled = false
      queue.length = 0
      pendingSeconds = 0
      worldSeconds.clear()
    } else {
      syncEnabled()
    }
  }

  function viewport() {
    if (typeof innerWidth !== 'number' || typeof innerHeight !== 'number') return null
    return `${innerWidth}x${innerHeight}`
  }

  function avgFps() {
    return fpsSamples ? Math.round((fpsSum / fpsSamples) * 10) / 10 : null
  }

  function setContext(next) {
    if (next.world !== undefined) world = next.world
    if (next.mode !== undefined) mode = next.mode
  }

  function setFps(fps) {
    if (!Number.isFinite(fps) || fps <= 0) return
    fpsSum += fps
    fpsSamples++
  }

  function track(type, data) {
    if (!enabled) return
    queue.push({
      type,
      ts: new Date().toISOString(),
      world,
      mode,
      data: data ?? null,
    })
    if (queue.length >= TELEMETRY_FLUSH_QUEUE) flush()
  }

  function flush(beacon = false) {
    if (!enabled) return
    const activeSeconds = Math.round(pendingSeconds * 100) / 100
    if (activeSeconds <= 0 && queue.length === 0) return

    const events = queue.splice(0, MAX_EVENTS_PER_BATCH)
    pendingSeconds = 0
    const activeByWorld = Array.from(worldSeconds, ([world, seconds]) => ({ world, seconds }))
    worldSeconds.clear()
    sinceFlush = 0

    const body = JSON.stringify({
      sessionId,
      activeSeconds,
      activeByWorld,
      device: device ? device() : 'desktop',
      viewport: viewport(),
      world,
      mode,
      avgFps: avgFps(),
      events,
    })

    if (beacon && typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      navigator.sendBeacon(endpoint, new Blob([body], { type: 'application/json' }))
      return
    }

    fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
    })
      .then((res) => {
        if (res.status === 404 || res.status === 405 || res.status === 501) enabled = false
      })
      .catch(() => {
        // Telemetry is best-effort: a static dev server has no /api/events and
        // offline play must never surface a network error to the game.
      })
  }

  function tick(seconds, active) {
    if (!enabled) return
    const visible = !visibility || !visibility.isHidden()
    if (active && visible && Number.isFinite(seconds) && seconds > 0) {
      pendingSeconds += seconds
      worldSeconds.set(world, (worldSeconds.get(world) ?? 0) + seconds)
    }
    // Same finite guard as the active-second accumulation above: a single NaN
    // would poison sinceFlush forever (NaN >= flushSeconds is always false),
    // silently disabling the periodic flush.
    if (Number.isFinite(seconds)) sinceFlush += seconds
    if (sinceFlush >= flushSeconds) flush()
  }

  // Captured so dispose() can unsubscribe; the subscriptions stay active for
  // the app lifetime in production (flush on hide / pagehide).
  const offVisibilityChange = visibility?.onChange((hidden) => {
    if (hidden) flush(true)
  })
  const onPageHide = () => flush(true)
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', onPageHide)
  }

  // Final teardown for test fixtures that create fresh instances per test.
  // Never called in production (telemetry is an app-lifetime singleton);
  // removes the listeners registered above so they do not accumulate across
  // tests. Idempotent. Mirrors the dispose() pattern of buried-search.js.
  // A privately created visibility coordinator is disposed with it; an
  // injected (shared) one is only unsubscribed.
  const ownsVisibility = !appVisibility && visibility !== null
  let disposed = false
  function dispose() {
    if (disposed) return
    disposed = true
    offVisibilityChange?.()
    if (ownsVisibility) visibility?.dispose()
    if (typeof window !== 'undefined') window.removeEventListener('pagehide', onPageHide)
  }

  return {
    sessionId,
    setContext,
    setFps,
    track,
    tick,
    flush,
    start,
    setOptOut,
    dispose,
    isOptedOut: () => optedOut,
  }
}
