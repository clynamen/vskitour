// Shared static file discovery used by both dist/ staging and the local phone server.
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { walkDir } from './walk.mjs'

// Root notices are static public files so the About links also work offline.
export const LEGAL_FILES = ['LICENSE', 'THREE-LICENSE.txt', 'FEATHER-LICENSE.txt', 'RESOURCES.md']

export const THREE_FILES = [
  'build/three.module.js',
  'build/three.core.js',
  'examples/jsm/loaders/GLTFLoader.js',
  'examples/jsm/math/ImprovedNoise.js',
  'examples/jsm/controls/OrbitControls.js',
  'examples/jsm/geometries/RoundedBoxGeometry.js',
  'examples/jsm/utils/BufferGeometryUtils.js',
  'examples/jsm/libs/stats.module.js',
]

// Relative-path collection with the historical .DS_Store skip, over the
// shared walker (source/walk.mjs).
const walkRelative = (baseDir, prefix) =>
  walkDir(
    baseDir,
    { include: (entry) => entry.name !== '.DS_Store', collect: (full, rel) => rel },
    prefix,
  )

export async function collectStaticFiles(root) {
  const rootEntries = await readdir(root)
  const topFiles = rootEntries.filter(
    (name) =>
      name === 'index.html' ||
      LEGAL_FILES.includes(name) ||
      name === 'manifest.webmanifest' ||
      name === 'version.js' ||
      name.endsWith('.css'),
  )
  const srcFiles = (await walkRelative(join(root, 'src'), 'src')).filter(
    (name) => name.endsWith('.js') && !name.endsWith('.test.js'),
  )
  const rootFiles = [...topFiles, ...srcFiles].sort()

  const threeFiles = THREE_FILES.map((file) => `node_modules/three/${file}`)
  const assetFiles = (await walkRelative(join(root, 'assets'), 'assets')).sort()
  return {
    rootFiles,
    threeFiles,
    assetFiles,
    allFiles: [...rootFiles, ...threeFiles, ...assetFiles],
  }
}
