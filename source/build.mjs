// Stage static files into dist/ for deployment and stamp deterministic
// transitive content hashes onto local JS/CSS imports automatically.
import { createHash } from 'node:crypto'
import { cp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, posix, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { collectStaticFiles, LEGAL_FILES } from './manifest.mjs'
import { isMainModule } from './is-main.mjs'
import { moduleRefs } from './module-refs.mjs'
import { stripComments } from './text-utils.mjs'
import { walkDir } from './walk.mjs'
import { writeVersionFile } from './version.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, 'dist')

const HEADERS = `/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin

/
  Cache-Control: no-cache

/index.html
  Cache-Control: no-cache

/sw.js
  Cache-Control: no-cache

/manifest.webmanifest
  Cache-Control: public, max-age=3600

/node_modules/three/*
  Cache-Control: public, max-age=31536000, immutable

/assets/*
  Cache-Control: public, max-age=3600
`

// HTML refs include static imports inside inline module scripts: without
// stamping those, index.html and the JS bundles would load two different
// URLs of the same module (e.g. src/i18n/i18n.js) and end up with two
// independent module instances and diverging state (the language bug).
const HTML_REF_RE =
  /((?:href|src)=["'](?:\.\/)?|import\(\s*['"]|from\s*['"])((?:\.\.?\/)?[a-zA-Z0-9._/-]+\.(?:js|css))(?:\?[^"']*)?(["'])/g

const sha8 = (text) => createHash('sha256').update(text).digest('hex').slice(0, 8)

function resolveTarget(fromFile, ref) {
  const dir = posix.dirname(fromFile)
  return posix.normalize(dir === '.' ? ref : posix.join(dir, ref))
}

export function computeTransitiveHashes(sources) {
  const deps = new Map()
  const hashes = new Map()
  for (const [file, text] of sources) {
    const list = new Set()
    if (file.endsWith('.html')) {
      for (const match of text.matchAll(HTML_REF_RE)) {
        const target = resolveTarget(file, match[2])
        if (sources.has(target)) list.add(target)
      }
    } else if (file.endsWith('.js')) {
      for (const { target } of moduleRefs(file, text)) {
        if (target && sources.has(target)) list.add(target)
      }
    }
    deps.set(file, [...list].sort())
  }
  // Resolve each dependency before its importer, regardless of graph depth.
  const visiting = new Set()
  function hash(file) {
    if (hashes.has(file)) return hashes.get(file)
    if (visiting.has(file)) throw new Error(`Circular dependency while stamping ${file}`)
    visiting.add(file)
    const sig = deps
      .get(file)
      .map((d) => `${d}=${hash(d)}`)
      .join('\n')
    visiting.delete(file)
    const result = sha8(`${sources.get(file)}\n${sig}`)
    hashes.set(file, result)
    return result
  }
  for (const file of sources.keys()) hash(file)
  return hashes
}

export function rewriteRefs(file, text, hashes) {
  if (file.endsWith('.js')) {
    for (const { target, start, end } of moduleRefs(file, text).reverse()) {
      if (!target || !hashes.has(target)) continue
      const ref = text.slice(start, end).split('?')[0]
      text = text.slice(0, start) + ref + '?v=' + hashes.get(target) + text.slice(end)
    }
    return text
  }
  if (!file.endsWith('.html')) return text
  return text.replace(HTML_REF_RE, (full, prefix, ref, quote) => {
    const target = resolveTarget(file, ref)
    const hash = hashes.get(target)
    return hash ? `${prefix}${ref}?v=${hash}${quote}` : full
  })
}

async function copyFileRelative(rel) {
  const src = join(root, rel)
  const dst = join(out, rel)
  await mkdir(dirname(dst), { recursive: true })
  await cp(src, dst)
}

// Verify every stamped local asset reference in dist/ exists in the Service
// Worker PRECACHE manifest and that no runtime module uses an unstamped
// dynamic import() that would fail offline.
export async function verifyPrecache(distDir, precacheList) {
  const precacheSet = new Set(precacheList)
  const stampedRe =
    /['"]((?:\.\/|\.\.\/|src\/|assets\/|node_modules\/)[^'"?#]+?\.(?:js|mjs|css|json)\?v=[0-9a-f]+)['"]/g
  const missing = new Set()
  const unstampedDynamic = []

  const files = await walkDir(distDir)
  for (const file of files) {
    const rel = posix.normalize(file.slice(distDir.length + 1).replaceAll('\\', '/'))
    if (rel === 'sw.js' || !/\.(?:js|html)$/.test(rel)) continue
    const text = await readFile(file, 'utf8')
    const clean = rel.endsWith('.js') ? stripComments(text) : text

    for (const match of clean.matchAll(stampedRe)) {
      const ref = match[1]
      const resolved =
        ref.startsWith('./') || ref.startsWith('../')
          ? `/${posix.normalize(posix.join(posix.dirname(rel), ref))}`
          : `/${posix.normalize(ref)}`
      if (!precacheSet.has(resolved)) missing.add(`${rel} -> ${resolved}`)
    }

    if (rel.startsWith('src/') && rel.endsWith('.js')) {
      for (const { specifier: spec, dynamic, target } of moduleRefs(rel, text)) {
        if (/^three(?:\/addons\/[^?#]+)?$/.test(spec)) {
          const mapped =
            spec === 'three'
              ? '/node_modules/three/build/three.module.js'
              : `/node_modules/three/examples/jsm/${spec.slice('three/addons/'.length)}`
          if (!precacheSet.has(mapped)) missing.add(`${rel} -> ${mapped}`)
          continue
        }
        if (!target || !/\.js\?v=[0-9a-f]+$/.test(spec)) {
          if (dynamic) unstampedDynamic.push(`${rel}: import(${spec})`)
          else missing.add(`${rel} -> ${spec}`)
        } else {
          const url = '/' + target + spec.slice(spec.indexOf('?'))
          if (!precacheSet.has(url)) missing.add(`${rel} -> ${url}`)
        }
      }
    }
  }

  if (missing.size || unstampedDynamic.length) {
    const details = []
    if (missing.size) details.push(`Unprecached refs:\n  - ${[...missing].join('\n  - ')}`)
    if (unstampedDynamic.length) {
      details.push(
        `Unstamped dynamic imports (must be static string literals):\n  - ${unstampedDynamic.join('\n  - ')}`,
      )
    }
    throw new Error(`Offline precache verification failed:\n${details.join('\n')}`)
  }
  return { checked: files.length, precacheCount: precacheSet.size }
}

// Clean dist/, stamp version.js, discover the static manifest, then write
// every root source with transitive `?v=<hash>` ref rewriting and copy the
// Three.js and asset files. Returns the discovered file lists and hashes.
export async function stageSources() {
  await rm(out, { recursive: true, force: true })
  await mkdir(out, { recursive: true })

  // Stamp version.js with the current commit before file discovery so it is
  // staged, content-hash-stamped, and precached like every other root file.
  await writeVersionFile(root)

  const { rootFiles, threeFiles, assetFiles, allFiles } = await collectStaticFiles(root)
  const sources = new Map()
  for (const file of rootFiles) {
    sources.set(file, await readFile(join(root, file), 'utf8'))
  }
  const hashes = computeTransitiveHashes(sources)

  for (const [file, text] of sources) {
    const dst = join(out, file)
    await mkdir(dirname(dst), { recursive: true })
    await writeFile(dst, rewriteRefs(file, text, hashes), 'utf8')
  }

  for (const file of [...threeFiles, ...assetFiles]) {
    await copyFileRelative(file)
  }
  return { rootFiles, threeFiles, assetFiles, allFiles, hashes }
}

// --- Service worker: inject precache manifest + cache version ---
export async function stampServiceWorker({ rootFiles, threeFiles, assetFiles, hashes }) {
  const swSource = await readFile(join(root, 'sw.js'), 'utf8')

  // Maps cache version: content hash of everything under assets/, so tour
  // maps stay offline-available across app deploys and only refresh when
  // the map files themselves change.
  const mapsVersion = sha8(
    (
      await Promise.all(
        assetFiles
          .filter((f) => f.startsWith('assets/'))
          .sort()
          .map(async (f) => `${f}=${sha8(await readFile(join(root, f)))}`),
      )
    ).join('\n'),
  )

  // Precache list: app shell + core assets. Map-specific assets are runtime-cached.
  const precache = []
  precache.push('/index.html')
  precache.push('/manifest.webmanifest')
  for (const file of LEGAL_FILES) precache.push(`/${file}`)
  for (const file of rootFiles) {
    if (file === 'index.html' || file === 'manifest.webmanifest' || LEGAL_FILES.includes(file)) {
      continue
    }
    const hash = hashes.get(file)
    precache.push(hash ? `/${file}?v=${hash}` : `/${file}`)
  }
  for (const file of threeFiles) {
    precache.push(`/${file}`)
  }
  const coreAssets = [
    'assets/audio/glide.wav',
    'assets/audio/impact.wav',
    'assets/snow.jpg',
    'assets/rock.jpg',
    'assets/tourer.glb',
    'assets/summits.json',
    'assets/LICENSE-geodata.txt',
    'assets/icon-192.png',
    'assets/icon-512.png',
    'assets/icon-maskable-192.png',
    'assets/icon-maskable-512.png',
  ]
  for (const file of coreAssets) {
    if (assetFiles.includes(file)) precache.push(`/${file}`)
  }

  // Keep an installing worker isolated from the active shell even on
  // worker-only, asset-only or Three.js dependency updates.
  const cacheVersion = sha8(
    JSON.stringify([
      swSource,
      mapsVersion,
      precache,
      [...hashes].sort(),
      await Promise.all(threeFiles.map(async (file) => sha8(await readFile(join(out, file))))),
    ]),
  )
  const swOut = swSource
    .replace("'__CACHE_VERSION__'", JSON.stringify(cacheVersion))
    .replace("'__MAPS_VERSION__'", JSON.stringify(mapsVersion))
    .replace("'__PRECACHE_MANIFEST__'", JSON.stringify(precache))
  await writeFile(join(out, 'sw.js'), swOut, 'utf8')
  const verified = await verifyPrecache(out, precache)
  console.log(
    `Service worker: cache ${cacheVersion}, ${verified.precacheCount} precache URLs (verified)`,
  )
  return { cacheVersion, precache }
}

export async function writeHeaders() {
  await writeFile(join(out, '_headers'), HEADERS, 'utf8')
}

export async function reportSize(allFiles) {
  let totalBytes = 0
  for (const file of allFiles) {
    totalBytes += (await stat(join(out, file))).size
  }
  totalBytes += (await stat(join(out, '_headers'))).size
  totalBytes += (await stat(join(out, 'sw.js'))).size
  console.log(
    `Staged ${allFiles.length + 2} files (${(totalBytes / 1024 / 1024).toFixed(2)} MB) into dist/`,
  )
}

async function main() {
  const staged = await stageSources()
  await stampServiceWorker(staged)
  await writeHeaders()
  await reportSize(staged.allFiles)
}

// Run directly (npm run stage), not when imported by tests or other scripts.
if (isMainModule(import.meta.url)) {
  await main()
}
