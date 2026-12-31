// @ts-check
// Pure, environment-agnostic i18n core for VSkitour: dictionary registry,
// lazy locale loading, translation and language-switch state. NO import-time
// side effects — no localStorage read, no top-level await, no document
// access — so src/sim/** modules can import it headlessly (enforced by
// test/contracts.test.js, which walks the sim transitive import closure and
// by the DOM-less import check there). The browser bootstrap
// (src/i18n/i18n.js) layers language detection, persistence, DOM application
// and the boot-time dictionary load on top of this core.
//
// Browser UI code imports from './i18n.js' (the bootstrap) instead. Headless
// and sim code imports from here and must load a dictionary explicitly when
// it asserts translated strings: await loadDictionary('en').

/** @typedef {keyof typeof import('./i18n-en.js').en} TranslationKey static key from i18n-en.js */

export const languages = [
  { code: 'en', label: 'English', flag: '🇬🇧' },
  { code: 'de', label: 'Deutsch', flag: '🇩🇪' },
  { code: 'it', label: 'Italiano', flag: '🇮🇹' },
]

// Explicit literal dynamic imports so source/build.mjs stamps transitive
// content hashes (?v=...) onto every locale module and sw.js precaches all
// of them for offline language switching. Keep these loaders module-level:
// the build contract pins their exact literal specifiers.
/** @type {Record<string, () => Promise<Record<string, string>>>} */
const localeLoaders = {
  en: () => import('./i18n-en.js').then((m) => m.en),
  de: () => import('./i18n-de.js').then((m) => m.de),
  it: () => import('./i18n-it.js').then((m) => m.it),
}

/**
 * Create an isolated language store. Dictionaries and in-flight loads are
 * derived caches and can be shared explicitly; current/target language and
 * subscribers are behavioral state and are always private to the instance.
 * The default named bindings below retain the single app-wide instance used
 * by the browser bootstrap and simulation modules.
 *
 * @param {object} [options]
 * @param {{dictionaries?: Record<string, Record<string, string>>, pendingLoads?: Map<string, Promise<Record<string, string>>>}} [options.cache]
 */
export function createI18n({ cache } = {}) {
  /** @type {Record<string, Record<string, string>>} */
  const dictionaries = cache?.dictionaries ?? {}
  /** @type {Map<string, Promise<Record<string, string>>>} */
  const pendingLoads = cache?.pendingLoads ?? new Map()
  let currentLang = 'en'
  let targetLang = 'en'
  /** @type {Set<(lang: string) => void>} */
  const listeners = new Set()

  /**
   * Load a locale dictionary on demand — never at import time. Deduplicates
   * in-flight loads; a failed load clears the pending entry so it can retry.
   * @param {string} lang
   * @returns {Promise<Record<string, string> | null>}
   */
  function loadDictionary(lang) {
    if (dictionaries[lang]) return Promise.resolve(dictionaries[lang])
    if (!localeLoaders[lang]) return Promise.resolve(null)
    // Read-then-fill rather than has-then-get so the returned promise is
    // narrowed to defined: the map only ever stores in-flight load promises.
    let load = pendingLoads.get(lang)
    if (!load) {
      load = localeLoaders[lang]()
        .then((dict) => {
          dictionaries[lang] = dict
          return dict
        })
        .catch((err) => {
          pendingLoads.delete(lang)
          throw err
        })
      pendingLoads.set(lang, load)
    }
    return load
  }

  /** @returns {string} */
  function getLanguage() {
    return currentLang
  }

  /** @returns {string[]} */
  function loadedLanguages() {
    return Object.keys(dictionaries)
  }

  /**
   * Set the initial language and load its dictionary. Performs no persistence,
   * DOM writes or subscriber notification.
   * @param {string} lang
   * @returns {Promise<void>}
   */
  async function initLanguage(lang) {
    if (!languages.some((l) => l.code === lang)) lang = 'en'
    currentLang = lang
    targetLang = lang
    await loadDictionary(lang)
  }

  /**
   * Switch the active language, protecting against rapid-switch races with
   * targetLang before notifying subscribers.
   * @param {string} lang
   * @param {(lang: string) => void} [apply] runs after the language is set
   * @returns {Promise<void>}
   */
  async function setLanguage(lang, apply) {
    if (!languages.some((l) => l.code === lang)) return
    if (lang === currentLang && targetLang === lang) return
    targetLang = lang
    try {
      await loadDictionary(lang)
    } catch (err) {
      if (targetLang === lang) targetLang = currentLang
      console.warn(`Unable to load language "${lang}":`, err)
      return
    }
    // Ignore stale completions if the user clicked another flag while loading.
    if (targetLang !== lang) return
    currentLang = lang
    apply?.(lang)
    for (const fn of listeners) fn(lang)
  }

  /**
   * @param {(lang: string) => void} fn
   * @returns {() => void} unsubscribe
   */
  function onLanguageChange(fn) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  }

  /** @returns {number} */
  function languageChangeListenerCount() {
    return listeners.size
  }

  /**
   * Translate a key into the active language with {placeholder} interpolation.
   * Runtime fallback is active dictionary, then English, then the key itself.
   * @param {TranslationKey} key
   * @param {Record<string, any>} [params] interpolation values
   * @returns {string}
   */
  function t(key, params) {
    const dict =
      dictionaries[currentLang] || dictionaries.en || /** @type {Record<string, string>} */ ({})
    let str = dict[key] ?? dictionaries.en?.[key] ?? key
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        str = str.replaceAll(`{${k}}`, String(v))
      }
    }
    return str
  }

  return {
    loadDictionary,
    getLanguage,
    loadedLanguages,
    initLanguage,
    setLanguage,
    onLanguageChange,
    languageChangeListenerCount,
    t,
  }
}

// This default is deliberately the only app-wide behavioral instance. Sim
// modules import these bindings directly, while the browser bootstrap layers
// persistence and DOM work on top of the same instance.
const defaults = createI18n()

/** @param {string} lang */
export function loadDictionary(lang) {
  return defaults.loadDictionary(lang)
}

/** @returns {string} */
export function getLanguage() {
  return defaults.getLanguage()
}

/** @returns {string[]} */
export function loadedLanguages() {
  return defaults.loadedLanguages()
}

/** @param {string} lang */
export function initLanguage(lang) {
  return defaults.initLanguage(lang)
}

/**
 * @param {string} lang
 * @param {(lang: string) => void} [apply]
 */
export function setLanguage(lang, apply) {
  return defaults.setLanguage(lang, apply)
}

/**
 * @param {(lang: string) => void} fn
 * @returns {() => void}
 */
export function onLanguageChange(fn) {
  return defaults.onLanguageChange(fn)
}

/** @returns {number} */
export function languageChangeListenerCount() {
  return defaults.languageChangeListenerCount()
}

/**
 * @param {TranslationKey} key
 * @param {Record<string, any>} [params]
 * @returns {string}
 */
export function t(key, params) {
  return defaults.t(key, params)
}
