// @ts-check
// Minimal structural interfaces for the render-owned facades consumed by the
// typed (// @ts-check) UI controllers.
//
// The render modules that produce these facades (src/render/*) are largely
// untyped. `ReturnType<typeof import(...)>` queries — against render modules
// and UI factories alike — yield "open" inferred object types in this
// zero-bundler JSDoc setup: known members are checked, but reads of unknown
// members produce no diagnostic (JS expando semantics), so a member-name typo
// stays invisible through them. Each facade is therefore declared structurally
// here as a CLOSED type, capturing ONLY the members the typed consumers
// actually call, so typos in those calls become compile errors. The `three`
// module is ambient-untyped (types/env.d.ts), so Three.js sub-objects
// (Vector3, Group, OrbitControls target, …) are declared as `any` members —
// their presence is checked, their internals are not force-fit.
//
// This module exports nothing at runtime. It is referenced only through JSDoc
// `import()` type queries, which the module-graph checker (es-module-lexer via
// source/module-refs.mjs) skips as comments — so it adds no runtime import
// edges and cannot introduce a cycle. `src/sim/` never imports it.

/** A plain {x, y, z} point, as passed to Vector3.copy and returned by pose samplers. */
/** @typedef {{x: number, y: number, z: number}} Vec3Like */

/**
 * Skier feet position (a Three.Vector3).
 * @typedef {object} FeetFacade
 * @property {number} x
 * @property {number} y
 * @property {number} z
 * @property {(v: Vec3Like) => any} copy
 * @property {() => any} clone
 */

/**
 * Snow progress offset (a Three.Vector2-like {x, y}).
 * @typedef {object} OffsetFacade
 * @property {number} x
 * @property {number} y
 * @property {(x: number, y: number) => any} set
 * @property {() => any} clone
 */

/**
 * Ski-track grooves (snow.tracks).
 * @typedef {object} TracksFacade
 * @property {() => void} interrupt
 * @property {() => void} reset
 * @property {() => any} snapshot
 * @property {(snap: any) => void} restore
 */

/**
 * Snow-ledger layers (snow.ledger). The layer grids (bed/moving/deposit/recent)
 * are custom ChunkLayer/BoxLayer classes (src/sim/snow-grid.js) — declared `any`
 * rather than force-fit; only their presence is checked.
 * @typedef {object} LedgerFacade
 * @property {number} revision
 * @property {any} bed
 * @property {any} moving
 * @property {any} deposit
 * @property {any} recent
 * @property {(x: number, z: number) => number} thickness
 * @property {(x: number, z: number) => number} depth
 */

/**
 * Sun/shadow light rig (snow.lights).
 * @typedef {object} LightsFacade
 * @property {{visible: boolean, shadow: {camera: {right: number}}}} far
 * @property {{shadow: {camera: {right: number}}}} near
 * @property {() => void} bindScene
 */

/**
 * Terrain/renderer facade — the return of `landscape()` (src/render/terrain.js).
 * Only the members the typed UI consumers call (including the material/texture
 * maps destructured by the Studio's `development()` when the facade is passed).
 * @typedef {object} SnowFacade
 * @property {OffsetFacade} offset
 * @property {TracksFacade} tracks
 * @property {LedgerFacade} ledger
 * @property {LightsFacade} lights
 * @property {(x: number, z: number) => number} height
 * @property {(x: number, z: number) => number} cover
 * @property {(x: number, z: number) => number} change
 * @property {() => void} follow
 * @property {(x?: number, z?: number) => void} refreshDepth
 * @property {(grade: number) => void} pitch
 * @property {(dx: number, dz: number) => void} glide
 * @property {(distance: number, heading: number) => void} move
 * @property {(dt: number, flow: any) => void} moveRocks
 * @property {(tour: any) => void} generate
 * @property {(show: boolean) => void} route
 * @property {(name: string) => void} conditions
 * @property {(mode: number) => void} show
 * @property {(wind: any) => void} setWind
 * @property {(factors: any) => void} setRiskFactors
 * @property {(key: string, mode: number) => void} setRiskLayer
 * @property {any} cameraGround
 * @property {any} contact
 * @property {any} rockHit
 * @property {any} riskMap
 * @property {any} mountainMesh
 * @property {any} rockMaterial
 * @property {any} rockTexture
 * @property {any} snowMaps
 * @property {any} hutMaps
 */

/**
 * Attached methods of the skier rig facade (see StrideFacade).
 * @typedef {object} StrideMethods
 * @property {any} root skier scene root (Three.Group); `.visible` is toggled
 * @property {(look: any) => void} setLook
 * @property {() => any} capture pose-blend capture for mode transitions
 * @property {(kick: any, onImpact: any, snow: any) => any} ragdoll fall pose sampler factory
 * @property {(tracks: any, offset: any, pressure: number, height: any, support?: number) => void} trace
 * @property {(height: number) => void} support
 * @property {(height: any) => void} settle
 * @property {(out: any, height: any) => void} contacts
 * @property {() => any} probes
 */

/**
 * Skier rig facade — the return of `tourer()` (src/render/skier.js): a callable
 * pose function `stride(t, state, fall?, offset?)` with attached methods.
 * @typedef {((t: number, state: any, fall?: number, offset?: number) => any) & StrideMethods} StrideFacade
 */

/**
 * One NPC companion rig instance (from `stride.companion()`).
 * @typedef {object} CompanionFacade
 * @property {any} root scene root (Three.Group)
 * @property {(enabled: boolean) => void} setShadow
 * @property {(look: any) => void} setLook
 * @property {(phase: number, state: any, height: any, near?: boolean) => void} update
 */

/**
 * Companion rig factory — a `tourer()` return used as `companionRig`.
 * @typedef {object} CompanionRigFacade
 * @property {(color?: any) => CompanionFacade} companion
 */

/**
 * Powder/spray FX facade — the return of `powder()` (src/render/powder.js).
 * @typedef {object} EffectsFacade
 * @property {(enabled: boolean) => void} reset
 * @property {(run: any, dt: number, dx: number, flight?: boolean, impact?: number) => void} advance
 * @property {(contact: any, height: any, dt: number, dx: number, dz: number, walking: boolean, phase: number, impact?: number) => void} climb
 */

/**
 * Avalanche render facade — the return of `avalanche()` (src/render/avalanche.js).
 * `trigger`/`advance` return the live slide/event objects (or undefined); those
 * are intentionally `any` here — they are handed to untyped sim/render params.
 * @typedef {object} SlideFXFacade
 * @property {(degrees: number, feet: any, yaw: number, options: any) => any} trigger
 * @property {(dt: number, draw?: boolean) => any} advance
 * @property {() => void} stop
 * @property {(feet: any, fallen: any) => void} focusSkier
 * @property {any} flow read-only transport flow sampler
 */

/**
 * 3D inclinometer gauge facade — the return of `inclinometer()` (src/render/inclinometer.js).
 * @typedef {object} GaugeFacade
 * @property {(feet: any, degrees: number, show: boolean, camera: any) => any} update returns the world anchor or null
 */

/**
 * Wind/spindrift FX facade — the return of `spindrift()` (src/render/spindrift.js).
 * @typedef {object} WeatherFacade
 * @property {(tour: any) => void} reset
 */

/**
 * Gameplay camera facade (a Three.PerspectiveCamera). Only scalar/method
 * members are declared; `position` (a full Vector3) is `any` — force-fitting
 * the untyped Vector3 surface is out of scope.
 * @typedef {object} CameraFacade
 * @property {number} far
 * @property {number} near
 * @property {number} aspect
 * @property {number} fov
 * @property {any} position
 * @property {() => void} updateProjectionMatrix
 * @property {() => void} updateMatrixWorld
 * @property {() => any} clone
 */

/**
 * Scene facade (a Three.Scene). Only `add` is called on the injected scene.
 * @typedef {object} SceneFacade
 * @property {(...objects: any[]) => any} add
 */

/**
 * Shared canvas and frame presentation API.
 * @typedef {object} PresentationFacade
 * @property {ReturnType<typeof import('../sim/debug-state.js').createDebugState>} [debugState]
 * @property {ReturnType<typeof import('../sim/graphics.js').lodPreferences>} [lodPrefs]
 * @property {any} domElement the graphics canvas
 * @property {(scene: any, camera: any) => void} present
 */

/**
 * Gameplay OrbitControls facade. Only the members the typed consumers touch.
 * @typedef {object} ControlsFacade
 * @property {boolean} enabled
 * @property {any} target
 */

/**
 * Gameplay camera rig facade — the return of `createCameraRig()`
 * (src/ui/camera-rig.js). Declared structurally because
 * `ReturnType<typeof import(...)>` falls back to `any`.
 * @typedef {object} CameraRigFacade
 * @property {() => void} reset
 * @property {() => any} captureOrbit
 * @property {(savedOrbit: any, blend: any) => void} beginModeTransition
 */

// --- Controller facades (closed structural types for UI factories) ---
// Same doctrine as the render facades above: the factory return types are
// "open" inferred objects, so these closed typedefs are what make member-name
// typos in the typed consumers compile errors.

/** @typedef {import('../sim/session.js').ImpactContact} ImpactContact */
/** @typedef {import('../sim/session.js').TourTerrain} TourTerrain */
/** @typedef {import('./app-visibility.js').AppVisibility} AppVisibility */
/** @typedef {import('./controls.js').DriveController} DriveController */

/**
 * Skier maneuver controller — the return of `createSkierController()`
 * (src/ui/skier-controller.js). Members read by skier-simulator.js and
 * hud-panel.js.
 * @typedef {object} SkierFacade
 * @property {() => number} uphillBearing
 * @property {(deg: number, heading: number) => any} motionState
 * @property {() => void} tourStride
 * @property {() => void} finishJump
 * @property {() => any} jumpVelocity
 * @property {() => void} syncJumpUI
 * @property {() => void} cancelKick
 * @property {(next: number) => void} setDirection
 * @property {() => void} stopFollowing
 * @property {(input: {forward?: boolean, steer?: number, brake?: boolean}, dt: number, realDt: number) => void} driveAscent
 */

/**
 * Avalanche likelihood UI — the return of `createRiskUI()` (src/ui/risk-ui.js).
 * @typedef {object} RiskUIFacade
 * @property {(allowTrigger?: boolean) => void} sampleSnow
 */

/**
 * Avalanche controller — the return of `createAvalancheController()`
 * (src/ui/avalanche-controller.js).
 * @typedef {object} AvalanchesFacade
 * @property {() => void} releaseSkier
 * @property {(contact: ImpactContact) => void} reportImpact
 * @property {(event: any, impact?: any) => void} catchSkier
 * @property {() => void} endRun
 * @property {(x: number, z: number, inward: number) => void} fallContact
 */

/**
 * World controller — the return of `createWorldController()`
 * (src/ui/world-controller.js).
 * @typedef {object} WorldFacade
 * @property {(dt: number) => void} advanceParty
 */

/**
 * Tour collisions — the return of `createTourCollisions()`
 * (src/ui/tour-collisions.js).
 * @typedef {object} CollisionsFacade
 * @property {(oldX: number, oldZ: number, dt: number, clearance?: number) => void} followTour
 */

/**
 * Lazy tutorial wrapper — the return of `createLazyTutorial()`
 * (src/ui/lazy-features.js), not the loaded bridge instance.
 * @typedef {object} TutorialFacade
 * @property {{forward: boolean, steer: number, brake: boolean} | null} demoDrive synthetic drive input while a tutorial demo runs
 */

/**
 * Performance harness — the return of `createPerfHarness()`
 * (src/ui/perf-harness.js).
 * @typedef {object} PerfFacade
 * @property {{forward: boolean, steer: number, brake: boolean} | null} drive synthetic drive input while a perf scenario runs
 */

// --- Lazy-feature app adapters ---
/** @typedef {import('./tour-snapshot.js').TourSnapshotBoundary} TourSnapshotBoundary */
// The objects composition.js builds for createLazyTutorial()/createLazyBuriedSearch()
// and the loaded bridges consume (createTutorialBridge(app) /
// createBuriedSearch(app)). Declared closed so a key typo in the adapter
// literal becomes a compile error. Controller-valued members keep the open
// factory return types the bridges declare for them; render members use the
// closed facades above.

/**
 * Tutorial app adapter (mirrors the app contract of src/ui/tutorial/bridge.js).
 * @typedef {object} TutorialApp
 * @property {SceneFacade} scene
 * @property {PresentationFacade} graphics
 * @property {CameraFacade} camera
 * @property {ControlsFacade} controls gameplay OrbitControls
 * @property {SnowFacade} snow terrain/renderer facade
 * @property {SlideFXFacade} slideFX avalanche render facade
 * @property {StrideFacade} stride skier rig
 * @property {DriveController} drive
 * @property {ReturnType<typeof import('./risk-ui.js').createRiskUI>} riskUI
 * @property {ReturnType<typeof import('../sim/session.js').createSkierSession>} session
 * @property {TourSnapshotBoundary} tourSnapshot capture/restore port for the previous tour
 * @property {() => void} exitFreeCam
 * @property {(next: TourTerrain | null) => void} startWorld
 * @property {() => void} clearEvent
 * @property {(value: boolean, animate?: boolean) => void} switchMode
 * @property {(speed: number) => void} setPlayback
 * @property {() => void} cancelKick
 * @property {() => void} readSurface
 * @property {() => void} updatePanel
 * @property {() => number} uphillBearing
 * @property {() => void} kick
 * @property {(input: {forward?: boolean, steer?: number, brake?: boolean}, dt: number, realDt: number) => void} driveAscent
 * @property {(kind: string, manualTrigger?: boolean, assessment?: any, remote?: any, contact?: any) => void} triggerSlide
 * @property {(enabled: boolean) => void} controlMode
 * @property {(value: boolean) => void} setManualFlag
 * @property {() => void} reset
 */

/**
 * Buried Search app adapter (mirrors the app contract of src/ui/buried-search.js).
 * @typedef {object} BuriedSearchApp
 * @property {ReturnType<typeof import('../sim/session.js').createSkierSession>} session
 * @property {TourSnapshotBoundary} tourSnapshot capture/restore port for the previous tour
 * @property {SnowFacade} snow terrain/renderer facade
 * @property {ReturnType<typeof import('./world-controller.js').createWorldController>} world
 * @property {ReturnType<typeof import('./skier-controller.js').createSkierController>} skier
 * @property {ReturnType<typeof import('./hud-panel.js').createHudPanel>} hud
 * @property {ReturnType<typeof import('./camera-rig.js').createCameraRig>} cameraRig
 * @property {SceneFacade} scene
 * @property {DriveController} drive
 * @property {SlideFXFacade} slideFX avalanche render facade
 * @property {ReturnType<typeof import('./avalanche-controller.js').createAvalancheController>} avalanches
 * @property {ReturnType<typeof import('./multiplayer.js').createMultiplayer>} multiplayer
 * @property {ReturnType<typeof import('./telemetry.js').createTelemetry>} telemetry
 * @property {{waitingToStart?: boolean}} loader
 * @property {() => {active?: boolean} | null | undefined} getTutorial
 * @property {() => {active?: boolean} | null | undefined} getStudio
 * @property {() => {active?: boolean} | null | undefined} getFreeCam
 * @property {AppVisibility} [appVisibility] shared visibility coordinator
 * @property {ReturnType<typeof import('./sound-preference.js').createSoundPreference>} [soundPreference]
 *   shared sound preference store
 * @property {() => number} [now] injectable round clock (seconds) for integration tests
 */

export {}
