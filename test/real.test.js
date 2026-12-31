import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  CatmullRomCurve3,
  Frustum,
  Matrix4,
  MeshStandardMaterial,
  OrthographicCamera,
  PerspectiveCamera,
  ShaderLib,
  Sphere,
  Texture,
  TubeGeometry,
  Vector3,
} from 'three'
import { autoFollow } from '../src/sim/auto-follow.js'
import { profile } from '../src/render/buildings.js'
import {
  descend,
  drivingPitch,
  fallLine,
  newRun,
  projectGlide,
  skateLimit,
} from '../src/sim/descent.js'
import { buildHorizon, panorama, ridgeGeometry, ridgeSectors } from '../src/render/horizon.js'
import { hutHorizons } from '../src/render/hut-materials.js'
import { beginKick, kickDuration, sampleKick } from '../src/sim/kickturn.js'
import { buildRiskMap, evaluateLikelihood, windDirections } from '../src/sim/likelihood.js'
import { mountainTour } from '../src/sim/mountain.js'
import { finishProjection } from '../src/render/projection.js'
import { finishRadius, touringParty, trail } from '../src/sim/navigation.js'
import { coverScale, minimapTransform, rotateVector } from '../src/ui/minimap-math.js'
import { buildTerrainTiles, maps, realTerrain, routeCurvePoints } from '../src/render/real.js'
import { buildResort, lakeHorizons, lakeMap, pisteColors } from '../src/render/resort.js'
import { hitRock, scatter } from '../src/render/rocks.js'
import { limit, skiPitch } from '../src/sim/slope.js'
import { hutModels, lakeModels } from '../src/ui/studio.js'
import { snowSurface } from '../src/render/terrain.js'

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

const brendlFile = (name) => readFileSync('assets/brendlkar/' + name)
const brendlTrack = JSON.parse(brendlFile('route.json'))
const brendl = realTerrain(
  maps.find((m) => m.id === 'brendlkar'),
  brendlTrack,
  new Uint16Array(brendlFile('height.bin').buffer),
  brendlFile('forest.bin'),
  JSON.parse(brendlFile('resort.json')),
  brendlFile('zones.bin'),
)

const vinFile = (name) => readFileSync('assets/vincent/' + name)
const vinTrack = JSON.parse(vinFile('route.json'))
const vinZones = vinFile('zones.bin')
const vincent = realTerrain(
  maps.find((m) => m.id === 'vincent'),
  vinTrack,
  new Uint16Array(vinFile('height.bin').buffer),
  vinFile('forest.bin'),
  JSON.parse(vinFile('resort.json')),
  vinZones,
)

test('the ski surface is the ground plus spatially varying snow, including between vertices', () => {
  for (const tour of [t, sud, brendl, vincent, mountainTour(4394)]) {
    const depths = []
    for (let i = 0; i < 100; i++) {
      const x = Math.sin(i) * 68,
        z = -i * 1.25
      const depth = tour.snowDepth(x, z)
      assert.ok(depth > 0 && depth < 3.251)
      assert.ok(Math.abs(tour.sample(x, z) - tour.ground(x, z) - depth) < 1e-8)
      depths.push(depth)
    }
    assert.ok(Math.max(...depths) - Math.min(...depths) > 0.1)
  }
})

for (const tour of [sud, brendl]) {
  test(tour.short + ' grading reduces flat spots and every groomed cell has downhill drive', () => {
    let groomed = 0,
      before = 0,
      after = 0
    for (let j = 2; j < tour.size; j += 4)
      for (let i = 2; i < tour.size; i += 4) {
        const x = i - tour.ox,
          z = j - tour.oz
        if (!tour.piste(x, z)) continue
        groomed++
        const { ground } = tour,
          s = tour.slope(x, z)
        const dx = (ground(x + 2, z) - ground(x - 2, z)) / 4,
          dz = (ground(x, z + 2) - ground(x, z - 2)) / 4
        if ((Math.atan(Math.hypot(dx, dz)) * 180) / Math.PI < 4) before++
        if (s.angle < 4) after++
        assert.ok(Number.isFinite(s.pisteYaw))
        assert.ok(drivingPitch(s.angle, s) > skateLimit)
      }
    assert.ok(groomed > 40000 && before > 1000 && after < before * 0.8)
  })
}

test('a skier can start, coast across a shallow run and brake on both resorts', () => {
  for (const [tour, x0, z0] of [
    [sud, -1302.76, 115.209],
    [brendl, 835.485, -1914.141],
  ]) {
    const run = newRun()
    let x = x0,
      z = z0
    assert.ok(tour.slope(x, z).angle < 4)
    for (let i = 0; i < 600; i++) {
      const s = tour.slope(x, z)
      assert.ok(tour.piste(x, z))
      const frame = descend(run, s.angle, 'auto', 1 / 60, { forward: i === 0, steer: 0 }, s)
      assert.equal(frame.push, 0)
      if (!i) assert.ok(frame.tuck)
      const step = projectGlide(frame.dx, frame.dz, frame.pitch, frame.yaw)
      x += step.x
      z += step.z
    }
    assert.ok(Math.hypot(x - x0, z - z0) > 30 && tour.sample(x, z) < tour.sample(x0, z0))
    const s = tour.slope(x, z)
    assert.equal(descend(run, s.angle, 'auto', 2, { brake: true, steer: 0 }, s).speed, 0)
  }
  const off = t.slope(0, 0)
  assert.equal(drivingPitch(off.angle, off), off.angle)
})

test('Brendlkar preserves the route fixes and clears the buildings by the first turn', () => {
  assert.equal(brendlTrack.length, 120)
  assert.equal(brendl.size, 6000)
  assert.ok(Math.abs(brendl.sample(0, 0) - 1485) < 1)
  assert.ok(Math.abs(brendl.summit - 2260.1) < 1)
  assert.ok(Math.hypot(brendl.peak + 1307.711, brendl.endZ - 3309.206) < 0.01)
  // The guide bends around two buildings between fixes 1 and 2.
  const fixes = [brendl.route[0], ...brendl.route.slice(1 + brendl.approach.length)]
  assert.deepEqual(
    fixes,
    brendlTrack.map(([x, z]) => [x - brendl.ox, z - brendl.oz]),
  )
  for (const [i, [x, z]] of brendl.route.entries()) {
    assert.ok(
      x + brendl.ox >= 0 &&
        x + brendl.ox <= brendl.size &&
        z + brendl.oz >= 0 &&
        z + brendl.oz <= brendl.size,
    )
    if (i) assert.equal(brendl.hit(...brendl.route[i - 1], x, z), null)
  }
  const path = trail(brendl)
  const huts = brendl.resort.buildings.filter(([x, z]) => Math.hypot(x, z) < 130)
  assert.ok(huts.length > 1)
  for (let i = 0; i < 100; i += 0.25) {
    const { x, z } = path.at(i)
    for (const [u, v, w, d, a] of huts) {
      const c = Math.cos(a),
        s = Math.sin(a)
      assert.ok(
        Math.abs((x - u) * c + (z - v) * s) > w / 2 + 2 ||
          Math.abs((z - v) * c - (x - u) * s) > d / 2 + 2,
      )
    }
  }
})

test('Ehrwalder Alm has gondolas, chairs, surface lifts and lakes across the full 6 km grid', () => {
  const { lifts, pistes, buildings, lakes } = brendl.resort
  assert.ok(
    lifts.some((l) => l.name === 'Ehrwalder Almbahn' && l.kind === 'gondola' && l.seats === 8),
  )
  assert.ok(lifts.some((l) => l.kind === 'chair_lift') && lifts.some((l) => l.kind === 't-bar'))
  assert.ok(
    buildings.length > 700 && pistes.length > 40 && pistes.every((p) => pisteColors[p.grade]),
  )
  assert.ok(brendl.trees.every((t) => !brendl.cleared(t.x, t.z)))
  const { width, height, data } = brendl.surfaceMap.image
  assert.equal(width, 1500)
  assert.equal(height, 1500)
  // Brendlsee is below the old 1000-row limit.
  const { path } = lakes.find((l) => l.name === 'Brendlsee')
  const [x, z] = path.reduce(([a, b], [u, v]) => [a + u / path.length, b + v / path.length], [0, 0])
  const j = Math.floor((z + brendl.oz) / 4),
    i = Math.floor((x + brendl.ox) / 4)
  assert.ok(j >= 1000 && brendl.cleared(x, z) && data[(i + width * j) * 4 + 1] > 128)
})

test('gondolas hang upright above the terrain along both sides of the cable', () => {
  const lifts = brendl.resort.lifts.filter((l) => l.kind === 'gondola')
  const root = buildResort({ ...brendl, resort: { lifts, buildings: [], pistes: [] } })
  root.updateMatrixWorld(true)
  let cabins = 0
  const transform = new Matrix4(),
    pos = new Vector3()
  root.traverse((mesh) => {
    if (mesh.name !== 'Gondolas') return
    mesh.geometry.computeBoundingBox()
    assert.ok(mesh.geometry.attributes.normal.array.every(Number.isFinite))
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, transform)
      transform.premultiply(mesh.matrixWorld)
      pos.setFromMatrixPosition(transform)
      assert.equal(transform.elements[5], 1)
      assert.ok(pos.y + mesh.geometry.boundingBox.min.y > brendl.sample(pos.x, pos.z) + 2)
      cabins++
    }
  })
  const length = trail({ real: true, route: lifts[0].path }).total
  assert.ok(Math.abs(cabins - (2 * length) / 76) < 1)
})

test('Vincent preserves the route fixes and clears the station and huts', () => {
  assert.equal(vinTrack.length, 248)
  assert.equal(vincent.size, 4000)
  assert.ok(Math.abs(vincent.sample(0, 0) - 3273.1) < 2)
  assert.ok(Math.abs(vincent.summit - 4202.8) < 1)
  assert.ok(Math.hypot(vincent.peak - 357.609, vincent.endZ + 1911.871) < 0.01)
  // The guide bends west around the Punta Indren station between fixes 1 and 2.
  const fixes = [vincent.route[0], ...vincent.route.slice(1 + vincent.approach.length)]
  assert.deepEqual(
    fixes,
    vinTrack.map(([x, z]) => [x - vincent.ox, z - vincent.oz]),
  )
  for (const [i, [x, z]] of vincent.route.entries()) {
    assert.ok(
      x + vincent.ox >= 0 &&
        x + vincent.ox <= vincent.size &&
        z + vincent.oz >= 0 &&
        z + vincent.oz <= vincent.size,
    )
    if (i) assert.equal(vincent.hit(...vincent.route[i - 1], x, z), null)
    for (const [u, v, w, d, a] of vincent.resort.buildings) {
      const c = Math.cos(a),
        s = Math.sin(a)
      assert.ok(
        Math.abs((x - u) * c + (z - v) * s) >= w / 2 ||
          Math.abs((z - v) * c - (x - u) * s) >= d / 2,
      )
    }
  }
  // The map lies above the treeline, so no trunks are planted.
  assert.equal(vincent.trees.length, 0)
})

test('Vincent maps the huts, station and Indren lakes without lifts or pistes', () => {
  const { buildings, lifts, pistes, lakes, huts } = vincent.resort
  assert.equal(buildings.length, 10)
  assert.equal(lifts.length, 0)
  assert.equal(pistes.length, 0)
  assert.equal(lakes.length, 10)
  assert.ok(
    lakes.some((l) => l.name === 'Lago Indren I') && lakes.some((l) => l.name === 'Lago Garstelet'),
  )
  // Building footprints are clearings and lake centres are water cells.
  assert.ok(buildings.every((b) => vincent.cleared(b[0], b[1])))
  for (const lake of lakes) {
    const [x, z] = lake.path.reduce(
      ([a, b], [u, v]) => [a + u / lake.path.length, b + v / lake.path.length],
      [0, 0],
    )
    const cell = Math.floor((x + vincent.ox) / 4) + 1000 * Math.floor((z + vincent.oz) / 4)
    assert.equal(vinZones[cell], 3)
  }
  // Every building carries a name label anchor referencing its footprint.
  assert.equal(huts.length, buildings.length)
  assert.deepEqual(
    huts.map(([, index]) => index).sort((a, b) => a - b),
    buildings.map((_, i) => i),
  )
  assert.ok(huts.some(([name]) => name === 'Rifugio Capanna Giovanni Gnifetti'))
})

test('Vincent Gnifetti hut renders from its prebuilt GLB model', async () => {
  const resort = JSON.parse(vinFile('resort.json'))
  assert.equal(resort.models?.['0'], 'huts/gnifetti.glb')
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js')
  const { prepareHutModel, placeHutModel } = await import('../src/render/hut-model.js')
  const { hutModelMaterials } = await import('../src/render/hut-materials.js')
  const glb = readFileSync('assets/huts/gnifetti.glb')
  const gltf = await new GLTFLoader().parseAsync(
    glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength),
    '',
  )
  const model = prepareHutModel(gltf.scene)
  // One merged mesh per material, with the baked per-part attributes.
  const names = []
  model.scene.traverse((o) => {
    if (!o.isMesh) return
    names.push(o.material.name)
    for (const attr of ['hutPartUV', 'hutSpan', 'hutSeed', 'hutKind', 'color'])
      assert.ok(o.geometry.attributes[attr], o.material.name + ' carries ' + attr)
  })
  assert.deepEqual(names.sort(), ['glass', 'metal', 'snow', 'stone', 'wood'])
  // Flag pole tip: the model rises well above the two storeys (sunk 3 m into
  // the ridge at export, so the top sits ~12 m above the placement floor).
  assert.ok(model.top > 11 && model.top < 14, 'model top ' + model.top)
  // Placement on the footprint bakes the terrain-dependent attributes and
  // swaps in the shared hut materials by GLB material name.
  const footprint = vincent.resort.buildings[0]
  const group = placeHutModel(
    model,
    vincent,
    footprint,
    0,
    profile(vincent.sample, footprint),
    hutModelMaterials({}, null),
  )
  assert.equal(group.position.x, footprint[0])
  assert.equal(group.position.z, footprint[1])
  assert.ok(Math.abs(group.rotation.y + footprint[4]) < 1e-9)
  const runtime = new Set(['pine', 'granite', 'lime', 'metal', 'Glass', 'Snow'])
  let snow = false
  group.traverse((o) => {
    if (!o.isMesh) return
    assert.ok(runtime.has(o.material.name), 'swapped material ' + o.material.name)
    assert.ok(o.geometry.attributes.hutClearance, 'clearance baked')
    assert.ok(o.geometry.attributes.hutSkyRow, 'sky row baked')
    if (o.material.name === 'Snow') {
      assert.ok(o.geometry.attributes.hutSnowXZ, 'snow grid baked')
      snow = true
    }
  })
  assert.ok(snow, 'snow material present')
})

test('Gnifetti studio preview stands the GLB on a flat ground plane', async () => {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js')
  const { prepareHutModel, placeHutModelPreview } = await import('../src/render/hut-model.js')
  const glb = readFileSync('assets/huts/gnifetti.glb')
  const gltf = await new GLTFLoader().parseAsync(
    glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength),
    '',
  )
  const model = prepareHutModel(gltf.scene)
  const group = placeHutModelPreview(model, {})
  assert.equal(group.name, 'hut-model-preview')
  assert.equal(group.position.y, 4.5, 'default lift grounds the stairs and buries foundations')
  const v = new Vector3()
  let meshes = 0,
    snow = false
  const bounds = { min: Infinity, max: -Infinity }
  group.traverse((o) => {
    if (!o.isMesh) return
    meshes++
    const geometry = o.geometry,
      pos = geometry.attributes.position,
      clearance = geometry.attributes.hutClearance,
      skyRow = geometry.attributes.hutSkyRow
    assert.ok(clearance && skyRow, o.material.name + ' placement attributes baked')
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld)
      bounds.min = Math.min(bounds.min, v.y)
      bounds.max = Math.max(bounds.max, v.y)
    }
    // Flat fake tour: clearance is exactly the height above the ground plane.
    for (const i of [0, pos.count >> 1, pos.count - 1]) {
      v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld)
      assert.ok(Math.abs(clearance.getX(i) - v.y) < 1e-4, 'clearance equals world height')
      assert.equal(skyRow.getX(i), 0.5, 'single stand-in horizon row')
    }
    if (o.material.name === 'Snow') {
      assert.ok(geometry.attributes.hutSnowXZ, 'snow grid baked')
      snow = true
    }
  })
  assert.equal(meshes, 5, 'one merged mesh per GLB material')
  assert.ok(snow, 'snow material present')
  assert.ok(bounds.min < 0, 'foundations reach below the ground plane')
  assert.ok(bounds.max > 10, 'flag top rises well above the ground plane')
})

test('Gnifetti roof slopes down from the ridge to the eaves', async () => {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js')
  const glb = readFileSync('assets/huts/gnifetti.glb')
  const gltf = await new GLTFLoader().parseAsync(
    glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength),
    '',
  )
  let metal = null
  gltf.scene.traverse((o) => {
    if (o.isMesh && o.material.name === 'metal') metal = o
  })
  const pos = metal.geometry.attributes.position
  let maxZ = -Infinity,
    yAtMaxZ = 0,
    minZ = Infinity,
    yAtMinZ = 0,
    ridgeHigh = false
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i),
      z = pos.getZ(i)
    // Roof region only: deck barrels and railings sit lower and further out.
    if (y < 5) continue
    if (z > maxZ) {
      maxZ = z
      yAtMaxZ = y
    }
    if (z < minZ) {
      minZ = z
      yAtMinZ = y
    }
    if (Math.abs(z) < 0.5 && y > 8.5) ridgeHigh = true
  }
  // Model space is sunk 3 m: the eaves sit at 5.9 and the ridge at 8.9. The
  // eave edges (extreme |z|) must be low and the ridge line high — a Λ gable,
  // not an inverted V.
  assert.ok(yAtMaxZ < 6.5, 'south eave edge low, got y=' + yAtMaxZ.toFixed(2))
  assert.ok(yAtMinZ < 6.5, 'north eave edge low, got y=' + yAtMinZ.toFixed(2))
  assert.ok(ridgeHigh, 'ridge line high at the centre')
})

test('every resort map anchors its named-hut labels above the rendered footprints', () => {
  for (const tour of [sud, brendl, vincent]) {
    const huts = tour.resort.huts
    assert.ok(huts.length > 0, tour.id + ' has named huts')
    for (const [name, index, ele] of huts) {
      const footprint = tour.resort.buildings[index]
      assert.ok(footprint, name + ' references a footprint')
      assert.ok(typeof name === 'string' && name.length > 0)
      assert.ok(ele === null || Number.isFinite(ele))
      const { eaves, rise } = profile(tour.sample, footprint)
      assert.ok(
        Number.isFinite(eaves + rise) && eaves + rise > tour.sample(footprint[0], footprint[1]) + 2,
        name + ' roof anchor',
      )
    }
  }
  assert.ok(sud.resort.huts.some(([name]) => name === 'Berggasthaus Walleralm'))
  assert.ok(brendl.resort.huts.some(([name]) => name === 'Coburger Hütte'))
})

test('route curves tolerate duplicate GPS fixes without changing ordinary sampling', () => {
  const ordinary = routeCurvePoints({
    route: [
      [0, 0],
      [2, 0],
    ],
    sample: () => 0,
  })
  assert.deepEqual(
    ordinary.map(({ x, z }) => [x, z]),
    [
      [0, 0],
      [1, 0],
      [2, 0],
    ],
  )

  const points = routeCurvePoints({
    route: [
      [0, 0],
      [0, 0],
      [3, 4],
      [3, 4],
      [6, 8],
    ],
    sample: (x, z) => x + z,
  })
  assert.equal(points.length, 11)
  assert.deepEqual([points[0].x, points[0].z], [0, 0])
  assert.deepEqual([points.at(-1).x, points.at(-1).z], [6, 8])
  assert.ok(
    points.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z)),
  )
  assert.doesNotThrow(() => new TubeGeometry(new CatmullRomCurve3(points), points.length, 0.105, 5))
  assert.equal(routeCurvePoints({ route: [[1, 2]], sample: () => 0 }).length, 1)
})

test('Grafenherberg preserves the GPX endpoints and keeps the track clear of trunks and huts', () => {
  assert.equal(sud.route.length, 820)
  assert.deepEqual(sud.route[0], [0, 0])
  assert.ok(Math.hypot(sud.peak + 1069.287, sud.endZ - 1099.539) < 0.01)
  assert.ok(Math.abs(sud.sample(0, 0) - 1087.3) < 2)
  assert.ok(Math.abs(sud.summit - 1410.9) < 1)
  for (const [i, [x, z]] of sud.route.entries()) {
    if (i) assert.equal(sud.hit(...sud.route[i - 1], x, z), null)
    for (const [u, v, w, d, a] of sud.resort.buildings) {
      const c = Math.cos(a),
        s = Math.sin(a)
      assert.ok(
        Math.abs((x - u) * c + (z - v) * s) >= w / 2 ||
          Math.abs((z - v) * c - (x - u) * s) >= d / 2,
      )
    }
  }
})

test('Sudelfeld renders lift lines and piste markers and keeps trees off resort surfaces', () => {
  const { lifts, pistes, lakes } = sud.resort
  assert.ok(lifts.some((l) => l.name === 'Schwebelift Bayrischzell'))
  assert.ok(lifts.some((l) => l.kind === 't-bar'))
  assert.ok(pistes.length > 90 && pistes.every((p) => pisteColors[p.grade]))
  const lake = lakes.find((l) => l.name.includes('Walleralm'))
  const [x, z] = lake.path.reduce(
    ([a, b], [u, v]) => [a + u / lake.path.length, b + v / lake.path.length],
    [0, 0],
  )
  const index = Math.floor((x + sud.ox) / 4) + 1000 * Math.floor((z + sud.oz) / 4)
  assert.equal(sud.surfaceMap.image.data[index * 4 + 1], 255)
  assert.ok(sud.trees.every((t) => !sud.cleared(t.x, t.z)))
  const resort = buildResort(sud)
  let roofCount = 0,
    gableCount = 0
  resort.traverse((mesh) => {
    if (!mesh.isInstancedMesh) return
    if (mesh.name === 'Roof snow') roofCount += mesh.count
    if (mesh.name === 'Gables') gableCount += mesh.count
    assert.ok(mesh.count > 0)
    assert.ok(mesh.instanceMatrix.array.every(Number.isFinite))
    assert.ok(mesh.boundingSphere && mesh.boundingSphere.radius > 0)
    const { center, radius } = mesh.boundingSphere
    assert.ok(Number.isFinite(center.x + center.y + center.z + radius))
  })
  assert.equal(roofCount, sud.resort.buildings.length)
  assert.equal(gableCount, sud.resort.buildings.length)
})

test('building and resort tiles compute bounding spheres and cull distant shadow casters', () => {
  const resort = buildResort(sud)
  resort.updateMatrixWorld(true)
  const sun = new Vector3(0.55, 0.68, 0.48).normalize()
  const y0 = sud.sample(0, 0)
  const shadowFrustum = (radius, depth) => {
    const cam = new OrthographicCamera(-radius, radius, radius, -radius, 1, 2 * depth)
    cam.position.set(0, y0, 0).addScaledVector(sun, depth)
    cam.lookAt(0, y0, 0)
    cam.updateMatrixWorld()
    return new Frustum().setFromProjectionMatrix(
      new Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse),
    )
  }
  const nearFrustum = shadowFrustum(9, 18),
    farFrustum = shadowFrustum(43, 150)
  const matrix = new Matrix4(),
    pos = new Vector3(),
    sphere = new Sphere()
  let totalShadowTris = 0,
    nearShadowTris = 0,
    farShadowTris = 0
  let roofTiles = 0,
    resortTiles = 0
  resort.traverse((mesh) => {
    if (!mesh.isInstancedMesh) return
    if (mesh.name === 'Roof snow') roofTiles++
    if (mesh.name === 'Resort boxes' || mesh.name === 'Resort rods') resortTiles++
    if (mesh.name.startsWith('Joinery')) {
      assert.equal(mesh.castShadow, false)
      assert.equal(mesh.receiveShadow, true)
    }
    sphere.copy(mesh.boundingSphere).applyMatrix4(mesh.matrixWorld)
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, matrix)
      matrix.premultiply(mesh.matrixWorld)
      pos.setFromMatrixPosition(matrix)
      assert.ok(sphere.center.distanceTo(pos) <= sphere.radius + 1e-3)
    }
    if (!mesh.castShadow) return
    const per = mesh.geometry.index
      ? mesh.geometry.index.count / 3
      : mesh.geometry.attributes.position.count / 3
    const tris = per * mesh.count
    totalShadowTris += tris
    if (nearFrustum.intersectsObject(mesh)) nearShadowTris += tris
    if (farFrustum.intersectsObject(mesh)) farShadowTris += tris
  })
  assert.ok(roofTiles > 10)
  assert.ok(resortTiles > 10)
  assert.ok(totalShadowTris > 0 && totalShadowTris < 500000)
  assert.ok(nearShadowTris < totalShadowTris * 0.2)
  assert.ok(farShadowTris < totalShadowTris * 0.25)
  for (const hut of hutModels()) {
    hut.traverse((mesh) => {
      if (!mesh.isInstancedMesh) return
      assert.equal(mesh.castShadow, true)
      assert.ok(mesh.boundingSphere && mesh.boundingSphere.radius > 0)
    })
  }
})
test('visible finishes follow the camera, including steep, wide and distant bearings', () => {
  const camera = new PerspectiveCamera(60, 1.6, 0.04, 2100)
  camera.position.set(1, 3, 5)
  camera.lookAt(12, 10, -10)
  camera.updateMatrixWorld()
  for (const [x, y, z] of [
    [0.85, 0.78, 0.9],
    [-0.7, -0.92, 0.8],
    [0, 0, 1.00001],
  ]) {
    const target = new Vector3(x, y, z).unproject(camera)
    const result = finishProjection(camera, ...target.toArray(), 1600, 1000)
    assert.equal(result.angle, null)
    assert.ok(Math.abs(result.x - (1 + x) * 800) < 0.001)
    assert.ok(Math.abs(result.y - (1 - y) * 500) < 0.001)
  }
})
test('off-screen arrows keep their side behind the camera and indicate vertical bearings', () => {
  const camera = new PerspectiveCamera(60, 1, 0.04, 2100)
  const project = (x, y, z) => finishProjection(camera, x, y, z, 500, 500)
  for (const z of [-1, 1]) {
    assert.ok(project(-5, 0, z).x < 50)
    assert.ok(project(5, 0, z).x > 450)
  }
  assert.ok(project(0, 5, -1).y < 50)
  assert.ok(project(0, -5, -1).y > 450)
  assert.equal(project(0, 0, 1).angle, Math.PI / 2)
})
test('rotateVector follows the CSS screen convention and inverts cleanly', () => {
  // CSS rotate() turns clockwise on screen (y down): +x maps to +y at 90°.
  const quarter = rotateVector(1, 0, Math.PI / 2)
  assert.ok(Math.abs(quarter.x) < 1e-12 && Math.abs(quarter.y - 1) < 1e-12)
  const back = rotateVector(quarter.x, quarter.y, -Math.PI / 2)
  assert.ok(Math.abs(back.x - 1) < 1e-12 && Math.abs(back.y) < 1e-12)
  const v = rotateVector(3, -2, 0.7)
  const round = rotateVector(v.x, v.y, -0.7)
  assert.ok(Math.abs(round.x - 3) < 1e-12 && Math.abs(round.y + 2) < 1e-12)
  assert.deepEqual(rotateVector(4, 5, 0), { x: 4, y: 5 })
})
test('heading-up minimap rotate+zoom about the map center round-trips through mapToWorld math', () => {
  // Forward (CSS on #mapSpin): screen = C + k * R(-heading) * (p - C).
  // Inverse (mapToWorld): p = C + R(heading) * (screen - C) / k.
  const k = 1.44
  for (const heading of [0, 0.3, -1.2, Math.PI / 2, 2.9]) {
    const C = { x: 61, y: 37 }
    for (const p of [
      { x: 0, y: 0 },
      { x: 160, y: 144 },
      { x: 61, y: 37 },
      { x: 12.5, y: 130.25 },
    ]) {
      const rel = rotateVector(p.x - C.x, p.y - C.y, -heading)
      const screen = { x: C.x + k * rel.x, y: C.y + k * rel.y }
      const back = rotateVector(screen.x - C.x, screen.y - C.y, heading)
      const recovered = { x: C.x + back.x / k, y: C.y + back.y / k }
      assert.ok(Math.abs(recovered.x - p.x) < 1e-9, 'x for heading ' + heading)
      assert.ok(Math.abs(recovered.y - p.y) < 1e-9, 'y for heading ' + heading)
    }
  }
})
test('coverScale zooms a rotated map just enough to cover its frame', () => {
  // Axis-aligned needs no zoom, whatever the aspect ratio.
  assert.ok(Math.abs(coverScale(0, 320, 288) - 1) < 1e-12)
  assert.ok(Math.abs(coverScale(Math.PI, 200, 100) - 1) < 1e-12)
  assert.ok(Math.abs(coverScale(-Math.PI / 2, 100, 100) - 1) < 1e-12)
  // A square at 45° needs its diagonal: √2.
  assert.ok(Math.abs(coverScale(Math.PI / 4, 100, 100) - Math.SQRT2) < 1e-12)
  // A 2:1 rectangle turned sideways needs the aspect ratio.
  assert.ok(Math.abs(coverScale(Math.PI / 2, 200, 100) - 2) < 1e-12)
  // At every heading the scaled map covers all four frame corners.
  for (const [w, h] of [
    [100, 100],
    [320, 288],
    [200, 100],
  ]) {
    for (let i = 0; i <= 64; i++) {
      const heading = (i / 64) * (Math.PI / 2)
      const k = coverScale(heading, w, h)
      assert.ok(k >= 1)
      const c = Math.cos(heading),
        s = Math.sin(heading)
      for (const qx of [-w / 2, w / 2])
        for (const qy of [-h / 2, h / 2]) {
          const px = qx * c - qy * s,
            py = qx * s + qy * c
          assert.ok(Math.abs(px) <= (k * w) / 2 + 1e-9, 'x covers at ' + heading)
          assert.ok(Math.abs(py) <= (k * h) / 2 + 1e-9, 'y covers at ' + heading)
        }
    }
  }
})
test('minimapTransform keeps the skier inside the frame and round-trips through mapToWorld math', () => {
  // Centered skiers stay pinned at tx=0, ty=0 across all headings (no corner bands).
  for (let i = 0; i <= 36; i++) {
    const heading = (i / 36) * Math.PI * 2
    const tf = minimapTransform(heading, 200, 200, 0.5 * 200, 0.5 * 200)
    assert.equal(tf.tx, 0)
    assert.equal(tf.ty, 0)
  }
  // Axis-aligned Random Peak start needs zero pan (scale === 1).
  const aligned = minimapTransform(0, 160, 144, 80, 136)
  assert.equal(aligned.scale, 1)
  assert.equal(aligned.tx, 0)
  assert.equal(aligned.ty, 0)
  // Random Peak start at oblique heading stays clear above the bottom-right wind badge.
  const randOblique = minimapTransform((44 * Math.PI) / 180, 174, 156.6, 87, (156.6 * 136) / 144)
  const randRel = rotateVector(0, (156.6 * 136) / 144 - 156.6 / 2, (-44 * Math.PI) / 180)
  const randSy = 156.6 / 2 + randOblique.ty + randOblique.scale * randRel.y
  assert.ok(156.6 - randSy >= 32, 'skier stays clear above #windBadge at 44°')
  // Oblique headings near a map boundary (Random Peak start, Brendlkar finish, corners)
  // pan just enough to keep the skier visible inside [0, w] x [0, h] and invert cleanly.
  const edgeCases = [
    [160, 144, 80, 136],
    [160, 144, 80, 8],
    [200, 200, 0.362 * 200, 0.898 * 200],
    [200, 200, 6, 194],
  ]
  for (const [w, h, lx, ly] of edgeCases) {
    for (let i = 0; i < 72; i++) {
      const heading = (i / 72) * Math.PI * 2
      const { scale: k, tx, ty } = minimapTransform(heading, w, h, lx, ly)
      const rel = rotateVector(lx - w / 2, ly - h / 2, -heading)
      const sx = w / 2 + tx + k * rel.x
      const sy = h / 2 + ty + k * rel.y
      assert.ok(sx >= 0.05 * Math.min(w, h) - 0.1 && sx <= w - 0.05 * Math.min(w, h) + 0.1)
      assert.ok(sy >= 0.05 * Math.min(w, h) - 0.1 && sy <= h - 0.05 * Math.min(w, h) + 0.1)
      // Inverse mapToWorld check for any clicked point.
      const back = rotateVector(sx - w / 2 - tx, sy - h / 2 - ty, heading)
      assert.ok(Math.abs(w / 2 + back.x / k - lx) < 1e-9)
      assert.ok(Math.abs(h / 2 + back.y / k - ly) < 1e-9)
    }
  }
})
test('tourers walk by distance through uneven and duplicate GPX fixes', () => {
  const path = trail({
    real: true,
    route: [
      [0, 0],
      [2, 0],
      [2, 0],
      [2, 12],
    ],
  })
  assert.deepEqual(path.at(1), { x: 1, z: 0 })
  assert.deepEqual(path.at(7), { x: 2, z: 5 })
  assert.deepEqual(path.at(20), { x: 2, z: 12 })
  assert.equal(path.nearest(1, -3), 1)
  assert.equal(path.nearest(4, 5), 7)
  assert.equal(path.nearest(2, 20), 14)
})

// Feed the guide the actual position after every step, including the uphill
// weight transfer of a completed kick. No release events in this fixture.
function followTrack(tour, x = 0, z = 0, face = 0) {
  const path = trail(tour),
    finish = path.at(path.total)
  let cx = x,
    cz = z,
    stones = scatter(tour, x, z)
  const rockHit = (...args) => hitRock(stones, ...args)
  const guide = autoFollow(tour, x, z, rockHit)
  let pivot = null,
    kicks = 0,
    walked = 0,
    deviation = 0
  for (let i = 0; i < path.total * 60; i++) {
    const slope = tour.slope(x, z),
      uphill = (-fallLine(slope) * 2) / Math.PI
    const cmd = guide.command(x, z, face, pivot, slope.angle, uphill, 0.04)
    if (cmd.action === 'finish') {
      assert.ok(Math.hypot(finish.x - x, finish.z - z) <= finishRadius)
      return { kicks, walked, deviation }
    }
    const prevX = x,
      prevZ = z
    if (cmd.action === 'kick') {
      const turn = beginKick(face, Math.hypot(slope.dx, slope.dz), uphill)
      assert.ok(!pivot && Math.abs(turn.sweep) > 1e-8)
      turn.elapsed = kickDuration(turn)
      const { shift } = sampleKick(turn)
      x -= Math.sin(turn.yaw) * shift
      z -= Math.cos(turn.yaw) * shift
      face = turn.exit
      kicks++
    } else {
      assert.ok(
        cmd.action === 'walk' || cmd.action === 'rotate',
        cmd.action + ' at ' + x + ', ' + z,
      )
      pivot = cmd.step
      face = cmd.heading
      if (cmd.action === 'rotate') continue
      assert.ok(skiPitch(slope.angle, face, uphill) < limit)
      x += 0.08 * Math.sin((face * Math.PI) / 2)
      z -= 0.08 * Math.cos((face * Math.PI) / 2)
      if (walked++ % 12 === 0) {
        const p = path.at(path.nearest(x, z))
        deviation = Math.max(deviation, Math.hypot(x - p.x, z - p.z))
      }
    }
    assert.equal(tour.hit(prevX, prevZ, x, z), null)
    assert.equal(rockHit(prevX, prevZ, x, z), null)
    if (Math.hypot(x - cx, z - cz) >= 16) {
      cx = x
      cz = z
      stones = scatter(tour, x, z)
    }
  }
  assert.fail('Auto follow did not reach the finish')
}

for (const tour of [t, sud, brendl, vincent])
  test(
    tour.short + ' Auto follow completes the GPX climb with kick turns and obstacle clearance',
    () => {
      const first = tour.route.find(([x, z]) => Math.hypot(x, z) > 20)
      const face = tour.resort ? (Math.atan2(first[0], -first[1]) * 2) / Math.PI : 0
      const { kicks, walked, deviation } = followTrack(tour, 0, 0, face)
      assert.ok(kicks > 0)
      assert.ok(walked * 0.08 > trail(tour).total * 0.95)
      assert.ok(deviation < 14)
    },
  )

function straightTrack(angle) {
  return {
    real: true,
    route: [
      [0, 0],
      [0, -110],
    ],
    size: 400,
    ox: 200,
    oz: 200,
    slope: () => ({ angle, dx: 0, dz: -Math.tan((angle * Math.PI) / 180) }),
    hit: () => null,
    forest: () => 1,
  }
}

test('Auto follow joins mid-track and adds alternating traverses only where needed', () => {
  const gentle = followTrack(straightTrack(12), 6, -60, -1)
  assert.equal(gentle.kicks, 0)
  assert.ok(gentle.walked * 0.08 < 55)
  const steep = followTrack(straightTrack(42))
  assert.ok(steep.kicks >= 5 && steep.deviation > 4 && steep.deviation < 14)
})

test('Auto follow takes a recorded hairpin in order even when the return leg runs nearby', () => {
  const route = [
    [0, 0],
    [24, -3],
    [0, -6],
    [-15, -8],
  ]
  const result = followTrack({ ...straightTrack(12), route }, 0, 0, 1)
  assert.equal(result.kicks, 1)
  assert.ok(result.walked * 0.08 > 55 && result.deviation < 2)
})

test('Auto follow navigates around a rock on re-entry and stops if every path is blocked', () => {
  const map = straightTrack(12)
  const stones = [{ x: 16, z: -60, radius: 2, h: 2, width: 1 }]
  map.hit = (...args) => hitRock(stones, ...args)
  const { walked } = followTrack(map, 32, -60, -1)
  assert.ok(walked * 0.08 > 75)
  const blocked = autoFollow(map, 0, 0, () => true)
  assert.equal(blocked.command(0, 0, 0, null, 12, 0, 0.04).action, 'blocked')
})
test('tourers start along each course, pause, round bends and reach the finish in order', () => {
  for (const tour of [t, sud, mountainTour(4701)]) {
    const party = touringParty(tour, () => 0.5),
      path = trail(tour)
    const initial = party.walkers.map((w) => w.distance)
    assert.ok(initial.every((d) => d > 0 && d < path.total))
    party.advance(0)
    assert.deepEqual(
      party.walkers.map((w) => w.distance),
      initial,
    )
    for (let i = 0; i < 6000 && party.walkers[0].rest < 10; i++) {
      party.advance(1)
      for (const [j, w] of party.walkers.entries()) {
        if (j) assert.ok(w.distance >= party.walkers[j - 1].distance)
        if (w.rest) continue
        const { x, z, heading } = party.position(w),
          p = path.at(w.distance)
        assert.ok(Number.isFinite(heading) && Math.hypot(x - p.x, z - p.z) < 1)
      }
    }
    assert.ok(party.walkers.every((w) => w.distance === path.total && w.rest >= 10))
  }
})

test('development huts use isolated building batches and frame each size', () => {
  const models = hutModels()
  assert.equal(models.length, 3)
  for (const [i, model] of models.entries()) {
    assert.equal(model.children.length, 1)
    for (const name of ['Facades', 'Gables', 'Roof snow', 'Joinery']) {
      const mesh = model.getObjectByName(name)
      assert.ok(mesh.isInstancedMesh)
      assert.equal(mesh.geometry.attributes.finish.count, mesh.count)
      assert.ok(mesh.instanceMatrix.array.every(Number.isFinite))
      assert.ok(mesh.geometry.attributes.position.array.every(Number.isFinite))
    }
    const parts = model.getObjectByName('Joinery')
    assert.ok(parts.count > 30)
    assert.ok(parts.parent.isLOD)
    if (i) assert.ok(model.userData.frame.width > models[i - 1].userData.frame.width)
  }
})
test('hut finishes have independent PBR maps and share the terrain snow uniforms', () => {
  const snowMaps = {
    snow: { value: new Texture() },
    crust: { value: new Texture() },
    snowLevel: { value: 3 },
    snowHDR: { value: true },
  }
  const maps = { snowSurface, snowMaps }
  const names = ['pine', 'granite', 'lime', 'metal']
  for (const name of names) maps[name] = new Texture()
  const lodge = hutModels(maps)[2],
    materials = new Map()
  lodge.traverse((mesh) => {
    if (!mesh.isInstancedMesh) return
    const { material, geometry } = mesh
    assert.ok(material.isMeshStandardMaterial)
    assert.equal(geometry.attributes.site.count, mesh.count)
    assert.ok(geometry.attributes.site.array.every(Number.isFinite))
    materials.set(material.name, material)
  })
  for (const name of names) {
    const m = materials.get(name)
    assert.equal(m.normalMap, maps[name])
    assert.equal(m.roughnessMap, maps[name])
    assert.equal(m.metalness > 0.8, name === 'metal')
  }
  const shaderFor = (m) => {
    const shader = { ...ShaderLib.standard, uniforms: {} }
    m.onBeforeCompile(shader)
    return shader
  }
  const roof = lodge.getObjectByName('Roof snow')
  assert.equal(roof.material, lodge.getObjectByName('Joinery · Snow').material)
  const snow = shaderFor(roof.material)
  for (const key of Object.keys(snowMaps)) assert.equal(snow.uniforms[key], snowMaps[key])
  assert.ok(snow.fragmentShader.includes(snowSurface.sparkle))
  const glass = shaderFor(materials.get('Glass'))
  assert.equal(glass.uniforms.hutSky.value, shaderFor(materials.get('metal')).uniforms.hutSky.value)
  assert.equal(new Set([...materials.values()].map((m) => m.customProgramCacheKey())).size, 6)
})
test('every mapped window samples the horizon of its building', () => {
  const region = regionFor(sud)
  const tour = { ...sud, panorama: region }
  const { width, height, data } = hutHorizons(tour).image
  assert.equal(height, sud.resort.buildings.length)
  const row = width * 4
  assert.notDeepEqual(data.slice(0, row), data.slice(row, 2 * row))
  let panes = 0
  buildResort(sud).traverse((mesh) => {
    if (mesh.material?.name !== 'Glass') return
    const site = mesh.geometry.attributes.site
    for (let i = 0; i < mesh.count; i++) {
      const index = Math.floor(site.getW(i) * height)
      const [x, z, w, d] = sud.resort.buildings[index]
      const matrix = mesh.instanceMatrix.array
      assert.ok(
        Math.hypot(matrix[16 * i + 12] - x, matrix[16 * i + 14] - z) < Math.hypot(w, d) * 0.5 + 1,
      )
      panes++
    }
  })
  assert.ok(panes > height)
})
test('lake previews sample distinct mapped shorelines using the game surface texture', () => {
  const sky = lakeHorizons(sud, regionFor(sud))
  assert.equal(sky.image.height, sud.resort.lakes.length)
  assert.ok(sky.image.data.some((v) => v > 20))
  const grain = new Texture(),
    models = lakeModels({ ...sud, lakeSky: sky }, grain)
  assert.equal(models.length, 2)
  assert.ok(models[0].userData.frame.width > models[1].userData.frame.width)
  for (const model of models) {
    const s = { uniforms: {}, vertexShader: '', fragmentShader: '' }
    model.material.onBeforeCompile(s)
    const { x, y: z } = s.uniforms.origin.value
    const index = Math.floor((x + sud.ox) / 4) + 1000 * Math.floor((z + sud.oz) / 4)
    assert.equal(s.uniforms.resortMap.value, sud.surfaceMap)
    assert.equal(s.uniforms.rockMap.value, grain)
    assert.equal(s.uniforms.lakeSky.value, sky)
    assert.ok(model.geometry.attributes.position.array.every(Number.isFinite))
    assert.ok(sud.surfaceMap.image.data[index * 4 + 1] > 128)
  }
})

const summits = JSON.parse(readFileSync('assets/summits.json'))
function regionFor(tour) {
  const bytes = readFileSync('assets/' + tour.id + '/horizon.bin')
  const peaks = tour.localSummits
    ? JSON.parse(readFileSync('assets/' + tour.id + '/summits.json'))
    : summits
  return panorama(tour, new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.length / 2), peaks)
}
test('Brendlkar labels use Tyrolean and neighbouring Alpine summit coordinates', () => {
  const region = regionFor(brendl)
  const zug = region.peaks.find((p) => p.name === 'Zugspitze')
  assert.equal(zug.alt, 2962)
  assert.ok(zug.x > 1200 && zug.z < -4000 && zug.y > 2850)
  assert.ok(region.peaks.every((p) => p.y > 200 && Number.isFinite(p.y)))
  const eye = { x: brendl.peak, z: brendl.endZ, y: brendl.summit + 2 }
  const peak = region.peaks.find((p) => p.name === 'Westliche Plattspitze')
  assert.ok(region.visible(eye, peak))
})
test('Vincent labels place the Monte Rosa summits and see the neighbouring ridges', () => {
  const region = regionFor(vincent)
  const dufour = region.peaks.find((p) => p.name === 'Dufourspitze')
  assert.equal(dufour.alt, 4634)
  assert.ok(dufour.x > 0 && dufour.z < 0)
  assert.ok(region.peaks.every((p) => Number.isFinite(p.y) && p.y > 0))
  // The summit ridge blocks the high peaks from the station forecourt...
  assert.equal(region.visible({ x: 0, z: 0, y: vincent.sample(0, 0) + 2 }, dufour), false)
  // ...but the summit itself sees the neighbouring Monte Rosa ridges.
  const eye = { x: vincent.peak, z: vincent.endZ, y: vincent.summit + 2 }
  for (const name of ['Balmenhorn', 'Liskamm Ostgipfel', 'Castor'])
    assert.ok(
      region.visible(
        eye,
        region.peaks.find((p) => p.name === name),
      ),
      name,
    )
})
test('both Bavarian maps place named Alpine summits at the same UTM coordinates', () => {
  const a = regionFor(t),
    b = regionFor(sud)
  const w = a.peaks.find((p) => p.name === 'Wendelstein')
  const v = b.peaks.find((p) => p.name === w.name)
  assert.equal(w.alt, 1838)
  assert.ok(Math.abs(w.x + t.east + t.ox - v.x - sud.east - sud.ox) < 0.001)
  assert.ok(Math.abs(t.north - t.oz - w.z - sud.north + sud.oz + v.z) < 0.001)
  assert.ok(w.y > 1700 && v.y > 1700)
  assert.ok(a.peaks.every((p) => Number.isFinite(p.y) && p.y > 200))
  assert.equal(b.visible({ x: 0, z: 0, y: sud.sample(0, 0) + 2 }, v), false)
  // Select the last clear viewpoint instead of requiring the exact finish to be one.
  const visiblePoint = [...sud.route]
    .reverse()
    .find(([x, z]) => b.visible({ x, z, y: sud.sample(x, z) + 2 }, v))
  assert.ok(visiblePoint, 'Wendelstein should be visible from at least one route fix')
})
for (const tour of [sud, brendl, vincent])
  test(
    tour.short + ' panorama rings stitch to every 5 m map edge vertex and each finer ring',
    () => {
      const region = regionFor(tour)
      for (let l = 0; l < 5; l++) {
        const g = ridgeGeometry(region, l),
          p = g.attributes.position
        const radius = l ? 3750 << (l - 1) : tour.size / 2
        const edge = new Set()
        for (let i = 0; i < p.count; i++) {
          const x = p.getX(i),
            z = p.getZ(i)
          const r = Math.max(Math.abs(x - region.cx), Math.abs(z - region.cz))
          assert.ok(r >= radius - 0.001)
          if (Math.abs(r - radius) < 0.001) {
            assert.ok(Math.abs(p.getY(i) - region.elevation(x, z)) < 0.01)
            edge.add(x + ',' + z)
          }
        }
        assert.equal(edge.size, l ? 1200 : (4 * tour.size) / tour.spacing)
        assert.ok(g.attributes.normal.array.every(Number.isFinite))
      }
    },
  )

test('lake distance increases toward deeper ice without erasing pistes', () => {
  const data = new Uint8Array(1000 * 1000 * 4)
  data.fill(255, 0, 1)
  lakeMap(
    data,
    [
      {
        path: [
          [8, 8],
          [80, 8],
          [80, 80],
          [8, 80],
          [8, 8],
        ],
      },
    ],
    0,
    0,
  )
  const at = (x) => data[(x + 10000) * 4 + 1]
  assert.ok(at(0) < at(1) && at(1) < at(2) && at(2) < at(3))
  assert.ok(at(1) < 64 && at(2) > 64)
  assert.equal(at(10), 255)
  assert.equal(data[0], 255)
})

test('Sudelfeld risk map lowers slab probability in dense forest and on groomed pistes', () => {
  const riskMap = buildRiskMap(sud, windDirections.NW)
  let denseSpot = null,
    openSpot = null,
    pisteSpot = null
  for (let z = -1500; z <= 1500; z += 40)
    for (let x = -1500; x <= 1500; x += 40) {
      const m = riskMap.sample(x, z)
      if (!m.inside) continue
      if (!pisteSpot && sud.piste(x, z) > 0 && m.anchor > 0.8) pisteSpot = [x, z]
      else if (!denseSpot && !sud.piste(x, z) && m.anchor > 0.65) denseSpot = [x, z]
      else if (!openSpot && !sud.piste(x, z) && m.anchor < 0.05) openSpot = [x, z]
    }
  assert.ok(denseSpot && openSpot && pisteSpot)
  const evalAt = (pt, scenario = 'storm') => {
    const [x, z] = pt
    return evaluateLikelihood(38, 0, 1, x, z, scenario, {
      wind: windDirections.NW,
      riskMap,
      elevation: sud.sample(x, z),
    })
  }
  const open = evalAt(openSpot),
    dense = evalAt(denseSpot),
    piste = evalAt(pisteSpot)
  assert.ok(dense.deltas.forest < -0.05)
  assert.ok(piste.deltas.forest < -0.05)
  assert.ok(Math.abs(open.deltas.forest) < 0.01)
  assert.ok(dense.probability < open.probability && piste.probability < open.probability)
})

test('horizon sectors preserve exact stitching and normals while culling rings behind the camera', () => {
  const region = regionFor(sud)
  for (let l = 0; l < 5; l++) {
    const full = ridgeGeometry(region, l)
    const sectors = ridgeSectors(region, l)
    assert.equal(sectors.length, 12)
    const radius = l ? 3750 << (l - 1) : sud.size / 2
    const edge = new Set(),
      seamNormals = new Map()
    let triSum = 0
    for (const g of sectors) {
      triSum += g.index.count / 3
      const p = g.attributes.position,
        n = g.attributes.normal
      assert.ok(n.array.every(Number.isFinite))
      assert.ok(g.boundingBox && g.boundingSphere && g.boundingSphere.radius > 0)
      let rawMinY = Infinity
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i),
          y = p.getY(i),
          z = p.getZ(i)
        if (y < rawMinY) rawMinY = y
        const r = Math.max(Math.abs(x - region.cx), Math.abs(z - region.cz))
        if (Math.abs(r - radius) < 0.001) {
          assert.ok(Math.abs(y - region.elevation(x, z)) < 0.01)
          edge.add(x + ',' + z)
        }
        const key = x + ',' + z
        const prev = seamNormals.get(key)
        if (prev) {
          assert.ok(Math.abs(prev[0] - n.getX(i)) < 1e-6)
          assert.ok(Math.abs(prev[1] - n.getY(i)) < 1e-6)
          assert.ok(Math.abs(prev[2] - n.getZ(i)) < 1e-6)
        } else seamNormals.set(key, [n.getX(i), n.getY(i), n.getZ(i)])
      }
      assert.ok(g.boundingBox.min.y < rawMinY - 1)
      g.dispose()
    }
    assert.equal(triSum, full.index.count / 3)
    assert.equal(edge.size, l ? 1200 : (4 * sud.size) / sud.spacing)
    full.dispose()
  }
  const horizon = buildHorizon(region, new Vector3(0.5, 0.7, 0.5).normalize(), new Texture())
  horizon.updateMatrixWorld(true)
  const totalTris = horizon.children.reduce((s, m) => s + m.geometry.index.count / 3, 0)
  const cam = new PerspectiveCamera(49, 16 / 9, 0.12, 95000),
    y0 = sud.sample(0, 0)
  for (let deg = 0; deg < 360; deg += 45) {
    const rad = (deg * Math.PI) / 180
    cam.position.set(0, y0 + 2, 0)
    cam.lookAt(Math.sin(rad) * 1000, y0 + 2, -Math.cos(rad) * 1000)
    cam.updateMatrixWorld()
    const frustum = new Frustum().setFromProjectionMatrix(
      new Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse),
    )
    let visTris = 0
    for (const m of horizon.children)
      if (frustum.intersectsObject(m)) visTris += m.geometry.index.count / 3
    assert.ok(visTris < totalTris * 0.5, 'expected >50% horizon culling at heading ' + deg)
  }
})

test('real terrain LOD tiles preserve map bounds, skirts, normals and shadow-free distant levels', () => {
  const mat = new MeshStandardMaterial()
  const tiles = buildTerrainTiles(sud, mat)
  assert.equal(tiles.children.length, 400)
  tiles.updateMatrixWorld(true)
  let minX = Infinity,
    maxX = -Infinity,
    minZ = Infinity,
    maxZ = -Infinity
  for (const lod of tiles.children) {
    assert.ok(lod.isLOD)
    assert.equal(lod.levels.length, 3)
    assert.deepEqual(
      lod.levels.map((l) => l.distance),
      [0, 420, 1100],
    )
    const [m0, m1, m2] = lod.levels.map((l) => l.object)
    assert.equal(m0.receiveShadow, true)
    assert.equal(m1.receiveShadow, false)
    assert.equal(m2.receiveShadow, false)
    assert.equal(m0.geometry.index.count / 3, 3200)
    assert.equal(m1.geometry.index.count / 3, 960)
    assert.equal(m2.geometry.index.count / 3, 192)
    for (const m of [m0, m1, m2]) {
      assert.ok(m.geometry.attributes.position.array.every(Number.isFinite))
      assert.ok(m.geometry.attributes.normal.array.every(Number.isFinite))
      assert.ok(m.geometry.boundingSphere && m.geometry.boundingSphere.radius > 0)
    }
    const p0 = m0.geometry.attributes.position
    for (let k = 0; k < p0.count; k++) {
      const wx = lod.position.x + p0.getX(k),
        wy = lod.position.y + p0.getY(k),
        wz = lod.position.z + p0.getZ(k)
      if (wx < minX) minX = wx
      if (wx > maxX) maxX = wx
      if (wz < minZ) minZ = wz
      if (wz > maxZ) maxZ = wz
      assert.ok(Math.abs(wy - sud.sample(wx, wz)) < 1e-3)
    }
    // Skirt bottom vertices stay below top vertices and preserve top normals.
    const p1 = m1.geometry.attributes.position,
      n1 = m1.geometry.attributes.normal
    for (let k = 441; k < p1.count; k++) {
      const wx = lod.position.x + p1.getX(k),
        wy = lod.position.y + p1.getY(k),
        wz = lod.position.z + p1.getZ(k)
      assert.ok(Math.abs(wy - (sud.sample(wx, wz) - 2.5)) < 1e-3)
      assert.ok(n1.getY(k) > 0.1)
    }
  }
  assert.ok(Math.abs(minX + sud.ox) < 1e-4 && Math.abs(maxX - (sud.size - sud.ox)) < 1e-4)
  assert.ok(Math.abs(minZ + sud.oz) < 1e-4 && Math.abs(maxZ - (sud.size - sud.oz)) < 1e-4)
  const cam = new PerspectiveCamera(49, 16 / 9, 0.12, 95000),
    y0 = sud.sample(0, 0)
  cam.position.set(0, y0 + 2, 0)
  cam.lookAt(-1000, y0 + 2, 1000)
  cam.updateMatrixWorld()
  const frustum = new Frustum().setFromProjectionMatrix(
    new Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse),
  )
  let lodTris = 0,
    fullTris = 0,
    shadowTiles = 0
  for (const lod of tiles.children) {
    lod.update(cam)
    const active = lod.levels[lod.getCurrentLevel()].object
    if (!frustum.intersectsObject(active)) continue
    lodTris += active.geometry.index.count / 3
    fullTris += lod.levels[0].object.geometry.index.count / 3
    if (active.receiveShadow) shadowTiles++
  }
  assert.ok(lodTris < fullTris * 0.3)
  assert.ok(shadowTiles > 0 && shadowTiles <= 16)
})
