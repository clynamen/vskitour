// @ts-check
// 45° top-down map snapshot generator for the Start Tour map picker.
// Renders each map's elevation data through a dedicated offscreen Three.js
// renderer and caches the resulting data URLs in localStorage so each
// snapshot is only generated once across sessions.
import * as T from 'three'
import { maps } from '../render/real.js'
import { mountainTour, mapLength, halfWidth } from '../sim/mountain.js'

const SNAPSHOT_SIZE = 256
const CACHE_KEY = 'vskitour.mapSnapshots.v1'
// Fixed seed so the random-terrain icon is stable across sessions.
const RANDOM_SEED = 4242

const cache = new Map()

// The stored cache is read lazily on first use (loadCache below) so importing
// this module is side-effect-free: no localStorage read happens at import
// time.
let cacheLoaded = false

function loadCache() {
  if (cacheLoaded) return
  cacheLoaded = true
  // The snapshot cache is optional. Storage unavailability and a corrupt entry
  // are handled separately so each gets the right diagnosis (see below).
  let storedSnapshots = null
  try {
    storedSnapshots = localStorage.getItem(CACHE_KEY)
  } catch {
    // Storage may be unavailable (private browsing); the in-memory Map above
    // still prevents regenerating within this session.
  }
  if (storedSnapshots) {
    try {
      for (const [key, url] of Object.entries(JSON.parse(storedSnapshots))) cache.set(key, url)
    } catch (error) {
      // Stored state that fails to parse means a corrupt or stale cache entry
      // (e.g. a truncated write) — log it; the cache simply starts empty.
      console.warn('bad_stored_state', CACHE_KEY, error)
    }
  }
}

function persistCache() {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(Object.fromEntries(cache)))
  } catch {
    // Storage full or unavailable — in-memory cache still prevents regenerating
    // within this session.
  }
}

// --- Shared offscreen stage (created lazily on first snapshot) ---
// Renderer, scene and camera are all created on first use so importing this
// module allocates no Three.js objects and touches no globals.

let renderer = null
let scene = null
let camera = null

function getStage() {
  if (!renderer) {
    renderer = new T.WebGLRenderer({ antialias: true, alpha: true })
    renderer.setSize(SNAPSHOT_SIZE, SNAPSHOT_SIZE)
    renderer.setClearColor(0x000000, 0)
    scene = new T.Scene()
    camera = new T.PerspectiveCamera(38, 1, 0.5, 200000)
    scene.add(new T.HemisphereLight(0xddeeff, 0x8899aa, 1.6))
    const sun = new T.DirectionalLight(0xfff4e6, 2.2)
    sun.position.set(-0.6, 1.2, 0.4)
    scene.add(sun)
  }
  return { renderer, scene, camera }
}

// Position the camera at a 45° elevation angle looking at the terrain centre.
// `half` is the terrain square's half-extent; `centerY` its mid elevation.
// The distance is derived from the vertical FOV so the full tile fits the
// frame with margin for elevation relief, viewed corner-on at 45°.
function frameCamera(half, centerY) {
  const { camera } = getStage()
  const fov = (camera.fov * Math.PI) / 180
  // Half-diagonal of the tile plus ~35% margin for relief and perspective.
  const fitRadius = half * Math.SQRT2 * 1.35
  const dist = fitRadius / Math.tan(fov / 2)
  const elev = Math.PI / 4 // 45° above the horizon
  const horizontal = dist * Math.cos(elev)
  camera.position.set(horizontal * 0.55, centerY + dist * Math.sin(elev), horizontal * 0.83)
  camera.lookAt(0, centerY, 0)
  camera.updateProjectionMatrix()
}

// Build a displaced plane mesh from a height sampler over a square extent.
function buildTerrainMesh(sample, half, segments, minY, maxY) {
  const geo = new T.PlaneGeometry(half * 2, half * 2, segments, segments)
  geo.rotateX(-Math.PI / 2)
  const pos = geo.attributes.position
  const span = Math.max(1, maxY - minY)
  const colors = new Float32Array(pos.count * 3)
  const rock = new T.Color(0x6b7a8d)
  const snow = new T.Color(0xf4f8fc)
  const c = new T.Color()
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i)
    const z = pos.getZ(i)
    const y = sample(x, z)
    pos.setY(i, y)
    // Tint by relative elevation: valleys blue-grey, peaks bright snow.
    c.copy(rock).lerp(snow, Math.min(1, Math.max(0, (y - minY) / span)))
    colors[i * 3] = c.r
    colors[i * 3 + 1] = c.g
    colors[i * 3 + 2] = c.b
  }
  geo.setAttribute('color', new T.BufferAttribute(colors, 3))
  geo.computeVertexNormals()
  const mat = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 })
  return new T.Mesh(geo, mat)
}

function renderToDataURL() {
  const { renderer, scene, camera } = getStage()
  renderer.render(scene, camera)
  return renderer.domElement.toDataURL('image/png')
}

function clearScene() {
  const { scene } = getStage()
  for (let i = scene.children.length - 1; i >= 0; i--) {
    const child = scene.children[i]
    if (child.isLight) continue
    scene.remove(child)
    child.geometry?.dispose()
    child.material?.dispose()
  }
}

// --- Snapshot generators ---

async function generateRealSnapshot(map) {
  const res = await fetch(`assets/${map.id}/height.bin`)
  if (!res.ok) throw new Error(`Missing height data for ${map.id}`)
  const dem = new Uint16Array(await res.arrayBuffer())
  const N = map.size / map.spacing
  if (dem.length !== (N + 1) ** 2) throw new Error(`Incomplete DEM for ${map.id}`)

  let low = Infinity
  let high = -Infinity
  for (let i = 0; i < dem.length; i++) {
    if (dem[i] < low) low = dem[i]
    if (dem[i] > high) high = dem[i]
  }
  const minY = low * 0.1
  const maxY = high * 0.1

  // Bilinear sample matching the game's own DEM interpolation.
  const sample = (x, z) => {
    const u = Math.min(Math.max((x + map.size / 2) / map.spacing, 0), N - 1e-8)
    const v = Math.min(Math.max((z + map.size / 2) / map.spacing, 0), N - 1e-8)
    const i = Math.floor(u)
    const j = Math.floor(v)
    const a = u - i
    const b = v - j
    const k = i + j * (N + 1)
    const h =
      a + b <= 1
        ? dem[k] * (1 - a - b) + dem[k + 1] * a + dem[k + N + 1] * b
        : dem[k + N + 2] * (a + b - 1) + dem[k + 1] * (1 - b) + dem[k + N + 1] * (1 - a)
    return h * 0.1
  }

  const segments = 128
  const mesh = buildTerrainMesh(sample, map.size / 2, segments, minY, maxY)
  getStage().scene.add(mesh)
  frameCamera(map.size / 2, (minY + maxY) / 2)
  const url = renderToDataURL()
  clearScene()
  return url
}

function generateRandomSnapshot() {
  const tour = mountainTour(RANDOM_SEED)
  // The generated map window spans x in [-halfWidth-8, halfWidth+8] and
  // z in [-mapLength-8, 8]; sample over that extent centred on the origin.
  const halfX = halfWidth + 8
  const halfZ = mapLength + 8
  const half = Math.max(halfX, halfZ)
  let minY = Infinity
  let maxY = -Infinity
  const probe = 32
  for (let i = 0; i <= probe; i++)
    for (let j = 0; j <= probe; j++) {
      const y = tour.sample(
        (i / probe - 0.5) * 2 * halfX,
        (j / probe - 0.5) * 2 * halfZ - mapLength / 2,
      )
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
  const sample = (x, z) => tour.sample(x, z - mapLength / 2)
  const mesh = buildTerrainMesh(sample, half, 128, minY, maxY)
  getStage().scene.add(mesh)
  frameCamera(half, (minY + maxY) / 2)
  const url = renderToDataURL()
  clearScene()
  return url
}

// Returns a cached data URL for the given map id ('random' or a real map id),
// generating and persisting it on first request.
async function getMapSnapshot(id) {
  loadCache()
  if (cache.has(id)) return cache.get(id)
  let url
  if (id === 'random') {
    url = generateRandomSnapshot()
  } else {
    const map = maps.find((m) => m.id === id)
    if (!map) throw new Error(`Unknown map: ${id}`)
    url = await generateRealSnapshot(map)
  }
  cache.set(id, url)
  persistCache()
  return url
}

// Pre-generate all snapshots. Returns a promise resolving when every icon is
// ready; individual failures resolve to null so one bad map cannot block the
// picker.
export async function pregenerateSnapshots(onEach) {
  const ids = ['random', ...maps.map((m) => m.id)]
  await Promise.all(
    ids.map(async (id) => {
      try {
        const url = await getMapSnapshot(id)
        onEach?.(id, url)
      } catch (error) {
        // Warn-and-fallback: the picker shows its plain gradient tile for this
        // map instead of blocking on the failed snapshot.
        console.warn('map_snapshot_failed', id, error)
        onEach?.(id, null)
      }
    }),
  )
}
