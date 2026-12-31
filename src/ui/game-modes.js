// @ts-check
// Centralized game-mode transition policy.
//
// Pure decision functions answer whether a requested world change or direct
// input may run given the current activity — who owns the controls and the
// world right now. A small coordinator computes that activity from live
// feature state and runs permitted requests. Terrain generation, snapshots,
// receiver logic, tutorial chapters and camera disposal stay in their existing
// controllers; this module only decides and routes.
//
// Three concepts stay separate:
// - The activity (here) identifies who owns the controls and world.
// - The session (src/sim/session.js) owns skier motion: climb, descent, jump,
//   fall.
// - selectFrameView (src/ui/frame-loop.js) decides which scene renders. Its
//   tested priority and the difference between a paused simulation and a
//   covered canvas are preserved.

/** Who owns the controls and world right now. */
export const Activity = /** @type {const} */ ({
  Loading: 'loading',
  Regular: 'regular',
  Search: 'search',
  Tutorial: 'tutorial',
  Studio: 'studio',
  FreeCamera: 'freeCamera',
  Path: 'path',
})

/** Lazy features whose entry/exit routes through the coordinator. */
export const Feature = /** @type {const} */ ({
  Studio: 'studio',
  Tutorial: 'tutorial',
  Path: 'path',
  BuriedSearch: 'buriedSearch',
})

/**
 * Pure policy: may a user-facing world change run while `activity` owns the
 * controls and world? Returns `{ allow, reason }`. The decision is uniform
 * across world changes — the policy has no per-action granularity.
 *
 * Internal feature operations — search scenario setup/retry/restore, tutorial
 * chapter setup and the bridge restore — bypass this policy through their own
 * controllers. A blanket guard inside `startWorld` would also prevent a search
 * from starting, so the guard lives on the user-facing entry points instead.
 *
 * @param {string} activity one of {@link Activity}
 * @returns {{ allow: boolean, reason?: string }}
 */
export function decideWorldAction(activity) {
  switch (activity) {
    case Activity.Search:
      // Only the search's own setup, retry, new scenario and exit may replace
      // terrain, and those use the internal path. Block every user-facing world
      // change so the round keeps its terrain, debris, transmitter, timer and
      // original tour snapshot.
      return { allow: false, reason: 'search' }
    default:
      return { allow: true }
  }
}

/**
 * Pure policy: may `feature` be entered while `activity` owns the controls and
 * world? Returns `{ allow, reason }`.
 *
 * Entering the feature that already owns the activity stays allowed (switching
 * Studio previews, re-entering the tutorial or the Draw Path dialog), except
 * for a Buried Search re-entry: a live round is exclusive, and keeping the
 * rejection at the policy level leaves the menu open. Every other activity
 * blocks competing features — above all during a search, where the round keeps
 * its terrain, timer and snapshot. The game-over dialog is modal, so blocking
 * every entry on `gameOver` only codifies what the existing guards already
 * enforced for the tutorial and the search.
 *
 * @param {string} activity one of {@link Activity}
 * @param {string} feature one of {@link Feature}
 * @param {{ gameOver?: boolean }} [context] live flags outside the activity
 * @returns {{ allow: boolean, reason?: string }}
 */
export function decideFeatureEntry(activity, feature, context = {}) {
  if (context.gameOver) return { allow: false, reason: 'gameOver' }
  switch (activity) {
    case Activity.Loading:
      return { allow: false, reason: 'loading' }
    case Activity.Search:
      return { allow: false, reason: 'search' }
    case Activity.Tutorial:
      return feature === Feature.Tutorial ? { allow: true } : { allow: false, reason: 'tutorial' }
    case Activity.Studio:
      // Switching previews stays within Studio.
      return feature === Feature.Studio ? { allow: true } : { allow: false, reason: 'studio' }
    case Activity.FreeCamera:
      // The tutorial exits the free camera on entry; every other feature is
      // blocked while the free camera owns the controls.
      return feature === Feature.Tutorial ? { allow: true } : { allow: false, reason: 'freeCamera' }
    case Activity.Path:
      // The dialog owns rendering while open; only its own entry is allowed.
      return feature === Feature.Path ? { allow: true } : { allow: false, reason: 'path' }
    default:
      return { allow: true }
  }
}

/**
 * Pure policy: may direct drive input (jump, sprint) run while `activity` owns
 * the controls? Returns `{ allow, reason }`. The decision is uniform across
 * input actions — the policy has no per-action granularity.
 *
 * Jump and sprint are direct controls — held J, the phone sprint latch and
 * the jump button never reach the shortcut router — so a mode cannot gate
 * them through key dispatch; the policy lives here instead of inside a
 * feature's `handleShortcut`, which stays pure key dispatch. A Buried Search
 * blocks both (a jump would leave the scenario, sprinting would break the
 * round's movement tuning), and loading and game over block input the same
 * way the feature-entry policy does. Every other activity leaves the actions
 * to their own controllers — composition.js keeps the tutorial, Studio, free-camera
 * and covered-map jump gates in `canStartJump` itself.
 *
 * @param {string} activity one of {@link Activity}
 * @param {{ gameOver?: boolean }} [context] live flags outside the activity
 * @returns {{ allow: boolean, reason?: string }}
 */
export function decideInputAction(activity, context = {}) {
  if (context.gameOver) return { allow: false, reason: 'gameOver' }
  switch (activity) {
    case Activity.Loading:
      return { allow: false, reason: 'loading' }
    case Activity.Search:
      return { allow: false, reason: 'search' }
    default:
      return { allow: true }
  }
}

/**
 * Compose the mode coordinator. Every feature getter is late-bound so the
 * coordinator can be created before the lazy features finish loading.
 *
 * @param {object} deps
 * @param {ReturnType<typeof import('../sim/session.js').createSkierSession>} deps.session
 * @param {{ waitingToStart?: boolean }} deps.loader
 * @param {() => { active?: boolean } | null | undefined} deps.getTutorial
 * @param {() => { active?: boolean } | null | undefined} deps.getStudio
 * @param {() => { active?: boolean } | null | undefined} deps.getFreeCam
 * @param {() => { active?: boolean } | null | undefined} deps.getPathEditor
 * @param {() => { active?: boolean } | null | undefined} deps.getBuriedSearch
 */
export function createGameModes({
  session,
  loader,
  getTutorial,
  getStudio,
  getFreeCam,
  getPathEditor,
  getBuriedSearch,
}) {
  /** Who owns the controls and world right now. */
  function activity() {
    if (loader.waitingToStart) return Activity.Loading
    // s.search is set before scenario setup and cleared on cleanup, so it marks
    // exactly the span in which the search owns the terrain.
    if (session.search || getBuriedSearch()?.active) return Activity.Search
    if (getPathEditor()?.active) return Activity.Path
    if (getTutorial()?.active) return Activity.Tutorial
    if (getFreeCam()?.active) return Activity.FreeCamera
    if (getStudio()?.active) return Activity.Studio
    return Activity.Regular
  }

  /**
   * May a user-facing world change run right now?
   * @returns {boolean}
   */
  function allowWorldAction() {
    return decideWorldAction(activity()).allow
  }

  /**
   * May direct drive input (jump, sprint) run right now?
   * @returns {boolean}
   */
  function allowInputAction() {
    return decideInputAction(activity(), { gameOver: session.gameOver }).allow
  }

  /**
   * Run `run` only when the policy allows a user-facing world change right now.
   * Returns the run's result, or `false` when rejected — the world, camera,
   * round and connections stay unchanged.
   *
   * @param {() => any} run
   * @returns {any}
   */
  function requestWorldAction(run) {
    const decision = decideWorldAction(activity())
    if (!decision.allow) return false
    return run()
  }

  // --- Feature entry / exit -------------------------------------------------
  //
  // Every lazy feature entry routes through requestEntry, which decides once
  // up front, again after the lazy import resolves (the feature may have
  // become ineligible while loading), and tags each request with an identity
  // token. Only the latest request per feature may complete: a superseded or
  // cancelled request ignores its async completion entirely, so a stale load
  // can never start a second editor or dialog, and a stale failure cannot
  // clobber a newer request's resources.

  let lastToken = 0
  /** @type {Map<string, number>} feature -> token of its latest pending request */
  const pending = new Map()

  /**
   * May `feature` be entered right now?
   * @param {string} feature one of {@link Feature}
   * @returns {boolean}
   */
  function allowFeatureEntry(feature) {
    return decideFeatureEntry(activity(), feature, { gameOver: session.gameOver }).allow
  }

  /**
   * Route a feature entry through the policy. Returns `true` when the request
   * was accepted (its `load` starts on the next microtask), `false` when
   * rejected — nothing runs and the caller's state stays unchanged.
   *
   * - `load()` produces the feature module/instance (usually a lazy import).
   * - `enter(loaded)` runs only while the request is still current and the
   *   rechecked policy still allows the entry.
   * - `onReject(decision)` runs on an up-front rejection.
   * - `onFailure(reason)` runs when the current request's load fails (an
   *   Error) or the recheck rejects (a decision): the handler releases only
   *   this request's resources and restores the prior control state.
   *
   * @template T
   * @param {string} feature one of {@link Feature}
   * @param {{ load?: () => T | Promise<T>, enter?: (loaded: T) => void, onReject?: (decision: { allow: boolean, reason?: string }) => void, onFailure?: (reason: any) => void }} [handlers]
   * @returns {boolean} whether the request was accepted
   */
  function requestEntry(feature, handlers = {}) {
    const { load, enter, onReject, onFailure } = handlers
    const decision = decideFeatureEntry(activity(), feature, { gameOver: session.gameOver })
    if (!decision.allow) {
      onReject?.(decision)
      return false
    }
    const token = ++lastToken
    pending.set(feature, token)
    const isCurrent = () => pending.get(feature) === token
    const release = () => {
      if (isCurrent()) pending.delete(feature)
    }
    // Deferring load() to a microtask keeps even a synchronous throw on the
    // async path, so onFailure always runs after the caller's synchronous
    // request-time setup (dialog shown, controls captured) has completed.
    Promise.resolve()
      .then(() => load?.())
      .then(
        (loaded) => {
          // A superseded or cancelled request ignores its completion entirely.
          if (!isCurrent()) return
          // Recheck eligibility after the lazy import resolved: the feature
          // may have become ineligible while loading.
          const recheck = decideFeatureEntry(activity(), feature, {
            gameOver: session.gameOver,
          })
          if (!recheck.allow) {
            release()
            onFailure?.(recheck)
            return
          }
          release()
          try {
            enter?.(loaded)
          } catch (err) {
            // An entry that throws mid-way releases through the same failure
            // path instead of surfacing as an unhandled rejection.
            onFailure?.(err)
          }
        },
        (err) => {
          // A stale failure must not touch a newer request's resources.
          if (!isCurrent()) return
          release()
          onFailure?.(err)
        },
      )
      // Last-resort guard: the coordinator never leaves an unhandled
      // rejection behind (loading.js would show it as a boot error). Every
      // expected failure is already routed to onFailure above, so anything
      // reaching this handler is a bug in a request handler (load, enter or
      // onFailure itself threw) — log it so the failure stays diagnosable.
      .catch((err) => {
        console.warn('game_modes_entry', err)
      })
    return true
  }

  /**
   * Route a feature exit through the coordinator: cancel any pending entry for
   * `feature` (so a dismissed-then-resolved load is ignored) and run `run`.
   *
   * @param {string} feature one of {@link Feature}
   * @param {() => void} [run]
   */
  function requestExit(feature, run) {
    pending.delete(feature)
    run?.()
  }

  return {
    activity,
    allowWorldAction,
    allowInputAction,
    requestWorldAction,
    allowFeatureEntry,
    requestEntry,
    requestExit,
  }
}
