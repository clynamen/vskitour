// @ts-check
// Frame loop creation for the composition root. Creates the skier simulator,
// sound mixer, arrival tracker, frame presentation, gameplay frame, and the
// top-level frame loop that drives the renderer animation cycle.

import { createArrivalTracker } from '../frame-arrival.js'
import { createGameplayFrame } from '../frame-gameplay.js'
import { createAmbientTick, createFrameLoop } from '../frame-loop.js'
import { createFramePresentation } from '../frame-presentation.js'
import { locate } from '../minimap.js'
import { compact } from '../mobile.js'
import { createSkierSimulator } from '../skier-simulator.js'
import { createSound } from '../sound.js'

/** @typedef {import('./types.js').CompositionDeps} CompositionDeps */

/**
 * Creates the frame loop and all per-frame controllers.
 *
 * @param {CompositionDeps} deps boot-phase objects created by main.js
 * @param {ReturnType<typeof import('./controllers.js').composeControllers>} controllers wired runtime controllers
 * @param {ReturnType<typeof import('./features.js').composeFeatures>} features lazy feature wrappers
 */
export function composeFrames(deps, controllers, features) {
  const {
    session: s,
    camera,
    scene,
    cameraRig,
    snow,
    graphics,
    stride,
    labelPeaks,
    perf,
    multiplayer,
    weather,
    loader,
    slideFX,
    effects,
    feet,
  } = deps
  const {
    appVisibility,
    soundPreference,
    telemetry,
    hud,
    world,
    riskUI,
    avalanches,
    mobile,
    collisions,
    drive,
    skier,
  } = controllers
  const { studio, tutorial, freeCam, pathEditor, buriedSearch } = features

  const simulator = createSkierSimulator({
    session: s,
    snow,
    slideFX,
    stride,
    effects,
    feet,
    compact,
    drive,
    skier,
    hud,
    riskUI,
    avalanches,
    world,
    collisions,
    tutorial,
    perf,
  })

  const sound = createSound({ appVisibility, soundPreference })
  const updateArrival = createArrivalTracker({
    session: s,
    camera,
    snow,
    telemetry,
    hud,
    compact,
    locate,
  })
  const presentation = createFramePresentation({
    session: s,
    scene,
    camera,
    cameraRig,
    graphics,
    snow,
    stride,
    labelPeaks,
    perf,
    telemetry,
    multiplayer,
    hud,
    world,
    updateArrival,
  })
  const gameplay = createGameplayFrame({
    session: s,
    simulator,
    sound,
    tutorial,
    cameraRig,
    perf,
    snow,
    camera,
    weather,
    riskUI,
    graphics,
    renderFrame: presentation.renderFrame,
    avalanches,
    mobile,
    hud,
  })
  return createFrameLoop({
    session: s,
    graphics,
    loader,
    telemetry,
    mobile,
    tickAmbient: createAmbientTick(snow, riskUI, collisions),
    studio,
    pathEditor,
    tutorial,
    freeCam,
    buriedSearch,
    sound,
    gameplay,
    presentation,
  })
}
