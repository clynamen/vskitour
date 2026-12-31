import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { firMaterial, applyFoliageParams } from '../src/render/trees/materials.js'
import { fir } from '../src/render/real.js'
import { lodDefaults, lodPreferences, lodRanges, sanitizeLod } from '../src/sim/graphics.js'
import { SLIDERS } from '../src/ui/lod-settings.js'
import { makeRandom } from '../src/sim/random.js'

function browser(storage) {
  const values = new Map(Object.entries(storage ?? {}))
  return {
    values,
    localStorage: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (k, v) => values.set(k, String(v)),
      removeItem: (key) => values.delete(key),
    },
  }
}

test('sanitizeLod clamps every param into its slider range', () => {
  const clean = sanitizeLod({
    radii: [999, -5, 100, 300],
    rejoin: 2,
    keep2: 0.001,
    keep3: 9,
    width3: 0,
    alpha: -1,
    translucency: 99,
  })
  assert.deepEqual(clean.radii, [45, 55, 100, 300])
  assert.equal(clean.rejoin, 1)
  assert.equal(clean.keep2, lodRanges.keep2.min)
  assert.equal(clean.keep3, lodRanges.keep3.max)
  assert.equal(clean.width3, lodRanges.width3.min)
  assert.equal(clean.alpha, lodRanges.alpha.min)
  assert.equal(clean.translucency, lodRanges.translucency.max)
})

test('sanitizeLod keeps the four radii ordered for any input', () => {
  const gaps = [0, 10, 20, 50]
  const rand = makeRandom(42)
  for (let i = 0; i < 500; i++) {
    const clean = sanitizeLod({
      radii: [0, 1, 2, 3].map(() => Math.round(rand() * 1000) - 100),
      rejoin: rand() * 3,
    })
    for (let k = 1; k < 4; k++)
      assert.ok(
        clean.radii[k] >= clean.radii[k - 1] + gaps[k],
        `radii ${clean.radii} violate the gap at ${k}`,
      )
    for (let k = 0; k < 4; k++) {
      assert.ok(clean.radii[k] >= lodRanges.radii.min[k])
      assert.ok(clean.radii[k] <= lodRanges.radii.max[k])
    }
  }
  // Garbage and missing values fall back to the defaults.
  assert.deepEqual(sanitizeLod(null), lodDefaults)
  assert.deepEqual(sanitizeLod('nonsense'), lodDefaults)
  assert.deepEqual(sanitizeLod({ radii: 'x' }).radii, lodDefaults.radii)
  assert.deepEqual(sanitizeLod({}).radii, lodDefaults.radii)
})

test('LOD edits keep cached references live and isolate separate worlds', () => {
  const other = lodPreferences(browser())
  const { quality: lodQuality, apply: applyLod } = lodPreferences(browser())
  const ref = lodQuality
  const radiiRef = lodQuality.radii
  applyLod({ radii: [20, 50, 120, 400], rejoin: 0.9, keep2: 0.3 })
  assert.equal(lodQuality, ref)
  assert.equal(lodQuality.radii, radiiRef)
  assert.deepEqual(lodQuality.radii, [20, 50, 120, 400])
  assert.equal(lodQuality.rejoin, 0.9)
  assert.equal(lodQuality.keep2, 0.3)
  assert.deepEqual(other.quality, lodDefaults)
  assert.equal(lodQuality.keep3, lodDefaults.keep3)
})

test('lodPreferences loads, saves, clamps and survives broken storage', () => {
  const store = browser()
  let prefs = lodPreferences(store)
  assert.deepEqual(prefs.quality.radii, lodDefaults.radii)

  prefs.apply({
    radii: [20, 50, 120, 400],
    rejoin: 0.9,
    keep2: 0.3,
    keep3: 0.35,
    width3: 1.5,
    alpha: 1.1,
    translucency: 0.8,
  })
  prefs.save()
  assert.ok(store.values.get('vskitour.lod').includes('"rejoin":0.9'))

  prefs = lodPreferences(store)
  assert.deepEqual(prefs.quality.radii, [20, 50, 120, 400])
  assert.equal(prefs.quality.rejoin, 0.9)
  assert.equal(prefs.quality.keep2, 0.3)
  assert.equal(prefs.quality.keep3, 0.35)
  assert.equal(prefs.quality.width3, 1.5)
  assert.equal(prefs.quality.alpha, 1.1)
  assert.equal(prefs.quality.translucency, 0.8)

  // Out-of-range stored values are clamped into the slider ranges.
  store.values.set('vskitour.lod', JSON.stringify({ radii: [999, 1, 2, 3], rejoin: 5 }))
  prefs = lodPreferences(store)
  assert.deepEqual(prefs.quality.radii, [45, 55, 100, 300])
  assert.equal(prefs.quality.rejoin, 1)

  // Invalid JSON and unavailable storage fall back to defaults.
  store.values.set('vskitour.lod', '{broken')
  prefs = lodPreferences(store)
  assert.deepEqual(prefs.quality.radii, lodDefaults.radii)
  const broken = {
    localStorage: {
      getItem() {
        throw Error('disabled')
      },
      setItem() {
        throw Error('disabled')
      },
    },
  }
  const brokenPrefs = lodPreferences(broken)
  assert.deepEqual(brokenPrefs.quality.radii, lodDefaults.radii)
  brokenPrefs.save()
})

test('Tree LOD window sliders mirror lodRanges and cover every tuning param', async () => {
  const html = await readFile('index.html', 'utf8')
  // The sliders live in their own window with a Windows-menu switch, not in
  // the Settings menu disclosure.
  assert.ok(html.includes('id="lodPanel"'), 'index.html is missing the Tree LOD window')
  assert.ok(html.includes('id="winLod"'), 'index.html is missing the Windows-menu switch')
  assert.ok(
    html.includes('id="winLod" role="switch" aria-checked="false"'),
    'Tree LOD window must be hidden by default',
  )
  assert.ok(!html.includes('id="lodSettings"'), 'old Settings disclosure should be gone')
  assert.ok(
    html.indexOf('id="lodPanel"') < html.indexOf('id="lodR0"'),
    'sliders must live inside #lodPanel',
  )
  const seen = new Set()
  const near = (a, b) => Math.abs(a - b) < 1e-9
  for (const [id, key, index, scale] of SLIDERS) {
    const m = html.match(
      new RegExp(`id="${id}" type="range" min="([^"]+)" max="([^"]+)" step="([^"]+)"`),
    )
    assert.ok(m, `index.html is missing slider #${id}`)
    const [min, max, step] = [Number(m[1]), Number(m[2]), Number(m[3])]
    const range = key === 'radii' ? lodRanges.radii : lodRanges[key]
    const lo = key === 'radii' ? range.min[index] : range.min
    const hi = key === 'radii' ? range.max[index] : range.max
    const st = key === 'radii' ? range.step[index] : range.step
    assert.ok(near(min, lo * scale), `#${id} min ${min} != ${lo * scale}`)
    assert.ok(near(max, hi * scale), `#${id} max ${max} != ${hi * scale}`)
    assert.ok(near(step, st * scale), `#${id} step ${step} != ${st * scale}`)
    // The static HTML default matches lodDefaults in display units.
    const value = Number(html.match(new RegExp(`id="${id}"[^>]*value="([^"]+)"`))[1])
    const base = key === 'radii' ? lodDefaults.radii[index] : lodDefaults[key]
    assert.ok(near(value, base * scale), `#${id} value ${value} != default ${base * scale}`)
    seen.add(key)
  }
  assert.deepEqual(
    [...seen].sort(),
    ['alpha', 'keep2', 'keep3', 'radii', 'rejoin', 'translucency', 'width3'].sort(),
  )
})

test('fir geometry follows the density and card-width tuning params', () => {
  const { quality: lodQuality, apply: applyLod } = lodPreferences(browser())
  const base2 = fir(0, 2, lodQuality).index.count
  const base3 = fir(0, 3, lodQuality).index.count

  applyLod({ ...lodDefaults, keep2: lodRanges.keep2.max, keep3: lodRanges.keep3.max })
  assert.ok(fir(0, 2, lodQuality).index.count > base2, 'denser LOD 2 keeps more triangles')
  assert.ok(fir(0, 3, lodQuality).index.count > base3, 'denser LOD 3 keeps more triangles')

  applyLod({ ...lodDefaults, keep2: lodRanges.keep2.min, keep3: lodRanges.keep3.min })
  assert.ok(fir(0, 2, lodQuality).index.count <= base2)
  assert.ok(fir(0, 3, lodQuality).index.count <= base3)

  // Card width changes the crown spread but not its height.
  applyLod(lodDefaults)
  const narrow = fir(0, 3, lodQuality)
  narrow.computeBoundingBox()
  applyLod({ ...lodDefaults, width3: lodRanges.width3.max })
  const wide = fir(0, 3, lodQuality)
  wide.computeBoundingBox()
  assert.ok(wide.boundingBox.max.x > narrow.boundingBox.max.x)
  assert.ok(Math.abs(wide.boundingBox.max.y - narrow.boundingBox.max.y) < 0.02)
})

test('live foliage edits are scoped to the owning graphics runtime', () => {
  const first = lodPreferences(browser())
  const second = lodPreferences(browser())
  const atlas = { userData: {} }
  const a = firMaterial(true, false, atlas, first.quality)
  const b = firMaterial(true, false, atlas, second.quality)
  try {
    const initial = b.alphaTest
    first.apply({ alpha: lodRanges.alpha.min })
    applyFoliageParams(first.quality)
    assert.ok(a.alphaTest < initial)
    assert.equal(b.alphaTest, initial)
  } finally {
    a.dispose()
    b.dispose()
  }
})
