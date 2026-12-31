// @ts-check
// Shared type definitions for the composition root modules.
// This module exports nothing at runtime — it is referenced only through
// JSDoc import() type queries.

/** @typedef {import('../facade-types.js').SceneFacade} SceneFacade */
/** @typedef {import('../facade-types.js').CameraFacade} CameraFacade */
/** @typedef {import('../facade-types.js').GaugeFacade} GaugeFacade */
/** @typedef {import('../facade-types.js').CompanionRigFacade} CompanionRigFacade */
/** @typedef {import('../facade-types.js').SlideFXFacade} SlideFXFacade */
/** @typedef {import('../facade-types.js').FeetFacade} FeetFacade */
/** @typedef {import('../facade-types.js').EffectsFacade} EffectsFacade */

/**
 * @typedef {object} FeatureSlots
 * @property {ReturnType<typeof import('../free-camera.js').createFreeCamera> | null} freeCam
 * @property {ReturnType<typeof import('../lazy-features.js').createLazyTutorial> | null} tutorial
 * @property {ReturnType<typeof import('../lazy-features.js').createLazyStudio> | null} studio
 * @property {ReturnType<typeof import('../lazy-features.js').createLazyBuriedSearch> | null} buriedSearch
 * @property {ReturnType<typeof import('../lazy-features.js').createLazyPath> | null} pathEditor
 */

/**
 * Boot-phase dependencies created by main.js and passed to composeRuntime().
 * @typedef {object} CompositionDeps
 * @property {ReturnType<typeof import('../loading.js').createLoader>} loader
 * @property {SceneFacade} scene Three.Scene
 * @property {CameraFacade} camera Three.PerspectiveCamera
 * @property {ReturnType<typeof import('../graphics-runtime.js').createGraphicsRuntime>} graphics
 * @property {ReturnType<typeof import('../../sim/session.js').createSkierSession>} session
 * @property {ReturnType<typeof import('../camera-rig.js').createCameraRig>} cameraRig
 * @property {ReturnType<typeof import('../peak-labels.js').peakLabels>} labelPeaks peak-label projector from ui/peak-labels.js
 * @property {ReturnType<typeof import('../../render/terrain.js').landscape>} snow terrain/renderer facade — open inferred type: the closed SnowFacade does not fit the frame-* consumers, which declare the open landscape type
 * @property {GaugeFacade} gauge inclinometer facade from render/inclinometer.js
 * @property {ReturnType<typeof import('../perf-harness.js').createPerfHarness>} perf
 * @property {Awaited<ReturnType<typeof import('../../render/skier.js').tourer>>} stride skier rig — open inferred type: the closed StrideFacade does not fit the frame-presentation consumer
 * @property {CompanionRigFacade} companionRig NPC rig factory from render/skier.js
 * @property {ReturnType<typeof import('../multiplayer.js').createMultiplayer>} multiplayer
 * @property {SlideFXFacade} slideFX avalanche render facade from render/avalanche.js
 * @property {FeetFacade} feet skier feet Vector3
 * @property {EffectsFacade} effects powder facade from render/powder.js
 * @property {ReturnType<typeof import('../../render/spindrift.js').spindrift>} weather spindrift facade — open inferred type: the closed WeatherFacade does not fit the frame-gameplay consumer
 */

export {}
