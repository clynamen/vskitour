# AGENTS.md

Instructions for AI coding agents working in the VSkitour repository.

## Required: Read the Related Design Document Before Making Changes

Before modifying code, **read [docs/DESIGN.md](docs/DESIGN.md) and the specific subsystem design document(s) relevant to the area you are changing**:

| Area you are changing                                                                                                                                                                | Read first                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| Overall architecture or cross-cutting refactors                                                                                                                                      | [docs/DESIGN.md](docs/DESIGN.md)                                                     |
| Simulation, kinematics, session state, snowpack, avalanches, likelihood, mountains (`src/sim/**`)                                                                                    | [docs/design/simulation.md](docs/design/simulation.md)                               |
| Three.js rendering, shaders, graphics presets, Real Tour maps, trees/rocks/resorts, skier rig (`src/render/**`, `src/ui/graphics-runtime.js`)                                        | [docs/design/rendering.md](docs/design/rendering.md)                                 |
| HUD, controls, mobile UI, Tutorial, Development Studio, lazy loaders, i18n, perf (`src/main.js`, `src/ui/**`, `src/i18n/**`, `index.html`, `*.css`)                                  | [docs/design/ui-and-features.md](docs/design/ui-and-features.md)                     |
| Cloudflare Worker, multiplayer `TourRoom` DO, telemetry D1, analytics dashboard (`worker/**`, `src/ui/multiplayer.js`, `src/ui/telemetry.js`, `migrations/**`, `analytics/**`)       | [docs/design/backend-and-multiplayer.md](docs/design/backend-and-multiplayer.md)     |
| Build staging, Service Worker offline caching, linting/typing, static contract tests (`source/**`, `sw.js`, `biome.json`, `tsconfig.json`, `.githooks/**`, `test/contracts.test.js`) | [docs/design/build-offline-and-quality.md](docs/design/build-offline-and-quality.md) |

When architectural boundaries, module ownership, wire protocols, or build invariants change, update the corresponding design document(s) in the same change so they stay accurate.

## Non-Negotiable Repository Invariants

1. **Zero-bundler native ES modules & offline play:**
   - Every dynamic import in `src/` (e.g., lazy-loaded features or locales) **must** use an explicit static string literal (`import('./module.js')`) so `source/build.mjs` stamps `?v=<hash>` onto it and `dist/sw.js` precaches it for offline play.
   - Any new runtime module under `src/**/*.js` is automatically discovered by `source/manifest.mjs` and precached by `npm run stage`.
2. **Zero circular imports:** Keep the dependency graph across `src/**/*.js` strictly acyclic (`src/sim/` stays DOM-free and headless-testable).
3. **i18n & DOM parity:**
   - Add every new translation key to all three locales (`src/i18n/i18n-en.js`, `src/i18n/i18n-de.js`, `src/i18n/i18n-it.js`).
   - Every hardcoded `$('id')` / `getElementById('id')` queried in `src/` must exist in `index.html`.
   - Prefer safe DOM APIs (`createElement`, `textContent`, `replaceChildren`) over `innerHTML` for dynamically generated UI.
4. **Adding Real Tour maps:** Use the `.agents/skills/add-map/SKILL.md` workflow and validate with `.agents/skills/add-map/scripts/check_map.mjs`.
5. **External Cloudflare resource naming:** Keep the existing `vtour` Worker, `vtour-telemetry` D1 database, and `TourRoom` Durable Object names intact (see [DEPLOYMENT.md](DEPLOYMENT.md)).

## Verification Commands

Run these before finishing changes:

- **Full test & contract suite:** `npm test` (runs `node source/check.mjs`, `npm run lint`, `npm run typecheck`, and `node --test test/*.test.js`).
- **Format & lint touched files:** `npx biome format --write <files>` and `npx biome lint <files>` (matches `.githooks/pre-commit`, enabled per clone via `npm run hooks`).
- **Offline staging check (when touching `src/`, `index.html`, `sw.js`, `source/`, or `assets/`):** `npm run stage` and verify `dist/sw.js` precaches all new/updated modules.
