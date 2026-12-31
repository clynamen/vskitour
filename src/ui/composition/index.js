// @ts-check
// Composition root: creates and wires every runtime controller (game modes,
// input, telemetry, HUD, world, avalanches, lazy features, frame loop) and runs
// startup through frameLoop.start(). main.js retains the boot phase (scene,
// session, core assets, loading-screen progress) and awaits composeRuntime()
// once the assets are ready.
//
// The implementation is split across sibling modules:
//   - controllers.js — core runtime controller creation and wiring
//   - features.js    — lazy feature wrapper creation (Studio, Tutorial, etc.)
//   - frames.js      — frame loop and per-frame controller creation
//   - startup.js     — initial world load and post-load startup sequence
//   - types.js       — shared type definitions (no runtime exports)
//
// Creation order is behavior-critical and matches the former main.js top-level
// sequence exactly: gameModes is created BEFORE bindControls; appVisibility is
// created exactly once and injected into bindControls/telemetry/sound/Buried
// Search; cameraRig (created in main.js's boot phase) already exists before hud
// and receives its transition callback immediately after hud is constructed;
// skier → hud → riskUI → avalanches → world are assigned in that order; the
// lazy features (studio, tutorial, freeCam, pathEditor, buriedSearch) are
// created after world.selectReal; the frame loop is created last, then startup
// runs and frameLoop.start() begins.
//
// Late-bound controllers: several factories receive closures that read
// controllers assigned later (e.g. bindControls reads skier/hud/avalanches).
// composeControllers installs input callbacks before the first map loads.
// They read late-bound controller locals and the feature slots populated
// after loadInitialWorld. Boot-phase factories use explicit write-once
// bindings instead of a shared nullable refs object: the camera callback is
// bound after hud, multiplayer FX after avalanches, and the perf controller
// set after world. Each binding is installed synchronously at the same point
// where the old refs were populated, before the first map-load await.

import { composeControllers } from './controllers.js'
import { composeFeatures } from './features.js'
import { composeFrames } from './frames.js'
import { loadInitialWorld, startTour } from './startup.js'

/** @typedef {import('./types.js').CompositionDeps} CompositionDeps */
/** @typedef {import('./types.js').FeatureSlots} FeatureSlots */

/**
 * Wires all runtime controllers and starts the application. Called exactly
 * once from main.js after the boot phase completes.
 *
 * @param {CompositionDeps} deps boot-phase objects created by main.js
 */
export async function composeRuntime(deps) {
  // Inputs are live during the first map load. Publish views only after
  // the world and their dependencies exist.
  /** @type {FeatureSlots} */
  const slots = {
    tutorial: null,
    studio: null,
    freeCam: null,
    pathEditor: null,
    buriedSearch: null,
  }
  const controllers = composeControllers(deps, slots)
  await loadInitialWorld(controllers.world, deps.session, deps.loader)
  const features = composeFeatures(deps, controllers)
  Object.assign(slots, features)
  const frameLoop = composeFrames(deps, controllers, features)
  await startTour(deps, controllers, features, frameLoop)
}
