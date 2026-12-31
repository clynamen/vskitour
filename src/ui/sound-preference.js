// @ts-check
// Sound preference state is shared by the gameplay mixer and search receiver.
// Factories provide isolated instances for fixtures; the default bindings
// below preserve a shared store for standalone consumers. The composition
// root injects one common instance into its gameplay and search consumers.

/** @returns {Storage | null} */
function browserStorage() {
  try {
    return globalThis.localStorage ?? null
  } catch {
    // Storage may be unavailable (private browsing); sound defaults to on.
    return null
  }
}

/**
 * @param {object} [options]
 * @param {Storage | null} [options.storage] injected persistence; undefined
 *   probes browser storage lazily on first use, preserving boot/test ordering
 * @param {boolean} [options.initial] initial value; undefined retains the
 *   historic lazy first-read latch
 */
export function createSoundPreference({ storage: injectedStorage, initial } = {}) {
  let storage = injectedStorage
  let storageResolved = injectedStorage !== undefined
  let enabled = initial
  /** @type {Set<(value: boolean) => void>} */
  const listeners = new Set()

  /** @returns {Storage | null} */
  function getStorage() {
    if (!storageResolved) {
      storage = browserStorage()
      storageResolved = true
    }
    return storage ?? null
  }

  /** @returns {boolean} */
  function soundEnabled() {
    if (enabled === undefined) {
      try {
        enabled = getStorage()?.getItem('vskitour.sound') !== 'off'
      } catch {
        enabled = true
      }
    }
    return enabled
  }

  /** @param {boolean} value */
  function setSoundEnabled(value) {
    enabled = value
    try {
      const storage = getStorage()
      if (value) storage?.setItem('vskitour.sound', 'on')
      else storage?.setItem('vskitour.sound', 'off')
    } catch {
      // Persistence is best-effort; the in-memory switch still applies.
    }
    for (const listener of listeners) listener(value)
  }

  /**
   * @param {(value: boolean) => void} listener
   * @returns {() => void} unsubscribe
   */
  function onSoundChange(listener) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }

  return { soundEnabled, setSoundEnabled, onSoundChange }
}

// Standalone consumers intentionally share this default. Tests that need
// isolation should create their own preference and inject it at the boundary.
const defaults = createSoundPreference()
export const defaultSoundPreference = defaults

/** @returns {boolean} */
export function soundEnabled() {
  return defaults.soundEnabled()
}

/** @param {boolean} value */
export function setSoundEnabled(value) {
  defaults.setSoundEnabled(value)
}

/**
 * @param {(value: boolean) => void} listener
 * @returns {() => void}
 */
export function onSoundChange(listener) {
  return defaults.onSoundChange(listener)
}
