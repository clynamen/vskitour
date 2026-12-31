import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { moduleRefs } from '../source/module-refs.mjs'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { collectStaticFiles, LEGAL_FILES } from '../source/manifest.mjs'
import { stripComments } from '../source/text-utils.mjs'
import { walkJsFiles } from '../source/walk.mjs'
import { de } from '../src/i18n/i18n-de.js'
import { en } from '../src/i18n/i18n-en.js'
import { it } from '../src/i18n/i18n-it.js'
import { LEGAL_OPERATOR } from '../src/ui/legal.js'

test('the controls table and HUD agree on jump and sprint shortcuts', async () => {
  const readme = await readFile('README.md', 'utf8')
  const html = await readFile('index.html', 'utf8')
  for (const [id, action, key] of [
    ['jump', 'Jump', 'Space'],
    ['sprint', 'Sprint', 'J'],
  ]) {
    assert.match(readme, new RegExp(`^\\|\\s*${key}\\s*\\|\\s*${action}\\b`, 'm'))
    assert.match(html, new RegExp(`id="${id}"[^>]+title="[^"]*\\(${key}\\)`))
  }
})

test('i18n dictionaries have identical key sets and non-empty strings across en, de, it', () => {
  const enKeys = Object.keys(en).sort()
  const locales = { de, it }

  for (const key of enKeys) {
    assert.equal(typeof en[key], 'string', `en["${key}"] must be a string`)
    assert.ok(en[key].length > 0, `en["${key}"] must be non-empty`)
  }

  for (const [code, dict] of Object.entries(locales)) {
    const keys = Object.keys(dict).sort()
    const missing = enKeys.filter((k) => !(k in dict))
    const extra = keys.filter((k) => !(k in en))
    assert.deepEqual(missing, [], `Keys missing from i18n-${code}.js`)
    assert.deepEqual(extra, [], `Extra keys in i18n-${code}.js not present in i18n-en.js`)
    for (const key of keys) {
      assert.equal(typeof dict[key], 'string', `${code}["${key}"] must be a string`)
      assert.ok(dict[key].length > 0, `${code}["${key}"] must be non-empty`)
    }
  }
})

test('every data-i18n attribute in index.html and static tr()/t() key in src/ resolves in i18n-en.js', async () => {
  const html = await readFile('index.html', 'utf8')
  const missingHtml = []
  for (const m of html.matchAll(/data-i18n(?:-[a-z]+)?="([^"]+)"/g)) {
    if (!(m[1] in en)) missingHtml.push(m[1])
  }
  assert.deepEqual(missingHtml, [], 'index.html references missing i18n keys')

  const srcFiles = (await walkJsFiles('src', 'src')).filter((f) => !f.startsWith('src/i18n/i18n-'))
  const missingJs = []
  for (const file of srcFiles) {
    const clean = stripComments(await readFile(file, 'utf8'))
    for (const m of clean.matchAll(/\b(?:tr|t)\(\s*['"]([a-zA-Z0-9._-]+)['"](?=\s*[,)])/g)) {
      if (!(m[1] in en)) missingJs.push(`${file}: ${m[1]}`)
    }
    for (const m of clean.matchAll(
      /\b(?:labelKey|detailKey|titleKey|bodyKey|badgeKey|headingKey|textKey)\s*:\s*['"]([a-zA-Z0-9._-]+)['"]/g,
    )) {
      if (!(m[1] in en)) missingJs.push(`${file}: ${m[1]}`)
    }
  }
  assert.deepEqual([...new Set(missingJs)], [], 'src/ references missing i18n keys')
})

// Keys whose dictionary values may carry HTML markup, in any locale. The
// data-i18n-html channel in src/i18n/i18n.js sets innerHTML from dictionary
// values, so every key whose value contains an HTML tag must be allowlisted
// here — new markup-carrying keys require an explicit allowlist update.
// Prose less-than signs (e.g. "(< 25°)" in the tut.s.type_wide.* keys) are
// not markup and need no allowlist entry. The privacy.*/impressum.* entries
// are currently referenced nowhere outside the dictionaries (the legal
// panels in index.html are hardcoded HTML); they stay allowlisted until the
// dead keys are removed.
const MARKUP_I18N_ALLOWLIST = [
  'cam.desktop',
  'cam.mobile',
  'drive.instructions',
  'impressum.affiliation.p',
  'impressum.liability.p',
  'impressum.p1',
  'impressum.p2',
  'impressum.safety.p',
  'privacy.cookies.p',
  'privacy.hosting.p',
  'privacy.multiplayer',
  'privacy.rights.p',
  'privacy.telemetry',
  'privacy.telemetry.optOut',
  'privacy.telemetry.p',
]

test('only allowlisted i18n keys carry HTML markup in any locale', async () => {
  const tagPattern = /<\/?[a-zA-Z][^>]*>/
  const markupKeys = new Set()
  for (const dict of [en, de, it]) {
    for (const [key, value] of Object.entries(dict)) {
      if (tagPattern.test(value)) markupKeys.add(key)
    }
  }
  assert.deepEqual(
    [...markupKeys].sort(),
    [...MARKUP_I18N_ALLOWLIST].sort(),
    'markup-carrying i18n keys differ from MARKUP_I18N_ALLOWLIST — update the allowlist deliberately',
  )
  const html = await readFile('index.html', 'utf8')
  for (const m of html.matchAll(/data-i18n-html="([^"]+)"/g)) {
    assert.ok(
      MARKUP_I18N_ALLOWLIST.includes(m[1]),
      `index.html data-i18n-html="${m[1]}" is not in the markup allowlist`,
    )
  }
})

test('every hardcoded DOM element ID queried in src/ exists in index.html', async () => {
  const html = await readFile('index.html', 'utf8')
  const htmlIds = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]))

  const srcFiles = await walkJsFiles('src', 'src')
  const missing = []
  for (const file of srcFiles) {
    const clean = stripComments(await readFile(file, 'utf8'))
    for (const m of clean.matchAll(/(?:\$|getElementById)\(\s*['"]([a-zA-Z0-9_-]+)['"]\s*\)/g)) {
      if (!htmlIds.has(m[1])) missing.push(`${file}: #${m[1]}`)
    }
  }
  assert.deepEqual([...new Set(missing)], [], 'JS references DOM IDs not found in index.html')
})

function dependencies(file, source) {
  return moduleRefs(file, source)
    .map((ref) => ref.target)
    .filter(Boolean)
}

function findCycles(graph) {
  const state = new Map() // 0/undefined=unvisited, 1=visiting, 2=done
  const cycles = []
  function dfs(node, stack) {
    state.set(node, 1)
    for (const next of graph.get(node) || []) {
      if (state.get(next) === 1) {
        cycles.push([...stack.slice(stack.indexOf(next)), next].join(' -> '))
      } else if (!state.get(next)) {
        dfs(next, [...stack, next])
      }
    }
    state.set(node, 2)
  }
  for (const file of graph.keys()) {
    if (!state.get(file)) dfs(file, [file])
  }
  return cycles
}

test('dependency checks follow lazy imports, side effects and re-exports', () => {
  const graph = new Map([
    ['a.js', dependencies('a.js', "import './b.js'; import.meta.url")],
    ['b.js', dependencies('b.js', "export {x} from './c.js'")],
    ['c.js', dependencies('c.js', "export * from './d.js'")],
    ['d.js', dependencies('d.js', "import ( /* lazy */ './a.js' ); // import './fake.js'")],
  ])
  assert.deepEqual(findCycles(graph), ['a.js -> b.js -> c.js -> d.js -> a.js'])
  assert.throws(() => dependencies('a.js', 'import(path)'), /string literals/)
})

test('src/ runtime module dependency graph has zero circular imports', async () => {
  const graph = new Map()
  for (const file of await walkJsFiles('src', 'src')) {
    graph.set(file, dependencies(file, await readFile(file, 'utf8')))
  }
  for (const [file, targets] of graph)
    for (const target of targets)
      assert.ok(graph.has(target), `Missing dependency: ${file} -> ${target}`)
  assert.deepEqual(findCycles(graph), [], 'Circular ES module imports detected')
})

test('runtime layers only depend in their allowed direction', async () => {
  const layerOf = (file) => (file === 'src/main.js' ? 'main' : file.split('/')[1])
  const allowed = {
    main: new Set(['main', 'ui', 'render', 'sim', 'i18n']),
    ui: new Set(['ui', 'render', 'sim', 'i18n']),
    render: new Set(['render', 'sim']),
    sim: new Set(['sim', 'i18n']),
    i18n: new Set(['i18n']),
  }
  const violations = []
  for (const file of await walkJsFiles('src', 'src')) {
    const from = layerOf(file)
    for (const target of dependencies(file, await readFile(file, 'utf8'))) {
      const to = layerOf(target)
      const layerAllowed = allowed[from]?.has(to)
      const simI18nAllowed = from !== 'sim' || to !== 'i18n' || target === 'src/i18n/core.js'
      if (!layerAllowed || !simI18nAllowed) {
        violations.push(`${file} -> ${target} (${from} -> ${to})`)
      }
    }
  }
  assert.deepEqual(
    violations,
    [],
    'runtime layers must keep dependencies pointed inward toward sim',
  )
})

test('lazy features receive tour snapshots through an injected boundary', async () => {
  for (const file of ['src/ui/tutorial/bridge.js', 'src/ui/buried-search.js']) {
    const source = await readFile(file, 'utf8')
    assert.ok(
      !dependencies(file, source).includes('src/ui/tour-snapshot.js'),
      `${file} must not import the snapshot implementation`,
    )
    assert.match(source, /app\.tourSnapshot\./, `${file} must use the injected snapshot port`)
  }
  const composition = await readFile('src/ui/composition/features.js', 'utf8')
  assert.ok(
    dependencies('src/ui/composition/features.js', composition).includes('src/ui/tour-snapshot.js'),
  )
})

test('src/sim/ stays isolated from src/render/, src/ui/, and src/main.js', async () => {
  const simFiles = await walkJsFiles('src/sim', 'src/sim')
  const violations = []
  for (const file of simFiles) {
    for (const target of dependencies(file, await readFile(file, 'utf8'))) {
      if (
        target.startsWith('src/render/') ||
        target.startsWith('src/ui/') ||
        target === 'src/main.js'
      ) {
        violations.push(`${file} -> ${target}`)
      }
    }
  }
  assert.deepEqual(violations, [], 'src/sim/ must not depend on render/ui/main modules')
})

test('src/sim/ transitive import closure never reaches the i18n browser bootstrap', async () => {
  // Walk the full transitive closure of src/sim/** over relative refs (static
  // and dynamic literal imports alike). The pure i18n core (src/i18n/core.js)
  // and the locale dictionaries may appear; the browser bootstrap
  // (src/i18n/i18n.js — import-time localStorage read, top-level await and
  // document write) must never be reachable from the simulation layer, so the
  // sim stays headless. This closes the gap in the direct-edge isolation test
  // above, which only checks sim's immediate imports.
  const graph = new Map()
  for (const file of await walkJsFiles('src', 'src')) {
    graph.set(file, dependencies(file, await readFile(file, 'utf8')))
  }
  const reachable = new Set()
  const queue = [...(await walkJsFiles('src/sim', 'src/sim'))]
  while (queue.length) {
    const file = queue.pop()
    if (reachable.has(file)) continue
    reachable.add(file)
    for (const next of graph.get(file) || []) queue.push(next)
  }
  assert.ok(
    !reachable.has('src/i18n/i18n.js'),
    'src/sim/ must not reach the i18n browser bootstrap (src/i18n/i18n.js); import the pure core (src/i18n/core.js) instead',
  )
})

test('importing every src/sim/** module in DOM-less Node touches no document/localStorage', async () => {
  // Runtime proof of the headless invariant: a fresh Node process installs
  // trapping getters that record ANY access (including guarded `typeof
  // document` checks) while evaluating to undefined, then imports every sim
  // module. Any import-time touch — or an unguarded access throwing — fails
  // the test. The bootstrap's top-level await is excluded by the graph test
  // above; this test pins the no-global-access half of the invariant.
  const simFiles = await walkJsFiles('src/sim', 'src/sim')
  const script = `
const touched = []
for (const name of ['document', 'localStorage']) {
  Object.defineProperty(globalThis, name, {
    configurable: true,
    get: () => (touched.push(name), undefined),
  })
}
for (const url of process.argv.slice(1)) await import(url)
if (touched.length) {
  console.error('import-time global access: ' + [...new Set(touched)].join(', '))
  process.exit(1)
}
`
  const result = spawnSync(
    process.execPath,
    ['--input-type=module', '-e', script, ...simFiles.map((f) => pathToFileURL(resolve(f)).href)],
    { encoding: 'utf8', timeout: 60000 },
  )
  assert.equal(result.status, 0, result.stderr || result.stdout || String(result.error))
})

test('every src/**/*.js file is discovered by collectStaticFiles for dist/ and SW precache', async () => {
  const srcFiles = await walkJsFiles('src', 'src')
  const { rootFiles } = await collectStaticFiles(process.cwd())
  const manifestSet = new Set(rootFiles)
  const missing = srcFiles.filter((f) => !manifestSet.has(f))
  assert.deepEqual(missing, [], 'src/ files missing from static manifest')
})

test('all public license notices are present in the static manifest', async () => {
  const { rootFiles } = await collectStaticFiles(process.cwd())
  for (const file of LEGAL_FILES) {
    assert.ok(rootFiles.includes(file), `missing from static manifest: ${file}`)
    assert.ok((await readFile(file, 'utf8')).length > 0, `empty public notice: ${file}`)
  }
  assert.match(
    await readFile('FEATHER-LICENSE.txt', 'utf8'),
    /Copyright \(c\) 2013-2023 Cole Bemis/,
  )
})

test('legal contact data and rendering omit street/postal addresses', async () => {
  assert.equal('street' in LEGAL_OPERATOR, false)
  assert.equal('city' in LEGAL_OPERATOR, false)
  assert.equal(typeof LEGAL_OPERATOR.name, 'string')
  assert.equal(typeof LEGAL_OPERATOR.email, 'string')
  const renderer = await readFile('src/ui/legal-ui.js', 'utf8')
  assert.ok(!renderer.includes('LEGAL_OPERATOR.street'))
  assert.ok(!renderer.includes('LEGAL_OPERATOR.city'))
})

test('the geodata register preserves exact notices and mixed-source scope', async () => {
  const resources = await readFile('RESOURCES.md', 'utf8')
  for (const notice of [
    'Geobasisdaten: Bayerische Vermessungsverwaltung – www.geodaten.bayern.de (Daten verändert), Lizenz: CC BY 4.0.',
    'Datenquelle: Land Tirol - data.tirol.gv.at',
    'Tarquini S., I. Isola, M. Favalli, A. Battistini, G. Dotta, (2023).',
    'The organisations in charge of the Copernicus programme by law or by delegation do not incur any liability for any use of the Copernicus WorldDEM-30.',
    "The Copernicus WorldDEM-30 is made available to the Users 'as is'.",
    'Where the user grants to any Subsequent User',
    "User shall make sure not to convey the impression to the General Public that the user's activities are officially endorsed",
    'do **not** embed OSM summit names or positions',
    'these files do not contain Sentinel pixels',
    'An empty mask generated locally; it contains no Sentinel pixels.',
  ]) {
    assert.ok(resources.includes(notice), `missing geodata notice: ${notice}`)
  }
  assert.ok(!resources.includes('The generated `horizon.bin` files embed the OSM summit names'))
})
