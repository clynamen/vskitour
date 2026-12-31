// @ts-check
// Texture loading and seeded noise for terrain landscapes. The hut texture
// cache (module-private, resettable via clearHutTextures for tests) and the
// cloud noise singleton are shared module-level so coexisting game and
// replay worlds reuse them; each landscape tracks only its own startup
// promises.
import * as T from 'three'
import { lcgStep } from '../../sim/random.js'

/**
 * @callback TextureLoad
 * @param {string} url
 * @param {() => void} onLoad
 * @param {() => void} onError
 * @returns {InstanceType<typeof T.Texture>}
 */

/** @type {TextureLoad} */
function defaultLoad(url, onLoad, onError) {
  return new T.TextureLoader().load(url, onLoad, undefined, onError)
}

/**
 * Load a tileable texture, tracking its settlement in `loads` when given.
 * The guard keeps startup from waiting on a stalled download, and a failed
 * load still settles so the map remains playable.
 * @param {string} file
 * @param {Promise<void>[]} [loads]
 * @param {{ load?: TextureLoad, guard?: number }} [options]
 */
export function tex(file, loads, { load = defaultLoad, guard = 10000 } = {}) {
  let done
  if (loads)
    loads.push(
      new Promise((resolve) => {
        let settled = false
        done = () => {
          if (!settled) {
            settled = true
            resolve(undefined)
          }
        }
        setTimeout(done, guard)
      }),
    )
  const t = load(
    'assets/' + file + '.jpg',
    () => done?.(),
    () => done?.(),
  )
  t.wrapS = t.wrapT = T.RepeatWrapping
  t.anisotropy = 4
  return t
}

// Hut textures are shared across coexisting game and replay worlds. Only
// the first landscape to request a name tracks its load; later landscapes
// reuse the cached texture without adding to their own startup promises.
// The cache is module-private (no exported mutable object); tests and
// teardown code reset it through clearHutTextures() below.
const hutTextures = {}

/**
 * Clear the shared hut-texture cache. Test/teardown hook only — runtime code
 * never clears it, since cached textures are reused for the whole session.
 */
export function clearHutTextures() {
  for (const key of Object.keys(hutTextures)) delete hutTextures[key]
}

/**
 * @param {string} name
 * @param {Promise<void>[]} [loads]
 * @param {{ load?: TextureLoad, guard?: number }} [options]
 */
export function hutTexture(name, loads, options) {
  return (hutTextures[name] ??= tex('huts/' + name, loads, options))
}

// Shared, tileable value noise. Hardware trilinear filtering keeps sun
// probes and extra depth samples affordable without per-frame uploads.
let cloudNoise

export function cloudNoiseTexture() {
  if (cloudNoise) return cloudNoise
  const size = 64
  const data = new Uint8Array(size ** 3)
  let seed = 3571
  for (let i = 0; i < data.length; i++) {
    seed = lcgStep(seed)
    data[i] = seed >>> 24
  }
  cloudNoise = new T.Data3DTexture(data, size, size, size)
  cloudNoise.format = T.RedFormat
  cloudNoise.wrapS = cloudNoise.wrapT = cloudNoise.wrapR = T.RepeatWrapping
  cloudNoise.minFilter = cloudNoise.magFilter = T.LinearFilter
  cloudNoise.needsUpdate = true
  return cloudNoise
}
