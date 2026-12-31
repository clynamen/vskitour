import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as T from 'three'
import {
  cloudNoiseTexture,
  clearHutTextures,
  hutTexture,
  tex,
} from '../src/render/terrain/textures.js'
import { rockGrain } from '../src/render/snow-surface.js'
import { lcgStep } from '../src/sim/random.js'

// A controlled loader records each request and returns a plain texture,
// letting tests fire the load or error callback (or never) on demand.
function controlledLoader() {
  const calls = []
  const load = (url, onLoad, onError) => {
    const texture = new T.Texture()
    calls.push({ url, onLoad, onError, texture })
    return texture
  }
  return { calls, load }
}

test('tex loads a tileable texture and settles the startup promise on success', async () => {
  const { calls, load } = controlledLoader()
  const loads = []
  const texture = tex('rock', loads, { load, guard: 20 })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'assets/rock.jpg')
  assert.equal(texture, calls[0].texture)
  assert.equal(texture.wrapS, T.RepeatWrapping)
  assert.equal(texture.wrapT, T.RepeatWrapping)
  assert.equal(texture.anisotropy, 4)
  assert.equal(loads.length, 1)
  let settled = false
  loads[0].then(() => (settled = true))
  calls[0].onLoad()
  await loads[0]
  assert.ok(settled)
})

test('tex settles the startup promise on failure so the map stays playable', async () => {
  const { calls, load } = controlledLoader()
  const loads = []
  tex('snow', loads, { load, guard: 20 })
  calls[0].onError()
  await loads[0]
})

test('tex settles the startup promise when the download stalls past the guard', async () => {
  const { calls, load } = controlledLoader()
  const loads = []
  tex('rock', loads, { load, guard: 20 })
  assert.equal(calls.length, 1)
  // The loader never calls back; the guard settles the promise anyway.
  await loads[0]
})

test('the default settlement guard is ten seconds', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { load } = controlledLoader()
  const loads = []
  tex('rock', loads, { load })
  let settled = false
  loads[0].then(() => (settled = true))
  t.mock.timers.tick(9999)
  await Promise.resolve()
  assert.equal(settled, false)
  t.mock.timers.tick(1)
  await loads[0]
  assert.ok(settled)
})

test('tex settles only once when callbacks race the guard', async () => {
  const { calls, load } = controlledLoader()
  const loads = []
  tex('rock', loads, { load, guard: 20 })
  calls[0].onLoad()
  await loads[0]
  // Late error after success is a safe no-op.
  calls[0].onError()
  calls[0].onLoad()
})

test('tex without a loads list still configures the texture and ignores callbacks', () => {
  const { calls, load } = controlledLoader()
  const texture = tex('snow', undefined, { load })
  assert.equal(texture.wrapS, T.RepeatWrapping)
  assert.equal(texture.anisotropy, 4)
  calls[0].onLoad()
  calls[0].onError()
})

test('hut textures are shared across landscapes and tracked only by the first', async () => {
  clearHutTextures()
  const first = controlledLoader()
  const second = controlledLoader()
  const firstLoads = []
  const secondLoads = []
  const shared = hutTexture('pine', firstLoads, { load: first.load, guard: 20 })
  assert.equal(first.calls.length, 1)
  assert.equal(first.calls[0].url, 'assets/huts/pine.jpg')
  assert.equal(firstLoads.length, 1)
  // A coexisting replay world reuses the cached texture without reloading.
  const reused = hutTexture('pine', secondLoads, { load: second.load, guard: 20 })
  assert.equal(reused, shared)
  assert.equal(second.calls.length, 0)
  assert.equal(secondLoads.length, 0)
  first.calls[0].onLoad()
  await firstLoads[0]
})

test('a failed hut texture stays cached instead of retrying on the next landscape', () => {
  clearHutTextures()
  const first = controlledLoader()
  const second = controlledLoader()
  const failed = hutTexture('granite', [], { load: first.load, guard: 20 })
  first.calls[0].onError()
  const reused = hutTexture('granite', [], { load: second.load, guard: 20 })
  assert.equal(reused, failed)
  assert.equal(second.calls.length, 0)
})

test('cloud noise is a deterministic shared 64³ repeat-wrapped singleton', () => {
  const noise = cloudNoiseTexture()
  assert.equal(cloudNoiseTexture(), noise)
  assert.ok(noise.isData3DTexture)
  assert.equal(noise.image.width, 64)
  assert.equal(noise.image.height, 64)
  assert.equal(noise.image.depth, 64)
  assert.equal(noise.image.data.length, 64 ** 3)
  assert.equal(noise.format, T.RedFormat)
  assert.equal(noise.wrapS, T.RepeatWrapping)
  assert.equal(noise.wrapT, T.RepeatWrapping)
  assert.equal(noise.wrapR, T.RepeatWrapping)
  assert.equal(noise.minFilter, T.LinearFilter)
  assert.equal(noise.magFilter, T.LinearFilter)
  assert.ok(noise.version >= 1, 'needsUpdate uploaded the data')
  // Independent recomputation of the seeded LCG sequence (seed 3571).
  let seed = 3571
  for (let i = 0; i < 16; i++) {
    seed = lcgStep(seed)
    assert.equal(noise.image.data[i], seed >>> 24, 'noise byte ' + i)
  }
})

test('rockGrain bakes a deterministic, seamless, mid-gray grain texture', () => {
  const size = 128
  const a = rockGrain(size)
  const b = rockGrain(size)
  assert.ok(a.isDataTexture)
  assert.equal(a.wrapS, T.RepeatWrapping)
  assert.equal(a.wrapT, T.RepeatWrapping)
  assert.equal(a.minFilter, T.LinearMipmapLinearFilter)
  assert.deepEqual([...a.image.data], [...b.image.data], 'same seed bakes identical pixels')
  const d = a.image.data
  // Seamless: the first and last columns are neighbors across the tile edge,
  // so their difference must look like any other adjacent-column difference.
  let wrap = 0,
    adjacent = 0,
    pairs = 0
  for (let j = 0; j < size; j++) {
    wrap += Math.abs(d[4 * (j * size)] - d[4 * (j * size + size - 1)])
    for (let i = 0; i + 1 < size; i++) {
      adjacent += Math.abs(d[4 * (j * size + i)] - d[4 * (j * size + i + 1)])
      pairs++
    }
  }
  wrap /= size
  adjacent /= pairs
  assert.ok(wrap <= adjacent * 2 + 2, `wrap ${wrap.toFixed(2)} vs adjacent ${adjacent.toFixed(2)}`)
  // Normalized around mid-gray like the photo grain it replaces.
  let sum = 0,
    lo = 255,
    hi = 0
  for (let k = 0; k < size * size; k++) {
    const g = d[4 * k]
    sum += g
    lo = Math.min(lo, g)
    hi = Math.max(hi, g)
  }
  const mean = sum / (size * size) / 255
  assert.ok(mean > 0.35 && mean < 0.65, `mean ${mean.toFixed(3)}`)
  assert.ok(hi - lo > 60, 'grain has real contrast')
})
