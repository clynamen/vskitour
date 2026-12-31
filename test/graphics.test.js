import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { preferences, presets, pixelRatio } from '../src/sim/graphics.js'
import { createDebugState, debugDefaults } from '../src/sim/debug-state.js'
import { daylight } from '../src/render/daylight.js'
import { cameraLens, supportsLens } from '../src/render/lens.js'

test('debug changes and reset belong to one graphics session', () => {
  const player = createDebugState()
  const preview = createDebugState()
  player.skiSink = 0.05
  player.powderEnabled = false
  assert.deepEqual(preview, debugDefaults)
  preview.skierVisible = false
  Object.assign(player, debugDefaults)
  assert.deepEqual(player, debugDefaults)
  assert.equal(preview.skierVisible, false)
})

function device(coarse) {
  const values = new Map()
  return {
    values,
    matchMedia: (query) => ({ matches: query === '(pointer:coarse)' && coarse }),
    localStorage: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (k, v) => values.set(k, String(v)),
      removeItem: (key) => values.delete(key),
    },
  }
}

test('quality defaults, legacy migration, invalid values and unavailable storage', () => {
  const desktop = device(false),
    mobile = device(true)
  assert.equal(preferences(desktop).choice, 'high')
  assert.equal(preferences(mobile).choice, 'medium')
  mobile.localStorage.setItem('vtour.quality', 'ultra')
  assert.equal(preferences(mobile).choice, 'ultra')
  const migrated = preferences(mobile)
  migrated.save('high')
  assert.equal(migrated.choice, 'high')
  assert.equal(mobile.values.get('vskitour.quality'), 'high')
  assert.equal(mobile.values.has('vtour.quality'), false)
  mobile.localStorage.setItem('vskitour.quality', 'toString')
  mobile.localStorage.setItem('vtour.quality', 'low')
  assert.equal(preferences(mobile).choice, 'low')
  mobile.localStorage.setItem('vtour.quality', 'toString')
  assert.equal(preferences(mobile).choice, 'medium')
  Object.defineProperty(desktop, 'localStorage', {
    get() {
      throw Error('disabled')
    },
  })
  const prefs = preferences(desktop)
  prefs.save('low')
  prefs.save('constructor')
  assert.equal(prefs.choice, 'low')
  assert.equal(preferences(desktop).choice, 'high')
})

test('drawing resolution respects preset budgets, display scale and device limits', () => {
  for (const p of Object.values(presets)) {
    for (const [w, h, dpr] of [
      [390, 830, 3],
      [1920, 1080, 1],
      [5120, 2880, 2],
      [5160, 400, 1],
    ]) {
      const ratio = pixelRatio(p, w, h, dpr, 4096)
      assert.ok(ratio <= dpr && ratio > 0 && ratio <= p.ratio)
      assert.ok(w * h * ratio * ratio <= p.pixels + 0.001)
      assert.ok(Math.max(w, h) * ratio <= 4096 + 0.001)
    }
  }
  assert.equal(pixelRatio(presets.ultra, 1920, 1080, 2, 8192), 2)
})

test('the two ranges follow a fixed world grid and share one sun', () => {
  const scene = new T.Scene(),
    sun = new T.Vector3(-0.88, 0.48, 0.12).normalize()
  const rig = daylight(scene, sun)
  rig.setup(presets.ultra)
  assert.equal(rig.far.visible, true)
  assert.equal(rig.far.intensity, 0)
  assert.ok(rig.far.shadow.camera.right > rig.near.shadow.camera.right)
  const grid = (light, x, z, y) => {
    rig.align(new T.Vector2(x, z), y)
    scene.updateMatrixWorld()
    light.shadow.updateMatrices(light)
    const v = new T.Vector3(x, -y, z).applyMatrix4(light.shadow.matrix)
    return [v.x * light.shadow.mapSize.x, v.y * light.shadow.mapSize.y]
  }
  for (const light of [rig.near, rig.far]) {
    for (const pixel of grid(light, 256.32, -712.31, 1101.3))
      assert.ok(Math.abs(pixel - Math.round(pixel)) < 1e-6)
    light.shadow.map = new T.WebGLRenderTarget(4096, 4096)
  }
  let released = false
  rig.far.shadow.map.addEventListener('dispose', () => {
    released = true
  })
  rig.setup(presets.medium)
  assert.equal(rig.near.shadow.map.width, presets.medium.shadow)
  assert.ok(released && !rig.far.visible && rig.far.shadow.map === null)
})

test('light blending preserves custom material hooks and leaves Three and other scenes alone', () => {
  const scene = new T.Scene(),
    material = new T.MeshStandardMaterial()
  const rig = daylight(scene, new T.Vector3(0, 1, 1).normalize())
  const original = T.ShaderChunk.lights_fragment_begin
  let calls = 0
  material.onBeforeCompile = () => {
    calls++
  }
  scene.add(new T.Mesh(new T.BoxGeometry(), material))
  rig.bindScene()
  rig.bindScene()
  const shader = { fragmentShader: T.ShaderLib.standard.fragmentShader }
  material.onBeforeCompile(shader)
  assert.equal(calls, 1)
  assert.match(shader.fragmentShader, /blendSun\(sunlight,directionalShadowMap\[1\]/)
  assert.match(shader.fragmentShader, /getDirectionalLightInfo\(directionalLights\[0\]/)
  assert.match(shader.fragmentShader, /NUM_RECT_AREA_LIGHTS/)
  assert.equal(original, T.ShaderChunk.lights_fragment_begin)
})

test('Ultra runs its half-res atmosphere pass only for gameplay and restores the original renderer', () => {
  const world = new T.Scene(),
    camera = new T.PerspectiveCamera(),
    calls = []
  const ground = {
    lights: {
      far: { shadow: { map: { texture: {} }, matrix: new T.Matrix4() } },
      sun: new T.Vector3(),
    },
  }
  let target = null
  const renderer = {
    capabilities: { isWebGL2: true },
    extensions: { has: () => false },
    autoClear: false,
    xr: { isPresenting: false },
    getContext: () => ({ getParameter: () => 4 }),
    setRenderTarget: (t) => {
      target = t
    },
    getRenderTarget: () => target,
    getDrawingBufferSize: (s) => s.set(800, 600),
    render: (obj) => calls.push([obj, target, obj.material]),
  }
  assert.equal(supportsLens(renderer), false)
  const original = renderer.render
  for (const profile of Object.values(presets)) {
    const lens = cameraLens(renderer, profile, world, ground)
    assert.equal(renderer.render, original)
    renderer.render(world, camera)
    assert.equal(calls.length, 1)
    for (const [view, overlay] of [
      [world, false],
      [world, true],
      [new T.Scene(), false],
    ]) {
      calls.length = 0
      ground.overlayActive = overlay
      lens.render(view, camera)
      const depthPass = profile === presets.ultra && view === world && !overlay
      assert.equal(calls.length, 1 + 2 * profile.glare + Number(depthPass))
      assert.equal(!!calls[0][1].depthTexture, profile === presets.ultra)
      if (depthPass) {
        assert.equal(calls[1][1].width, 400)
        assert.equal(calls[1][1].height, 300)
      }
      const glare0 = 1 + Number(depthPass)
      assert.notEqual(calls[glare0][2], calls[glare0 + 1][2])
      const finishMat = calls.at(-1)[2]
      assert.equal(finishMat.uniforms.scene.value, calls[0][1].texture)
      assert.equal(finishMat.uniforms.hasAir.value, depthPass)
      if (depthPass) assert.equal(finishMat.uniforms.air.value, calls[1][1].texture)
      assert.equal(renderer.autoClear, false)
      assert.equal(target, null)
    }
    const replacement = () => {}
    renderer.render = replacement
    lens.dispose()
    assert.equal(renderer.render, replacement)
    renderer.render = original
    calls.length = 0
    assert.equal(renderer.render, original)
  }
})

test('cameraLens uses packed R11F_G11F_B10F when EXT_color_buffer_float is available and falls back to HalfFloat', () => {
  const world = new T.Scene(),
    camera = new T.PerspectiveCamera(),
    calls = []
  const ground = {
    lights: {
      far: { shadow: { map: { texture: {} }, matrix: new T.Matrix4() } },
      sun: new T.Vector3(),
    },
    overlayActive: false,
  }
  const makeRenderer = (hasFloat) => {
    let target = null
    return {
      capabilities: { isWebGL2: true },
      extensions: {
        has: (name) =>
          hasFloat ? name === 'EXT_color_buffer_float' : name === 'EXT_color_buffer_half_float',
      },
      autoClear: false,
      xr: { isPresenting: false },
      getContext: () => ({ getParameter: () => 4 }),
      setRenderTarget: (t) => {
        target = t
      },
      getRenderTarget: () => target,
      getDrawingBufferSize: (s) => s.set(800, 600),
      render: (obj) => calls.push([obj, target]),
    }
  }
  const packed = makeRenderer(true)
  const lensPacked = cameraLens(packed, presets.ultra, world, ground)
  lensPacked.render(world, camera)
  assert.equal(calls[0][1].texture.format, T.RGBFormat)
  assert.equal(calls[0][1].texture.type, T.UnsignedInt101111Type)
  assert.equal(calls[1][1].texture.format, T.RGFormat)
  assert.equal(calls[1][1].texture.type, T.HalfFloatType)
  assert.equal(calls[2][1].texture.format, T.RGBFormat)
  assert.equal(calls[2][1].texture.type, T.UnsignedInt101111Type)
  lensPacked.dispose()

  calls.length = 0
  const fallback = makeRenderer(false)
  const lensFallback = cameraLens(fallback, presets.high, world, ground)
  lensFallback.render(world, camera)
  assert.equal(calls[0][1].texture.format, T.RGBAFormat)
  assert.equal(calls[0][1].texture.type, T.HalfFloatType)
  lensFallback.dispose()
})
