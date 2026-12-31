// @ts-check
// Telemetry D1 storage for POST /api/events: the SQL statement builders, the
// batched writes and retention pruning. Every decision input (timestamps,
// retention) arrives as a parameter — the module holds no mutable state of
// its own; the last-prune timestamp lives in the closure of the store
// instance created by `createTelemetryStore()`.

export const TELEMETRY_RETENTION_DAYS = 90
export const PRUNE_INTERVAL_MS = 6 * 60 * 60 * 1000

// One sessions upsert: insert on first sight, otherwise accumulate active
// seconds and events while coalescing the mutable profile fields.
function sessionUpsert(env, payload, now) {
  return env.DB.prepare(
    `INSERT INTO sessions (
        id, started_at, last_seen_at, active_seconds, device, viewport, country,
        initial_world, last_world, last_mode, avg_fps, events_count
      ) VALUES (?1, ?2, ?2, ?3, ?4, ?5, ?6, ?7, ?7, ?8, ?9, ?10)
      ON CONFLICT(id) DO UPDATE SET
        last_seen_at = excluded.last_seen_at,
        active_seconds = sessions.active_seconds + excluded.active_seconds,
        device = COALESCE(excluded.device, sessions.device),
        viewport = COALESCE(excluded.viewport, sessions.viewport),
        country = COALESCE(sessions.country, excluded.country),
        initial_world = COALESCE(sessions.initial_world, excluded.initial_world),
        last_world = COALESCE(excluded.last_world, sessions.last_world),
        last_mode = COALESCE(excluded.last_mode, sessions.last_mode),
        avg_fps = COALESCE(excluded.avg_fps, sessions.avg_fps),
        events_count = sessions.events_count + excluded.events_count`,
  ).bind(
    payload.sessionId,
    now,
    payload.activeSeconds,
    payload.device,
    payload.viewport,
    payload.country,
    payload.world,
    payload.mode,
    payload.avgFps,
    payload.events.length,
  )
}

// Prepared once per batch, bound once per world entry.
function worldTimeUpsert(env) {
  return env.DB.prepare(
    `INSERT INTO session_world_time (session_id, world, active_seconds) VALUES (?1, ?2, ?3)
     ON CONFLICT(session_id, world) DO UPDATE SET
       active_seconds = session_world_time.active_seconds + excluded.active_seconds`,
  )
}

// Prepared once per batch, bound once per event.
function eventInsert(env) {
  return env.DB.prepare(
    `INSERT INTO events (session_id, ts, type, world, mode, data, received_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
  )
}

/**
 * Build the full D1 batch for one normalized payload, in write order: the
 * sessions upsert, then one session_world_time upsert per world entry, then
 * one events insert per event. `now` is the request's ISO timestamp.
 */
export function buildStatements(env, payload, now) {
  const statements = [sessionUpsert(env, payload, now)]
  const insertWorldTime = worldTimeUpsert(env)
  for (const entry of payload.activeByWorld) {
    statements.push(insertWorldTime.bind(payload.sessionId, entry.world, entry.seconds))
  }
  const insertEvent = eventInsert(env)
  for (const event of payload.events) {
    statements.push(
      insertEvent.bind(
        payload.sessionId,
        event.ts ?? now,
        event.type,
        event.world,
        event.mode,
        event.data,
        now,
      ),
    )
  }
  return statements
}

/** Write one normalized payload to D1 as a single batch. */
export async function storePayload(env, payload, now) {
  await env.DB.batch(buildStatements(env, payload, now))
}

export async function pruneTelemetry(
  env,
  retentionDays = TELEMETRY_RETENTION_DAYS,
  nowMs = Date.now(),
) {
  if (!env?.DB) return false
  const cutoff = new Date(nowMs - retentionDays * 86400 * 1000).toISOString()
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM events WHERE received_at < ?1 OR session_id IN
      (SELECT id FROM sessions WHERE last_seen_at < ?1)`).bind(cutoff),
    env.DB.prepare(`DELETE FROM session_world_time WHERE session_id IN
      (SELECT id FROM sessions WHERE last_seen_at < ?1)`).bind(cutoff),
    env.DB.prepare('DELETE FROM sessions WHERE last_seen_at < ?1').bind(cutoff),
  ])
  return true
}

// Pure prune decision over explicit timestamps: due once at least
// PRUNE_INTERVAL_MS elapsed since the last prune.
export function pruneDue(nowMs, lastPruneMs) {
  return nowMs - lastPruneMs >= PRUNE_INTERVAL_MS
}

/**
 * Stateful telemetry store for one worker isolate. The last-prune timestamp
 * lives in this closure (never at module level), so the prune schedule is
 * owned by the instance the caller creates and keeps.
 */
export function createTelemetryStore() {
  let lastPruneMs = 0
  return {
    store(env, payload, now) {
      return storePayload(env, payload, now)
    },
    /**
     * Run the retention prune when due, at most once per PRUNE_INTERVAL_MS.
     * The cleanup promise fires even without ctx.waitUntil (fire-and-forget);
     * a failed prune resets the schedule so the next request retries.
     * Returns the cleanup promise, or null when no prune is due.
     */
    schedulePrune(env, ctx, nowMs = Date.now()) {
      if (!pruneDue(nowMs, lastPruneMs)) return null
      lastPruneMs = nowMs
      const cleanup = pruneTelemetry(env, TELEMETRY_RETENTION_DAYS, nowMs).catch((error) => {
        console.error('telemetry_retention_failed', error)
        lastPruneMs = 0
      })
      if (typeof ctx?.waitUntil === 'function') ctx.waitUntil(cleanup)
      return cleanup
    },
  }
}
