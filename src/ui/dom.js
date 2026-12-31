// Shared typed DOM-query helpers. Leaf module: imports nothing so it cannot
// participate in a circular import. Each helper is document.getElementById(id)
// plus a JSDoc cast to the element kind the static HTML contract (index.html)
// guarantees for the ids its callers query.
// @ts-check

/**
 * Untyped getElementById shorthand for the many UI modules that query
 * assorted element kinds. Returns the element or null when the id is absent.
 * @param {string} id
 * @returns {HTMLElement | null}
 */
export const $ = (id) => document.getElementById(id)

/**
 * @param {string} id
 * @returns {HTMLInputElement | null}
 */
export const input$ = (id) => /** @type {HTMLInputElement | null} */ (document.getElementById(id))

/**
 * @param {string} id
 * @returns {HTMLDialogElement | null}
 */
export const dialog$ = (id) => /** @type {HTMLDialogElement | null} */ (document.getElementById(id))

/**
 * @param {string} id
 * @returns {HTMLOutputElement | null}
 */
export const output$ = (id) => /** @type {HTMLOutputElement | null} */ (document.getElementById(id))

/**
 * @param {string} id
 * @returns {HTMLSelectElement | null}
 */
export const select$ = (id) => /** @type {HTMLSelectElement | null} */ (document.getElementById(id))

/**
 * @param {string} id
 * @returns {HTMLButtonElement | null}
 */
export const button$ = (id) => /** @type {HTMLButtonElement | null} */ (document.getElementById(id))
