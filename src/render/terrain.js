// @ts-check
import { daylight } from './daylight.js'
import { presets } from '../sim/graphics.js'
import { rockField, rockMaterial } from './rocks.js'
import { snowLedger } from '../sim/snow-ledger.js'
import { clearGround, snowPatch } from './snow-patch.js'
import { windCrust, rockGrain, snowSurface } from './snow-surface.js'
import { practiceDepth } from '../sim/snowpack.js'
import { skiTracks } from './tracks.js'
import { buildReal } from './real.js'
import { terrainMaterial } from './terrain/material.js'
import { createOverlays } from './terrain/overlays.js'
import { backdropHeight, meshHeight } from './terrain/sampling.js'
import { createDepth } from './terrain/depth.js'
import { hutTexture, tex } from './terrain/textures.js'
import * as T from 'three'
import { addSky, addBackdrop, deform, mountain } from './terrain/backdrop.js'
export { clearGround, snowPatch, snowSurface }
const sun = new T.Vector3(-0.88, 0.48, 0.12).normalize()

export function landscape(scene, { surfaceNormal = null, lodQuality = undefined } = {}) {
  const sky = addSky(scene, sun)
  const lights = daylight(scene, sun)
  lights.setup(presets.high)
  const textureLoads = []
  const rock = tex('rock', textureLoads),
    snow = tex('snow', textureLoads),
    crust = windCrust(),
    grainMap = rockGrain()
  const snowLevel = { value: 2 },
    snowHDR = { value: false }
  const snowMaps = {
    snow: { value: snow },
    crust: { value: crust },
    grainMap: { value: grainMap },
    snowLevel,
    snowHDR,
  }
  const hutMaps = { snowMaps, snowSurface }
  // The game and replay world can coexist. Only the snow uniforms vary.
  for (const name of ['pine', 'granite', 'lime', 'metal']) {
    hutMaps[name] = hutTexture(name, textureLoads)
  }
  const stone = rockMaterial(rock, snowMaps, snowSurface)
  const rocks = rockField(scene, stone, sun)
  const progress = { value: new T.Vector2() }
  const overlays = createOverlays()
  const ledger = snowLedger((x, z) => tour?.snowDepth?.(x, z) ?? practiceDepth)
  const patchRadius = { value: 0 },
    patchCenter = { value: new T.Vector2() }
  const practice = { value: true }
  const mapUniforms = {
    ...overlays.uniforms,
    travel: progress,
    patchRadius,
    patchCenter,
    practice,
  }
  const { geo, backdrop, pts, N, R } = addBackdrop(scene, rock, sun, mapUniforms)
  const scar = { value: new T.Vector4(0, 0, 0, 0) },
    front = { value: 0 }
  const tracks = skiTracks()
  const trackUniforms = {
    prints: { value: tracks.texture },
    printOrigin: { value: tracks.origin },
    printSpan: { value: tracks.span },
  }
  const mapAltitude = { value: 0 }
  const realMap = { value: false },
    cover = { value: snow },
    bounds = { value: new T.Vector3() }
  const flowPath = { value: new Float32Array(82) },
    fracture = { value: new T.Vector4() }
  const flowAxis = { value: new T.Vector2(0, 1) }
  const contact = [new T.Vector4(), new T.Vector4()]
  const lakeSky = { value: null },
    resortMap = { value: null },
    hasResort = { value: false }
  const forestShade = { value: null },
    forestOrigin = { value: new T.Vector2() }
  const { surface, patchMaterial } = terrainMaterial({
    snowMaps,
    rocks,
    rock,
    sun,
    contact,
    mapUniforms,
    trackUniforms,
    forest: { forestShade, forestOrigin },
    world: { mapAltitude, realMap, hasResort, lakeSky, resortMap, cover, bounds },
    avalanche: { flowAxis, flowPath, fracture, scar, front },
  })
  const ground = new T.PlaneGeometry(46, 66, 156, 176)
  ground.rotateX(-Math.PI / 2)
  const arr = ground.attributes.position
  for (let i = 0; i < arr.count; i++) {
    const x = arr.getX(i),
      z = arr.getZ(i)
    arr.setY(
      i,
      mountain(x, z, Math.hypot(x, z)) - T.MathUtils.smoothstep(Math.hypot(x, z), 13, 22) * 0.16,
    )
  }
  ground.computeVertexNormals()
  const floor = new T.Mesh(ground, surface)
  floor.receiveShadow = true
  scene.add(floor)
  const near = deform(ground),
    far = deform(geo)
  const field = new T.PlaneGeometry(360, 360, 360, 360)
  field.rotateX(-Math.PI / 2)
  field.translate(0, 0, -64)
  const mountainMesh = new T.Mesh(field, surface)
  mountainMesh.receiveShadow = true
  mountainMesh.visible = false
  scene.add(mountainMesh)
  const realScenes = new Map()
  let tour = null,
    realScene = null
  function generate(next) {
    tour = next
    overlays.syncRiskMap(tour)
    if (!tour) mapAltitude.value = 0
    rocks.group.visible = !tour?.tutorial
    if (tour?.tutorial) rocks.clear()
    else if (tour) rocks.update(tour, 0, 0, tour.sample, true)
    practice.value = !tour
    progress.value.set(0, 0)
    // A new world can render without a skier, including the practice-slope demos.
    for (const ski of contact) ski.set(0, 0, 0, 0)
    tracks.reset()
    resetDepth()
    backdrop.position.set(0, 0, 0)
    floor.visible = !tour
    realMap.value = !!tour?.real
    backdrop.visible = !realMap.value
    mountainMesh.visible = !!tour && !tour.real
    if (realScene) realScene.group.visible = false
    if (tour?.real) {
      realScene = realScenes.get(tour)
      if (!realScene) {
        realScene = buildReal(tour, surface, sun, new T.Vector2(), rock, hutMaps, lodQuality)
        realScenes.set(tour, realScene)
        scene.add(realScene.group)
      }
      forestOrigin.value = realScene.origin
      forestShade.value = realScene.shadows
      hasResort.value = !!tour.resort
      resortMap.value = tour.surfaceMap
      lakeSky.value = tour.lakeSky
      realScene.group.visible = true
      realScene.line.visible = false
      cover.value = tour.cover
      bounds.value.set(tour.ox, tour.oz, tour.size)
      follow()
      return
    }
    if (!tour) return
    shapeCourse(tour, field, geo, pts)
    follow()
  }
  function follow() {
    if (!tour) return
    const { x, y: z } = progress.value
    mountainMesh.position.set(x, -tour.sample(-x, -z), z)
    backdrop.position.copy(mountainMesh.position)
    mapAltitude.value = -mountainMesh.position.y
    if (tour.real) {
      realScene.group.position.copy(mountainMesh.position)
    }
  }
  // Sample the same height field used by the mesh, including slope edits.
  function baseHeight(x, z) {
    if (tour)
      return tour.sample(x - progress.value.x, z - progress.value.y) + mountainMesh.position.y
    const u = T.MathUtils.clamp((x / 46 + 0.5) * 156, 0, 155.999)
    const v = T.MathUtils.clamp((z / 66 + 0.5) * 176, 0, 175.999)
    const i = Math.floor(u),
      j = Math.floor(v),
      p = j * 157 + i
    const a = T.MathUtils.lerp(arr.getY(p), arr.getY(p + 1), u - i)
    const b = T.MathUtils.lerp(arr.getY(p + 157), arr.getY(p + 158), u - i)
    return T.MathUtils.lerp(a, b, v - j)
  }
  const { patch, resetDepth, refreshDepth } = createDepth({
    scene,
    patchMaterial,
    ledger,
    surfaceNormal,
    patchRadius,
    patchCenter,
    progress,
    mountainMesh,
    scar,
    fracture,
    baseHeight,
    getTour: () => tour,
  })
  function change(x, z) {
    return ledger.depth(x - progress.value.x, z - progress.value.y)
  }
  function snowCover(x, z) {
    return ledger.cover(x - progress.value.x, z - progress.value.y)
  }
  function height(x, z) {
    return baseHeight(x, z) + change(x, z)
  }
  // The actual patch includes edge fading and may sit above or below the
  // original bed. Outside it the orbit can also reach the distant mountain.
  function cameraGround(x, z) {
    if (
      patch.visible &&
      Math.max(Math.abs(x - patchCenter.value.x), Math.abs(z - patchCenter.value.y)) <
        patchRadius.value
    )
      return meshHeight(patch, x - patchCenter.value.x, z - patchCenter.value.y)
    if (tour?.real)
      return tour.panorama.elevation(x - progress.value.x, z - progress.value.y) - mapAltitude.value
    const nearY = tour ? meshHeight(mountainMesh, x, z + 64) : meshHeight(floor, x, z)
    return Math.max(nearY, backdropHeight(backdrop, x, z, N, R))
  }
  return {
    ready: Promise.all(textureLoads),
    lights,
    skyUniforms: sky.material.uniforms,
    get overlayActive() {
      return overlays.uniforms.overlay.value !== 0
    },
    get hasForest() {
      return realMap.value
    },
    get nearbyFirs() {
      return tour?.real ? realScene.nearbyFirs : null
    },
    // Settings → Graphics LOD sliders: force detail reassignment on the
    // active real scene, or regenerate distant crowns in every cached scene.
    invalidateTrees() {
      if (tour?.real && realScene) realScene.trees.invalidate()
    },
    refreshTreeGeometry() {
      for (const scene of realScenes.values()) scene.trees.refreshGeometry()
    },
    get altitude() {
      return mapAltitude.value
    },
    quality(profile, hdr) {
      snowLevel.value = profile.level
      snowHDR.value = hdr
      lights.setup(profile)
      lights.align(progress.value, mapAltitude.value)
    },
    rockMaterial: stone,
    rockTexture: rock,
    snowMaps,
    hutMaps,
    mountainMesh,
    rockHit: rocks.hit,
    cameraGround,
    contact,
    ledger,
    refreshDepth,
    change,
    cover: snowCover,
    baseHeight,
    grain: snow,
    tracks,
    height,
    generate,
    // Draw Path has a fixed world origin and owns the maps for both winds.
    pathSurface(next, geometry) {
      tour = next
      practice.value = false
      floor.visible = backdrop.visible = rocks.group.visible = false
      mountainMesh.geometry = geometry
      mountainMesh.visible = true
      resetDepth()
    },
    pathForecast: overlays.pathForecast,
    resetDepth,
    follow,
    scar,
    front,
    offset: progress.value,
    flowAxis: flowAxis.value,
    flowPath: flowPath.value,
    fracture: fracture.value,
    route(show) {
      if (realScene) realScene.line.visible = show
    },
    rewind() {
      resetDepth()
      tracks.reset()
      if (tour) rocks.update(tour, -progress.value.x, -progress.value.y, tour.sample, true)
      else rocks.update(null, 0, 0, baseHeight, true)
    },
    moveRocks(dt, flow) {
      if (tour) rocks.advance(dt, flow, tour.sample, ledger.depth, tour.real ? tour.hit : null)
      else {
        const { x, y: z } = progress.value
        rocks.advance(dt, flow && ((a, b) => flow(a - x, b - z)), baseHeight, change)
      }
    },
    cull() {
      lights.align(progress.value, mapAltitude.value)
      if (tour?.tutorial) return
      if (tour) rocks.update(tour, -progress.value.x, -progress.value.y, tour.sample)
      else rocks.update(null, 0, 0, baseHeight)
      if (tour?.real) realScene.update(progress.value.x, progress.value.y)
    },
    pitch(grade) {
      resetDepth()
      near(grade)
      far(grade)
      rocks.update(null, 0, 0, baseHeight, true)
    },
    show: overlays.show,
    conditions: overlays.conditions,
    setWind: overlays.setWind,
    setRiskLayer: overlays.setRiskLayer,
    setRiskFactors: overlays.setRiskFactors,
    get riskMap() {
      return overlays.riskMap
    },
    glide(dx, dz) {
      progress.value.x -= dx
      progress.value.y -= dz
    },
    /**
     * Slide the progress point `distance` metres along `headingQuarterTurns`.
     * The heading unit is quarter turns (1 = 90°), so the trig below converts
     * to radians; callers pass sim headings in the same quarter-turn unit.
     */
    move(distance, headingQuarterTurns) {
      progress.value.x -= Math.sin((headingQuarterTurns * Math.PI) / 2) * distance
      progress.value.y += Math.cos((headingQuarterTurns * Math.PI) / 2) * distance
    },
  }
}

// Rebuild the course only when switching to a generated tour.
function shapeCourse(tour, field, geo, pts) {
  const a = field.attributes.position
  for (let i = 0; i < a.count; i++) {
    const x = a.getX(i),
      z = a.getZ(i)
    const edge = Math.max(Math.abs(x), Math.abs(z + 64))
    a.setY(i, tour.height(x, z) - 100 * T.MathUtils.smoothstep(edge, 145, 180))
  }
  a.needsUpdate = true
  field.computeVertexNormals()
  field.computeBoundingSphere()
  // Sink the old preview under the course, meeting it beyond the playable area.
  const b = geo.attributes.position
  for (let i = 0; i < b.count; i++) {
    const x = b.getX(i),
      z = b.getZ(i)
    const blend = T.MathUtils.smoothstep(Math.max(Math.abs(x), Math.abs(z + 64)), 135, 205)
    b.setY(i, T.MathUtils.lerp(-36, pts[3 * i + 1], blend))
  }
  b.needsUpdate = true
  geo.computeVertexNormals()
  geo.computeBoundingSphere()
}
