import { bindings, defineConfig, exports, triggers } from 'cf/config'
import { requireCloudflareEnv } from './source/cloudflare-env.mjs'
import * as entrypoint from './worker/index.js' with { type: 'cf-worker' }

const d1DatabaseId = requireCloudflareEnv('CLOUDFLARE_D1_DATABASE_ID')

export default defineConfig({
  worker: {
    name: 'vtour',
    entrypoint,
    compatibilityDate: '2026-12-28',
    compatibilityFlags: ['nodejs_compat'],
    // Guarantees the 90-day telemetry retention prune even when /api/events
    // receives no traffic (the ingestion-path prune is opportunistic).
    triggers: [triggers.scheduled({ schedule: '0 */6 * * *' })],
    assets: {
      runWorkerFirst: ['/api/*'],
    },
    exports: {
      TourRoom: exports.durableObject({ storage: 'sqlite' }),
    },
    observability: {
      enabled: true,
      logs: { enabled: false },
      traces: { enabled: false },
      issues: { enabled: true },
    },
    env: {
      ASSETS: bindings.assets(),
      DB: bindings.d1({
        id: d1DatabaseId,
        name: 'vtour-telemetry',
      }),
      ROOMS: bindings.durableObject({
        worker: 'vtour',
        exportName: 'TourRoom',
      }),
    },
  },
})
