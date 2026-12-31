// Shared "run directly" guard for executable scripts: true when the module is
// the process entry point (`node <file>`), false when imported by another
// module (tests, build scripts).
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * @param {string} importMetaUrl the module's own `import.meta.url`
 * @param {string | undefined} [argv1] entry script path (defaults to process.argv[1])
 * @returns {boolean} whether the module was run directly
 */
export function isMainModule(importMetaUrl, argv1 = process.argv[1]) {
  return Boolean(argv1) && resolve(argv1) === fileURLToPath(importMetaUrl)
}
