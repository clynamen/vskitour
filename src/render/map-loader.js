// @ts-check
import * as T from 'three'
import { panorama } from './horizon.js'
import { lakeHorizons } from './resort.js'
import { loadHutModels } from './hut-model.js'
import { realTerrain } from './real-terrain.js'

const { clamp } = T.MathUtils

// Both the game and the inspection scenes may request the same map.
/** @type {Map<string, ReturnType<typeof readMap>>} */
const loadedMaps = new Map()
export function loadMap(map, onProgress) {
  if (!loadedMaps.has(map.id))
    loadedMaps.set(
      map.id,
      readMap(map, onProgress).catch((error) => {
        loadedMaps.delete(map.id)
        throw error
      }),
    )
  else if (onProgress)
    loadedMaps.get(map.id).then(
      () => onProgress({ fraction: 1, stage: 'done' }),
      (error) => {
        // Warn-and-fallback: the shared load failed, so this progress callback
        // never fires. The awaiting caller still receives the rejection
        // through the returned promise (world-selection shows the
        // map-unavailable status) — only diagnosability was missing here.
        console.warn('map_load_failed', map.id, error)
      },
    )
  return loadedMaps.get(map.id)
}
const yieldFrame = () =>
  new Promise((resolve) => {
    let done = false
    const finish = () => {
      if (!done) {
        done = true
        resolve(undefined)
      }
    }
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(finish)
    setTimeout(finish, 60)
  })
async function readBuffer(res, estimatedBytes, onFrac) {
  if (!onFrac || !res.body?.getReader) {
    const buf = await res.arrayBuffer()
    onFrac?.(1)
    return buf
  }
  const total = Number(res.headers.get('content-length')) || estimatedBytes || 0
  const reader = res.body.getReader()
  const chunks = []
  let received = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    received += value.byteLength
    if (total > 0) onFrac(Math.min(0.98, received / total))
  }
  const out = new Uint8Array(received)
  let offset = 0
  for (const c of chunks) {
    out.set(c, offset)
    offset += c.byteLength
  }
  onFrac(1)
  return out.buffer
}
async function readMap(map, onProgress) {
  const cells = map.size / 4
  const weights = {
    track: 30,
    height: (2 * (map.size / map.spacing + 1) ** 2) / 1024,
    forest: (cells * cells) / 1024,
    cover: (cells * cells * 1.6) / 1024,
    resort: map.hasResort ? 40 : 0,
    zones: map.hasResort ? (cells * cells) / 1024 : 0,
    horizon: 900,
    summits: 15,
    models: 30,
  }
  const totalWeight = Object.values(weights).reduce((a, b) => a + b, 0)
  const doneWeight = Object.fromEntries(Object.keys(weights).map((k) => [k, 0]))
  const reportDownload = () => {
    if (!onProgress) return
    const sum = Object.values(doneWeight).reduce((a, b) => a + b, 0)
    onProgress({ fraction: (sum / totalWeight) * 0.84, stage: 'download' })
  }
  const trackItem = (key, frac) => {
    doneWeight[key] = weights[key] * clamp(frac, 0, 1)
    reportDownload()
  }
  async function get(name) {
    const res = await fetch('assets/' + map.id + '/' + name)
    // Name the map in the error so the upstack log says which asset failed.
    if (!res.ok) throw Error('Missing ' + map.id + '/' + name)
    return res
  }
  const resortPromise = map.hasResort
    ? get('resort.json')
        .then((r) => r.json())
        .then((d) => {
          trackItem('resort', 1)
          return d
        })
    : Promise.resolve(null)
  const [track, dem, mask, cover, resort, zones, heights, summits, hutModels] = await Promise.all([
    get('route.json')
      .then((r) => r.json())
      .then((d) => {
        trackItem('track', 1)
        return d
      }),
    get('height.bin').then((r) =>
      readBuffer(r, weights.height * 1024, (f) => trackItem('height', f)),
    ),
    get('forest.bin').then((r) =>
      readBuffer(r, weights.forest * 1024, (f) => trackItem('forest', f)),
    ),
    new T.TextureLoader()
      .loadAsync('assets/' + map.id + '/cover.png', (ev) => {
        if (ev?.lengthComputable && ev.total > 0) trackItem('cover', ev.loaded / ev.total)
      })
      .then((tex) => {
        trackItem('cover', 1)
        return tex
      }),
    resortPromise,
    map.hasResort
      ? get('zones.bin')
          .then((r) => readBuffer(r, weights.zones * 1024, (f) => trackItem('zones', f)))
          .then((b) => new Uint8Array(b))
      : null,
    get('horizon.bin').then((r) =>
      readBuffer(r, weights.horizon * 1024, (f) => trackItem('horizon', f)),
    ),
    (map.localSummits ? get('summits.json') : fetch('assets/summits.json'))
      .then((r) => r.json())
      .then((d) => {
        trackItem('summits', 1)
        return d
      }),
    resortPromise.then((r) =>
      loadHutModels(r?.models, (fraction) => trackItem('models', fraction)),
    ),
  ])
  if (onProgress) {
    onProgress({ fraction: 0.88, stage: 'terrain' })
    await yieldFrame()
  }
  const tour = realTerrain(map, track, new Uint16Array(dem), new Uint8Array(mask), resort, zones)
  if (onProgress) {
    onProgress({ fraction: 0.94, stage: 'horizon' })
    await yieldFrame()
  }
  const region = panorama(tour, new Uint16Array(heights), summits)
  const lakeSky = resort ? lakeHorizons(tour, region) : null
  onProgress?.({ fraction: 1, stage: 'done' })
  return { ...tour, cover, panorama: region, lakeSky, hutModels }
}
