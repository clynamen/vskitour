// Shared integration fixture for Buried Search controller-level tests.
//
// Real modules under test: the skier session (src/sim/session.js), the round
// state machine (src/sim/buried-search.js — its clock is injected in seconds
// through the controller's round-factory `now` option), the seeded scenario
// (src/sim/buried-scenario.js), the LVS receiver, the snow ledger
// (src/sim/snow-ledger.js), the ski tracks (src/render/tracks.js), the frame
// loop (src/ui/frame-loop.js, with setAnimationLoop captured) and the mode
// controller (src/ui/buried-search.js) itself.
//
// Stubbed at their boundaries: the DOM (document, window, localStorage —
// installed before the controller module is imported; document.hidden and
// visibilitychange are drivable through the fixture's setHidden helper), audio (no
// AudioContext, so beeps no-op), rendering (scene stub; field overlays stay
// 'off'), network (multiplayer and telemetry recorders) and the controller's
// injected app deps (world, snow follow/refresh, skier, cameraRig, camera,
// drive, slideFX, avalanches, stride, loader, HUD). The HUD stub mirrors the
// real hud-panel session mutations (setPlayback / controlMode / switchMode /
// restoreSpeed / the playback override) so save/restore assertions stay
// meaningful; the world stub mirrors the real world controller faithfully —
// startWorld resets the ledger and tracks, regenerates the player look and the
// party NPC looks and syncs the room at the end unless the caller passes
// syncRoom: false, and syncMultiplayerWorld applies the real eligibility rule
// (search/loading/inspecting/tutorial stay out) while recording the world state
// (including the player and party NPC looks) at join time —
// and the slideFX stub settles a token debris cell plus a revision bump like the
// real slide replay. The real frame presentation is wired over recording
// facades so tests can publish the first pose after an exit. No real sleeps: a fake second clock drives the round
// while explicit millisecond timestamps drive frames. All installed globals
// are restored via t.after, even when an assertion fails.

import * as T from 'three'
import { createBuriedScenario } from '../../src/sim/buried-scenario.js'
import { createSkierSession } from '../../src/sim/session.js'
import { setRunningState } from '../../src/ui/hud-panel.js'
import { snowLedger } from '../../src/sim/snow-ledger.js'
import { skiTracks } from '../../src/render/tracks.js'
import { createAppVisibility } from '../../src/ui/app-visibility.js'
import { createFrameLoop } from '../../src/ui/frame-loop.js'
import { createGameModes } from '../../src/ui/game-modes.js'
import { createWorldSelection } from '../../src/ui/world-selection.js'
import { createTourSnapshotBoundary } from '../../src/ui/tour-snapshot.js'
import { stubClassList, stubElement } from './dom-stub.js'

/** Math.random is stubbed to this value, fixing the controller's scenario seed. */
export const FIXED_RANDOM = 0.5
/** Seed the controller derives from FIXED_RANDOM (1000 + floor(r * 9000)). */
export const FIXED_SEED = 1000 + Math.floor(FIXED_RANDOM * 9000)
/** Avalanche-size slider value preset on #bsSize before the controller loads. */
export const SCENARIO_SIZE = 2

/** Deterministic monotonic clock in seconds (the round's `now` option). */
export function fakeClock(start = 0) {
  let t = start
  return {
    now: () => t,
    advance: (dt) => (t += dt),
    set: (value) => (t = value),
    get seconds() {
      return t
    },
  }
}

/** Snapshot the mutable ledger layers as non-zero [key, value] cells (mirrors the controller). */
export function ledgerSnapshot(ledger) {
  const snap = { revision: ledger.revision }
  for (const name of ['bed', 'moving', 'deposit', 'recent']) snap[name] = [...ledger[name]]
  return snap
}

/**
 * Build a controller-level Buried Search fixture. Installs the DOM globals
 * (restored via t.after), stubs Math.random for a fixed scenario seed, then
 * imports the real controller and wires it to the real session, round,
 * scenario, ledger, tracks and frame loop over the stubbed boundaries.
 * Does not enter the search — tests prepare state, then drive enter(),
 * frames, marks and HUD buttons themselves.
 *
 * With `options.mapLoad` (a controlled `(map, onProgress) => Promise` download
 * stub), the fixture additionally wires the REAL world selection
 * (src/ui/world-selection.js) and the REAL mode coordinator
 * (src/ui/game-modes.js) around the world stub: `world.startWorld` becomes the
 * selection's startWorld (which cancels any in-flight map request before
 * applying the world, exactly like the production world controller), and the
 * returned fixture exposes `modes` and `selection` so tests can request
 * user-facing world actions through the policy during a search.
 */
export async function createBuriedSearchFixture(t, options = {}) {
  const calls = {
    errors: [],
    join: [],
    joinSnapshots: [],
    startWorld: [],
    setDirection: [],
    setLook: [],
    setPartyLooks: [],
    npcSetLook: [],
    controlMode: [],
    setPlayback: [],
    switchMode: [],
    slideTrigger: [],
    slideAdvance: [],
    playbackOverride: [],
    poses: [],
    captureOrbit: 0,
    driveClear: 0,
    follow: 0,
    refreshDepth: 0,
    readSurface: 0,
    syncWorld: 0,
    cameraReset: 0,
    clearEvent: 0,
    finishJump: 0,
    stopFollowing: 0,
  }

  // --- Globals, installed before the controller module is imported ---
  const previous = {
    document: globalThis.document,
    window: globalThis.window,
    localStorage: globalThis.localStorage,
    random: Math.random,
    error: console.error,
  }
  const elements = new Map()
  const documentListeners = new Map()
  const documentStub = {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, stubElement(id))
      return elements.get(id)
    },
    body: { classList: stubClassList() },
    hidden: false,
    addEventListener(type, fn) {
      const list = documentListeners.get(type) ?? []
      list.push(fn)
      documentListeners.set(type, list)
    },
    removeEventListener(type, fn) {
      const list = documentListeners.get(type)
      if (list)
        documentListeners.set(
          type,
          list.filter((f) => f !== fn),
        )
    },
  }
  globalThis.document = documentStub
  globalThis.window = {}
  globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
  Math.random = () => FIXED_RANDOM
  console.error = (...args) => calls.errors.push(args)

  // The single shared visibility coordinator over the document stub — mirrors
  // production, where main.js creates one and injects it into every consumer.
  const appVisibility = createAppVisibility(documentStub)

  // The controller is created below (after the dynamic import); the closure
  // lets this t.after dispose it BEFORE the globals are restored, so
  // removeEventListener targets the same document stub that received the
  // addEventListener.
  let controller = null
  t.after(() => {
    controller?.dispose()
    appVisibility.dispose()
    for (const key of ['document', 'window', 'localStorage']) {
      if (previous[key] === undefined) delete globalThis[key]
      else globalThis[key] = previous[key]
    }
    Math.random = previous.random
    console.error = previous.error
  })

  const el = (id) => documentStub.getElementById(id)
  el('play').querySelector = () => ({ replaceChildren() {} })
  documentStub.createElementNS = () => ({ setAttribute() {} })
  el('bsSize').value = String(SCENARIO_SIZE)

  // --- Controllable clock (seconds) injected through the round's `now` option ---
  const clock = fakeClock(0)

  // --- Real session, ledger and tracks ---
  const s = createSkierSession()
  const ledger = snowLedger()
  const tracks = skiTracks()
  const originalTour = {
    real: false,
    id: 'fixture-tour',
    seed: 4242,
    sample: (x, z) => 100 + 0.4 * x - 0.2 * z,
  }
  s.tour = originalTour

  const events = []
  const telemetry = {
    track: (name, data) => events.push({ name, data }),
    tick: () => {},
    setFps: () => {},
  }

  const snow = {
    offset: new T.Vector2(0, 0),
    ledger,
    tracks,
    follow: () => calls.follow++,
    refreshDepth: () => calls.refreshDepth++,
    // Read-only surface queries the frame presentation makes while publishing.
    cull: () => {},
    contact: () => null,
    height: () => 0,
  }

  // The looks a world start regenerates (the real resetParty deals fresh
  // random player and party NPC looks); restore must override them with the
  // snapshotted looks.
  const REGENERATED_LOOK = { id: 'regenerated-look' }

  // Mirrors the real world controller's applyWorld: starting a world swaps the
  // tour, regenerates the mutable snow state (ledger layers + track tiles) and
  // the player and party NPC looks, and syncs the room at the end unless the
  // caller suppressed it (a search setup/restore passes syncRoom: false). When
  // the fixture opts into a controlled map load, the real world selection wraps
  // this as its applyWorld, so startWorld also cancels in-flight map requests
  // first.
  function applyWorld(tour, worldOptions = {}) {
    s.tour = tour
    ledger.reset()
    tracks.reset()
    calls.startWorld.push(tour)
    world.setPlayerLook(REGENERATED_LOOK)
    // The real resetParty deals fresh random NPC looks on every world start
    // and dresses each companion rig with one. The walker count is a pure
    // function of the tour (8 on real maps, otherwise 4; no tour, no party).
    // Regeneration assigns state directly — never through setPartyLooks, which
    // is the restore-path API.
    const walkers = tour && !tour.tutorial ? (tour.real ? 8 : 4) : 0
    world.npcLooks = Array.from({ length: walkers }, (_, i) => ({
      id: `regenerated-npc-${i}`,
    }))
    for (const look of world.npcLooks) calls.npcSetLook.push(look)
    if (worldOptions.syncRoom !== false) world.syncMultiplayerWorld()
  }

  const world = {
    playerLook: 0,
    // NPC looks the current world start dealt (mirrors the real controller's
    // resetParty state); the restore re-applies the snapshotted looks over them.
    npcLooks: [],
    // Mirrors the real world controller: one path assigns the look so
    // playerLook (read by pose publishing) always matches the rig.
    setPlayerLook(look) {
      world.playerLook = look
      calls.setLook.push(look)
    },
    // A copy, so a snapshot cannot alias the controller's state (mirrors the
    // real partyLooks getter).
    get partyLooks() {
      return world.npcLooks.slice()
    },
    // The restore-path API, mirroring the real setPartyLooks: re-apply captured
    // looks without dealing new ones, dressing each companion rig (recorded in
    // calls.npcSetLook like the real companions[i].setLook).
    setPartyLooks(looks) {
      world.npcLooks = [...looks]
      calls.setPartyLooks.push(looks)
      for (const look of looks) calls.npcSetLook.push(look)
    },
    startWorld: applyWorld,
    readSurface: () => calls.readSurface++,
    // Mirrors the real eligibility rule: a search, a loading world, an
    // inspection or the tutorial stay out of the room; otherwise join the
    // tour's map key. Records the world state at join time so tests can assert
    // a rejoin happens only after restoration.
    syncMultiplayerWorld() {
      calls.syncWorld++
      const eligible =
        !s.search &&
        !app.loader.waitingToStart &&
        !documentStub.body.classList.contains('inspecting') &&
        !documentStub.body.classList.contains('tutorial')
      const room =
        eligible && s.tour && !s.tour.tutorial
          ? s.tour.real
            ? `real:${s.tour.id}`
            : `tour:${s.tour.seed}`
          : null
      calls.joinSnapshots.push({
        room,
        tour: s.tour,
        offset: { x: snow.offset.x, y: snow.offset.y },
        look: world.playerLook,
        partyLooks: world.partyLooks,
      })
      app.multiplayer.join(room)
    },
  }

  const skier = {
    finishJump: () => calls.finishJump++,
    stopFollowing: () => calls.stopFollowing++,
    // Mirrors the real skier-controller: setDirection applies the heading to
    // the session (heading + face), so restore assertions are meaningful. The
    // non-manual select() slope refinement is out of scope for this fixture.
    setDirection: (heading) => {
      calls.setDirection.push(heading)
      s.heading = heading
      s.face = heading
    },
  }

  // HUD boundary stub mirroring the real hud-panel session mutations
  // (setPlayback / controlMode / switchMode / restoreSpeed and the playback
  // override) so save/restore assertions stay meaningful. `rates` mirrors the
  // real panel's saved per-mode speeds; tests set preferences through it.
  const rates = { Ascent: 1, Downhill: 1 }
  let playbackOverride = null
  const hud = {
    controlMode(enabled) {
      calls.controlMode.push(enabled)
      if (enabled === s.manual || (s.tour?.real && !enabled)) return
      s.manual = enabled
      if (enabled && !s.downhill) s.pace = 0
    },
    setPlayback(speed) {
      calls.setPlayback.push(speed)
      s.playback = speed
    },
    restoreSpeed() {
      const mode = s.downhill ? 'Downhill' : 'Ascent'
      hud.setPlayback(playbackOverride ?? rates[mode])
    },
    setPlaybackOverride(speed) {
      calls.playbackOverride.push(speed)
      playbackOverride = speed
      if (speed === null) hud.restoreSpeed()
      else hud.setPlayback(speed)
    },
    setRunning(value) {
      setRunningState(s, value)
    },
    updatePanel() {},
    switchMode(value, animate = true) {
      calls.switchMode.push([value, animate])
      if (value === s.downhill) return
      s.resetForModeSwitch(value)
      // The real switchMode re-applies the mode's speed via restoreSpeed.
      hud.restoreSpeed()
    },
  }

  const cameraRig = {
    captureOrbit: () => {
      calls.captureOrbit++
      return {
        from: new T.Spherical(12, 1.05, 0.6),
        fromTarget: new T.Vector3(2, 3, 4),
      }
    },
    reset: () => calls.cameraReset++,
    controls: { target: new T.Vector3(), update: () => {} },
  }
  const camera = { position: new T.Vector3() }

  const app = {
    session: s,
    snow,
    world,
    riskUI: { getState: () => ({ wind: 'W' }), applyState: () => {} },
    skier,
    hud,
    cameraRig,
    camera,
    scene: { add: () => {}, remove: () => {} },
    drive: { clear: () => calls.driveClear++ },
    slideFX: {
      trigger: (degrees, origin, yaw, slideOptions) => {
        calls.slideTrigger.push({ degrees, origin, yaw, options: slideOptions })
        return { duration: 8 }
      },
      // Stand-in for the real slide replay settling debris into the live
      // ledger: one token deposit cell plus a revision bump.
      advance: (seconds) => {
        calls.slideAdvance.push(seconds)
        ledger.deposit.setCell(0, 0, 1.5)
        ledger.revision++
      },
    },
    avalanches: { clearEvent: () => calls.clearEvent++ },
    multiplayer: { join: (room) => calls.join.push(room) },
    telemetry,
    stride: { setLook: (look) => calls.setLook.push(look) },
    loader: { waitingToStart: false },
    appVisibility,
    getTutorial: () => null,
    getStudio: () => null,
    getFreeCam: () => null,
    // Injectable round clock (seconds); production leaves this undefined and
    // keeps the simulation default of performance.now() / 1000.
    now: clock.now,
  }

  app.tourSnapshot = createTourSnapshotBoundary(app)

  // The real controller, imported only after the DOM globals are installed.
  const { createBuriedSearch } = await import('../../src/ui/buried-search.js')
  controller = createBuriedSearch(app)
  /** Create an additional controller over the same app (for leak tests). */
  const createController = () => createBuriedSearch(app)

  // Optional (options.mapLoad): wrap the world stub with the REAL world
  // selection (controlled map download) and the REAL mode coordinator, so
  // tests can request user-facing world actions through the policy while a
  // search owns the world. world.startWorld becomes the selection's
  // startWorld, which cancels any in-flight map request before applying —
  // exactly like the production world controller.
  let selection = null
  let modes = null
  if (options.mapLoad) {
    selection = createWorldSelection({
      session: s,
      loader: app.loader,
      applyWorld,
      selector: el('realMap'),
      realModeEl: el('realMode'),
      mapStatusEl: el('mapLoading'),
      load: options.mapLoad,
    })
    world.startWorld = selection.startWorld
    world.selectReal = selection.selectReal
    modes = createGameModes({
      session: s,
      loader: app.loader,
      getTutorial: () => null,
      getStudio: () => null,
      getFreeCam: () => null,
      getPathEditor: () => null,
      getBuriedSearch: () => controller,
    })
  }

  // The real play/pause button handler from hud-panel.js toggles s.running.
  el('play').onclick = () => {
    s.running = !s.running
  }

  // --- The real frame presentation, so tests can publish the first pose ---
  // after a search exit and assert it reflects the restored state. Boundary
  // facades record the pose handed to multiplayer.sendPose.
  const { createFramePresentation } = await import('../../src/ui/frame-presentation.js')
  const presentation = createFramePresentation({
    session: s,
    scene: app.scene,
    camera,
    cameraRig,
    graphics: {
      present: () => {},
      resized: false,
      clearResized() {},
      lens: null,
    },
    snow,
    stride: { contacts: () => {} },
    labelPeaks: () => {},
    perf: { beginPhase() {}, endPhase() {}, active: false },
    telemetry,
    multiplayer: {
      sendPose: (pose) => calls.poses.push(pose),
      update: () => {},
    },
    hud: { updateGauge: () => {} },
    world: {
      drawParty: () => {},
      get playerLook() {
        return world.playerLook
      },
    },
    updateArrival: () => {},
  })
  /** Run one real presentation frame; poses published are recorded in calls.poses. */
  function publishFrame() {
    presentation.renderFrame(null, performance.now(), 0.016)
  }

  // --- The real frame loop with a captured animation callback ---
  let tickFn = null
  const loop = createFrameLoop({
    session: s,
    graphics: {
      resized: false,
      clearResized() {
        this.resized = false
      },
      renderer: {
        setAnimationLoop(fn) {
          tickFn = fn
        },
      },
    },
    loader: app.loader,
    telemetry,
    mobile: { covered: false },
    tickAmbient: () => 0,
    studio: { active: false },
    pathEditor: { active: false },
    tutorial: { usesDiorama: false, render: () => {} },
    freeCam: { active: false },
    buriedSearch: controller,
    sound: { setActive: () => {} },
    gameplay: () => {},
    presentation: { resetFps: () => {}, redraw: () => {}, renderFrame: () => {} },
  })
  loop.start()

  let frameMs = performance.now()
  /** Advance frames with explicit millisecond timestamps (dt is capped at 0.1 s). */
  function frame(count = 1, dtMs = 16.7) {
    for (let i = 0; i < count; i++) {
      frameMs += dtMs
      tickFn(frameMs)
    }
  }

  /** The deterministic scenario the controller built, derived from the start telemetry. */
  function scenario() {
    const start = events.find((event) => event.name === 'buried_search_start')
    return createBuriedScenario(start?.data?.seed ?? FIXED_SEED, {
      size: start?.data?.size ?? SCENARIO_SIZE,
    })
  }

  /** Set document.hidden and fire visibilitychange — no frame is involved. */
  function setHidden(hidden) {
    documentStub.hidden = hidden
    for (const fn of documentListeners.get('visibilitychange') ?? []) fn()
  }

  return {
    s,
    app,
    controller,
    createController,
    modes,
    selection,
    loader: app.loader,
    clock,
    frame,
    elements,
    el,
    document: documentStub,
    setHidden,
    events,
    calls,
    ledger,
    tracks,
    snow,
    world,
    hud,
    rates,
    originalTour,
    scenario,
    publishFrame,
    appVisibility,
    enter: () => controller.enter(),
    endEvents: () => events.filter((event) => event.name === 'buried_search_end'),
    /** Number of document-level listeners registered for `type` on the stub. */
    listenerCount: (type) => (documentListeners.get(type) ?? []).length,
  }
}
