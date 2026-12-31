# Backend, Multiplayer & Telemetry Design

> Parent overview: [docs/DESIGN.md](../DESIGN.md) · Related: [UI, Tutorial, Studio & i18n](ui-and-features.md), [Build, Offline PWA & Quality Gates](build-offline-and-quality.md)

The backend consists of a single Cloudflare Worker ([`worker/index.js`](../../worker/index.js), configured by [`cloudflare.config.ts`](../../cloudflare.config.ts)) serving static assets at the edge, real-time drop-in multiplayer via SQLite Durable Objects, and anonymous telemetry stored in Cloudflare D1. Telemetry persistence (SQL statement builders, D1 batch writes, retention pruning and the prune schedule) lives in [`worker/telemetry-store.js`](../../worker/telemetry-store.js); `worker/index.js` re-exports `pruneTelemetry` for the tests.

> **Naming note:** The app is branded **VSkitour**, while existing Cloudflare resources keep their original `vtour` names (`vtour` Worker, `vtour-telemetry` D1 database, `TourRoom` Durable Object).
>
> **Local resource configuration:** Account and database IDs are not committed. `cloudflare.config.ts` and the remote analytics dashboard read `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_D1_DATABASE_ID` from the gitignored `.env` file (or from process environment variables, which take precedence). See `.env.example`; the separate `.env.analytics` file remains the home of the optional analytics token.

## Worker Routing (`worker/index.js`)

The entry point dispatches requests, handles scheduled pruning and exports the Durable Object class for Cloudflare. [`worker/tour-room.js`](../../worker/tour-room.js) owns map keys, pose validation and the WebSocket lifecycle. [`worker/telemetry-ingest.js`](../../worker/telemetry-ingest.js) bounds request bodies, normalizes batches and passes accepted events to one telemetry store per isolate.

`cloudflare.config.ts` sets `assets.runWorkerFirst: ['/api/*']`, so all static assets serve directly from Cloudflare's edge while `/api/*` requests invoke the Worker:

| Route                                    | Method / Upgrade             | Handler                                                                                                                                            |
| ---------------------------------------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/api/multiplayer?map=<key>&name=<name>` | `GET` (`Upgrade: websocket`) | Validates `map` key (`sanitizeMapKey`), routes to the `TourRoom` Durable Object keyed by `map`, and establishes a hibernatable WebSocket.          |
| `/api/events`                            | `POST` (JSON, `<= 64 KB`)    | Validates session ID and up to 50 events (`normalizePayload`), writes batched upserts/inserts to D1 `DB` via `storePayload` (`worker/telemetry-store.js`), and triggers periodic retention pruning. |
| Everything else                          | `GET`                        | Falls through to `env.ASSETS.fetch(request)`.                                                                                                      |

Both `/api/events` and `/api/multiplayer` are listed in `NETWORK_ONLY` in [`sw.js`](../../sw.js) so the Service Worker never intercepts or caches API traffic.

## Drop-In Multiplayer (`TourRoom` + `src/ui/multiplayer.js`)

Multiplayer is zero-lobby and map-scoped: players on the same Real Tour (`real:<id>`) or generated mountain seed (`tour:<seed>`) automatically share a `TourRoom` Durable Object (practice `local_testing` and Tutorial are excluded via `mpMapKey()` in [`src/sim/protocol.js`](../../src/sim/protocol.js), a DOM-free module shared with the worker).

### Room & Hibernation Lifecycle

- **Capacity:** Up to `MAX_ROOM_PLAYERS = 10` concurrent players per room; each receives an unused color slot `0..9`.
- **Shared protocol constants:** The wire message types (`welcome`/`join`/`leave`/`rename`/`state`/`fx`/`full`/`ping`/`pong`), the room-full close code `4000`, the room/frame/batch limits (`MAX_ROOM_PLAYERS`, `MAX_WS_BYTES` 1024, `MAX_EVENTS_PER_BATCH` 50, `MAX_BODY_BYTES` 64 KiB) and the client timing/batch sizes (pose throttle 125 ms, keepalive 15 s, telemetry flush 30 s / queue 15) live once in [`src/sim/protocol.js`](../../src/sim/protocol.js), imported by `worker/index.js`, `src/ui/multiplayer.js` and `src/ui/telemetry.js`. The JSDoc-only wire typedefs (`WirePose`/`ClientMessage`/`TelemetryEvent`/`TelemetryPayload`) in the same module type the worker trust boundaries — typedefs only, no runtime import edges, so the module stays a leaf.
- **WebSocket Hibernation:** `TourRoom` registers `WebSocketRequestResponsePair('ping', 'pong')` so client keepalive pings (every 15 s) do not wake the Durable Object isolate. Runtimes without `setWebSocketAutoResponse` (Node tests, older local runtimes) fall back to an explicit `MSG_PING` branch in `webSocketMessage`; both paths are pinned by tests in `test/multiplayer.test.js`. Player metadata (`id`, `name`, `color`, last pose `s`) is persisted on each socket via `ws.serializeAttachment()` / `deserializeAttachment()`.
- **Strict input sanitization:** Incoming frames are capped at `1024` bytes. Every pose passes `sanitizePose()` (clamped coordinates, per-mode wrapped heading, mode `a|d|k|f`, signed pace, stride phase wrapped into one gait cycle, valid `look` outfit index, optional jump/downhill/kickturn sub-fields) and every avalanche broadcast passes `sanitizeFx()` (strictly whitelisted `k: 'slide'`, slope, coordinates, yaw, kind, scenario, seed, wind). The client and room share [`sanitizeFx()`](../../src/sim/multiplayer-fx.js) — which also exports the `round`/`clampText`/`finiteNumber` sanitizers the worker reuses for `sanitizePose()` and telemetry ingestion; the sender normalizes the event before its local release, so identical terrain and bed state produce the same seeded release and path on peers. Previous local snow histories can still differ.

### Wire Protocol

| Direction        | Message `type`                 | Payload                                                                                                      |
| ---------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Server -> Client | `welcome`                   | `{ id, name, color, players: [...] }` on join                                                                |
| Server -> Peers  | `join` / `leave` / `rename` | Player lifecycle & name changes                                                                              |
| Client <-> Peers | `state`                     | Compact pose update (sent at up to 8 Hz / 125 ms while moving, throttled when idle via per-field `poseChanged`) |
| Client <-> Peers | `fx`                        | Triggered avalanche event replayed deterministically into every peer's slide simulator using the shared seed |
| Client -> Server | `ping`                      | Plain text `'ping'`, answered automatically with `'pong'`                                                    |

### Pose contract (`state.s`)

[`buildLocalPose()`](../../src/sim/session.js) serializes the session, [`sanitizePose()`](../../worker/tour-room.js) validates and normalizes every field before the room stores and broadcasts it, and [`remote-peers.js`](../../src/ui/remote-peers.js) interpolates the received values into the companion rig. Downhill presentation fields (`pu`, `ps`, `li`, `tk`) are owned by [`descend()`](../../src/sim/descent.js) on the persistent run, so the wire carries the same values the local rig renders.

| Field      | Modes       | Unit                                 | Range              | Optional  | Default   | Notes                                                                                                   |
| ---------- | ----------- | ------------------------------------ | ------------------ | --------- | --------- | ------------------------------------------------------------------------------------------------------- |
| `x`, `z`   | all         | m (world)                            | ±10000             | no        | reject    | Rounded to 0.01 m; world coordinates are the negated render offset.                                      |
| `h`        | `a`,`k`,`f` | quarter turns clockwise from north   | [-2, 2)            | no        | reject    | Wrap period 4. The worker canonicalizes into this range via `wrapQuarterTurns` (mod-period identity — receivers wrap again when interpolating, so no rendered heading changes). |
| `h`        | `d`         | yaw radians                          | [-π, π]            | no        | reject    | Wrap period 2π; the worker canonicalizes via `wrapAngle`. Forward = `(sin h, cos h)`. Until the first stepped descend, the sender falls back to the facing direction (`π − face·π/2`). |
| `m`        | all         | —                                    | `a`,`d`,`k`,`f`    | no        | `a`       | Unknown modes default to `a`.                                                                            |
| `p`        | `a`         | pace, signed                         | [-1, 1]            | no        | 0         | Negative = reverse stepping. Receivers animate with `\|p\|` and run the phase in the direction of `sign(p)`. |
| `ph`       | all         | radians                              | [0, 2π) on wire    | no        | 0         | Senders transmit the raw accumulated phase; the room wraps it modulo 2π (`wrapPhase` in `src/sim/slope.js`). Receivers must interpolate through the wrap. |
| `look`     | all         | outfit index                         | valid `looks[]`    | yes       | unchanged | Appearance changes force a send.                                                                       |
| `j`        | `a`,`d`     | `{h: m, f: flex}`                    | h [0,100], f [0,1] | yes       | none      | Jump height and flex.                                                                                    |
| `sp`       | `d`         | m/s                                  | [0, 60]            | mode `d`  | 0         | Downhill speed.                                                                                          |
| `an`       | `d`         | radians                              | [-π, π]            | mode `d`  | 0         | Steering angle; receivers interpolate across the ±π wrap on the shortest arc.                             |
| `ed`       | `d`         | —                                    | [-1.6, 1.6]        | mode `d`  | 0         | Ski edge.                                                                                                |
| `pu`       | `d`         | —                                    | [0, 1]             | mode `d`  | 0         | Skating push.                                                                                            |
| `ps`       | `d`         | —                                    | -1, 0, 1           | mode `d`  | 0         | Pushing ski side.                                                                                        |
| `li`       | `d`         | —                                    | [0, 1]             | mode `d`  | 0         | Lifted ski.                                                                                              |
| `tk`       | `d`         | —                                    | 0, 1               | mode `d`  | 0         | Tuck.                                                                                                    |
| `kt`       | `k`         | `{rel, gr, y, el}`                   | rel [-2,2] qt, gr [0,3], y ±6.3 rad, el [0,20] s | yes | none | Kick-turn progress.                                                                                      |

**Compatibility decisions** (field meanings that changed):

- **Phase (`ph`)** — formerly raw accumulated radians clamped to ±1000 by the room (long ascents froze the remote gait at the clamp). Now the room wraps any finite sender value modulo 2π into [0, 2π). New rooms keep older senders' gait alive; older rooms still clamp new senders' raw phase at ±1000 until they update. Older receivers lerp `ph` plainly and can run the gait backward across the wrap; current receivers interpolate through the wrap on the shortest arc, forced into the pace direction for ascents so large advances at high playback never reverse.
- **Pace (`p`)** — range widened from [0, 1] to [-1, 1] (signed). Older rooms clamp negative pace to 0, so reverse travel looked stationary; older receivers already animate with `|p|`, so gait magnitude is unchanged and only the phase direction needed the sign.
- **Downhill presentation fields (`pu`, `ps`, `li`, `tk`)** — previously serialized from the persistent run where they were `undefined` and dropped by JSON, so they always arrived as 0. They are now written onto the run by every `descend()` step (and reset on mode switches, falls, flight and world changes), so the wire matches the local frame. Older receivers already map these fields onto the rig; no meaning change.
- **Downhill steering (`an`)** — the room now preserves the full ±π range instead of clipping to ±2 radians, and current receivers interpolate through the wrap. Older rooms and receivers may still clip or take the long arc.
- **Downhill heading (`h`)** — senders now always define it (facing-direction fallback before the first stepped descend); previously `undefined` was dropped by JSON and the room rejected the whole pose. Units and range unchanged.

### Client Integration

- [`src/ui/multiplayer.js`](../../src/ui/multiplayer.js) owns room selection, socket identity checks, keepalive and reconnect timers, outgoing pose throttling and roster events. It ignores messages from superseded sockets. A full room stops automatic retries. `sendPose` snapshots each outgoing pose into `lastSentPose` — a shallow copy with the nested `kt`/`j` objects copied deep — so an in-place mutation between frames cannot rewrite the baseline `poseChanged` compares against.
- [`src/ui/remote-peers.js`](../../src/ui/remote-peers.js) owns the remote scene group, per-peer interpolation, outfit changes, name tags, falls and track writers. Room changes remove rigs and dispose tag textures and materials. The public multiplayer controller forwards frame updates to this group.
- Player name persistence uses `localStorage` (`vskitour.playerName`, migrating legacy `vtour.playerName`) and falls back to `generateRandomName()` (`src/sim/names.js`).
- [`src/ui/roster-ui.js`](../../src/ui/roster-ui.js) renders the top-center online count badge and expandable player roster.
- When offline or running against a static local server (`npm start`), WebSocket connection failures degrade silently without disrupting solo gameplay.

## Anonymous Telemetry & Local Analytics

- **Privacy model:** Cookieless, no IP storage, no PII. Each browser tab generates a random ephemeral `session_id`; only coarse Cloudflare `request.cf.country` is recorded server-side.
- **Client (`src/ui/telemetry.js`):**
  - Counts active play seconds only while the document is visible and gameplay is running (capped per batch at `MAX_ACTIVE_SECONDS_DELTA = 300`).
  - Tracks active time per world as context changes and sends those deltas with each batch.
  - Batches gameplay events (e.g. `avalanche`, `avalanche_caught`, `burial`, `impact`, `goal_reached`) to `POST /api/events`.
  - Respects user opt-out immediately (including `startPaused` before consent/init and legacy opt-out migration) and disables itself silently on `404`/`405` during static local development.
- **Storage ([`migrations/0001_telemetry.sql`](../../migrations/0001_telemetry.sql), [`migrations/0002_telemetry_receipts_worlds.sql`](../../migrations/0002_telemetry_receipts_worlds.sql)):**
  - `sessions` table (primary key `id`, timestamps, `active_seconds`, `device`, `viewport`, `country`, `initial_world`, `last_world`, `last_mode`, `avg_fps`, `events_count`).
  - `events` table (`session_id`, `ts`, `type`, `world`, `mode`, JSON `data`).
  - `session_world_time` stores per-session, per-world deltas. Historical and older-client time without attribution remains unallocated in reports.
  - Events carry server `received_at` for 90-day retention; legacy rows without receipt times expire with their parent session. Pruning explicitly deletes children before expired sessions and logs failures. It runs on ingestion at most once every 6 hours, and a cron trigger (`0 */6 * * *`, declared in [`cloudflare.config.ts`](../../cloudflare.config.ts)) invokes the Worker's `scheduled()` handler, which calls `pruneTelemetry` directly, so idle databases are pruned on the fixed cadence too. The SQL statement builders, the batched writes and the prune decision (`pruneDue(nowMs, lastPruneMs)`, pure over explicit timestamps) live in [`worker/telemetry-store.js`](../../worker/telemetry-store.js); the last-prune timestamp is closure state of the `createTelemetryStore()` instance held by `worker/index.js`, not module-level mutable state. `handleEvents` is validate → normalize → store.
- **Local Dashboard ([`analytics/server.mjs`](../../analytics/server.mjs)):**
  - Source choices are explicit and stale responses cannot overwrite newer refreshes. The loopback-only (`http://127.0.0.1:5175/`) read-only dashboard queries either production D1 (via `cf` CLI) or local miniflare SQLite (`.cloudflare/state/`), plus optional Cloudflare account GraphQL edge traffic using resource IDs from `.env` and the optional token from `.env.analytics`. All SQL queries are strictly whitelisted on the server.

### Dashboard client

[analytics/index.html](../../analytics/index.html) is the local dashboard served by [analytics/server.mjs](../../analytics/server.mjs). It requests named reports from the loopback server and renders the results. The optional refresh timer repeats every 30 seconds. The server selects the SQL query, handles Cloudflare credentials and caches results. The dashboard and its reporting endpoints stay outside the deployed game and its service worker.

## Testing

- [`test/avalanche-controller.test.js`](../../test/avalanche-controller.test.js) — seeded local/peer release parity and kick cancellation on capture.
- [`test/multiplayer.test.js`](../../test/multiplayer.test.js) — `TourRoom` WebSocket lifecycle, sanitization bounds, room capacity, color allocation, avalanche FX broadcast, and client state interpolation.
- [`test/telemetry.test.js`](../../test/telemetry.test.js) — `normalizePayload`, Worker `/api/events` D1 batching, active-second counting, opt-out behavior, and retention pruning.
- `node analytics/test-dashboard.mjs` — live smoke test against a running local analytics dashboard.
