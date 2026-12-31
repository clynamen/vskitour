// Controller-level Buried Search integration tests: the deadline race between
// a mark dispatched just past the 900 s deadline and the next frame, the
// one-shot finish (result dialog + buried_search_end telemetry), Retry clock
// reset on the preserved snapshot, and the paused-tour round trip with
// ledger/track restoration. The fixture (test/helpers/buried-search-fixture.js,
// outside the top-level test glob) runs the real session, round, controller,
// scenario, ledger, tracks and frame loop over stubbed DOM, rendering,
// network, audio and HUD boundaries.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { languageChangeListenerCount, t as tr } from '../src/i18n/i18n.js'
import { SEARCH_DURATION } from '../src/sim/buried-search.js'
import { bindControls } from '../src/ui/controls.js'
import { Activity, createGameModes } from '../src/ui/game-modes.js'
import { createLazyPath } from '../src/ui/lazy-features.js'
import { createBuriedSearchFixture, ledgerSnapshot } from './helpers/buried-search-fixture.js'
import { stubElement } from './helpers/dom-stub.js'

const DEADLINE = SEARCH_DURATION // 900 s

test('a mark dispatched just after the deadline finishes the round exactly once', async (t) => {
  const f = await createBuriedSearchFixture(t)
  assert.equal(f.enter(), true)
  const round = f.s.search
  assert.equal(round.phase, 'searching')

  // Begin at 0 s; a frame at 899.990 s still shows 0:01 remaining.
  f.clock.advance(DEADLINE - 0.01)
  f.frame()
  assert.equal(round.phase, 'searching')
  assert.equal(f.el('bsClock').textContent, '0:01')

  // Advance past the deadline with NO intervening frame, then click Mark.
  f.clock.advance(0.011) // 900.001 s
  f.el('bsMark').onclick()

  // The round expired inside round.mark(); the controller must still finish:
  // zero remaining time, an expired result, one dialog, one telemetry event.
  assert.equal(round.phase, 'expired')
  assert.equal(round.remaining(), 0)
  assert.equal(f.el('buriedDialog').showCount, 1, 'exactly one dialog presentation')
  assert.equal(f.endEvents().length, 1, 'exactly one buried_search_end event')
  const end = f.endEvents()[0].data
  assert.equal(end.found, false)
  assert.equal(end.assisted, false)
  assert.equal(end.elapsed, DEADLINE)
  assert.equal(end.error, null)
  assert.equal(f.el('bsResultTitle').textContent, tr('bs.timeUp'))
  assert.equal(f.el('bsClock').textContent, '0:00', 'clock display refreshes on mark expiry')

  // Subsequent frames return early on round.finished — still exactly one finish.
  f.frame(2)
  assert.equal(f.el('buriedDialog').showCount, 1)
  assert.equal(f.endEvents().length, 1)

  // A late B key is consumed without a second finish.
  assert.equal(f.controller.handleShortcut('KeyB'), true)
  assert.equal(f.el('buriedDialog').showCount, 1)
  assert.equal(f.endEvents().length, 1)
})

test('a frame reaching the deadline first finishes the round exactly once', async (t) => {
  const f = await createBuriedSearchFixture(t)
  assert.equal(f.enter(), true)
  const round = f.s.search

  // No mark: the next frame past the deadline expires the round.
  f.clock.advance(DEADLINE + 0.001)
  f.frame()
  assert.equal(round.phase, 'expired')
  assert.equal(round.remaining(), 0)
  assert.equal(f.el('bsClock').textContent, '0:00')
  assert.equal(f.el('buriedDialog').showCount, 1)
  assert.equal(f.endEvents().length, 1)
  assert.equal(f.endEvents()[0].data.found, false)

  // Further frames and a late mark change nothing.
  f.frame(2)
  f.el('bsMark').onclick()
  assert.equal(f.controller.handleShortcut('KeyB'), true)
  assert.equal(f.el('buriedDialog').showCount, 1)
  assert.equal(f.endEvents().length, 1)
})

test('a valid hit immediately before expiry finishes the round exactly once', async (t) => {
  const f = await createBuriedSearchFixture(t)
  assert.equal(f.enter(), true)
  const sc = f.scenario()
  const round = f.s.search

  f.clock.advance(DEADLINE - 0.01) // 899.990 s
  f.frame()
  assert.equal(round.phase, 'searching')

  // Stand on the transmitter's surface projection and mark before the deadline.
  f.snow.offset.set(-sc.burial.x, -sc.burial.z)
  f.el('bsMark').onclick()
  assert.equal(round.phase, 'found')
  assert.ok(Math.abs(round.finalError) < 1e-9)
  assert.equal(f.el('buriedDialog').showCount, 1)
  assert.equal(f.endEvents().length, 1)
  const end = f.endEvents()[0].data
  assert.equal(end.found, true)
  assert.equal(end.error, 0)
  assert.equal(f.el('bsResultTitle').textContent, tr('bs.found'))

  // The deadline passing afterwards must not re-finish the found round.
  f.clock.advance(1)
  f.frame(2)
  assert.equal(round.phase, 'found')
  assert.equal(f.el('buriedDialog').showCount, 1)
  assert.equal(f.endEvents().length, 1)
})

test('Retry starts a fresh clock and Return restores the original tour', async (t) => {
  const f = await createBuriedSearchFixture(t)
  f.snow.offset.set(12.5, -7.25)
  assert.equal(f.enter(), true)
  const first = f.s.search

  // Expire via a mark just past the deadline (the regression path).
  f.clock.advance(DEADLINE + 0.001)
  f.el('bsMark').onclick()
  assert.equal(first.phase, 'expired')
  assert.equal(f.el('buriedDialog').showCount, 1)
  assert.equal(f.endEvents().length, 1)

  // Retry keeps the single snapshot and starts a fresh round on a fresh clock.
  f.el('bsRetry').onclick()
  const second = f.s.search
  assert.notEqual(second, first)
  assert.equal(second.phase, 'searching')
  assert.equal(second.remaining(), DEADLINE, 'fresh 900 s clock')
  assert.equal(f.el('buriedDialog').open, false)
  assert.equal(f.el('buriedDialog').showCount, 1, 'no new dialog on retry')
  assert.equal(f.endEvents().length, 1)

  // The new round can finish exactly once more (the one-shot guard resets).
  f.clock.advance(DEADLINE + 0.001)
  f.frame()
  assert.equal(second.phase, 'expired')
  assert.equal(f.el('buriedDialog').showCount, 2)
  assert.equal(f.endEvents().length, 2)

  // Return restores the original tour and offset from the preserved snapshot.
  f.el('bsReturn').onclick()
  assert.equal(f.controller.active, false)
  assert.equal(f.s.search, null)
  assert.equal(f.s.tour, f.originalTour)
  assert.equal(f.snow.offset.x, 12.5)
  assert.equal(f.snow.offset.y, -7.25)
  assert.deepEqual(
    f.events.map((event) => event.name),
    ['buried_search_start', 'buried_search_end', 'buried_search_end', 'buried_search_exit'],
  )
  assert.deepEqual(f.calls.errors, [], 'restore must not fail')
})

test('a paused downhill tour round-trips through Buried Search with snow state restored', async (t) => {
  const f = await createBuriedSearchFixture(t)
  const { s } = f

  // Paused downhill tour with distinctive mutable state.
  s.downhill = true
  s.running = false
  s.playback = 50
  s.heading = 1
  s.face = 1
  s.distance = 123.4
  s.vertical = 56.7
  f.snow.offset.set(12.5, -7.25)
  f.world.playerLook = 3
  const npcLooksBefore = [{ id: 'npc-a' }, { id: 'npc-b' }, { id: 'npc-c' }, { id: 'npc-d' }]
  f.world.npcLooks = npcLooksBefore.map((look) => ({ ...look }))
  f.ledger.bed.setCell(4, -2, 0.8)
  f.ledger.deposit.setCell(10, 6, 1.25)
  f.ledger.revision = 7
  f.tracks.groove(0, 0, 6, 3, 0.12)
  f.tracks.groove(-4, 2, -1, 8, 0.1)
  const ledgerBefore = ledgerSnapshot(f.ledger)
  const tracksBefore = f.tracks.snapshot()
  assert.ok(ledgerBefore.bed.length > 0 && ledgerBefore.deposit.length > 0)
  assert.ok(tracksBefore.size > 0)

  assert.equal(f.enter(), true)
  const sc = f.scenario()

  // Mid-search: the search owns the world, real-time playback, manual control.
  assert.equal(f.controller.active, true)
  assert.equal(s.search.phase, 'searching')
  assert.equal(s.tour, f.calls.startWorld[0], 'the scenario world replaced the tour')
  assert.notEqual(s.tour, f.originalTour)
  assert.equal(s.playback, 1)
  assert.equal(s.manual, true)
  assert.equal(s.running, true, 'the play button started the paused tour')
  assert.deepEqual(f.calls.join, [null], 'pose sharing suspended for the solo round')
  assert.equal(f.document.body.classList.contains('buried-search'), true)
  assert.equal(f.el('buriedSearch').hidden, false)
  // The world switch regenerated the mutable snow state, and the scenario
  // replay settled its token debris through the slide pipeline.
  for (const name of ['bed', 'moving', 'recent'])
    assert.deepEqual([...f.ledger[name]], [], `${name} layer reset by the world switch`)
  assert.deepEqual([...f.ledger.deposit], [[0, 1.5]], 'only the slide replay debris remains')
  assert.equal(f.ledger.revision, 8, 'slide replay bumped the ledger revision')
  assert.equal(f.tracks.snapshot().size, 0)
  assert.equal(f.calls.slideTrigger.length, 1)
  assert.deepEqual(f.calls.slideAdvance, [8.1])

  // Exit mid-round via the HUD return button.
  f.el('bsExit').onclick()

  assert.equal(f.controller.active, false)
  assert.equal(s.search, null)
  // Tour, offset, heading, playback and run state restored.
  assert.equal(s.tour, f.originalTour)
  assert.equal(f.calls.startWorld.at(-1), f.originalTour)
  assert.equal(f.snow.offset.x, 12.5)
  assert.equal(f.snow.offset.y, -7.25)
  assert.equal(s.heading, 1)
  assert.equal(s.playback, 50)
  assert.equal(s.running, false)
  assert.equal(f.el('play').attributes['aria-label'], tr('status.play'))
  assert.equal(f.el('play').title, `${tr('status.play')} (P)`)
  assert.equal(s.downhill, true)
  assert.equal(s.distance, 123.4)
  assert.equal(s.vertical, 56.7)
  assert.equal(s.manual, false)
  assert.deepEqual(f.calls.setDirection, [sc.start.heading, 1])
  assert.equal(f.calls.setLook.at(-1), 3)
  assert.equal(f.calls.setPlayback.at(-1), 50)
  assert.deepEqual(f.calls.controlMode, [true, false])
  // Ledger cells, revision and track tiles restored exactly.
  assert.deepEqual(ledgerSnapshot(f.ledger), ledgerBefore)
  assert.deepEqual(f.tracks.snapshot(), tracksBefore)
  // HUD and world sync restored; telemetry shows a clean enter/exit pair.
  assert.equal(f.document.body.classList.contains('buried-search'), false)
  assert.equal(f.el('buriedSearch').hidden, true)
  assert.ok(f.calls.syncWorld >= 1)
  // Exactly one room rejoin on exit, and the controller's playerLook matches
  // the restored rig (not the look the world start regenerated).
  assert.deepEqual(f.calls.join, [null, 'tour:4242'])
  assert.equal(f.world.playerLook, 3)
  // Party NPC looks restored exactly from the snapshot, not regenerated.
  assert.deepEqual(f.world.partyLooks, npcLooksBefore)
  assert.deepEqual(
    f.events.map((event) => event.name),
    ['buried_search_start', 'buried_search_exit'],
  )
  assert.deepEqual(f.calls.errors, [], 'restore must not fail')
})

test('the pre-search snapshot is captured once on entry and preserved across retries', async (t) => {
  const f = await createBuriedSearchFixture(t)
  const { s } = f
  // Distinctive pre-search state.
  f.snow.offset.set(12.5, -7.25)
  s.distance = 42.5
  s.vertical = 10.25
  s.heading = 1
  const look = { id: 'original-look' }
  f.world.setPlayerLook(look)
  const npcLooksBefore = [{ id: 'npc-x' }, { id: 'npc-y' }, { id: 'npc-z' }, { id: 'npc-w' }]
  f.world.npcLooks = npcLooksBefore.map((l) => ({ ...l }))

  assert.equal(f.enter(), true)
  assert.equal(f.calls.captureOrbit, 1, 'the snapshot is captured exactly once on entry')
  assert.deepEqual(f.calls.join, [null], 'the room is left exactly once, before setup')

  // Round 1 expires; Retry (same seed) starts round 2 on the preserved snapshot.
  f.clock.advance(DEADLINE + 0.001)
  f.el('bsMark').onclick()
  assert.equal(f.s.search.phase, 'expired')
  f.el('bsRetry').onclick()
  assert.equal(f.s.search.phase, 'searching')
  assert.equal(f.calls.captureOrbit, 1, 'Retry does not re-capture the snapshot')
  assert.deepEqual(f.calls.join, [null], 'Retry performs no room operation')

  // Round 2 expires; New scenario starts round 3, still on the same snapshot.
  f.clock.advance(DEADLINE + 0.001)
  f.frame()
  assert.equal(f.s.search.phase, 'expired')
  f.el('bsNew').onclick()
  assert.equal(f.s.search.phase, 'searching')
  assert.equal(f.calls.captureOrbit, 1, 'New scenario does not re-capture the snapshot')
  assert.deepEqual(f.calls.join, [null])

  // Mutate state mid-search: the restore must not pick any of it up.
  f.snow.offset.set(-3, 9)
  s.distance = 999
  s.heading = 3

  f.el('bsReturn').onclick()
  assert.equal(f.controller.active, false)
  assert.equal(f.calls.captureOrbit, 1, 'the snapshot was never re-captured')
  // Restored from the ORIGINAL pre-search snapshot, not a re-captured one.
  assert.equal(s.tour, f.originalTour)
  assert.equal(f.snow.offset.x, 12.5)
  assert.equal(f.snow.offset.y, -7.25)
  assert.equal(s.distance, 42.5)
  assert.equal(s.vertical, 10.25)
  assert.equal(s.heading, 1)
  assert.equal(f.world.playerLook, look)
  // Party NPC looks restored from the ORIGINAL pre-search snapshot too.
  assert.deepEqual(f.world.partyLooks, npcLooksBefore)
  // Exactly one rejoin, after all the retries.
  assert.deepEqual(f.calls.join, [null, 'tour:4242'])
  assert.deepEqual(f.calls.errors, [], 'restore must not fail')
})

test('exit restores all state before the first pose is published and rejoins the room once', async (t) => {
  const f = await createBuriedSearchFixture(t)
  const { s } = f
  const look = { id: 'look-7' }
  f.world.setPlayerLook(look)
  const npcLooksBefore = [{ id: 'npc-p' }, { id: 'npc-q' }, { id: 'npc-r' }, { id: 'npc-s' }]
  f.world.npcLooks = npcLooksBefore.map((l) => ({ ...l }))
  f.snow.offset.set(12.5, -7.25)
  s.heading = 1
  s.face = 1
  s.playback = 50

  assert.equal(f.enter(), true)
  assert.deepEqual(f.calls.join, [null], 'the room is left once on entry')

  // Mid-search no pose is published: the search owns the world.
  f.publishFrame()
  assert.equal(f.calls.poses.length, 0)

  f.el('bsExit').onclick()
  assert.equal(f.controller.active, false)

  // Exactly one rejoin — and it happens after restoration: the state recorded
  // at join time is already the restored state.
  assert.deepEqual(f.calls.join, [null, 'tour:4242'], 'exactly one room rejoin on exit')
  const rejoin = f.calls.joinSnapshots.at(-1)
  assert.equal(rejoin.room, 'tour:4242')
  assert.equal(rejoin.tour, f.originalTour)
  assert.deepEqual(rejoin.offset, { x: 12.5, y: -7.25 })
  assert.equal(rejoin.look, look)
  assert.deepEqual(rejoin.partyLooks, npcLooksBefore)

  // The world controller's playerLook matches the restored rig.
  assert.equal(f.world.playerLook, look)
  assert.equal(f.calls.setLook.at(-1), look)
  assert.deepEqual(f.world.partyLooks, npcLooksBefore)

  // The first pose published after the exit reflects the restored state.
  f.publishFrame()
  assert.equal(f.calls.poses.length, 1)
  const pose = f.calls.poses[0]
  assert.equal(pose.look, 'look-7')
  assert.equal(pose.x, -12.5)
  assert.equal(pose.z, 7.25)
  assert.equal(pose.h, 1)
  assert.equal(pose.m, 'a')
  assert.deepEqual(f.calls.errors, [], 'restore must not fail')
})

test('party NPC looks are restored unchanged across a Buried Search round-trip', async (t) => {
  const f = await createBuriedSearchFixture(t)

  // Distinctive pre-search looks: the boot world start dealt this player look
  // and these four party NPC looks (a generated tour fields 4 walkers).
  const playerLook = { id: 'player-look-original' }
  const npcLooksBefore = [
    { id: 'npc-look-0' },
    { id: 'npc-look-1' },
    { id: 'npc-look-2' },
    { id: 'npc-look-3' },
  ]
  f.world.setPlayerLook(playerLook)
  f.world.npcLooks = npcLooksBefore.map((look) => ({ ...look }))

  assert.equal(f.enter(), true)
  // The scenario world start regenerated every look — mid-search they differ.
  assert.notEqual(f.world.playerLook, playerLook)
  assert.notDeepEqual(f.world.partyLooks, npcLooksBefore)

  f.el('bsExit').onclick()
  assert.equal(f.controller.active, false)

  // Both the player look and every party NPC look are restored exactly from
  // the snapshot — not the fresh random looks the restore's world start dealt.
  assert.equal(f.world.playerLook, playerLook)
  assert.deepEqual(f.world.partyLooks, npcLooksBefore)
  // The restore went through the world controller's setPartyLooks API (one
  // call, with the snapshotted looks), never a silent regeneration.
  assert.equal(f.calls.setPartyLooks.length, 1, 'exactly one setPartyLooks call')
  assert.deepEqual(f.calls.setPartyLooks[0], npcLooksBefore)
  // Exactly one room rejoin, after restoration.
  assert.deepEqual(f.calls.join, [null, 'tour:4242'])
  assert.deepEqual(f.calls.errors, [], 'restore must not fail')
})

// --- Draw Path entry/exit lifecycle through the game-mode coordinator ---
//
// The real createLazyPath wrapper and the real createGameModes coordinator
// over a stubbed DOM and an injected editor-module loader (the production
// default keeps the literal import('./path-editor.js')). The stub dialog
// (shared stubElement with guardClose/fireOnClose from helpers/dom-stub.js)
// fires onclose synchronously from close(); the wrapper's dialog.open guard
// covers the browser's later close-event task.

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

function deferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

async function createPathFixture(t) {
  const previous = { document: globalThis.document, error: console.error }
  const elements = new Map()
  const documentStub = {
    getElementById(id) {
      // Dialog semantics this fixture needs: close() is guarded by the open
      // state and fires onclose synchronously (see the section comment above).
      if (!elements.has(id))
        elements.set(id, stubElement(id, { guardClose: true, fireOnClose: true }))
      return elements.get(id)
    },
    body: { classList: { contains: () => false } },
  }
  globalThis.document = documentStub
  const errors = []
  console.error = (...args) => errors.push(args)
  t.after(() => {
    if (previous.document === undefined) delete globalThis.document
    else globalThis.document = previous.document
    console.error = previous.error
  })
  const el = (id) => documentStub.getElementById(id)

  const session = { search: null, gameOver: false }
  const loader = { waitingToStart: false }
  let wrapper = null
  const modes = createGameModes({
    session,
    loader,
    getTutorial: () => null,
    getStudio: () => null,
    getFreeCam: () => null,
    getPathEditor: () => wrapper,
    getBuriedSearch: () => null,
  })
  const controls = { enabled: true }
  const drive = {
    clearCount: 0,
    clear() {
      this.clearCount++
    },
  }
  const load = deferred()
  const loadEditor = () => {
    loadEditor.calls++
    return load.promise
  }
  loadEditor.calls = 0
  const state = { creates: 0 }
  const editor = {
    starts: 0,
    stops: 0,
    start() {
      this.starts++
    },
    stop() {
      this.stops++
    },
    render() {},
  }
  const fakeModule = {
    createPathEditor: () => {
      state.creates++
      return editor
    },
  }
  wrapper = createLazyPath(controls, drive, modes, loadEditor)
  return {
    el,
    session,
    loader,
    modes,
    controls,
    drive,
    load,
    loadEditor,
    state,
    editor,
    fakeModule,
    errors,
  }
}

test('a rejected Draw Path entry leaves the dialog closed and controls untouched', async (t) => {
  const f = await createPathFixture(t)
  f.session.search = { phase: 'searching' } // a Buried Search owns the world
  f.el('openPath').onclick()
  assert.equal(f.modes.activity(), Activity.Search)
  assert.equal(f.el('pathDialog').open, false, 'the dialog never opens')
  assert.equal(f.controls.enabled, true, 'controls stay untouched')
  assert.equal(f.loadEditor.calls, 0, 'no load starts for a rejected entry')
  assert.equal(f.drive.clearCount, 0)
  assert.equal(f.el('menuDialog').closeCount, 0, 'the menu stays open')
})

test('close then reopen of the Draw Path dialog yields one active editor', async (t) => {
  const f = await createPathFixture(t)
  f.el('openPath').onclick()
  assert.equal(f.el('pathDialog').open, true)
  assert.equal(f.controls.enabled, false, 'the dialog takes over the controls')
  await flush() // the coordinator starts the load on the next microtask
  assert.equal(f.loadEditor.calls, 1)

  // Dismiss while the editor module is still loading: the prior control
  // state is restored and the pending request is cancelled.
  f.el('pathDialog').close()
  assert.equal(f.controls.enabled, true)
  assert.equal(f.modes.activity(), Activity.Regular)

  // Reopen before the shared load resolves.
  f.el('openPath').onclick()
  assert.equal(f.el('pathDialog').open, true)
  assert.equal(f.controls.enabled, false)
  f.load.resolve(f.fakeModule)
  await flush()

  assert.equal(f.state.creates, 1, 'exactly one editor instance is created')
  assert.equal(f.editor.starts, 1, 'the stale first completion never started an editor')
  assert.equal(f.el('pathDialog').open, true)

  // Closing afterwards stops the single editor and restores the controls.
  f.el('pathDialog').close()
  assert.equal(f.editor.stops, 1)
  assert.equal(f.controls.enabled, true)
})

test('a dismissed-then-resolved Draw Path load never starts the editor', async (t) => {
  const f = await createPathFixture(t)
  f.el('openPath').onclick()
  f.el('pathDialog').close() // dismissed while the load is in flight
  f.load.resolve(f.fakeModule)
  await flush()
  assert.equal(f.state.creates, 0)
  assert.equal(f.editor.starts, 0)
  assert.equal(f.controls.enabled, true)
  assert.equal(f.el('pathDialog').open, false)
})

test('a failed Draw Path load restores the prior control state', async (t) => {
  const f = await createPathFixture(t)
  f.el('openPath').onclick()
  assert.equal(f.el('pathDialog').open, true)
  assert.equal(f.controls.enabled, false)
  f.load.reject(new Error('network'))
  await flush()
  assert.equal(f.el('pathDialog').open, false, 'the failed request closes its dialog')
  assert.equal(f.controls.enabled, true, 'the prior control state is restored')
  assert.equal(f.state.creates, 0, 'no editor is created')
  assert.equal(f.errors.length, 1, 'the failure is logged')
})

// --- Search timing and input ---
//
// controls.js routes the direct-handler keys (Space jump, J sprint) through
// the shortcut router FIRST, so a mode that blocks them (Buried Search)
// cannot be bypassed via their direct handlers; the phone sprint latch and
// the jump gate ask the game-mode coordinator's input policy instead. The
// harness below mirrors main.js's wiring: the router gives the active mode's
// handleShortcut first refusal and then falls through to the normal shortcut
// map, and both sprintAllowed and the jump gate query a real createGameModes
// coordinator through allowInputAction — never handleShortcut as a predicate.

function createInputFixture(t) {
  const previous = { window: globalThis.window, document: globalThis.document }
  globalThis.window = new EventTarget()
  globalThis.document = Object.assign(new EventTarget(), { querySelectorAll: () => [] })
  t.after(() => {
    for (const key of ['window', 'document']) {
      if (previous[key] === undefined) delete globalThis[key]
      else globalThis[key] = previous[key]
    }
  })
  // Stand-in for the Buried Search controller's key dispatch (the real
  // blocked-key list lives in src/ui/buried-search.js handleShortcut).
  const search = {
    active: false,
    marks: 0,
    handleShortcut(code) {
      if (!this.active) return false
      if (code === 'KeyB') {
        this.marks++
        return true
      }
      return ['KeyV', 'KeyC', 'KeyO', 'KeyL', 'KeyM', 'KeyR', 'Space', 'KeyJ'].includes(code)
    },
  }
  // The real coordinator over the same stand-ins: its input policy
  // (decideInputAction) is what main.js queries for sprintAllowed and
  // canStartJump.
  const session = { search: null, gameOver: false }
  const modes = createGameModes({
    session,
    loader: { waitingToStart: false },
    getTutorial: () => null,
    getStudio: () => null,
    getFreeCam: () => null,
    getPathEditor: () => null,
    getBuriedSearch: () => search,
  })
  const router = { calls: [] }
  let jumps = 0
  // Mirrors skier.startJump's canStartJump gate (main.js keeps the tutorial,
  // Studio, free-camera and covered-map gates there; they are inert here).
  const tryJump = () => {
    if (!modes.allowInputAction()) return false
    jumps++
    return true
  }
  const drive = bindControls({
    takeOver() {},
    startJump: tryJump,
    shortcut(code) {
      router.calls.push(code)
      if (search.active && search.handleShortcut(code)) return true
      // The normal shortcut map: X (ski mode), K (kick), P (pause).
      return ['KeyX', 'KeyK', 'KeyP'].includes(code)
    },
    sprintAllowed: () => modes.allowInputAction(),
  })
  const key = (code, type = 'keydown') => {
    const event = Object.assign(new Event(type), {
      code,
      prevented: false,
      preventDefault() {
        this.prevented = true
      },
    })
    window.dispatchEvent(event)
    return event
  }
  return { search, session, modes, router, drive, key, tryJump, jumps: () => jumps }
}

test('Space and J are blocked during a search while movement and mode keys keep working', (t) => {
  const f = createInputFixture(t)

  // Normal play: the direct handlers run (the router returns false for both).
  f.key('Space')
  assert.equal(f.jumps(), 1)
  f.key('KeyJ')
  assert.equal(f.drive.sprinting(), true)
  f.key('KeyJ', 'keyup')
  assert.equal(f.drive.sprinting(), false)

  // A Buried Search owns the controls.
  f.search.active = true
  const space = f.key('Space')
  assert.equal(f.jumps(), 1, 'jump never reaches its direct handler')
  assert.equal(space.prevented, true, 'the blocked key is consumed')
  const sprintKey = f.key('KeyJ')
  assert.equal(f.drive.sprinting(), false, 'held J cannot sprint during a search')
  assert.equal(sprintKey.prevented, true)
  assert.ok(f.router.calls.includes('Space') && f.router.calls.includes('KeyJ'))

  // Movement keys never reach the router and keep working.
  f.router.calls.length = 0
  f.key('KeyW')
  assert.deepEqual(f.drive.read(), { forward: true, brake: false, steer: 0 })
  assert.deepEqual(f.router.calls, [])
  f.key('KeyW', 'keyup')
  assert.equal(f.drive.read().forward, false)

  // X (ski mode), K (kick) and P (pause) fall through to the normal map.
  for (const code of ['KeyX', 'KeyK', 'KeyP']) {
    f.router.calls.length = 0
    const event = f.key(code)
    assert.deepEqual(f.router.calls, [code], `${code} reaches the router`)
    assert.equal(event.prevented, true, `${code} still works during a search`)
  }

  // B is owned by the search: it marks instead of falling through.
  f.router.calls.length = 0
  f.key('KeyB')
  assert.deepEqual(f.router.calls, ['KeyB'])
  assert.equal(f.search.marks, 1)
})

test('a latched phone sprint cannot bypass the search policy', (t) => {
  const f = createInputFixture(t)

  // The phone sprint switch latches during normal play.
  assert.equal(f.drive.toggleSprint(), true)
  assert.equal(f.drive.sprintLatched(), true)
  assert.equal(f.drive.sprinting(), true)

  // A search starts: the latch stays set but is inert while the policy blocks
  // sprint, and the switch cannot change it mid-search.
  f.search.active = true
  assert.equal(f.drive.sprinting(), false, 'the latched sprint is inert during a search')
  f.drive.toggleSprint()
  assert.equal(f.drive.sprintLatched(), true, 'the switch cannot re-latch mid-search')
  f.key('KeyJ')
  assert.equal(f.drive.sprinting(), false, 'held J adds nothing on top of the latch')

  // After the search the user's latch resumes unchanged.
  f.search.active = false
  assert.equal(f.drive.sprinting(), true)
  assert.equal(f.drive.toggleSprint(), false)
  assert.equal(f.drive.sprinting(), false)
})

test('the coordinator input policy gates the direct jump and sprint controls', (t) => {
  const f = createInputFixture(t)

  // Normal play: the policy allows direct input.
  assert.equal(f.modes.allowInputAction(), true)
  assert.equal(f.tryJump(), true)
  assert.equal(f.jumps(), 1)

  // A search starts: the policy blocks input, so the jump button path and the
  // phone sprint latch are refused even though they never reach the router.
  f.search.active = true
  assert.equal(f.modes.allowInputAction(), false)
  assert.equal(f.tryJump(), false, 'the jump button path is refused')
  assert.equal(f.jumps(), 1)
  assert.equal(f.drive.toggleSprint(), false, 'the sprint latch cannot engage')
  assert.equal(f.drive.sprintLatched(), false)

  // Game over blocks input the same way (the modal dialog owns the keys).
  f.session.gameOver = true
  assert.equal(f.modes.allowInputAction(), false)
  f.session.gameOver = false

  // After the search both work again.
  f.search.active = false
  assert.equal(f.tryJump(), true)
  assert.equal(f.jumps(), 2)
  assert.equal(f.drive.toggleSprint(), true)
  assert.equal(f.drive.sprinting(), true)
})

test('the search forces 1× playback without overwriting the user preference', async (t) => {
  const f = await createBuriedSearchFixture(t)
  const { s } = f
  // User preference: 50× ascent / 20× downhill, saved in the HUD's per-mode
  // rates (the real panel persists these to localStorage).
  f.rates.Ascent = 50
  f.rates.Downhill = 20
  s.downhill = false
  f.hud.restoreSpeed()
  assert.equal(s.playback, 50)

  assert.equal(f.enter(), true)
  assert.equal(s.playback, 1, 'the search forces real-time playback')
  assert.deepEqual(f.calls.playbackOverride, [1])

  // Ski-mode switches mid-search (the X key routes to hud.switchMode, which
  // re-applies speed through restoreSpeed) keep the forced 1×.
  f.hud.switchMode(true)
  assert.equal(s.downhill, true)
  assert.equal(s.playback, 1, 'a mode switch keeps the search playback override')
  f.hud.switchMode(false)
  assert.equal(s.playback, 1)
  assert.equal(f.rates.Ascent, 50, 'the saved preference is not overwritten')
  assert.equal(f.rates.Downhill, 20)

  // Exit releases the override and restores the user's playback.
  f.el('bsExit').onclick()
  assert.equal(s.playback, 50)
  assert.equal(f.calls.setPlayback.at(-1), 50)
  assert.deepEqual(f.calls.playbackOverride, [1, null])
  // Mode switches after the exit use the saved per-mode rates again.
  f.hud.switchMode(true)
  assert.equal(s.playback, 20)
})

test('a hidden document pauses the round clock even when no frame arrives', async (t) => {
  const f = await createBuriedSearchFixture(t)
  assert.equal(f.enter(), true)
  const round = f.s.search

  f.clock.advance(10)
  f.frame()
  assert.equal(round.phase, 'searching')
  assert.ok(Math.abs(round.elapsed() - 10) < 1e-9)

  // Hide the document: visibilitychange fires but no frame arrives (rAF stops
  // in a hidden tab). The clock must pause at the event, not at a frame.
  f.setHidden(true)
  assert.equal(round.phase, 'paused')
  f.clock.advance(120) // hidden time passes with no frames at all
  assert.equal(round.phase, 'paused')
  assert.ok(Math.abs(round.elapsed() - 10) < 1e-9, 'hidden time is not charged')

  // Showing the document resumes, and only the visible time counts.
  f.setHidden(false)
  assert.equal(round.phase, 'searching')
  f.clock.advance(5)
  f.frame()
  assert.ok(Math.abs(round.elapsed() - 15) < 1e-9)
})

test('pause reasons combine: the clock resumes only when the final reason clears', async (t) => {
  const f = await createBuriedSearchFixture(t)
  assert.equal(f.enter(), true)
  const round = f.s.search

  f.clock.advance(10)
  f.frame()

  // Two reasons hold at once: the menu is open and the document hides.
  f.el('menuDialog').open = true
  f.frame()
  assert.equal(round.phase, 'paused')
  f.setHidden(true)
  assert.equal(round.phase, 'paused')

  // Showing the document must NOT resume while the menu is still open.
  f.clock.advance(60)
  f.setHidden(false)
  assert.equal(round.phase, 'paused', 'the menu reason still holds')
  f.clock.advance(60)
  assert.ok(Math.abs(round.elapsed() - 10) < 1e-9, 'no time charged while any reason holds')

  // Closing the menu (the final reason) resumes on the next frame, exactly
  // once — further frames neither re-pause nor charge the paused span again.
  f.el('menuDialog').open = false
  f.frame()
  assert.equal(round.phase, 'searching')
  f.frame(3)
  assert.equal(round.phase, 'searching')
  f.clock.advance(5)
  f.frame()
  assert.ok(Math.abs(round.elapsed() - 15) < 1e-9)
})

test('a paused game pauses the round clock and resumes with play', async (t) => {
  const f = await createBuriedSearchFixture(t)
  assert.equal(f.enter(), true)
  const round = f.s.search

  f.clock.advance(10)
  f.frame()
  // P toggles the play button: the game pauses, and so does the round clock.
  f.el('play').onclick()
  assert.equal(f.s.running, false)
  f.frame()
  assert.equal(round.phase, 'paused')
  f.clock.advance(30)
  assert.ok(Math.abs(round.elapsed() - 10) < 1e-9)

  f.el('play').onclick()
  f.frame()
  assert.equal(round.phase, 'searching')
  f.clock.advance(5)
  f.frame()
  assert.ok(Math.abs(round.elapsed() - 15) < 1e-9)
})

test('the search refuses to enter while a world is loading or the game is over', async (t) => {
  const f = await createBuriedSearchFixture(t)
  // Loading screen: the controller's own enter() guard (defense in depth
  // behind the coordinator's loading policy) refuses the entry.
  f.loader.waitingToStart = true
  assert.equal(f.enter(), false, 'no entry from the loading screen')
  assert.equal(f.controller.active, false)
  assert.equal(f.events.length, 0, 'a refused entry tracks no telemetry')
  assert.deepEqual(f.calls.join, [], 'a refused entry leaves the room untouched')
  // Game over: same refusal.
  f.loader.waitingToStart = false
  f.s.gameOver = true
  assert.equal(f.enter(), false, 'no entry on game over')
  assert.equal(f.controller.active, false)
  assert.equal(f.events.length, 0)
  // Once eligible, the entry reaches a live search at 1×.
  f.s.gameOver = false
  assert.equal(f.enter(), true)
  assert.equal(f.controller.active, true)
  assert.equal(f.s.search.phase, 'searching')
  assert.equal(f.s.playback, 1, 'a live search runs at 1×')
})

// --- World-change guard during a search (acceptance matrix row) ---//
// The real mode coordinator and the real world selection (with a controlled
// deferred map download) around the real search controller: user-facing world
// changes (Restart, New peak, practice, tour mode, Real Tour map, teleport)
// are rejected while a search owns the world, and a map request that was
// already in flight when the search started resolves late without replacing
// the scenario terrain, clearing debris, sampling a null tour or posting
// stale progress. The search-owned retry still works through the internal
// path, which bypasses the policy on purpose.

test('world changes are rejected during a search and a late map load cannot replace the scenario terrain', async (t) => {
  const requests = []
  const mapLoad = (map, onProgress) =>
    new Promise((resolve, reject) => requests.push({ map, onProgress, resolve, reject }))
  const f = await createBuriedSearchFixture(t, { mapLoad })
  const { s } = f

  // A Real Tour download is already in flight when the search starts (the
  // user picked a map, then opened Buried Search before it finished).
  f.el('realMap').value = 'sudelfeld'
  const selecting = f.modes.requestWorldAction(() => f.selection.selectReal(false))
  assert.equal(f.modes.activity(), Activity.Regular)
  assert.equal(requests.length, 1, 'the map download started')
  assert.equal(requests[0].map.id, 'sudelfeld')
  assert.equal(f.el('mapLoading').hidden, false)
  assert.equal(f.el('realMode').disabled, true)

  // Enter the search mid-download. The search's own world start runs through
  // the real selection, which cancels the stale request before applying the
  // scenario world.
  assert.equal(f.enter(), true)
  const round = f.s.search
  const scenarioTour = s.tour
  assert.notEqual(scenarioTour, f.originalTour)
  assert.equal(f.modes.activity(), Activity.Search)
  assert.equal(f.el('mapLoading').hidden, true, 'the stale selection was cancelled')
  assert.equal(f.el('realMode').disabled, false)
  const debris = ledgerSnapshot(f.ledger)
  assert.ok(debris.deposit.length > 0, 'the scenario slide debris settled')
  const statusText = f.el('mapLoading').textContent
  const offsetBefore = { x: f.snow.offset.x, y: f.snow.offset.y }

  // Every user-facing world change is rejected without running: no terrain
  // replacement, no cleared debris, no null-tour practice world, no teleport.
  const ran = []
  const attempts = [
    ['restart', () => f.world.startWorld(s.tour)],
    ['generate', () => f.world.startWorld({ seed: 999, sample: () => 0 })],
    ['practice', () => f.world.startWorld(null)],
    ['tourMode', () => f.world.startWorld(null)],
    ['selectMap', () => f.selection.selectReal(false)],
    ['teleport', () => f.snow.offset.set(-1, -2)],
  ]
  for (const [label, run] of attempts) {
    const startsBefore = f.calls.startWorld.length
    const result = f.modes.requestWorldAction(() => {
      ran.push(label)
      return run()
    })
    assert.equal(result, false, `${label} is rejected during a search`)
    assert.equal(f.modes.allowWorldAction(), false, label)
    assert.equal(f.calls.startWorld.length, startsBefore, `${label} started no world`)
  }
  assert.deepEqual(ran, [], 'no rejected action may run')
  assert.equal(requests.length, 1, 'no new map download started')
  assert.equal(s.tour, scenarioTour, 'the scenario terrain is untouched')
  assert.deepEqual(ledgerSnapshot(f.ledger), debris, 'no debris was cleared')
  assert.deepEqual(
    { x: f.snow.offset.x, y: f.snow.offset.y },
    offsetBefore,
    'no teleport moved the skier',
  )

  // The older map request resolves late: the real selection's stale-request
  // guard drops it — no terrain replacement, no cleared debris, no stale
  // progress update.
  requests[0].onProgress({ stage: 'download', fraction: 0.5 })
  assert.equal(f.el('mapLoading').textContent, statusText, 'stale progress is ignored')
  assert.equal(f.el('mapLoading').hidden, true, 'stale progress does not reshow the status')
  const lateTour = { real: true, id: 'sudelfeld', sample: () => 0 }
  requests[0].resolve(lateTour)
  await selecting
  assert.equal(s.tour, scenarioTour, 'the late map load did not replace the search terrain')
  assert.deepEqual(ledgerSnapshot(f.ledger), debris)
  assert.equal(f.calls.startWorld.at(-1), scenarioTour)
  assert.equal(f.el('mapLoading').hidden, true)

  // The round keeps sampling the scenario tour (no null-tour sample): a
  // frame updates the clock and receiver without errors.
  f.clock.advance(1)
  f.frame()
  assert.equal(round.phase, 'searching')
  assert.deepEqual(f.calls.errors, [])

  // A search-owned retry still works through the internal path.
  f.clock.advance(DEADLINE + 0.001)
  f.el('bsMark').onclick()
  assert.equal(round.phase, 'expired')
  f.el('bsRetry').onclick()
  assert.equal(f.s.search.phase, 'searching')
  assert.equal(f.controller.active, true)
  assert.ok(s.tour, 'the retry set up a fresh scenario world')
  assert.notEqual(s.tour, lateTour)

  // And the exit still restores the original tour.
  f.el('bsReturn').onclick()
  assert.equal(f.controller.active, false)
  assert.equal(s.tour, f.originalTour)
  assert.deepEqual(f.calls.errors, [])
})

// --- Listener hygiene (refactors 4 + 9) ---
//
// The buried-search controller subscribes to the shared app-visibility
// coordinator (ONE document 'visibilitychange' listener, owned by the
// coordinator) and to i18n onLanguageChange at creation time. Production
// creates the controller once as an app-lifetime singleton, but test fixtures
// create a fresh instance per test — so without dispose() the subscriptions
// accumulate across tests in the coordinator and the module-level i18n
// registry. These tests prove that create/dispose cycles stay bounded and
// that a disposed controller's subscriptions no longer fire. The coordinator's
// own document listener is app-lifetime and stays registered across controller
// create/dispose cycles — exactly one listener on the document, always.

test('controller dispose() unsubscribes from visibility and i18n; repeated create/destroy stays bounded', async (t) => {
  const baseline = languageChangeListenerCount()

  const f = await createBuriedSearchFixture(t)
  // Exactly ONE document-level visibilitychange listener (the coordinator's),
  // regardless of how many controllers exist. The controller holds one
  // subscription on the coordinator plus one i18n subscriber.
  assert.equal(f.listenerCount('visibilitychange'), 1, 'one coordinator listener')
  assert.equal(f.appVisibility.subscriberCount(), 1, 'controller subscribed')
  assert.equal(languageChangeListenerCount(), baseline + 1)

  // dispose() removes the controller's subscriptions. The fixture's own
  // t.after also calls dispose() — idempotent, so the double call is safe.
  // The coordinator's document listener stays (app-lifetime).
  f.controller.dispose()
  assert.equal(f.listenerCount('visibilitychange'), 1, 'coordinator listener persists')
  assert.equal(f.appVisibility.subscriberCount(), 0, 'controller unsubscribed')
  assert.equal(languageChangeListenerCount(), baseline)

  // Repeated create/destroy cycles never accumulate subscriptions.
  for (let i = 0; i < 5; i++) {
    const c = f.createController()
    assert.equal(f.listenerCount('visibilitychange'), 1, `cycle ${i}: still one listener`)
    assert.equal(f.appVisibility.subscriberCount(), 1, `cycle ${i}: subscribed`)
    assert.equal(languageChangeListenerCount(), baseline + 1, `cycle ${i}: i18n subscribed`)
    c.dispose()
    assert.equal(f.listenerCount('visibilitychange'), 1, `cycle ${i}: listener persists`)
    assert.equal(f.appVisibility.subscriberCount(), 0, `cycle ${i}: unsubscribed`)
    assert.equal(languageChangeListenerCount(), baseline, `cycle ${i}: i18n unsubscribed`)
  }

  // dispose() is idempotent.
  f.controller.dispose()
  assert.equal(languageChangeListenerCount(), baseline)
})

test('a disposed controller no longer reacts to visibilitychange', async (t) => {
  const baseline = languageChangeListenerCount()
  const f = await createBuriedSearchFixture(t)
  assert.equal(f.enter(), true)
  const round = f.s.search

  // Sanity: while subscribed, hiding the document pauses the round clock.
  f.clock.advance(10)
  f.frame()
  assert.equal(round.phase, 'searching')
  f.setHidden(true)
  assert.equal(round.phase, 'paused', 'subscription pauses the clock while active')
  f.setHidden(false)
  assert.equal(round.phase, 'searching')

  // Dispose mid-round: the subscriptions are removed even though the mode is
  // still active (dispose is final teardown, not mode exit).
  f.controller.dispose()
  assert.equal(f.appVisibility.subscriberCount(), 0)
  assert.equal(languageChangeListenerCount(), baseline)

  // A visibilitychange that previously paused the round now does nothing —
  // the stale subscription is gone.
  f.setHidden(true)
  assert.equal(round.phase, 'searching', 'disposed subscription no longer pauses the clock')
  f.setHidden(false)
  assert.equal(round.phase, 'searching')
})

test('failed setup and retry release the world and permit another search', async (t) => {
  const f = await createBuriedSearchFixture(t)
  const start = f.world.startWorld
  let fail = true
  f.world.startWorld = (...args) => {
    if (fail) {
      fail = false
      throw new Error('injected start failure')
    }
    return start(...args)
  }
  assert.equal(f.enter(), false)
  assert.equal(f.s.search, null)
  assert.equal(f.controller.active, false)
  assert.equal(f.s.tour, f.originalTour)
  assert.equal(f.calls.joinSnapshots.at(-1).room, 'tour:4242')
  assert.equal(f.enter(), true)
  const trigger = f.app.slideFX.trigger
  f.app.slideFX.trigger = () => {
    throw new Error('injected replay failure')
  }
  f.el('bsNewScenario').onclick()
  assert.equal(f.s.search, null)
  assert.equal(f.controller.active, false)
  assert.equal(f.s.tour, f.originalTour)
  f.app.slideFX.trigger = trigger
  assert.equal(f.enter(), true)
  f.controller.exit()
})

test('downhill receiver arrow follows the rendered ski direction', async (t) => {
  const f = await createBuriedSearchFixture(t)
  assert.equal(f.enter(), true)
  const sc = f.scenario()
  f.snow.offset.set(-(sc.burial.x + 7), -sc.burial.z)
  f.s.downhill = true
  f.s.run.angle = 0
  f.s.run.yaw = 0
  f.controller.update(0.1)
  const before = Number.parseFloat(f.el('bsArrow').style.transform.slice(7))
  const range = f.el('bsRange').textContent
  f.s.run.yaw = Math.PI
  f.controller.update(0.1)
  const after = Number.parseFloat(f.el('bsArrow').style.transform.slice(7))
  assert.ok(Math.abs(Math.cos(after - before) + 1) < 1e-8)
  assert.equal(f.el('bsRange').textContent, range)
  f.controller.exit()
})

test('wind preference survives a search and retry', async (t) => {
  const f = await createBuriedSearchFixture(t)
  let wind = 'W'
  f.app.riskUI.getState = () => ({ wind })
  f.app.riskUI.applyState = (state) => {
    wind = state.wind
  }
  const start = f.world.startWorld
  f.world.startWorld = (...args) => {
    start(...args)
    wind = 'S'
  }
  assert.equal(f.enter(), true)
  f.el('bsNewScenario').onclick()
  f.controller.exit()
  assert.equal(wind, 'W')
})

test('search and gameplay switches share the active sound preference', async (t) => {
  const f = await createBuriedSearchFixture(t)
  const oldAudio = globalThis.AudioContext
  const gainChanges = []
  let beeps = 0
  class Audio {
    state = 'running'
    currentTime = 0
    destination = {}
    resume() {
      return Promise.resolve()
    }
    createGain() {
      return {
        gain: {
          value: 0,
          setTargetAtTime: (value) => gainChanges.push(value),
          setValueAtTime() {},
          linearRampToValueAtTime() {},
          exponentialRampToValueAtTime() {},
        },
        connect() {
          return this
        },
      }
    }
    createOscillator() {
      beeps++
      return {
        frequency: {},
        connect() {
          return this
        },
        start() {},
        stop() {},
      }
    }
  }
  globalThis.AudioContext = Audio
  window.AudioContext = Audio
  t.after(() => {
    if (oldAudio === undefined) delete globalThis.AudioContext
    else globalThis.AudioContext = oldAudio
  })
  const { createSound } = await import('../src/ui/sound.js')
  const sound = createSound({ appVisibility: f.appVisibility })
  const clickGlobal = () => f.el('soundEffects').listeners.click[0]()
  assert.equal(f.enter(), true)
  clickGlobal()
  clickGlobal()
  sound.setActive(true)
  assert.equal(gainChanges.at(-1), 0.8)
  f.el('bsSound').onclick()
  assert.equal(f.el('soundEffects').attributes['aria-checked'], 'false')
  assert.equal(gainChanges.at(-1), 0)
  f.controller.mark()
  assert.equal(beeps, 0)
  clickGlobal()
  assert.equal(f.el('bsSound').attributes['aria-checked'], 'true')
  f.controller.mark()
  assert.equal(beeps, 1)
  sound.setActive(true)
  clickGlobal()
  assert.equal(f.el('bsSound').attributes['aria-checked'], 'false')
  assert.equal(gainChanges.at(-1), 0)
  f.controller.mark()
  assert.equal(beeps, 1)
  f.el('bsSound').onclick()
  f.controller.exit()
})
