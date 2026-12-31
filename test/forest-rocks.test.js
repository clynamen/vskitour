import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { InstancedMesh, Matrix4 } from 'three'
import { intersectsSlide, release, routeSlide } from '../src/sim/avalanche-sim.js'
import { snowLedger } from '../src/sim/snow-ledger.js'
import { snowTransport } from '../src/sim/snow-transport.js'
import { mountainTour } from '../src/sim/mountain.js'
import { fir, maps, realTerrain, treeGrid, treeImpact } from '../src/render/real.js'
import { firMaterial, treeLook, treeShake, treeWind } from '../src/render/trees.js'
import { crag, hitRock, rockMotion, rockRadius, scatter } from '../src/render/rocks.js'
import { climbInput, simulationSteps } from '../src/sim/slope.js'
import { rockScenario } from '../src/ui/studio.js'

const file = (n) => readFileSync('assets/duempfel/' + n)
const track = JSON.parse(file('route.json'))
const t = realTerrain(
  maps[0],
  track,
  new Uint16Array(file('height.bin').buffer),
  file('forest.bin'),
)
const sudFile = (name) => readFileSync('assets/sudelfeld/' + name)
const sud = realTerrain(
  maps.find((m) => m.id === 'sudelfeld'),
  JSON.parse(sudFile('route.json')),
  new Uint16Array(sudFile('height.bin').buffer),
  sudFile('forest.bin'),
  JSON.parse(sudFile('resort.json')),
  sudFile('zones.bin'),
)

test('44 route fixes align with DGM and remain clear of generated trunks', () => {
  assert.equal(track.length, 44)
  assert.ok(Math.abs(t.ground(0, 0) - 998) < 2)
  assert.ok(Math.abs(t.ground(t.peak, t.endZ) - 1352.4) < 3)
  for (const [i, [x, z]] of t.route.entries()) {
    assert.ok(Math.abs(track[i][2] - t.ground(x, z)) < 13)
    if (i) assert.equal(t.hit(...t.route[i - 1], x, z), null)
  }
})
test('continuous playable route exists through forest with manual climbing rules', () => {
  // Search metre cells within the route area. Check intermediate headings and trunk clearance.
  // Preserve the original search area, expanded to include the route and its 4 m finish radius.
  const xs = t.route.map(([x]) => x),
    zs = t.route.map(([, z]) => z)
  const minX = Math.min(-150, Math.floor(Math.min(...xs)) - 4),
    maxX = Math.max(850, Math.ceil(Math.max(...xs)) + 4),
    minZ = Math.min(-800, Math.floor(Math.min(...zs)) - 4),
    maxZ = Math.max(60, Math.ceil(Math.max(...zs)) + 4)
  const queue = [[0, 0]],
    seen = new Set([0])
  const dirs = [
    [1, -1],
    [0, -1],
    [1, 0],
    [-1, -1],
    [-1, 0],
    [1, 1],
    [0, 1],
    [-1, 1],
  ]
  const eligible = (x, z, a, b) => {
    const { angle, dx, dz } = t.slope(x, z)
    return (
      climbInput(
        { forward: true },
        angle,
        (Math.atan2(a, -b) * 2) / Math.PI,
        0.01,
        (Math.atan2(dx, -dz) * 2) / Math.PI,
      ).action === 'walk'
    )
  }
  for (let i = 0; i < queue.length; i++) {
    const [x, z] = queue[i]
    if (Math.hypot(x - t.peak, z - t.endZ) < 4) return
    for (const [a, b] of dirs) {
      const X = x + a,
        Z = z + b,
        k = X * 10000 + Z
      if (X < minX || X > maxX || Z > maxZ || Z < minZ || seen.has(k)) continue
      if (
        t.hit(x, z, X, Z) ||
        !eligible(x, z, a, b) ||
        !eligible(x + a * 0.5, z + b * 0.5, a, b) ||
        !eligible(X, Z, a, b)
      )
        continue
      seen.add(k)
      queue.push([X, Z])
    }
  }
  assert.fail('No traversable path to GPX endpoint')
})
test('swept trunk contact at 1x and 50x, glancing miss, and exit', () => {
  const { x, z, r } = t.trees.find((v) => Math.abs(v.x) < 200 && Math.abs(v.z) < 200)
  for (const rate of [1, 50]) {
    const { count, delta } = simulationSteps(0.1, rate)
    let hit = false
    for (let i = 0; i < count * 3; i++) {
      const a = x - 1.2 + 6 * i * delta
      if (t.hit(a, z, a + 6 * delta, z)) {
        hit = true
        break
      }
    }
    assert.ok(hit)
  }
  assert.equal(t.hit(x - 1, z + r + 0.1, x + 1, z + r + 0.1), null)
  assert.equal(t.hit(x - r, z, x - 1, z), null)
})
test('an eastbound avalanche catches a skier east of the release', () => {
  const e = { yaw: Math.PI / 2, age: 1, time: 0.3, front: 5, x0: 0, z0: 0, width: 6, project: 0.8 }
  assert.ok(intersectsSlide(e, { x: 4, z: 0 }))
  assert.ok(!intersectsSlide(e, { x: 0, z: 4 }))
})
test('impact depends on speed at contact', () => {
  assert.equal(treeImpact(0.6), 'stop')
  assert.equal(treeImpact(2.99), 'stop')
  assert.equal(treeImpact(3), 'fall')
  assert.equal(treeImpact(12), 'fall')
})

test('tree shake survives float32 rounding at high elevation and restores the base', () => {
  const mesh = new InstancedMesh(undefined, undefined, 1)
  const matrix = new Matrix4().makeTranslation(1, 3000.00011, 2)
  mesh.setMatrixAt(0, matrix)
  const base = mesh.instanceMatrix.array.slice()
  const shake = treeShake()
  shake.hit({ mesh, index: 0, matrix }, 1, 0, 1)
  shake.advance(0.05)
  assert.notDeepEqual(mesh.instanceMatrix.array, base)
  shake.advance(1.1)
  assert.deepEqual(mesh.instanceMatrix.array, base)
})

test('a second hit preserves a replacement tree in the previous slot', () => {
  const mesh = new InstancedMesh(undefined, undefined, 2)
  const shake = treeShake()
  shake.hit({ mesh, index: 0, matrix: new Matrix4() }, 1, 0, 1)
  shake.advance(0.05)
  const replacement = new Matrix4().makeTranslation(10, 0, 0)
  mesh.setMatrixAt(0, replacement)
  shake.hit({ mesh, index: 1, matrix: new Matrix4() }, 1, 0, 1)
  const current = new Matrix4()
  mesh.getMatrixAt(0, current)
  assert.deepEqual(current, replacement)
})

test('foliage shaders share the live wind and appearance uniforms across detail levels', () => {
  // Supply an atlas so this check runs without a canvas or WebGL context.
  const atlas = { userData: {} }
  for (const close of [true, false]) {
    const material = firMaterial(close, !close, atlas)
    const shader = { uniforms: {}, vertexShader: '', fragmentShader: '' }
    material.onBeforeCompile(shader)
    assert.equal(shader.uniforms.treeTime, treeWind.time)
    assert.equal(shader.uniforms.treeGust, treeWind.gust)
    assert.equal(shader.uniforms.treeDir, treeWind.dir)
    assert.equal(shader.uniforms.treeRound, treeLook.round)
    material.dispose()
  }
})

test('tree wobble stops writing immediately when a batch reuses the slot mid-animation', () => {
  const mesh = new InstancedMesh(undefined, undefined, 1)
  const shake = treeShake()
  shake.hit({ mesh, index: 0, matrix: new Matrix4() }, 1, 0, 1)
  shake.advance(0.1)
  // Keep the existing transform except for a shift smaller than the old tolerance.
  const replacement = new Matrix4()
  mesh.getMatrixAt(0, replacement)
  replacement.elements[12] += 2 ** -16
  mesh.setMatrixAt(0, replacement)
  const version = mesh.instanceMatrix.version
  shake.advance(0.1)
  shake.advance(1.2)
  const current = new Matrix4()
  mesh.getMatrixAt(0, current)
  assert.deepEqual(current, replacement)
  assert.equal(mesh.instanceMatrix.version, version)
})

test('conifer detail levels reduce geometry without changing crown height', () => {
  const sizes = new Set()
  for (let variant = 0; variant < 3; variant++) {
    let count = Infinity,
      top
    for (let lod = 0; lod < 4; lod++) {
      const g = fir(variant, lod)
      g.computeBoundingBox()
      if (lod === 0) {
        const loads = g.userData.snowLoads
        assert.ok(loads.length > 0 && loads.every((p) => g.boundingBox.containsPoint(p)))
      }
      const { normal, position, uv, color } = g.attributes
      assert.ok(g.index.count < count)
      count = g.index.count
      assert.ok(g.index.array.every((i) => i < position.count))
      for (const field of [position, normal, uv, color]) {
        assert.equal(field.count, position.count)
        assert.ok(field.array.every(Number.isFinite))
      }
      // Snow cushions and branch wood (groups 1 and 2) sample repeating
      // textures with projected UVs, which intentionally leave [0, 1].
      const solidVerts = new Set()
      for (const grp of g.groups)
        if (grp.materialIndex >= 1)
          for (let i = grp.start; i < grp.start + grp.count; i++) solidVerts.add(g.index.array[i])
      for (let i = 0; i < position.count; i++) {
        if (solidVerts.has(i)) continue
        assert.ok(uv.getX(i) >= 0 && uv.getX(i) <= 1 && uv.getY(i) >= 0 && uv.getY(i) <= 1)
      }
      top ??= g.boundingBox.max.y
      assert.ok(top > 0.96 && Math.abs(g.boundingBox.max.y - top) < 0.02)
      g.dispose()
    }
    sizes.add(count)
  }
  assert.equal(sizes.size, 3)
})

test('outcrops stay fixed as the window moves and leave the GPX route open', () => {
  const stones = scatter(t, 0, 0)
  const nearby = (list) => list.filter((s) => Math.hypot(s.x, s.z) < 55)
  assert.ok(nearby(stones).length)
  assert.deepEqual(nearby(stones), nearby(scatter(t, 17, -16)))
  for (let i = 1; i < t.route.length; i++) {
    const a = t.route[i - 1],
      b = t.route[i]
    assert.equal(hitRock(scatter(t, ...a), ...a, ...b), null)
  }
})
test('rock clusters leave a continuous climbable ridge and a clear practice lane', () => {
  for (const seed of [0, 77, 215, 9401]) {
    const map = mountainTour(seed),
      stones = scatter(map, 0, -64)
    assert.ok(stones.some((s) => s.radius > 1))
    for (let n = 0; n < -map.endZ; n++) {
      assert.equal(hitRock(stones, map.ridge(n), -n, map.ridge(n + 1), -n - 1), null)
    }
  }
  assert.ok(scatter(null, 0, 0).every((s) => Math.abs(s.x) > 4 + s.radius))
})
test('rock sweeps catch fast crossings, allow retreat and ignore gravel', () => {
  const stone = { x: 2, z: 0, radius: 1, h: 1, width: 0.9 }
  assert.ok(hitRock([stone], 0, 0, 18, 0).t < 2 / 18)
  assert.equal(hitRock([stone], 1.1, 0, 0, 0), null)
  assert.equal(hitRock([{ ...stone, h: 0.1 }], 0, 0, 18, 0), null)
})
test('crag meshes have finite normals and distinct silhouettes', () => {
  const shapes = new Set()
  for (let i = 0; i < 6; i++) {
    const g = crag(i)
    assert.ok(g.attributes.normal.array.every(Number.isFinite))
    g.computeBoundingBox()
    shapes.add(g.boundingBox.max.y)
  }
  assert.equal(shapes.size, 6)
})

test('near fir limbs and snow clumps are closed meshes with consistent winding', () => {
  const geometry = fir(0, 0)
  const { position } = geometry.attributes,
    index = geometry.index.array
  // Bark solids and snow cushions live in geometry groups 1 and 2; needle
  // sprays keep the atlas UVs in group 0.
  const solidGroups = geometry.groups.filter((g) => g.materialIndex >= 1)
  const inSolid = (i) => solidGroups.some((g) => i >= g.start && i < g.start + g.count)
  const edges = new Map()
  let triangles = 0
  for (let i = 0; i < index.length; i += 3) {
    if (!inSolid(i)) continue
    triangles++
    for (let k = 0; k < 3; k++) {
      const a = index[i + k],
        b = index[i + ((k + 1) % 3)]
      const edge = Math.min(a, b) * position.count + Math.max(a, b)
      edges.set(edge, (edges.get(edge) || 0) + (a < b ? 1 : -1))
    }
  }
  assert.ok(triangles > 10000)
  assert.ok([...edges.values()].every((v) => v === 0))
  geometry.dispose()
})

test('both rock detail levels retain ledge snow, exposed faces and fracture coordinates', () => {
  for (const detail of [3, 10])
    for (let i = 0; i < 6; i++) {
      const g = crag(i, detail)
      const { position, normal, bedNormal, mantle, joints } = g.attributes
      for (const attr of [normal, bedNormal, mantle, joints]) {
        assert.equal(attr.count, position.count)
        assert.ok(attr.array.every(Number.isFinite))
      }
      assert.ok(mantle.array.every((x) => x >= 0 && x <= 1))
      assert.ok(mantle.array.some((x) => x > 0.9))
      assert.ok(mantle.array.some((x) => x === 0))
      assert.ok(normal.array.some((x, k) => Math.abs(x - bedNormal.array[k]) > 0.01))
      g.dispose()
    }
})

test('moving snow entrains loose rocks, but leaves outcrops and dry ground alone', () => {
  const slide = release(39, { kind: 'wide', maxWidth: 32, random: () => 0.8 })
  Object.assign(slide, routeSlide(slide))
  const grid = snowLedger(),
    transport = snowTransport(slide, grid, 0, 0)
  const motion = rockMotion(),
    stones = scatter(null, 0, 0)
  const initial = structuredClone(stones),
    height = (x, z) => -0.8 * z
  for (let i = 1; i <= 45; i++) {
    const f = i / 45
    transport.advance(slide.moving * f, slide.dist * f)
    motion.advance(stones, slide.moving / 45, transport.flow, height, grid.depth)
  }
  grid.commit()
  for (let i = 0; i < 240; i++) motion.advance(stones, 1 / 30, null, height, grid.depth)
  assert.ok(!motion.active)
  assert.ok(stones.some((s, i) => s.rotation && s.z - initial[i].z > 5))
  for (const [i, s] of stones.entries()) {
    if (s.radius >= 1.15 || initial[i].z < -20) assert.deepEqual(s, initial[i])
    assert.equal(transport.flow(s.x, s.z), null)
    if (s.rotation) assert.ok(Math.abs(s.rotation.length() - 1) < 1e-8)
  }
})

test('rolling stones stop against rocks, retain new collision positions and reset with the run', () => {
  const motion = rockMotion(),
    flat = () => 0
  const stone = { x: 0, z: 0, radius: 0.45, h: 0.45, yaw: 0, width: 0.9 }
  const obstacle = { ...stone, z: 5, radius: 2, h: 2 }
  const original = [{ ...stone }, { ...obstacle }],
    rocks = [stone, obstacle]
  const flow = () => ({ depth: 0.9, vx: 0, vz: 9 })
  motion.advance(rocks, 0.2, () => ({ depth: 0.01, vx: 0, vz: 9 }), flat, flat)
  assert.deepEqual(rocks, original)
  for (let i = 0; i < 60; i++) motion.advance(rocks, 1 / 60, flow, flat, flat)
  const paused = stone.z
  motion.advance(rocks, 0, flow, flat, flat)
  assert.equal(stone.z, paused)
  for (let i = 0; i < 180; i++) motion.advance(rocks, 1 / 60, null, flat, flat)
  assert.ok(!motion.active && stone.z > 2 && stone.z < 3.3)
  assert.deepEqual(motion.populate([], 500, 500), [])
  const returned = motion.populate(original, 0, 0)
  assert.equal(returned.length, 2)
  assert.equal(hitRock(returned, -1, 0, 1, 0), null)
  assert.equal(hitRock(returned, -1, stone.z, 1, stone.z).stone, stone)
  motion.reset()
  assert.deepEqual(motion.populate(original, 0, 0), original)
})

test('impact inspector aligns first contact and mirrors glancing falls', () => {
  const direct = rockScenario(45, 0, 15)
  const left = rockScenario(45, -25, 15),
    right = rockScenario(45, 25, 15)
  for (const trial of [direct, left, right, rockScenario(90, -75, 40), rockScenario(11, 70, 0)]) {
    const { contact, frames, stone } = trial
    assert.equal(contact, 45)
    assert.equal(frames[contact].phase, 'Contact')
    const at = frames[contact]
    assert.ok(Math.abs(Math.hypot(at.x, at.z) - rockRadius(stone) - 0.26) < 0.001)
    assert.ok(frames.every((f) => Number.isFinite(f.x + f.z + f.speed)))
    assert.equal(frames.at(-1).phase, 'Recovered')
    assert.equal(frames.at(-1).speed, 0)
  }
  assert.equal(direct.frames.at(-1).x, 0)
  assert.ok(right.frames.at(-1).x > right.frames[right.contact].x)
  assert.equal(left.frames.at(-1).x, -right.frames.at(-1).x)
  assert.deepEqual(right.frames, rockScenario(45, 25, 15).frames)
  const slow = rockScenario(10, 0, 15)
  assert.equal(slow.frames.at(-1).phase, 'Stopped')
  assert.ok(!slow.frames.some((f) => f.phase === 'Falling'))
})

test('momentum clears a reachable crest and gravity extends the tumble', () => {
  const direct = rockScenario(45, 0, 15),
    glance = rockScenario(45, 25, 15)
  for (const trial of [direct, glance]) {
    assert.ok(trial.impact.crossing)
    assert.ok(trial.frames.some((f) => f.phase === 'Over rock'))
    assert.ok(trial.frames.some((f) => f.phase === 'Tumbling' && f.z > 5))
    assert.ok(trial.frames.at(-1).z > 10)
    assert.ok(trial.frames.every((f) => !f.recover || !f.speed))
  }
  assert.equal(rockScenario(15, 0, 15).impact.crossing, false)
  const flat = rockScenario(45, 0, 0),
    steep = rockScenario(45, 0, 35)
  assert.ok(steep.frames.at(-1).z > flat.frames.at(-1).z * 2)
  assert.ok(steep.frames[steep.contact + 45].speed > steep.frames[steep.contact + 1].speed)
})

test('rock size scales the contact surface and changes crest clearance', () => {
  const original = rockScenario(45, 0, 15)
  const small = rockScenario(45, 0, 15, 0.25),
    large = rockScenario(45, 0, 15, 2.5)
  for (const [trial, scale] of [
    [small, 0.25],
    [large, 2.5],
  ]) {
    assert.equal(trial.stone.h, original.stone.h * scale)
    assert.equal(trial.stone.radius, original.stone.radius * scale)
    assert.equal(trial.contact, original.contact)
    assert.ok(Math.abs(trial.frames[trial.contact].z + rockRadius(trial.stone) + 0.26) < 0.001)
  }
  assert.ok(small.impact.crossing)
  assert.ok(!large.impact.crossing)
})

test('distant conifer LODs stay within triangle budgets and spatial treeGrid matches linear scan', () => {
  for (let variant = 0; variant < 3; variant++) {
    const tris = [0, 1, 2, 3].map((lod) => {
      const g = fir(variant, lod)
      g.computeBoundingBox()
      const n = g.index.count / 3
      const box = g.boundingBox.clone()
      g.dispose()
      return { n, minY: box.min.y, maxY: box.max.y }
    })
    assert.ok(tris[0].n > 80000 && tris[1].n > 5000)
    assert.ok(tris[2].n <= 250 && tris[3].n <= 100)
    assert.ok(tris[3].n < tris[2].n && tris[2].n < tris[1].n && tris[1].n < tris[0].n)
    for (const level of tris) {
      assert.ok(Math.abs(level.maxY - tris[0].maxY) < 0.02)
      assert.ok(level.minY > -0.15)
    }
  }
  const grid = treeGrid(sud)
  for (const [cx, cz, r] of [
    [0, 0, 480],
    [sud.peak, sud.endZ, 210],
    [-sud.ox + 30, -sud.oz + 30, 480],
  ]) {
    const expected = new Set(
      sud.trees.filter((tr) => Math.abs(tr.x - cx) <= r && Math.abs(tr.z - cz) <= r),
    )
    const found = new Set()
    grid.forEachInBox(cx, cz, r, (tr) => {
      if (Math.abs(tr.x - cx) <= r && Math.abs(tr.z - cz) <= r) found.add(tr)
    })
    assert.equal(found.size, expected.size)
    for (const tr of expected) assert.ok(found.has(tr))
  }
})
