// Shared recursive directory walker for the build scripts and contract tests.
// Leaf module: imports only node builtins.
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * Walk a directory tree depth-first in readdir order, collecting files.
 * Directories always recurse when `include` accepts them; `rel` paths are
 * built with forward slashes from `prefix`, matching the historical inline
 * walkers byte-for-byte.
 *
 * @param {string} dir directory to walk
 * @param {object} [options]
 * @param {(entry: import('node:fs').Dirent) => boolean} [options.include]
 *   entry filter for files AND directories; default accepts everything
 * @param {(full: string, rel: string) => string} [options.collect]
 *   maps a collected file to its output value; default keeps the full path
 * @param {string} [prefix] relative prefix used to build `rel` paths
 * @param {string[]} [out] accumulator
 * @returns {Promise<string[]>} collected values in walking order (unsorted;
 *   sort at the call site when deterministic order is required)
 */
export async function walkDir(dir, { include, collect } = {}, prefix = '', out = []) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (include && !include(entry)) continue
    const full = join(dir, entry.name)
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.isDirectory()) await walkDir(full, { include, collect }, rel, out)
    else out.push(collect ? collect(full, rel) : full)
  }
  return out
}

/**
 * The contract tests' walker: recursive `.js`-only collection of
 * forward-slash relative paths under `prefix`, sorted. This is exactly the
 * historical `walkJs(dir, prefix)` semantics shared by contracts.test.js and
 * dom-contracts.test.js.
 *
 * @param {string} dir directory to walk
 * @param {string} prefix relative prefix for the collected paths
 * @returns {Promise<string[]>} sorted relative `.js` paths
 */
export async function walkJsFiles(dir, prefix) {
  const out = await walkDir(
    dir,
    {
      include: (entry) => entry.isDirectory() || entry.name.endsWith('.js'),
      collect: (full, rel) => rel,
    },
    prefix,
  )
  return out.sort()
}
