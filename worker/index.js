// @ts-check
import { sanitizeMapKey } from './tour-room.js'
import { handleEvents } from './telemetry-ingest.js'
import { pruneTelemetry } from './telemetry-store.js'

export { TourRoom, sanitizeMapKey, sanitizePose } from './tour-room.js'
export { normalizePayload } from './telemetry-ingest.js'
export { generateRandomName, sanitizePlayerName } from '../src/sim/names.js'
export { sanitizeFx } from '../src/sim/multiplayer-fx.js'
export { MAX_ROOM_PLAYERS } from '../src/sim/protocol.js'
export { pruneTelemetry }

/**
 * Incoming request as the Cloudflare runtime delivers it: the DOM Request
 * plus the `cf` object the Workers runtime attaches (only `country` is read).
 * @typedef {Request & {cf?: {country?: string | null}}} WorkerRequest
 */

/**
 * Worker bindings. The binding internals (D1, Durable Object namespace, assets
 * fetcher) are platform objects declared `any` — their presence is checked,
 * their APIs are not force-fit.
 * @typedef {object} WorkerEnv
 * @property {any} [DB] D1 database binding (vtour-telemetry)
 * @property {any} [ROOMS] TourRoom Durable Object namespace
 * @property {any} [ASSETS] static assets fetcher
 */

export default {
  /**
   * Cron trigger handler (schedule declared in cloudflare.config.ts): runs the
   * 90-day retention prune on a fixed cadence so idle databases are still
   * pruned, independent of /api/events traffic.
   * @param {any} _controller scheduled event controller (unused)
   * @param {WorkerEnv} env worker bindings
   * @param {any} ctx execution context (waitUntil keeps the prune alive)
   */
  async scheduled(_controller, env, ctx) {
    const cleanup = pruneTelemetry(env).catch((error) => {
      console.error('telemetry_retention_failed', error)
    })
    if (typeof ctx?.waitUntil === 'function') ctx.waitUntil(cleanup)
    await cleanup
  },
  /**
   * @param {WorkerRequest} request
   * @param {WorkerEnv} env
   * @param {any} ctx
   * @returns {Promise<Response>}
   */
  async fetch(request, env, ctx) {
    const url = new URL(request.url)
    try {
      if (url.pathname === '/api/events') {
        return await handleEvents(request, env, ctx)
      }
      if (url.pathname === '/api/multiplayer' || url.pathname === '/api/multiplayer/status') {
        if (!env.ROOMS) {
          return Response.json({ error: 'Multiplayer unavailable' }, { status: 503 })
        }
        const map = sanitizeMapKey(url.searchParams.get('map'))
        if (!map) {
          return Response.json({ error: 'Invalid map' }, { status: 400 })
        }
        const stub = env.ROOMS.get(env.ROOMS.idFromName(map))
        return await stub.fetch(request)
      }
      if (env.ASSETS) {
        return await env.ASSETS.fetch(request)
      }
      return Response.json({ error: 'Not found' }, { status: 404 })
    } catch (error) {
      console.error(
        JSON.stringify({
          message: 'worker_error',
          path: url.pathname,
          method: request.method,
          error: error instanceof Error ? error.message : String(error),
        }),
      )
      return Response.json({ error: 'Internal server error' }, { status: 500 })
    }
  },
}
