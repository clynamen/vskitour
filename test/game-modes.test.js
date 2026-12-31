import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  Activity,
  Feature,
  createGameModes,
  decideFeatureEntry,
  decideInputAction,
  decideWorldAction,
} from '../src/ui/game-modes.js'

const allFeatures = Object.values(Feature)

/** Flush the microtask queue (the coordinator defers loads to a microtask). */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

/** A promise whose resolution the test controls. */
function deferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function fixture(overrides = {}) {
  const session = { search: null, ...overrides.session }
  const loader = { waitingToStart: false, ...overrides.loader }
  const features = {
    tutorial: null,
    studio: null,
    freeCam: null,
    pathEditor: null,
    buriedSearch: null,
    ...overrides.features,
  }
  const modes = createGameModes({
    session,
    loader,
    getTutorial: () => features.tutorial,
    getStudio: () => features.studio,
    getFreeCam: () => features.freeCam,
    getPathEditor: () => features.pathEditor,
    getBuriedSearch: () => features.buriedSearch,
  })
  return { modes, session, loader, features }
}

test('decideWorldAction blocks world changes during a search', () => {
  const decision = decideWorldAction(Activity.Search)
  assert.equal(decision.allow, false)
  assert.equal(decision.reason, 'search')
})

test('decideWorldAction allows world changes during regular play', () => {
  assert.equal(decideWorldAction(Activity.Regular).allow, true)
})

test('activity reflects who owns the controls and world', () => {
  const { modes, session, loader, features } = fixture()
  assert.equal(modes.activity(), Activity.Regular)

  loader.waitingToStart = true
  assert.equal(modes.activity(), Activity.Loading)
  loader.waitingToStart = false

  features.buriedSearch = { active: true }
  assert.equal(modes.activity(), Activity.Search)
  features.buriedSearch = null

  features.pathEditor = { active: true }
  assert.equal(modes.activity(), Activity.Path)
  features.pathEditor = null

  features.tutorial = { active: true }
  assert.equal(modes.activity(), Activity.Tutorial)
  features.tutorial = null

  features.freeCam = { active: true }
  assert.equal(modes.activity(), Activity.FreeCamera)
  features.freeCam = null

  features.studio = { active: true }
  assert.equal(modes.activity(), Activity.Studio)
  features.studio = null

  session.search = { phase: 'searching' }
  assert.equal(modes.activity(), Activity.Search)
})

test('a search owns the world from setup (s.search=true) through the round until cleanup', () => {
  const { modes, session } = fixture()
  session.search = true // set before scenario setup
  assert.equal(modes.activity(), Activity.Search)
  session.search = { phase: 'searching' } // the live round
  assert.equal(modes.activity(), Activity.Search)
  session.search = null // cleared on cleanup, before restore
  assert.equal(modes.activity(), Activity.Regular)
})

test('requestWorldAction runs a permitted request and returns its result', () => {
  const { modes } = fixture()
  let calls = 0
  const result = modes.requestWorldAction(() => {
    calls++
    return 'ran'
  })
  assert.equal(result, 'ran')
  assert.equal(calls, 1)
  assert.equal(modes.allowWorldAction(), true)
})

test('requestWorldAction rejects world changes during a search without running them', () => {
  const { modes } = fixture({ session: { search: { phase: 'searching' } } })
  let calls = 0
  const result = modes.requestWorldAction(() => {
    calls++
    return 'ran'
  })
  assert.equal(result, false, 'rejected during a search')
  assert.equal(modes.allowWorldAction(), false)
  assert.equal(calls, 0, 'no rejected request may run')
})

test('decideInputAction blocks input during a search, loading and game over', () => {
  assert.deepEqual(decideInputAction(Activity.Search), {
    allow: false,
    reason: 'search',
  })
  assert.deepEqual(decideInputAction(Activity.Loading), {
    allow: false,
    reason: 'loading',
  })
  assert.deepEqual(decideInputAction(Activity.Regular, { gameOver: true }), {
    allow: false,
    reason: 'gameOver',
  })
})

test('decideInputAction allows input in every other activity', () => {
  // The other activities keep their own gates in main.js (canStartJump); the
  // input policy itself only owns search, loading and game over.
  for (const activity of [
    Activity.Regular,
    Activity.Tutorial,
    Activity.Studio,
    Activity.FreeCamera,
    Activity.Path,
  ]) {
    assert.equal(decideInputAction(activity).allow, true, activity)
  }
})

test('allowInputAction reflects the live activity and game over', () => {
  const { modes, session, loader, features } = fixture()
  assert.equal(modes.allowInputAction(), true)

  features.buriedSearch = { active: true }
  assert.equal(modes.allowInputAction(), false, 'blocked during a search')
  features.buriedSearch = null

  // s.search marks search ownership from scenario setup, before the wrapper
  // reports active.
  session.search = { phase: 'searching' }
  assert.equal(modes.allowInputAction(), false, 'blocked while s.search is set')
  session.search = null

  loader.waitingToStart = true
  assert.equal(modes.allowInputAction(), false, 'loading blocks input')
  loader.waitingToStart = false

  session.gameOver = true
  assert.equal(modes.allowInputAction(), false, 'game over blocks input')
})

test('allowInputAction returns the same decisions the old handleShortcut predicate did', () => {
  // Old wiring: sprintAllowed = () => !buriedSearch?.handleShortcut('KeyJ').
  // KeyJ is side-effect-free in handleShortcut, so that predicate blocked
  // sprint exactly while the search wrapper reported active and allowed it
  // otherwise. The coordinator must agree in every state where input can
  // actually arrive. Loading and game over additionally block input now — no
  // live input reaches them (the loading screen and the modal game-over
  // dialog own the keys) — and s.search covers the synchronous setup window
  // the old predicate missed.
  const { modes, session, features } = fixture()
  const oldSprintAllowed = () => !features.buriedSearch?.active
  const check = (label) => {
    assert.equal(modes.allowInputAction(), oldSprintAllowed(), label)
  }
  check('regular play')
  features.tutorial = { active: true }
  check('tutorial')
  features.tutorial = null
  features.studio = { active: true }
  check('studio')
  features.studio = null
  features.freeCam = { active: true }
  check('free camera')
  features.freeCam = null
  features.pathEditor = { active: true }
  check('draw path')
  features.pathEditor = null
  features.buriedSearch = { active: true }
  check('buried search')
  features.buriedSearch = null
  session.search = { phase: 'searching' }
  assert.equal(modes.allowInputAction(), false, 's.search marks the search from setup')
})

test('decideFeatureEntry blocks every feature while loading or during a search', () => {
  for (const feature of allFeatures) {
    assert.deepEqual(decideFeatureEntry(Activity.Loading, feature), {
      allow: false,
      reason: 'loading',
    })
    // A search blocks competing features and its own re-entry alike, so a
    // rejected request leaves the menu open.
    assert.deepEqual(decideFeatureEntry(Activity.Search, feature), {
      allow: false,
      reason: 'search',
    })
  }
})

test('decideFeatureEntry keeps competing features out of an owning activity', () => {
  // Tutorial: only re-entry stays allowed.
  assert.equal(decideFeatureEntry(Activity.Tutorial, Feature.Tutorial).allow, true)
  for (const feature of [Feature.Studio, Feature.Path, Feature.BuriedSearch]) {
    assert.deepEqual(decideFeatureEntry(Activity.Tutorial, feature), {
      allow: false,
      reason: 'tutorial',
    })
  }
  // Studio: switching previews stays within Studio.
  assert.equal(decideFeatureEntry(Activity.Studio, Feature.Studio).allow, true)
  for (const feature of [Feature.Tutorial, Feature.Path, Feature.BuriedSearch]) {
    assert.deepEqual(decideFeatureEntry(Activity.Studio, feature), {
      allow: false,
      reason: 'studio',
    })
  }
  // Free camera: the tutorial exits it on entry; everything else is blocked.
  assert.equal(decideFeatureEntry(Activity.FreeCamera, Feature.Tutorial).allow, true)
  for (const feature of [Feature.Studio, Feature.Path, Feature.BuriedSearch]) {
    assert.deepEqual(decideFeatureEntry(Activity.FreeCamera, feature), {
      allow: false,
      reason: 'freeCamera',
    })
  }
  // Draw Path: the dialog owns rendering while open.
  assert.equal(decideFeatureEntry(Activity.Path, Feature.Path).allow, true)
  for (const feature of [Feature.Studio, Feature.Tutorial, Feature.BuriedSearch]) {
    assert.deepEqual(decideFeatureEntry(Activity.Path, feature), {
      allow: false,
      reason: 'path',
    })
  }
})

test('decideFeatureEntry allows every feature in regular play and blocks all on game over', () => {
  for (const feature of allFeatures) {
    assert.equal(decideFeatureEntry(Activity.Regular, feature).allow, true, feature)
    assert.deepEqual(decideFeatureEntry(Activity.Regular, feature, { gameOver: true }), {
      allow: false,
      reason: 'gameOver',
    })
  }
})

test('allowFeatureEntry reflects the live activity and game over', () => {
  const { modes, session, features } = fixture()
  assert.equal(modes.allowFeatureEntry(Feature.BuriedSearch), true)
  session.gameOver = true
  assert.equal(modes.allowFeatureEntry(Feature.BuriedSearch), false)
  session.gameOver = false
  features.tutorial = { active: true }
  assert.equal(modes.allowFeatureEntry(Feature.Studio), false)
  assert.equal(modes.allowFeatureEntry(Feature.Tutorial), true)
})

test('requestEntry rejects during a search without running anything', async () => {
  const { modes } = fixture({ features: { buriedSearch: { active: true } } })
  const calls = { load: 0, enter: 0, reject: [], failure: [] }
  const accepted = modes.requestEntry(Feature.Studio, {
    load: () => {
      calls.load++
      return {}
    },
    enter: () => {
      calls.enter++
    },
    onReject: (decision) => calls.reject.push(decision),
    onFailure: (reason) => calls.failure.push(reason),
  })
  assert.equal(accepted, false)
  assert.equal(modes.activity(), Activity.Search, 'the activity is unchanged')
  assert.equal(modes.allowFeatureEntry(Feature.Studio), false)
  await flush()
  assert.deepEqual(calls, {
    load: 0,
    enter: 0,
    reject: [{ allow: false, reason: 'search' }],
    failure: [],
  })
})

test('requestEntry runs enter after the load resolves while still eligible', async () => {
  const { modes } = fixture()
  const entered = []
  const accepted = modes.requestEntry(Feature.Tutorial, {
    load: () => Promise.resolve('module'),
    enter: (loaded) => entered.push(loaded),
  })
  assert.equal(accepted, true)
  await flush()
  assert.deepEqual(entered, ['module'])
})

test('requestEntry rechecks eligibility after the load resolves', async () => {
  const { modes, features } = fixture()
  const load = deferred()
  const entered = []
  const failures = []
  modes.requestEntry(Feature.BuriedSearch, {
    load: () => load.promise,
    enter: () => entered.push('entered'),
    onFailure: (reason) => failures.push(reason),
  })
  // The Studio takes over while the search module is still loading.
  features.studio = { active: true }
  load.resolve('bs-module')
  await flush()
  assert.deepEqual(entered, [], 'the now-ineligible entry never runs')
  assert.deepEqual(failures, [{ allow: false, reason: 'studio' }])
})

test('a stale completion cannot start a second editor', async () => {
  const { modes } = fixture()
  const load = deferred()
  const entered = []
  // Two overlapping entries for the same feature share one in-flight load.
  modes.requestEntry(Feature.Path, {
    load: () => load.promise,
    enter: () => entered.push('first'),
  })
  modes.requestEntry(Feature.Path, {
    load: () => load.promise,
    enter: () => entered.push('second'),
  })
  load.resolve('editor-module')
  await flush()
  assert.deepEqual(entered, ['second'], 'only the latest request may complete')
})

test('close then reopen of the same dialog yields one active feature', async () => {
  const { modes } = fixture()
  const load = deferred()
  const entered = []
  const exited = []
  // Open (request A), close (requestExit cancels A), reopen (request B).
  modes.requestEntry(Feature.Path, {
    load: () => load.promise,
    enter: () => entered.push('A'),
  })
  modes.requestExit(Feature.Path, () => exited.push('exit'))
  modes.requestEntry(Feature.Path, {
    load: () => load.promise,
    enter: () => entered.push('B'),
  })
  load.resolve('editor-module')
  await flush()
  assert.deepEqual(exited, ['exit'], 'the exit operation runs once')
  assert.deepEqual(entered, ['B'], 'the stale first completion is ignored')
})

test('a dismissed-then-resolved load is ignored', async () => {
  const { modes } = fixture()
  const load = deferred()
  const entered = []
  modes.requestEntry(Feature.Path, {
    load: () => load.promise,
    enter: () => entered.push('A'),
  })
  modes.requestExit(Feature.Path) // dismissed while the load is in flight
  load.resolve('editor-module')
  await flush()
  assert.deepEqual(entered, [])
})

test('a failed load releases only the failed request and restores prior state', async () => {
  const { modes } = fixture()
  const load = deferred()
  const controls = { enabled: true }
  const failures = []
  // Request A is superseded by request B before the shared load fails.
  modes.requestEntry(Feature.Path, {
    load: () => load.promise,
    onFailure: (reason) => failures.push(['A', reason]),
  })
  modes.requestEntry(Feature.Path, {
    load: () => load.promise,
    enter: () => failures.push(['B-enter']),
    onFailure: (reason) => {
      failures.push(['B', reason])
      controls.enabled = true // restore the prior control state
    },
  })
  controls.enabled = false // request-time capture, like the Draw Path dialog
  const err = new Error('load failed')
  load.reject(err)
  await flush()
  assert.deepEqual(failures, [['B', err]], 'the stale request A failure must not run')
  assert.equal(controls.enabled, true, 'the prior control state is restored')
})

test('an entry that throws routes to onFailure instead of an unhandled rejection', async () => {
  const { modes } = fixture()
  const failures = []
  const err = new Error('enter failed')
  modes.requestEntry(Feature.Path, {
    load: () => Promise.resolve('module'),
    enter: () => {
      throw err
    },
    onFailure: (reason) => failures.push(reason),
  })
  await flush()
  assert.deepEqual(failures, [err])
})
