// @ts-check
// Internationalization (i18n) browser bootstrap for VSkitour. Keeps the
// historic module name and export surface for all UI consumers; the pure,
// environment-agnostic core (dictionary registry, lazy locale loading,
// translation, language state) lives in src/i18n/core.js, which src/sim/**
// imports headlessly.
//
// Boot ordering is deliberate: this module keeps a top-level await that loads
// ONLY the active locale before any importer evaluates, because main.js calls
// tr() in top-level statements (the first loading-screen labels) and every UI
// module expects a loaded dictionary at import time. The await lives HERE,
// not in the core, so the sim layer stays free of import-time side effects
// (enforced by test/contracts.test.js).
//
// Usage:
//   import {t, setLanguage, getLanguage, applyTranslations, languages, onLanguageChange} from './i18n.js'
//   t('load.start')                    // translate a key
//   t('load.pct', {n: 42})             // with interpolation
//   await setLanguage('de')            // switch language (persists to localStorage)
//   applyTranslations(document.body)   // apply data-i18n attributes in DOM

import {
  getLanguage,
  initLanguage,
  languageChangeListenerCount,
  loadedLanguages,
  languages,
  onLanguageChange,
  setLanguage as setCoreLanguage,
  t,
} from './core.js'

export { getLanguage, languageChangeListenerCount, loadedLanguages, languages, onLanguageChange, t }

/** @typedef {import('./core.js').TranslationKey} TranslationKey static key from i18n-en.js */

const STORAGE_KEY = 'vskitour.lang'
const LEGACY_STORAGE_KEY = 'vtour.lang'

/** @returns {string} */
function detectLanguage() {
  // English is the default; only an explicit saved choice overrides it.
  // (Browser-language detection used to pick e.g. German automatically.)
  try {
    const saved = localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LEGACY_STORAGE_KEY)
    if (saved && languages.some((l) => l.code === saved)) return saved
  } catch {
    // Storage may be unavailable (private browsing); English is the default.
  }
  return 'en'
}

// Only load the active language at startup so inactive locales are not
// fetched or parsed until the user switches languages. Top-level await kept
// deliberately (see the header comment): importers — main.js above all —
// evaluate only after the active dictionary is ready.
const bootLanguage = detectLanguage()
await initLanguage(bootLanguage)

/**
 * Switch the active language: loads the dictionary through the pure core,
 * then persists the choice and re-applies the DOM (document language and
 * data-i18n* attributes) before onLanguageChange subscribers are notified.
 * @param {string} lang
 * @returns {Promise<void>}
 */
export async function setLanguage(lang) {
  return setCoreLanguage(lang, (applied) => {
    try {
      localStorage.setItem(STORAGE_KEY, applied)
      localStorage.removeItem(LEGACY_STORAGE_KEY)
    } catch {
      // Persistence is best-effort; the language still applies for the session.
    }
    if (typeof document !== 'undefined') {
      document.documentElement.lang = applied
      applyTranslations(document)
    }
  })
}

// ---- DOM translation via data-i18n attributes ----
// Elements can use:
//   data-i18n="key"              -> sets textContent
//   data-i18n-html="key"         -> sets innerHTML (for strings with markup)
//   data-i18n-title="key"        -> sets title attribute
//   data-i18n-aria="key"         -> sets aria-label attribute
//   data-i18n-placeholder="key"  -> sets placeholder attribute

// One row per data-i18n* channel: [attribute selector, dataset key, setter].
// The dataset key is the camelCase form of the data-* attribute name.
// data-i18n-html deliberately keeps innerHTML: a small set of curated
// dictionary values carries static markup (e.g. <br> in cam.* keys).
/** @type {Array<[string, string, (el: HTMLElement, text: string) => void]>} */
const I18N_CHANNELS = [
  [
    '[data-i18n]',
    'i18n',
    (el, text) => {
      el.textContent = text
    },
  ],
  [
    '[data-i18n-html]',
    'i18nHtml',
    (el, text) => {
      el.innerHTML = text
    },
  ],
  [
    '[data-i18n-title]',
    'i18nTitle',
    (el, text) => {
      el.title = text
    },
  ],
  ['[data-i18n-aria]', 'i18nAria', (el, text) => el.setAttribute('aria-label', text)],
  [
    '[data-i18n-placeholder]',
    'i18nPlaceholder',
    (el, text) => {
      const input = /** @type {HTMLInputElement} */ (el)
      input.placeholder = text
    },
  ],
]

/**
 * @param {ParentNode} [root] scope to translate (defaults to document)
 */
export function applyTranslations(root) {
  const scope = root || document
  // data-i18n* values are statically validated against i18n-en.js by
  // test/contracts.test.js; the cast below only satisfies the TranslationKey
  // parameter type and changes no runtime behavior.
  for (const [selector, datasetKey, set] of I18N_CHANNELS) {
    for (const el of /** @type {NodeListOf<HTMLElement>} */ (scope.querySelectorAll(selector))) {
      set(el, t(/** @type {TranslationKey} */ (el.dataset[datasetKey])))
    }
  }
}

// Set initial document language (guarded so Node-based tests can import this module)
if (typeof document !== 'undefined') document.documentElement.lang = getLanguage()
