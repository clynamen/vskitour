// On-demand loaders for Studio (Development scenes/inspectors) and Tutorial.
// Uses explicit static-string dynamic imports so source/build.mjs stamps
// transitive content hashes (?v=...) and sw.js precaches them for offline use.
//
// Every feature entry and exit routes through the game-mode coordinator
// (src/ui/game-modes.js), so eligibility is decided in one place — before the
// module loads and again after the lazy import resolves. studio.js deliberately
// does not reinstall any menu handlers after its first load: a guard added only
// to the initial handlers would disappear. The menu bindings below are the single
// owner; Studio inspection entry/exit reach the world controller's room sync
// through the injected syncWorld callback.
// @ts-check
import { Feature } from './game-modes.js'
import { $, dialog$ } from './dom.js'

/** @typedef {ReturnType<typeof import('./game-modes.js').createGameModes>} GameModes */
/** @typedef {import('../sim/session.js').LastRelease} LastRelease */
/** @typedef {import('./facade-types.js').PresentationFacade} PresentationFacade */
/** @typedef {import('./facade-types.js').ControlsFacade} ControlsFacade */
/** @typedef {import('./facade-types.js').SnowFacade} SnowFacade */
/** @typedef {import('./facade-types.js').TutorialApp} TutorialApp */
/** @typedef {import('./facade-types.js').BuriedSearchApp} BuriedSearchApp */

// Narrow per-feature adapters: only what these wrappers and their checked
// callers read. The lazy modules' own returns are checked against these at
// the assignment below, so a controller that drops a member fails here.
// (Declared structurally rather than via ReturnType<typeof import(...)>:
// import-type queries resolve lazily and generic inference through them
// falls back to any.)
/**
 * @typedef {object} StudioInstance
 * @property {(name: string | undefined) => void} open
 * @property {boolean} active
 * @property {(seconds: number) => void} render
 */
/**
 * @typedef {object} TutorialInstance
 * @property {(startChapter?: number) => void} enter
 * @property {boolean} active
 * @property {boolean} usesDiorama
 * @property {number} chapter
 * @property {{x: number, z: number}} probe
 * @property {boolean} allowAutoRelease
 * @property {{forward: boolean, steer: number, brake: boolean} | null} [demoDrive] defined via Object.defineProperty on the bridge
 * @property {() => void} [clearDemoDrive]
 * @property {() => void} refreshLabStats
 * @property {(seconds: number) => void} updateSkier
 * @property {(seconds: number, resized: boolean) => void} render
 * @property {(info: any) => void} onBurial
 */
/**
 * @typedef {object} BuriedSearchInstance
 * @property {() => boolean} enter
 * @property {(seconds: number) => void} update
 * @property {(code: string) => boolean} handleShortcut
 * @property {boolean} active
 */
/**
 * @typedef {object} PathEditorInstance
 * @property {() => void} start
 * @property {() => void} stop
 * @property {() => void} render
 */

/**
 * @param {object} deps
 * @param {PresentationFacade} deps.graphics
 * @param {ControlsFacade} deps.controls orbit controls
 * @param {import('./controls.js').DriveController} deps.drive
 * @param {SnowFacade} deps.snow
 * @param {() => LastRelease | null} deps.getLastRelease
 * @param {GameModes} deps.modes
 * @param {() => void} deps.syncWorld room sync on inspection entry/exit
 */
export function createLazyStudio({
  graphics,
  controls,
  drive,
  snow,
  getLastRelease,
  modes,
  syncWorld,
}) {
  const menuDialog = dialog$('menuDialog')
  const menu = dialog$('devMenu')
  /** @type {StudioInstance | null} */
  let instance = null
  /** @type {Promise<StudioInstance> | null} */
  let loading = null

  $('menuButton').onclick = () => {
    drive.clear()
    // On phones the menu button lives inside the settings panel; close it so
    // the panel cannot stay open on top of whatever the menu starts.
    if (document.body.classList.contains('settingsOpen')) $('closeSettings')?.click()
    menuDialog.showModal()
  }
  $('menuDismiss').onclick = () => menuDialog.close()
  // Opening the Development menu enters the Studio activity (it takes over
  // frame routing), so it routes through the same coordinator decision as the
  // scene buttons below. A rejected request leaves the menu open, keeping
  // Settings reachable.
  $('menuDevelopment').onclick = () => {
    modes.requestEntry(Feature.Studio, {
      enter: () => {
        drive.clear()
        menuDialog.close()
        menu.showModal()
      },
    })
  }
  // close fires in a later task. Cancel immediately on explicit dismissal,
  // and cover the native Escape path and other menu actions as well.
  $('devDismiss').onclick = () => modes.requestExit(Feature.Studio, () => menu.close())
  menu.oncancel = () => modes.requestExit(Feature.Studio)
  menu.onclose = () => {
    if (!menu.open) modes.requestExit(Feature.Studio)
  }

  // Suppress gameplay shortcuts while devMenu is open before studio.js loads.
  window.addEventListener(
    'keydown',
    (e) => {
      if (instance || !menu.open) return
      e.stopImmediatePropagation()
    },
    true,
  )

  async function ensureStudio() {
    if (instance) return instance
    if (!loading) {
      loading = import('./studio.js')
        .then(({ development }) => {
          instance = development(graphics, controls, drive, snow, getLastRelease, syncWorld)
          return instance
        })
        .catch((err) => {
          loading = null
          console.error('Failed to load studio module:', err)
          throw err
        })
    }
    return loading
  }

  // Scene buttons route through the coordinator so eligibility is checked in
  // one place, before and after studio.js loads. The entry rechecks after the
  // import resolves and ignores stale completions via the request token.
  /** @param {string | undefined} name scene id from the button's data-open */
  function requestOpen(name) {
    return modes.requestEntry(Feature.Studio, {
      load: ensureStudio,
      enter: (studio) => {
        if (menu.open) studio.open(name)
      },
    })
  }

  // Static HTML contract: [data-open] appears only on <button> elements.
  for (const button of /** @type {NodeListOf<HTMLElement>} */ (
    menu.querySelectorAll('[data-open]')
  )) {
    button.onclick = () => requestOpen(button.dataset.open)
  }

  return {
    get active() {
      return menu.open || !!instance?.active
    },
    /** @param {number} seconds */
    render(seconds) {
      instance?.render(seconds)
    },
  }
}

/**
 * @param {() => TutorialApp} getApp late-bound app adapter for the tutorial bridge (wired by composition.js; closed typedef so key typos fail here)
 * @param {GameModes} modes
 */
export function createLazyTutorial(getApp, modes) {
  /** @type {TutorialInstance | null} */
  let instance = null
  /** @type {Promise<TutorialInstance> | null} */
  let loading = null

  async function ensureTutorial() {
    if (instance) return instance
    if (!loading) {
      loading = import('./tutorial/bridge.js')
        .then(({ createTutorialBridge }) => {
          instance = createTutorialBridge(getApp())
          return instance
        })
        .catch((err) => {
          loading = null
          console.error('Failed to load tutorial module:', err)
          throw err
        })
    }
    return loading
  }

  /** @param {number} [chapter] */
  function enter(chapter = 1) {
    // The coordinator decides up front and rechecks after the import resolves,
    // replacing the scattered canOpenTutorial guards. Rejections stay silent,
    // as before; load failures are logged by ensureTutorial.
    modes.requestEntry(Feature.Tutorial, {
      load: ensureTutorial,
      enter: (tut) => tut.enter(chapter),
    })
  }

  $('tutorialBtn').onclick = () => enter(1)
  $('startTutorial').onclick = () => enter(2)

  return {
    enter,
    get active() {
      return !!instance?.active
    },
    get usesDiorama() {
      return !!instance?.usesDiorama
    },
    get chapter() {
      return instance?.chapter ?? 0
    },
    // risk-ui reads these through composition.js's getContext().tutorial (the lazy
    // wrapper), so they must be forwarded or sampleRiskAtSkis crashes on
    // undefined.probe and auto-release stays disabled in the tutorial.
    get probe() {
      return instance?.probe ?? { x: 0, z: -64 }
    },
    get allowAutoRelease() {
      return !!instance?.allowAutoRelease
    },
    get demoDrive() {
      return instance?.demoDrive ?? null
    },
    clearDemoDrive() {
      instance?.clearDemoDrive()
    },
    refreshLabStats() {
      instance?.refreshLabStats()
    },
    /** @param {number} seconds */
    updateSkier(seconds) {
      instance?.updateSkier(seconds)
    },
    /**
     * @param {number} seconds
     * @param {boolean} resized
     */
    render(seconds, resized) {
      instance?.render(seconds, resized)
    },
    /** @param {any} coverage burial report from the simulator */
    onBurial(coverage) {
      instance?.onBurial(coverage)
    },
  }
}

/**
 * @param {ControlsFacade} controls orbit controls
 * @param {import('./controls.js').DriveController} drive
 * @param {GameModes} modes
 * @param {() => Promise<typeof import('./path-editor.js')>} [loadEditor] injectable for headless tests; the
 *   production default keeps the explicit static-string import so build.mjs
 *   stamps it and sw.js precaches it.
 */
export function createLazyPath(
  controls,
  drive,
  modes,
  loadEditor = () => import('./path-editor.js'),
) {
  const dialog = dialog$('pathDialog')
  /** @type {PathEditorInstance | undefined} */
  let editor
  /** @type {boolean | undefined} */
  let enabled
  $('openPath').onclick = () => {
    if (dialog.open) return
    const approved = modes.requestEntry(Feature.Path, {
      load: loadEditor,
      enter: ({ createPathEditor }) => {
        // The request token already ignores stale completions; this guard
        // covers the close event, which the browser fires in a later task
        // after close() — the dialog may already be dismissed here.
        if (!dialog.open) return
        editor ??= createPathEditor()
        editor.start()
      },
      onFailure: (reason) => {
        if (reason instanceof Error) console.error(reason)
        // Release only this request's resources: closing fires onclose, which
        // restores the prior control state through requestExit.
        if (dialog.open) dialog.close()
      },
    })
    // A rejected request leaves everything untouched — the menu stays open.
    if (!approved) return
    drive.clear()
    dialog$('menuDialog').close()
    enabled = controls.enabled
    controls.enabled = false
    dialog.showModal()
  }
  dialog.onclose = () => {
    // Closing cancels any pending entry (a dismissed-then-resolved load is
    // ignored) and restores the prior control state exactly once.
    modes.requestExit(Feature.Path, () => {
      editor?.stop()
      controls.enabled = enabled
      drive.clear()
    })
  }
  $('pathExit').onclick = () => dialog.close()
  return {
    get active() {
      return dialog.open
    },
    render() {
      editor?.render()
    },
  }
}

// Buried Search loads on demand like the other lazy features. The click
// handler routes entry through the game-mode coordinator; the frame loop and
// the shortcut router read `active` / forward input through this wrapper.
/**
 * @param {() => BuriedSearchApp} getApp late-bound app adapter for the search controller (wired by composition.js; closed typedef so key typos fail here)
 * @param {GameModes} modes
 */
export function createLazyBuriedSearch(getApp, modes) {
  /** @type {BuriedSearchInstance | null} */
  let instance = null
  /** @type {Promise<BuriedSearchInstance> | null} */
  let loading = null

  async function ensure() {
    if (instance) return instance
    if (!loading) {
      loading = import('./buried-search.js')
        .then(({ createBuriedSearch }) => {
          instance = createBuriedSearch(getApp())
          return instance
        })
        .catch((err) => {
          loading = null
          console.error('Failed to load buried-search module:', err)
          throw err
        })
    }
    return loading
  }

  $('openBuriedSearch').onclick = () => {
    const approved = modes.requestEntry(Feature.BuriedSearch, {
      load: ensure,
      enter: (bs) => bs.enter(),
      onReject: (decision) =>
        console.warn(`Buried Search: cannot enter right now (${decision.reason})`),
      onFailure: (reason) => console.error('Buried Search entry failed:', reason),
    })
    // Rejected requests leave the menu open so Settings stays reachable; the
    // controller's own enter() guards remain as defense in depth.
    if (approved) dialog$('menuDialog').close()
  }

  return {
    get active() {
      return !!instance?.active
    },
    /** @param {number} seconds */
    update(seconds) {
      instance?.update(seconds)
    },
    /**
     * @param {string} code keyboard event.code
     * @returns {boolean} whether the search consumed the shortcut
     */
    handleShortcut(code) {
      return instance?.handleShortcut(code) ?? false
    },
  }
}
