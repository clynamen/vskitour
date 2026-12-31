// Exercise shipped modules and assets in a fresh browser without starting the
// game loop, contacting the network or exposing a production screenshot hook.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { collectStaticFiles } from '../../source/manifest.mjs'

test('WebGL rendering', { timeout: 90000 }, async (t) => {
  const { allFiles } = await collectStaticFiles(process.cwd())
  const files = new Set(allFiles)
  const html = await readFile('index.html', 'utf8')
  const [importMap] = html.match(/<script type="importmap">[\s\S]*?<\/script>/)
  const browser = await chromium.launch({
    ...(process.env.CHROME_PATH
      ? { executablePath: process.env.CHROME_PATH }
      : { channel: 'chrome' }),
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  })
  t.after(() => browser.close())
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text())
  })
  const origin = 'http://localhost'
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    const file = url.pathname.slice(1)
    if (url.origin !== origin) return route.abort()
    if (!file)
      return route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html>' + importMap + '<body></body>',
      })
    if (!files.has(file)) return route.abort()
    return route.fulfill({ path: file })
  })
  await page.goto(origin)
  await page.evaluate(async () => {
    const T = await import('three')
    const renderer = new T.WebGLRenderer({ alpha: true, antialias: false })
    const size = 320
    renderer.setSize(size, size)
    const gl = renderer.getContext()
    function frame(scene, camera) {
      renderer.render(scene, camera)
      const pixels = new Uint8Array(size * size * 4)
      gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
      const error = gl.getError()
      if (error || gl.isContextLost()) throw Error('WebGL error ' + error)
      return pixels
    }
    // Ignore small channel differences. Compare within a single context so
    // different Chrome versions do not need identical rasterization.
    function changed(a, b) {
      let count = 0
      for (let i = 0; i < a.length; i += 4) {
        for (let k = 0; k < 4; k++) {
          if (Math.abs(a[i + k] - b[i + k]) <= 12) continue
          count++
          break
        }
      }
      return count
    }
    window.fixture = { T, frame, changed, size }
  })

  await t.test(
    'the skier is visible, moves during a stride and reproduces the initial pose',
    async (t) => {
      const result = await page.evaluate(async () => {
        const { T, frame, changed, size } = window.fixture
        const { tourer } = await import('/src/render/skier.js')
        const { motion } = await import('/src/sim/slope.js')
        const { daylight } = await import('/src/render/daylight.js')
        const scene = new T.Scene()
        const light = daylight(scene, new T.Vector3(-1, 1, 1).normalize())
        const stride = await tourer(scene)
        light.bindScene()
        const camera = new T.PerspectiveCamera(36, 1, 0.1, 50)
        camera.position.set(4, 1.65, 1.5)
        camera.lookAt(0, 0.9, 0)
        function pose(t) {
          stride(t, motion(12, 0))
          return frame(scene, camera)
        }
        const first = pose(0),
          second = pose(Math.PI),
          replay = pose(0)
        let visible = 0,
          clipped = 0
        for (let i = 0; i < size * size; i++)
          if (first[i * 4 + 3] > 128) {
            visible++
            if (i < size || i >= size * (size - 1) || i % size === 0 || i % size === size - 1)
              clipped++
          }
        return { visible, clipped, motion: changed(first, second), replay: changed(first, replay) }
      })
      t.diagnostic(JSON.stringify(result))
      assert.ok(result.visible > 3000)
      assert.equal(result.clipped, 0)
      assert.ok(result.motion > 500)
      assert.ok(result.replay < 10)
    },
  )

  await t.test('instanced fir foliage moves with gusts and settles back in calm air', async (t) => {
    const result = await page.evaluate(async () => {
      const { T, frame, changed } = window.fixture
      const { fir, firMaterial, treeWind } = await import('/src/render/trees.js')
      const { daylight } = await import('/src/render/daylight.js')
      const scene = new T.Scene()
      const light = daylight(scene, new T.Vector3(-1, 1, 1).normalize())
      const crown = new T.InstancedMesh(fir(0, 1), firMaterial(false), 1)
      crown.setMatrixAt(0, new T.Matrix4().makeScale(10, 10, 10))
      scene.add(crown)
      light.bindScene()
      const camera = new T.PerspectiveCamera(46, 1, 0.1, 50)
      camera.position.set(0, 5, 15)
      camera.lookAt(0, 5, 0)
      const calm = frame(scene, camera)
      treeWind.gust.value = 1
      treeWind.dir.value.set(1, 0)
      const gust = frame(scene, camera)
      treeWind.time.value = 1
      const later = frame(scene, camera)
      treeWind.gust.value = 0
      return {
        gust: changed(calm, gust),
        wave: changed(gust, later),
        settled: changed(calm, frame(scene, camera)),
      }
    })
    t.diagnostic(JSON.stringify(result))
    assert.ok(result.gust > 200)
    assert.ok(result.wave > 100)
    assert.ok(result.settled < 10)
  })

  await t.test('branch push bends the contact side of a crown and releases back', async (t) => {
    const result = await page.evaluate(async () => {
      const { T, frame, changed } = window.fixture
      const { fir, firMaterial } = await import('/src/render/trees.js')
      const { branchPushes, pushDataAttribute } = await import('/src/render/trees/push.js')
      const { daylight } = await import('/src/render/daylight.js')
      const scene = new T.Scene()
      const light = daylight(scene, new T.Vector3(-1, 1, 1).normalize())
      const geometry = fir(0, 0)
      geometry.setAttribute('pushData', pushDataAttribute(1))
      const crown = new T.InstancedMesh(geometry, firMaterial(false), 1)
      const matrix = new T.Matrix4().makeScale(10, 10, 10)
      crown.setMatrixAt(0, matrix)
      scene.add(crown)
      light.bindScene()
      const camera = new T.PerspectiveCamera(46, 1, 0.1, 50)
      camera.position.set(0, 5, 15)
      camera.lookAt(0, 5, 0)
      // Drive the production pool so pushData reaches the GPU through the
      // same update-range path the game uses every frame.
      const pushes = branchPushes()
      const entry = { mesh: crown, index: 0, matrix: matrix.clone() }
      const hold = (dirX, dirZ, bend) => {
        for (let i = 0; i < 12; i++) {
          pushes.beginFrame()
          pushes.touch(entry, dirX, dirZ, 0.2, bend)
          pushes.advance(0.05)
        }
        return frame(scene, camera)
      }
      const release = () => {
        for (let i = 0; i < 60; i++) {
          pushes.beginFrame()
          pushes.advance(0.05)
        }
        return frame(scene, camera)
      }
      const calm = release()
      const east = hold(1, 0, 0.12)
      const west = hold(-1, 0, 0.12)
      const released = release()
      return {
        bent: changed(calm, east),
        sided: changed(east, west),
        released: changed(calm, released),
      }
    })
    t.diagnostic(JSON.stringify(result))
    assert.ok(result.bent > 200)
    assert.ok(result.sided > 200)
    assert.ok(result.released < 10)
  })

  await t.test('bark displacement and parallax render with daylight and gust sway', async (t) => {
    const result = await page.evaluate(async () => {
      const { T, frame, changed } = window.fixture
      const { firTrunk, treeWind } = await import('/src/render/trees.js')
      const { daylight } = await import('/src/render/daylight.js')
      const scene = new T.Scene()
      const light = daylight(scene, new T.Vector3(-1, 1, 1).normalize())
      const trunk = firTrunk()
      const mesh = new T.Mesh(trunk.stems[0], trunk.material)
      mesh.scale.set(12, 10, 12)
      scene.add(mesh)
      light.bindScene()
      const camera = new T.PerspectiveCamera(45, 1, 0.1, 60)
      camera.position.set(4, 6, 16)
      camera.lookAt(0, 5, 0)
      const previousGust = treeWind.gust.value
      const previousDir = treeWind.dir.value.clone()
      let calm, gust
      try {
        calm = frame(scene, camera)
        treeWind.gust.value = 1
        treeWind.dir.value.set(1, 0)
        gust = frame(scene, camera)
      } finally {
        treeWind.gust.value = previousGust
        treeWind.dir.value.copy(previousDir)
      }
      const reliefScale = trunk.material.userData.reliefScale
      const previousRelief = reliefScale.value
      let withRelief, withoutRelief
      try {
        withRelief = frame(scene, camera)
        reliefScale.value = 0
        withoutRelief = frame(scene, camera)
      } finally {
        reliefScale.value = previousRelief
      }
      let visible = 0
      for (let i = 0; i < calm.length; i += 4) if (calm[i + 3] > 128) visible++
      const tangentAttribute = trunk.stems[0].attributes.tangent
      let tangents = !!tangentAttribute
      if (tangentAttribute)
        for (let i = 0; i < tangentAttribute.count; i++) {
          const x = tangentAttribute.getX(i),
            y = tangentAttribute.getY(i),
            z = tangentAttribute.getZ(i),
            w = tangentAttribute.getW(i)
          if (
            ![x, y, z, w].every(Number.isFinite) ||
            Math.abs(Math.hypot(x, y, z) - 1) > 0.001 ||
            Math.abs(w) !== 1
          ) {
            tangents = false
            break
          }
        }
      return {
        visible,
        motion: changed(calm, gust),
        relief: changed(withRelief, withoutRelief),
        standard: trunk.material.isMeshStandardMaterial === true,
        normal: !!trunk.material.normalMap,
        displacement: !!trunk.material.displacementMap,
        heightLinked: trunk.material.userData.barkHeight?.value === trunk.material.displacementMap,
        tangents,
        packedOrm: !!trunk.material.aoMap && trunk.material.aoMap === trunk.material.roughnessMap,
        ibl: trunk.material.envMap?.mapping === T.EquirectangularReflectionMapping,
        dielectric: trunk.material.metalness === 0,
      }
    })
    t.diagnostic(JSON.stringify(result))
    assert.ok(result.visible > 100)
    assert.ok(result.motion > 10)
    assert.ok(result.relief > 20)
    assert.ok(
      result.standard &&
        result.normal &&
        result.displacement &&
        result.heightLinked &&
        result.tangents &&
        result.packedOrm &&
        result.ibl &&
        result.dielectric,
    )
  })

  await t.test(
    'practice snow renders distinct slope and risk overlays and restores its base shading',
    async (t) => {
      const result = await page.evaluate(async () => {
        const { T, frame, changed } = window.fixture
        const { landscape } = await import('/src/render/terrain.js')
        const scene = new T.Scene()
        const snow = landscape(scene)
        await snow.ready
        // The avalanche tutorial reuses practice terrain with the skier hidden.
        snow.contact[0].set(-0.14, 0, 0, 1)
        snow.contact[1].set(0.14, 0, 0, 1)
        snow.generate(null)
        snow.pitch(Math.tan(Math.PI / 6))
        snow.lights.bindScene()
        const camera = new T.PerspectiveCamera(50, 1, 0.1, 2100)
        camera.position.set(0, 5, 5)
        camera.lookAt(0, 0, 0)
        function view(mode) {
          snow.show(mode)
          return frame(scene, camera)
        }
        const base = view(0),
          slope = view(1),
          risk = view(2)
        const ground = snow.cameraGround(0, 0)
        for (let i = -3; i <= 3; i++)
          for (let j = -3; j <= 3; j++) snow.ledger.bed.setCell(i, j, -0.5)
        snow.refreshDepth()
        snow.refreshDepth() // An unchanged patch must remain visible.
        const cut = view(0)
        const displacement = snow.cameraGround(0, 0) - ground
        snow.resetDepth()
        return {
          displacement,
          contactsCleared: snow.contact.every((ski) => ski.lengthSq() === 0),
          cut: changed(base, cut),
          slope: changed(base, slope),
          risk: changed(slope, risk),
          restored: changed(base, view(0)),
        }
      })
      t.diagnostic(JSON.stringify(result))
      assert.ok(result.contactsCleared)
      assert.ok(result.slope > 10000)
      assert.ok(Math.abs(result.displacement + 0.5) < 0.001)
      assert.ok(result.cut > 100)
      assert.ok(result.risk > 10000)
      assert.ok(result.restored < 10)
    },
  )
  assert.deepEqual(errors, [])
})
