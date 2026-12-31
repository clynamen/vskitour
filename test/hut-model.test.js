import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as T from 'three'
import { buildings } from '../src/render/buildings.js'
import { loadHutModels, prepareHutModel } from '../src/render/hut-model.js'
import { hutMaterials, hutModelMaterials } from '../src/render/hut-materials.js'
import { snowSurface } from '../src/render/snow-surface.js'

// DataTextures stand in for the packed hut maps and snow uniforms.
const tex = () => new T.DataTexture(new Uint8Array(4), 1, 1)
const maps = {
  pine: tex(),
  granite: tex(),
  lime: tex(),
  metal: tex(),
  snowMaps: {
    snow: { value: tex() },
    crust: { value: tex() },
    snowLevel: { value: 2 },
    snowHDR: { value: false },
  },
  snowSurface,
}
const sky = tex()
const tour = {
  resort: { buildings: [[0, 0, 10, 8, 0]] },
  sample: () => 0,
  panorama: null,
  forest: () => 0,
}

// Apply onBeforeCompile to the real three.js physical shader chunks.
function compile(material) {
  const shader = {
    uniforms: {},
    vertexShader: T.ShaderLib.physical.vertexShader,
    fragmentShader: T.ShaderLib.physical.fragmentShader,
  }
  material.onBeforeCompile?.(shader)
  return shader
}

const balance = (s) => (s.match(/{/g) || []).length - (s.match(/}/g) || []).length

test('prebuilt hut model materials carry baked attributes instead of instancing', () => {
  const model = hutModelMaterials(maps, sky)
  for (const [key, material] of Object.entries(model)) {
    const { vertexShader: vs, fragmentShader: fs } = compile(material)
    assert.ok(!vs.includes('instanceMatrix'), key + ' vertex avoids instanceMatrix')
    assert.ok(!vs.includes('attribute vec4 site'), key + ' vertex avoids site attribute')
    assert.equal(balance(vs), 0, key + ' vertex braces balanced')
    assert.equal(balance(fs), 0, key + ' fragment braces balanced')
    if (key === 'snow') {
      assert.ok(vs.includes('attribute vec2 hutSnowXZ'), 'snow declares hutSnowXZ')
      assert.ok(vs.includes('snowXZ=hutSnowXZ;'), 'snow reads the baked grid')
      continue
    }
    assert.ok(vs.includes('attribute vec2 hutPartUV'), key + ' declares baked attributes')
    assert.equal(
      (vs.match(/varying vec2 faceUV/g) || []).length,
      1,
      key + ' varyings declared once',
    )
    assert.ok(vs.includes('faceUV=uv;partUV=hutPartUV'), key + ' feeds the shared varyings')
    if (key === 'glass') {
      assert.ok(!vs.includes('vNormalMapUv=uvM;'), 'glass has no maps')
      assert.ok(fs.includes('vec2 paneUV=partUV+.5;'), 'glass keeps the pane shader')
      assert.ok(fs.includes('vec3 environmentLight('), 'glass keeps landscape reflections')
      continue
    }
    assert.ok(vs.includes('vNormalMapUv=uvM;'), key + ' assigns metre UVs')
    assert.ok(fs.includes('vec4 packedMap=texelRoughness;'), key + ' decodes the packed map')
    assert.ok(
      fs.includes('normal=normalize(tbn*vec3(slopes,1.));'),
      key + ' keeps the tangent frame',
    )
    if (key === 'metal') assert.ok(fs.includes('vec3 environmentLight('), 'metal keeps reflections')
  }
})

test('instanced hut materials are unchanged by the model variants', () => {
  const instanced = hutMaterials(tour, maps)
  const model = hutModelMaterials(maps, sky)
  for (const [key, material] of Object.entries(instanced)) {
    if (key === 'sky' || !material.onBeforeCompile) continue
    const { vertexShader: vs } = compile(material)
    assert.ok(vs.includes('instanceMatrix'), key + ' still instanced')
    // roofSnow never used the site/finish attributes, only instanceMatrix.
    if (key !== 'snow') assert.ok(vs.includes('attribute vec4 site'), key + ' still declares site')
    const a = model[key]?.customProgramCacheKey?.()
    const b = material.customProgramCacheKey?.()
    if (a && b) assert.notEqual(a, b, key + ' cache keys differ')
  }
})

test('missing and empty hut models leave procedural rows intact and progress is monotonic', async (t) => {
  t.mock.method(console, 'warn', () => {})
  const progress = []
  const good = { top: 12 }
  const models = await loadHutModels(
    { 0: 'missing', 1: 'good', 2: 'empty' },
    (f) => progress.push(f),
    async (url) => {
      if (url === 'assets/missing') throw new Error('404')
      return url === 'assets/good' ? good : { top: -Infinity }
    },
  )
  assert.deepEqual([...models], [[1, good]])
  assert.deepEqual(progress, [1 / 3, 2 / 3, 1])
  assert.equal(
    await loadHutModels(
      { 0: 'bad' },
      () => {},
      async () => {
        throw new Error('invalid GLB')
      },
    ),
    null,
  )
  assert.equal(await loadHutModels({}, (f) => assert.equal(f, 1)), null)
})

test('a failed hut gets procedural geometry while a faster successful override stays unique', async (t) => {
  t.mock.method(console, 'warn', () => {})
  const scene = new T.Group()
  scene.add(new T.Mesh(new T.BoxGeometry()))
  const model = prepareHutModel(scene)
  const progress = []
  let rejectMissing
  const missing = new Promise((_, reject) => {
    rejectMissing = reject
  })
  const pending = loadHutModels(
    { 0: 'missing.glb', 1: 'good.glb' },
    (f) => progress.push(f),
    (url) => (url === 'assets/missing.glb' ? missing : Promise.resolve(model)),
  )
  await Promise.resolve()
  assert.deepEqual(progress, [0.5])
  rejectMissing(new Error('missing file'))
  const hutModels = await pending
  assert.deepEqual(progress, [0.5, 1])
  const root = buildings(
    {
      ...tour,
      hutModels,
      resort: {
        buildings: [
          [0, 0, 10, 8, 0],
          [100, 0, 10, 8, 0],
        ],
      },
    },
    maps,
  )
  const override = root.getObjectByName('hut-model-1')
  assert.equal(override.position.x, 100)
  root.remove(override)
  // Only the failed footprint should still have a procedural building.
  const box = new T.Box3().setFromObject(root)
  assert.ok(box.min.x < 0 && box.max.x > 0 && box.max.x < 20)
})
