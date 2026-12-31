import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { computeTransitiveHashes, rewriteRefs, verifyPrecache } from '../source/build.mjs'
import { collectStaticFiles } from '../source/manifest.mjs'
import { moduleRefs } from '../source/module-refs.mjs'

test('all lazy-loaded feature and locale modules are included in static manifest and hash-stamped', async () => {
  const { rootFiles } = await collectStaticFiles(process.cwd())
  const required = [
    'src/main.js',
    'src/sim/session.js',
    'src/ui/lazy-features.js',
    'src/ui/buried-search.js',
    'src/ui/studio.js',
    'src/ui/labs/speed-view.js',
    'src/ui/tutorial/bridge.js',
    'src/ui/tutorial/index.js',
    'src/ui/tutorial/content.js',
    'src/render/tutorial-diorama.js',
    'src/i18n/i18n.js',
    'src/i18n/core.js',
    'src/i18n/i18n-en.js',
    'src/i18n/i18n-de.js',
    'src/i18n/i18n-it.js',
  ]
  for (const file of required) {
    assert.ok(rootFiles.includes(file), `missing from static manifest: ${file}`)
  }

  // Verify every dynamic import() in the i18n core (locale loaders) and
  // lazy-features.js uses a literal relative path that source/build.mjs stamps
  // with ?v=<hash> for SW precache matching. The locale loaders live in the
  // pure core (src/i18n/core.js); the browser bootstrap (src/i18n/i18n.js)
  // re-exports the core API and keeps the boot-time top-level await.
  const i18nSrc = await readFile('src/i18n/core.js', 'utf8')
  const i18nTargets = moduleRefs('src/i18n/core.js', i18nSrc)
    .filter((m) => m.dynamic)
    .map((m) => m.specifier)
    .sort()
  assert.deepEqual(i18nTargets, ['./i18n-de.js', './i18n-en.js', './i18n-it.js'])

  const lazySrc = await readFile('src/ui/lazy-features.js', 'utf8')
  const lazyTargets = moduleRefs('src/ui/lazy-features.js', lazySrc)
    .filter((m) => m.dynamic)
    .map((m) => m.specifier)
    .sort()
  assert.deepEqual(lazyTargets, [
    './buried-search.js',
    './path-editor.js',
    './studio.js',
    './tutorial/bridge.js',
  ])
})

test('stamping follows deep chains regardless of file order and fails on cycles', () => {
  const files = new Map([['index.html', '<script src="./0.js"></script>']])
  for (let i = 0; i < 20; i++) files.set(i + '.js', `import './${i + 1}.js'`)
  files.set('20.js', 'export const value = 1')
  const before = computeTransitiveHashes(files).get('index.html')
  assert.equal(computeTransitiveHashes(new Map([...files].reverse())).get('index.html'), before)
  files.set('20.js', 'export const value = 2')
  assert.notEqual(computeTransitiveHashes(files).get('index.html'), before)
  files.set('20.js', "import './0.js'")
  assert.throws(() => computeTransitiveHashes(files), /Circular dependency/)
})

test('verifyPrecache accepts complete precache and rejects missing refs or unstamped dynamic imports', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'vskitour-precache-'))
  try {
    await mkdir(join(dir, 'src/ui'), { recursive: true })
    await writeFile(
      join(dir, 'index.html'),
      '<script type="module" src="./src/main.js?v=1111aaaa"></script>',
    )
    await writeFile(
      join(dir, 'src/main.js'),
      "import './ui/feature.js?v=2222bbbb'\nconst load = () => import('./ui/lazy.js?v=3333cccc')\n",
    )
    await writeFile(join(dir, 'src/ui/feature.js'), 'export const ok = true\n')
    await writeFile(join(dir, 'src/ui/lazy.js'), 'export const lazy = true\n')

    const fullPrecache = [
      '/index.html',
      '/src/main.js?v=1111aaaa',
      '/src/ui/feature.js?v=2222bbbb',
      '/src/ui/lazy.js?v=3333cccc',
    ]
    const ok = await verifyPrecache(dir, fullPrecache)
    assert.equal(ok.precacheCount, 4)

    await assert.rejects(
      () => verifyPrecache(dir, fullPrecache.slice(0, 3)),
      /Unprecached refs[\s\S]*\/src\/ui\/lazy\.js\?v=3333cccc/,
    )

    await writeFile(join(dir, 'src/ui/feature.js'), "import 'three/addons/loaders/GLTFLoader.js'")
    await assert.rejects(
      () => verifyPrecache(dir, fullPrecache),
      /Unprecached refs[\s\S]*GLTFLoader/,
    )
    await writeFile(
      join(dir, 'src/ui/feature.js'),
      'export const bad = (x) => import(`./${x}.js`)\n',
    )
    await assert.rejects(
      () => verifyPrecache(dir, fullPrecache),
      /Unstamped dynamic imports[\s\S]*src\/ui\/feature\.js/,
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('Cloudflare deploy runs the complete pre-publish browser suite first', async () => {
  const { scripts } = JSON.parse(await readFile('package.json', 'utf8'))
  assert.equal(scripts.predeploy, 'npm run pre_publish')
  assert.equal(scripts.pre_publish, 'node --test test/browser/*.mjs')
  assert.equal(scripts.deploy, 'node source/build.mjs && cf deploy')
})

test('stamping rewrites module paths only, including re-exports and lazy imports', () => {
  const source = `// import './a.js'
const example = "from './a.js'"
export * from './a.js'
export const lazy = () => import ( /* lazy */ './a.js' )
`
  assert.equal(
    rewriteRefs('src/main.js', source, new Map([['src/a.js', 'abcdef12']])),
    source
      .replace("export * from './a.js'", "export * from './a.js?v=abcdef12'")
      .replace("/* lazy */ './a.js'", "/* lazy */ './a.js?v=abcdef12'"),
  )
})
