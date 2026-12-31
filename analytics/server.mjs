// Local, read-only analytics dashboard for VSkitour telemetry.
// Serves analytics/index.html and a small JSON API on loopback only.
//
// Data sources (pick per request with ?source=remote|local, default remote):
//   remote — production D1 (vtour-telemetry) via the authenticated `cf` CLI
//   local  — the miniflare D1 SQLite file under .cloudflare/state (npm run dev)
//
// All SQL is whitelisted here; the browser never sends raw SQL.
// Run with: npm run analytics  →  http://127.0.0.1:5175/

import http from 'node:http'
import { execFile } from 'node:child_process'
import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isMainModule } from '../source/is-main.mjs'
import { requireCloudflareEnv } from '../source/cloudflare-env.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PORT = Number(process.env.PORT) || 5175
const HOST = '127.0.0.1'
const CF_BIN = path.join(ROOT, 'node_modules', '.bin', 'cf')
const DEFAULT_SOURCE = process.env.ANALYTICS_SOURCE === 'local' ? 'local' : 'remote'
const CACHE_TTL_MS = 10_000
const WORKER_HOST = 'vtour.clynamen.workers.dev'

function getDbId() {
  return requireCloudflareEnv('CLOUDFLARE_D1_DATABASE_ID', ROOT)
}

function getAccountId() {
  return requireCloudflareEnv('CLOUDFLARE_ACCOUNT_ID', ROOT)
}

// ---------------------------------------------------------------------------
// Data sources
// ---------------------------------------------------------------------------

function runCfQuery(sql) {
  const dbId = getDbId()
  return new Promise((resolve, reject) => {
    execFile(
      CF_BIN,
      ['d1', 'query', dbId, '--sql', sql],
      { cwd: ROOT, timeout: 30_000, maxBuffer: 16 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) {
          reject(new Error(`cf d1 query failed: ${stderr?.trim() || error.message}`))
          return
        }
        try {
          const parsed = JSON.parse(stdout)
          const first = Array.isArray(parsed) ? parsed[0] : parsed
          if (!first?.success) {
            reject(new Error(first?.error || 'D1 query was not successful'))
            return
          }
          resolve(first.results ?? [])
        } catch {
          reject(new Error('Could not parse cf d1 query output'))
        }
      },
    )
  })
}

let localDbPromise = null

async function getLocalDb() {
  if (!localDbPromise) {
    localDbPromise = (async () => {
      const { DatabaseSync } = await import('node:sqlite')
      const dir = path.join(ROOT, '.cloudflare', 'state', 'v3', 'd1', 'miniflare-D1DatabaseObject')
      let files = []
      try {
        files = await readdir(dir)
      } catch {
        throw new Error('Local D1 not found. Run `npm run dev` and play once first.')
      }
      const file = files.find((f) => f.endsWith('.sqlite') && f !== 'metadata.sqlite')
      if (!file) throw new Error('Local D1 database file not found. Run `npm run dev` first.')
      const db = new DatabaseSync(path.join(dir, file), { readOnly: true })
      return db
    })()
    localDbPromise.catch(() => {
      localDbPromise = null // allow retry after a failure
    })
  }
  return localDbPromise
}

async function runLocalQuery(sql) {
  const db = await getLocalDb()
  try {
    return db.prepare(sql).all()
  } catch (error) {
    if (/no such (table|column)/.test(String(error.message))) {
      throw new Error(
        'Local D1 telemetry schema is missing or outdated. Apply migrations/0001_telemetry.sql and migrations/0002_telemetry_receipts_worlds.sql in order.',
      )
    }
    throw error
  }
}

async function query(source, sql) {
  if (source === 'local') return runLocalQuery(sql)
  return runCfQuery(sql)
}

// ---------------------------------------------------------------------------
// Cloudflare edge traffic (account-level GraphQL analytics).
// Note: unique-IP counts (uniq { uniques }) are zone-level only and therefore
// unavailable for workers.dev; `visits` is Cloudflare's referer-based metric
// (entry loads whose Referer does not match the host), not unique users.
// ---------------------------------------------------------------------------

let cfTokenCache = null

async function getCfAnalyticsToken() {
  if (cfTokenCache) return cfTokenCache
  if (process.env.CLOUDFLARE_ANALYTICS_TOKEN) {
    cfTokenCache = process.env.CLOUDFLARE_ANALYTICS_TOKEN
    return cfTokenCache
  }
  try {
    const text = await readFile(path.join(ROOT, '.env.analytics'), 'utf8')
    const match = text.match(/^CLOUDFLARE_ANALYTICS_TOKEN=(\S+)/m)
    if (match) {
      cfTokenCache = match[1]
      return cfTokenCache
    }
  } catch {}
  throw new Error(
    'Cloudflare API token not configured. See README → Analytics dashboard for setup (.env.analytics).',
  )
}

async function queryEdgeTraffic(days) {
  const token = await getCfAnalyticsToken()
  const accountId = getAccountId()
  const from = isoDaysAgo(days)
  const to = new Date().toISOString()
  const query = `query { viewer { accounts(filter: {accountTag: "${accountId}"}) { httpRequestsAdaptiveGroups(limit: 1000, filter: {datetime_geq: "${from}", datetime_lt: "${to}"}) { count sum { visits } dimensions { date clientRequestHttpHost } } } } }`
  const res = await fetch('https://api.cloudflare.com/client/v4/graphql', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
    signal: AbortSignal.timeout(30_000),
  })
  const body = await res.json()
  if (body.errors?.length) {
    throw new Error(body.errors.map((e) => e.message).join('; '))
  }
  const groups = body.data?.viewer?.accounts?.[0]?.httpRequestsAdaptiveGroups ?? []
  const byDate = new Map()
  for (const g of groups) {
    const dims = g.dimensions ?? {}
    if (dims.clientRequestHttpHost !== WORKER_HOST || !dims.date) continue
    const cur = byDate.get(dims.date) ?? { date: dims.date, requests: 0, visits: 0 }
    cur.requests += g.count ?? 0
    cur.visits += g.sum?.visits ?? 0
    byDate.set(dims.date, cur)
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date))
}

// ---------------------------------------------------------------------------
// Whitelisted queries. Limits/ranges are validated before interpolation.
// ---------------------------------------------------------------------------

const DAY_RANGES = new Set([7, 14, 30, 90])
const SESSION_LIMITS = new Set([10, 25, 50, 100])
const EVENT_LIMITS = new Set([10, 30, 50, 100])

function isoDaysAgo(days) {
  return new Date(Date.now() - days * 86400_000).toISOString()
}

const QUERIES = {
  overview: () => ({
    sql: `
      SELECT
        (SELECT COUNT(*) FROM sessions) AS sessions,
        (SELECT COUNT(*) FROM events) AS events,
        (SELECT ROUND(SUM(active_seconds) / 60.0, 1) FROM sessions) AS total_minutes,
        (SELECT ROUND(AVG(active_seconds), 1) FROM sessions) AS avg_session_seconds,
        (SELECT ROUND(AVG(avg_fps), 1) FROM sessions WHERE avg_fps IS NOT NULL) AS mean_fps,
        (SELECT COUNT(DISTINCT country) FROM sessions WHERE country IS NOT NULL) AS countries`,
  }),

  daily: (params) => {
    const days = DAY_RANGES.has(Number(params.get('days'))) ? Number(params.get('days')) : 30
    return {
      sql: `
        SELECT
          substr(started_at, 1, 10) AS day,
          COUNT(*) AS sessions,
          SUM(CASE WHEN device = 'phone' THEN 1 ELSE 0 END) AS phone_sessions,
          SUM(CASE WHEN device = 'phone' THEN 0 ELSE 1 END) AS desktop_sessions,
          ROUND(SUM(active_seconds) / 60.0, 1) AS active_minutes
        FROM sessions
        WHERE started_at >= '${isoDaysAgo(days)}'
        GROUP BY day
        ORDER BY day ASC`,
    }
  },

  worlds: () => ({
    sql: `
      WITH allocated AS (
        SELECT session_id, SUM(active_seconds) AS seconds FROM session_world_time GROUP BY session_id
      ), totals AS (
        SELECT world, COUNT(*) AS sessions, SUM(active_seconds) AS seconds
        FROM session_world_time GROUP BY world
        UNION ALL
        SELECT '__unallocated__', COUNT(*), SUM(MAX(0, sessions.active_seconds - COALESCE(allocated.seconds, 0)))
        FROM sessions LEFT JOIN allocated ON allocated.session_id = sessions.id
        WHERE sessions.active_seconds - COALESCE(allocated.seconds, 0) > 0.01
      )
      SELECT world, sessions, ROUND(seconds / 60.0, 1) AS minutes FROM totals
      WHERE seconds > 0 ORDER BY minutes DESC`,
  }),

  events: () => ({
    sql: `
      SELECT type, COUNT(*) AS count
      FROM events
      GROUP BY type
      ORDER BY count DESC`,
  }),

  sessions: (params) => {
    const limit = SESSION_LIMITS.has(Number(params.get('limit'))) ? Number(params.get('limit')) : 25
    return {
      sql: `
        SELECT
          substr(id, 1, 8) AS session,
          started_at,
          device,
          country,
          viewport,
          initial_world,
          last_world,
          last_mode,
          ROUND(active_seconds, 1) AS active_s,
          avg_fps,
          events_count
        FROM sessions
        ORDER BY last_seen_at DESC
        LIMIT ${limit}`,
    }
  },

  countries: () => ({
    sql: `
      SELECT
        COALESCE(country, '(unknown)') AS country,
        COUNT(*) AS sessions,
        ROUND(SUM(active_seconds) / 60.0, 1) AS minutes
      FROM sessions
      GROUP BY country
      ORDER BY sessions DESC`,
  }),

  fps: () => ({
    sql: `
      SELECT
        device,
        COUNT(*) AS sessions,
        ROUND(AVG(avg_fps), 1) AS avg_fps,
        ROUND(MIN(avg_fps), 1) AS min_fps,
        ROUND(MAX(avg_fps), 1) AS max_fps
      FROM sessions
      WHERE avg_fps IS NOT NULL
      GROUP BY device
      ORDER BY sessions DESC`,
  }),

  'recent-events': (params) => {
    const limit = EVENT_LIMITS.has(Number(params.get('limit'))) ? Number(params.get('limit')) : 30
    return {
      sql: `
        SELECT
          ts,
          type,
          world,
          mode,
          substr(COALESCE(data, ''), 1, 140) AS data,
          substr(session_id, 1, 8) AS session
        FROM events
        ORDER BY id DESC
        LIMIT ${limit}`,
    }
  },
}

// ---------------------------------------------------------------------------
// HTTP server
// ---------------------------------------------------------------------------

const cache = new Map() // key → { expires, promise }

function cached(key, produce) {
  const hit = cache.get(key)
  if (hit && hit.expires > Date.now()) return hit.promise
  const promise = produce().finally(() => {
    // Keep resolved values cached; evict rejections so errors can recover.
    promise.catch(() => cache.delete(key))
  })
  cache.set(key, { expires: Date.now() + CACHE_TTL_MS, promise })
  return promise
}

function sendJson(res, status, body) {
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(text),
  })
  res.end(text)
}

export function selectSource(requested, fallback = DEFAULT_SOURCE) {
  return requested === 'local' || requested === 'remote' ? requested : fallback
}

export { QUERIES, PORT, HOST }

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${HOST}:${PORT}`)
  const pathname = url.pathname

  try {
    if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
      const html = await readFile(path.join(ROOT, 'analytics', 'index.html'))
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      })
      res.end(html)
      return
    }

    if (req.method === 'GET' && pathname === '/api/edge-traffic') {
      const days = DAY_RANGES.has(Number(url.searchParams.get('days')))
        ? Number(url.searchParams.get('days'))
        : 30
      const rows = await cached(`edge-traffic:${days}`, () => queryEdgeTraffic(days))
      sendJson(res, 200, { source: 'cloudflare-edge', rows })
      return
    }

    if (req.method === 'GET' && pathname.startsWith('/api/')) {
      const name = pathname.slice('/api/'.length)
      const build = QUERIES[name]
      if (!build) {
        sendJson(res, 404, { error: `Unknown endpoint: ${name}` })
        return
      }
      const source = selectSource(url.searchParams.get('source'), DEFAULT_SOURCE)
      const { sql } = build(url.searchParams)
      const rows = await cached(`${source}:${name}:${url.search}`, () => query(source, sql))
      sendJson(res, 200, { source, rows })
      return
    }

    sendJson(res, 404, { error: 'Not found' })
  } catch (error) {
    sendJson(res, 502, { error: error instanceof Error ? error.message : String(error) })
  }
})

if (isMainModule(import.meta.url))
  server.listen(PORT, HOST, () => {
    console.log(
      `VSkitour analytics → http://${HOST}:${PORT}/  (source: ${DEFAULT_SOURCE}, loopback only)`,
    )
  })
