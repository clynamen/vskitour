# VSkitour Design Document

VSkitour is an interactive 3D ski touring, backcountry travel, and avalanche awareness simulation built with **vanilla ES modules** and **Three.js** on the client, backed by a single **Cloudflare Worker** for drop-in multiplayer and anonymous telemetry. It runs both online and fully offline as an installable Progressive Web App (PWA).

This document is the architectural map of the repository. Follow the linked subsystem documents before modifying code in those areas.

## System Overview

```mermaid
flowchart LR
  subgraph Client["Browser Client (Vanilla ES Modules + Three.js)"]
    HTML["index.html + CSS"] --> Main["src/main.js"]
    Main --> Sim["src/sim/ (Pure Simulation)"]
    Main --> Render["src/render/ (Three.js Scene & Shaders)"]
    Main --> UI["src/ui/ (HUD, Controls, Lazy Labs & Tutorial)"]
    Main --> I18N["src/i18n/ (Lazy Locales)"]
    SW["sw.js (Service Worker Precache & Maps Cache)"] -. "Offline & Cache" .-> HTML
  end

  subgraph Edge["Cloudflare Worker (worker/index.js)"]
    Assets["Static Assets (dist/)"]
    DO["TourRoom Durable Object (WebSocket Multiplayer)"]
    D1["D1 Database (vtour-telemetry)"]
  end

  HTML --> Assets
  UI -- "WSS /api/multiplayer" --> DO
  UI -- "POST /api/events" --> D1
```

## Subsystem Design Documents

Read the relevant document(s) below before making changes to a subsystem:

| Document                                                                  | Scope                                                                                                                                                                                                      | Read before changing...                                                                                                                                                         |
| ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Simulation & Physics](design/simulation.md)                              | Session state machine, ascent/descent kinematics, kick turns, jumps, snowpack & piste grading, avalanche physics & snow ledger, avalanche likelihood & remote triggering, generated mountains, auto-follow | `src/sim/**`, `test/slope.test.js`, `test/avalanche.test.js`, `test/likelihood.test.js`, `test/skier.test.js`, `test/session.test.js`                                                                      |
| [Rendering & World Pipeline](design/rendering.md)                         | WebGL/HDR lens pipeline, graphics presets, terrain & snow surface/tracks, Real Tour maps (DEM, forests, rocks, resorts, horizon/peaks), procedural skier rig, wind/powder/avalanche FX                     | `src/render/**`, `src/ui/graphics-runtime.js`, `test/real.test.js`, `test/forest-rocks.test.js`, `test/graphics.test.js`                                                        |
| [UI, Tutorial, Studio & i18n](design/ui-and-features.md)                  | Main HUD orchestration, desktop/mobile controls, lazy-loaded Development Studio labs, 5-chapter interactive Tutorial, risk/minimap/roster/legal overlays, lazy i18n, perf harness                          | `src/main.js`, `src/ui/**`, `src/i18n/**`, `index.html`, `slope.css`, `mobile.css`, `test/tutorial.test.js`, `test/speed-view.test.js`, `test/controls.test.js`, `test/risk-ui.test.js`, `test/i18n.test.js`                                          |
| [Draw Path](design/draw-path.md) | Terrain, route editing, round-trip scoring, reference search and force-press trials | `src/sim/path-*.js`, `src/ui/path-*.js`, `src/render/path-sandbox.js`, `test/path.test.js` |
| [Buried Search](design/buried-search.md) | Single-player avalanche-transceiver search mode: seeded scenario, LVS field model, round clock/scoring, field-view aids, tour save/restore | `src/sim/lvs.js`, `src/sim/buried-search.js`, `src/sim/buried-scenario.js`, `src/ui/buried-search.js`, `src/render/buried-field.js`, `test/buried-search.test.js` |
| [Backend, Multiplayer & Telemetry](design/backend-and-multiplayer.md)     | Cloudflare Worker routing, `TourRoom` SQLite Durable Object WebSocket protocol, pose/avalanche FX sanitization, D1 telemetry ingestion & retention, local analytics dashboard                              | `worker/index.js`, `src/ui/multiplayer.js`, `src/ui/roster-ui.js`, `src/ui/telemetry.js`, `migrations/**`, `analytics/**`, `test/multiplayer.test.js`, `test/telemetry.test.js` |
| [Build, Offline PWA & Quality Gates](design/build-offline-and-quality.md) | Zero-bundler staging, transitive `?v=<hash>` stamping, Service Worker precache & map caching, map generation scripts, Biome/TypeScript/pre-commit hooks, static contract tests                             | `source/**`, `sw.js`, `biome.json`, `tsconfig.json`, `types/**`, `.githooks/**`, `test/contracts.test.js`, `test/build.test.js`, `package.json`, `cloudflare.config.ts`                               |

Related operational docs at the repository root:

- [README.md](../README.md) — user-facing controls, game mechanics, and local dev commands.
- [DEPLOYMENT.md](../DEPLOYMENT.md) — Cloudflare Worker deployment, D1 setup, and observability.
- [RESOURCES.md](../RESOURCES.md) — elevation datasets, map sources, and asset provenance.

## Core Architectural Invariants

These invariants are enforced across the codebase (and checked automatically by `npm test`):

1. **Zero-bundler browser runtime:** Client files under `src/` execute directly as native ES modules in the browser via the import map in `index.html`. Production deploys stage files into `dist/` with deterministic transitive `?v=<hash>` query stamps rather than bundling (`source/build.mjs`).
2. **Layered module hierarchy with zero circular imports:**
   - `src/sim/` — headless simulation, kinematics, physics, state, and terrain math. Imports only `three` math/noise primitives, the pure i18n core `src/i18n/core.js`, or other `src/sim/` modules (strictly isolated from `src/render/`, `src/ui/`, and `src/main.js`, enforced by `test/contracts.test.js`, which also walks the sim transitive import closure to keep the i18n browser bootstrap `src/i18n/i18n.js` unreachable). Never touches the DOM directly.
   - `src/render/` — Three.js meshes, shaders, materials, LODs, terrain/map loaders, and visual effects.
   - `src/ui/` — DOM controllers, input bindings, HUD widgets, lazy feature loaders, multiplayer client, telemetry client, Tutorial, Draw Path, and Development Studio labs.
   - `src/i18n/` — pure core (`core.js`: `createI18n()` isolated stores plus the default app-wide dictionary/language bindings, lazy locale loading, `t()`), browser bootstrap (`i18n.js`: language detection, persistence, DOM application, boot-time load), and lazy-loaded locale dictionaries (`en`, `de`, `it`).
   - `src/main.js` — entry point: boots the scene, session and core assets with loading-screen progress, then awaits the composition root.
   - `src/ui/composition/index.js` — composition root: creates and wires every runtime controller (game modes, input, HUD, world, avalanches, lazy features, frame loop) and starts the frame loop. Startup-menu binding lives in `src/ui/startup-menus.js`, pure tour-key mapping in `src/ui/tour-shortcuts.js`, and lazy features receive a narrow `tourSnapshot` capture/restore port rather than the wide runtime object. Boot-phase camera, perf and multiplayer factories receive explicit write-once bindings as their dependencies are constructed; there is no shared nullable `RuntimeRefs` object.
   - `test/contracts.test.js` asserts **zero circular ES module imports**, the allowed dependency direction for every runtime layer, and the injected feature snapshot boundary across `src/`.
3. **Offline-first PWA guarantee:** Every runtime file under `src/**/*.js` is discovered automatically by `source/manifest.mjs`, hash-stamped by `source/build.mjs`, and precached in `dist/sw.js`. Lazy-loaded features (`src/ui/lazy-features.js`, the locale loaders in `src/i18n/core.js`) **must** use explicit string-literal `import('./...')` calls so `source/module-refs.mjs` and the build can stamp them and the Service Worker can serve them offline.
4. **Centralized session state and mutations:** Mutable run/skier state lives in `createSkierSession()` (`src/sim/session.js`) and is shared across `src/main.js`, `src/ui/composition/index.js`, `src/ui/tutorial/bridge.js`, and `src/ui/perf-harness.js`. Production writers use its checked command/patch methods. `src/sim/session-snapshot.js` owns the pure versioned snapshot schema, cloning, capture and validation, while `session.js` retains every write and re-exports the schema constants.
5. **Static contracts & safe DOM:** All 3 locales must have identical key sets; every static `tr()`/`t()` key and `data-i18n*` attribute must exist in `i18n-en.js`; every hardcoded DOM ID queried in `src/` must exist in `index.html`. Prefer DOM APIs (`createElement`, `textContent`, `replaceChildren`) over `innerHTML` for dynamic UI.
6. **Fictional educational physics disclaimer:** Avalanche probabilities, runout scales, and grip limits are illustrative game parameters, never calibrated safety forecasts.

## Repository Layout

```text
.
├── AGENTS.md                 # Agent instructions and design-doc routing
├── index.html                # App shell, import map, HUD markup, dialogs
├── slope.css / mobile.css    # Desktop and compact touch layouts
├── sw.js                     # Service Worker template (stamped by build.mjs)
├── src/
│   ├── main.js               # Entry point: scene/session/core-asset boot, then awaits composition root
│   ├── sim/                  # Pure simulation & session state
│   ├── render/               # Three.js scene, shaders, maps, rig, FX
│   ├── ui/                   # Composition root (composition/index.js), HUD, runtime controllers, controls, Tutorial, Studio, Draw Path, MP, telemetry
│   └── i18n/                 # Lazy i18n core + en/de/it dictionaries
├── worker/index.js           # Cloudflare Worker (/api/events, /api/multiplayer, TourRoom DO)
├── source/                   # Staging build, manifest, syntax check, map/model Python scripts
├── assets/                   # Shared textures/GLB + per-map DEM/forest/resort/horizon data
├── migrations/               # Cloudflare D1 SQL schema
├── analytics/                # Local read-only telemetry & edge traffic dashboard
├── test/                     # Node built-in test runner suite
├── types/env.d.ts            # Ambient types for opt-in // @ts-check
└── docs/                     # This design documentation tree
```

## Checking design coverage

Run this read-only check from the repository root to find tracked source files, tests and hooks without a repository-relative path in the retained design docs. A path match helps locate an owner. Review the surrounding explanation against the code when responsibilities change.

```sh
python3 - <<'PY'
from pathlib import Path
import re
import subprocess

docs = [Path('docs/DESIGN.md')]
docs.extend(Path('docs/design').glob('*.md'))
text = '\n'.join(p.read_text() for p in docs)
extensions = {'.js', '.mjs', '.ts', '.py', '.sql', '.html', '.css'}
tracked = subprocess.check_output(['git', 'ls-files', '-z'], text=True).split('\0')
files = [p for p in tracked if Path(p).suffix in extensions or p.startswith('.githooks/')]
missing = [p for p in files if not re.search(r'(?<![\w.-])' + re.escape(p) + r'(?![\w.-])', text)]
print(f'{len(files)} files checked, {len(missing)} missing')
for path in missing:
    print(path)
raise SystemExit(bool(missing))
PY
```
