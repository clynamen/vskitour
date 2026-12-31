// Syntax-check JS/MJS files in the repository (or explicit file paths passed
// on the CLI, e.g. from .githooks/pre-commit).
import { spawnSync } from 'node:child_process'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { walkDir } from './walk.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', 'assets', 'migrations'])

// Full-path .js/.mjs collection with the historical dot-entry and SKIP_DIRS
// filters, over the shared walker (source/walk.mjs).
const collect = (dir) =>
  walkDir(dir, {
    include: (entry) =>
      (!entry.name.startsWith('.') || entry.name === '.githooks') &&
      !SKIP_DIRS.has(entry.name) &&
      (entry.isDirectory() || entry.name.endsWith('.js') || entry.name.endsWith('.mjs')),
  })

const args = process.argv.slice(2)
const files =
  args.length > 0
    ? args
        .filter((file) => file.endsWith('.js') || file.endsWith('.mjs'))
        .map((file) => resolve(root, file))
        .sort()
    : (await collect(root)).sort()

if (files.length === 0) {
  process.exit(0)
}

let failures = 0

for (const file of files) {
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' })
  if (result.status !== 0) {
    failures++
    process.stderr.write(`Syntax check failed: ${relative(root, file)}\n${result.stderr || ''}`)
  }
}

if (failures > 0) {
  process.stderr.write(`Checked ${files.length} files: ${failures} failed.\n`)
  process.exit(1)
}

console.log(`Syntax check passed for ${files.length} JS/MJS files.`)
