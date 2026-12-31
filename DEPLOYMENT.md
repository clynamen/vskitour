# Deploying VSkitour

VSkitour deploys to **Cloudflare Workers** as a single Worker serving both:

- **Static Assets** (the game HTML/CSS/JS, `assets/`, and the 7 runtime files from `node_modules/three`, staged into `dist/` by [source/build.mjs](source/build.mjs) — ~15.3 MB across 49 files). Static files are served directly at Cloudflare's edge without invoking the Worker.
- **Telemetry API** (`POST /api/events` in [worker/index.js](worker/index.js)), which validates anonymous play-time and gameplay event batches from [telemetry.js](telemetry.js) and stores them in **Cloudflare D1** (`vtour-telemetry`).

Live URL (once deployed to the configured `workers.dev` subdomain):
`https://vtour.clynamen.workers.dev`

> **Naming note:** The product is branded **VSkitour**, but the existing Cloudflare Worker, D1 database, Durable Object binding, and `workers.dev` URL retain their original `vtour` resource names. Renaming those external resources requires a separate migration.

---

## Prerequisites

- **Node.js 22.18+** (required by the Cloudflare `cf` CLI)
- **Google Chrome** with hardware WebGL (or set `CHROME_PATH`) for the deployment browser gate; the app-shell suite opens a visible Chrome window
- A **Cloudflare account** with a **verified email address** (required to publish Workers on `*.workers.dev`)

Install project dependencies on a fresh checkout:

```sh
npm ci
```

---

## Authenticate with Cloudflare

Sign in once on your machine (opens a browser approval flow; stores OAuth credentials locally outside the repo):

```sh
npx cf auth login
```

Verify your active login and account:

```sh
npx cf auth whoami
```

For CI / unattended deployments, use `CLOUDFLARE_API_TOKEN` instead of `cf auth login` (never commit tokens to the repository).

---

## Build & Deploy

Create `.env` from `.env.example` and fill in `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_D1_DATABASE_ID`. The `.env` file is gitignored and must stay local; process environment variables with the same names take precedence. These values are required for deployment and for the remote analytics dashboard.

### Routine deploy (after any code or asset change)

```sh
npm run deploy
```

This runs:

1. `npm run pre_publish` through the `predeploy` lifecycle — runs every real-Chrome browser suite. Any failure stops the command before staging or contacting Cloudflare.
2. `node source/build.mjs` — cleans `dist/` and copies `index.html`, root `*.css` and non-test `*.js` files, `assets/`, the 7 required Three.js files, and `dist/_headers`.
3. `cf deploy` — builds the Worker bundle via Vite + `@cloudflare/vite-plugin` using [cloudflare.config.ts](cloudflare.config.ts) and [vite.config.ts](vite.config.ts), uploads only changed static assets, and publishes the new Worker version.

Always use `npm run deploy` for routine publishing; invoking `cf deploy` directly bypasses the browser-test gate.

### Preview / dry-run without deploying

```sh
npm run build
npx cf deploy --prebuilt --dry-run
```

### Run locally with Worker + local D1 simulation

```sh
npm run dev
```

For quick static-only testing without telemetry (telemetry disables itself automatically on `404`/`405`):

```sh
npm start       # http://127.0.0.1:5173/
npm run phone   # local Wi-Fi server on port 5174
```

Run the test suite (including Worker & telemetry unit tests):

```sh
npm test
```

---

## Database Setup & Migrations (D1)

The production D1 database is bound in [cloudflare.config.ts](cloudflare.config.ts) using `CLOUDFLARE_D1_DATABASE_ID` from the gitignored `.env` file:

- **Binding name:** `DB`
- **Database name:** `vtour-telemetry`
- **Database ID:** set locally as `CLOUDFLARE_D1_DATABASE_ID`; never commit the value
- **Schema files:** [0001](migrations/0001_telemetry.sql), then [0002](migrations/0002_telemetry_receipts_worlds.sql)

### Setting up a brand-new database (if cloning to another Cloudflare account)

1. Create a D1 database:

   ```sh
   npx cf d1 create --name vtour-telemetry
   ```
2. Set `CLOUDFLARE_D1_DATABASE_ID` in `.env` to the returned `uuid`; [cloudflare.config.ts](cloudflare.config.ts) reads it through `source/cloudflare-env.mjs`.
3. Apply both migrations in order to the remote database (or local dev database by adding `--local`):

   ```sh
   npx cf d1 query <DATABASE_ID> --sql "$(cat migrations/0001_telemetry.sql)"
   npx cf d1 query <DATABASE_ID> --sql "$(cat migrations/0002_telemetry_receipts_worlds.sql)"
   ```

For an existing database already using `0001`, apply `0002` once before deploying the Worker or using the updated dashboard. Existing event receipt times are unknown; retention uses the parent session’s last-seen time for those rows. Historical play time without world attribution is shown as unallocated. Retention runs opportunistically on event ingestion (at most once every 6 hours per isolate) and on a cron trigger (`0 */6 * * *`, declared in `cloudflare.config.ts`) that invokes the Worker's `scheduled()` handler, so idle databases are pruned on the fixed cadence. `cf deploy` applies the configured triggers; `cf workers triggers deploy` re-applies them on their own.

---

## Querying Telemetry Data

Telemetry is anonymous and cookieless (one random `session_id` per browser tab, coarse Cloudflare country code, no IP addresses or PII). Active play time only counts while the tab is visible and gameplay is running.

For a browser-based view, run `npm run analytics` and open http://127.0.0.1:5175/ — a local read-only dashboard (see [README.md](README.md#analytics-dashboard)). For ad-hoc SQL:

### Useful SQL queries

Run any query from the terminal with `npx cf d1 query <DATABASE_ID> --sql "..."` or in the Cloudflare Dashboard (**Storage & Databases → D1 → `vtour-telemetry` → Console**):

**Overall play time and sessions:**

```sql
SELECT
  COUNT(*) AS sessions,
  ROUND(SUM(active_seconds) / 60.0, 1) AS total_minutes,
  ROUND(AVG(active_seconds), 1) AS avg_seconds_per_session,
  ROUND(AVG(avg_fps), 1) AS mean_fps
FROM sessions;
```

**Daily activity:**

```sql
SELECT
  substr(started_at, 1, 10) AS day,
  COUNT(*) AS sessions,
  SUM(CASE WHEN device = 'phone' THEN 1 ELSE 0 END) AS phone_sessions,
  ROUND(SUM(active_seconds) / 60.0, 1) AS active_minutes
FROM sessions
GROUP BY day
ORDER BY day DESC;
```

**Most played worlds & event counts:**

```sql
SELECT type, world, COUNT(*) AS count
FROM events
GROUP BY type, world
ORDER BY count DESC;
```

**Avalanches, impacts, burials, and completed runs:**

```sql
SELECT type, COUNT(*) AS count
FROM events
WHERE type IN ('avalanche', 'avalanche_caught', 'burial', 'impact', 'goal_reached')
GROUP BY type
ORDER BY count DESC;
```

**Recent sessions:**

```sql
SELECT started_at, device, country, last_world, last_mode,
       ROUND(active_seconds, 1) AS active_s, avg_fps, events_count
FROM sessions
ORDER BY last_seen_at DESC
LIMIT 20;
```

---

## Observability & Logs

[cloudflare.config.ts](cloudflare.config.ts) enables Workers Logs, Issues, and 5%-sampled Traces.

Stream live Worker logs from the terminal:

```sh
npx cf observability tail --worker vtour
```

Or view Logs, Traces, and Issues in the Cloudflare Dashboard under **Compute (Workers) → `vtour` → Observability**.

---

## Custom Domain (Optional)

To serve VSkitour on your own domain instead of `vtour.clynamen.workers.dev`:

1. Add your domain to Cloudflare DNS.
2. In the Cloudflare Dashboard, open **Workers & Pages → `vtour` → Settings → Domains & Routes → Add → Custom Domain** (or configure `routes` in [cloudflare.config.ts](cloudflare.config.ts)).
