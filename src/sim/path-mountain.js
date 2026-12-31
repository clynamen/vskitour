// @ts-check
import { ImprovedNoise } from 'three/addons/math/ImprovedNoise.js'

/** @typedef {import('./session.js').TerrainSlope} TerrainSlope */
/** @typedef {import('./path-score.js').PathPoint} PathPoint */
/** @typedef {import('./path-score.js').PathTerrain} PathTerrain */

/**
 * Members pathMountain returns beyond the shared PathTerrain scoring
 * contract.
 * @typedef {object} PathMountainExtra
 * @property {number} spacing mesh cell size (m)
 * @property {(x: number, z: number) => TerrainSlope} slope surface gradient
 * @property {PathPoint} base approach point (on the 25 m reference lattice)
 * @property {PathPoint} summit crest point (on the 25 m reference lattice)
 * @property {number} seed generation seed
 * @property {(x: number, z: number) => number} height raw height field (m)
 * @property {{ox: number, oz: number, spanX: number, spanZ: number, width: number, height: number}} riskExtent risk-map grid extent (m and cells)
 * @property {(x: number, z: number) => number} forest forest cover sample (1 | 0)
 * @property {(x: number, z: number) => number} piste groomed-corridor sample (1 | 0)
 */

/**
 * Generated Draw Path terrain: a seeded 1 km square with surface sampling,
 * slope gradients, forest/piste classification and route endpoints. The
 * intersection with PathTerrain keeps the scoring contract checked here.
 * @typedef {PathTerrain & PathMountainExtra} PathMountain
 */

// A north-facing map view with a south approach. PlaneGeometry uses the
// same anti-diagonal as sample(). Keep a margin for upslope traces.
/**
 * @param {number} seed generation seed
 * @returns {PathMountain}
 */
export function pathMountain(seed) {
  const spacing = 4,
    size = 301
  const data = new Float32Array(size * size)
  const noise = new ImprovedNoise()
  const phase = seed === 1 ? 13.71 : seed * 0.61803398875
  /** @type {(x: number, z: number, r: number) => number} */
  const n = (x, z, r) => noise.noise(x / r, z / r, phase)
  const mirror = seed % 2 === 0 ? -1 : 1
  const shift = seed <= 2 ? 0 : Math.round(3 * Math.sin(phase)) * 25
  const summit = { x: mirror * (125 + shift), z: -225 }
  const variation = seed <= 2 ? 0 : Math.sin(phase * 3)
  const westPeak = -321 + variation * 65
  const eastPeak = 374 - variation * 60
  const base = { x: mirror * (-125 + shift), z: 300 }
  /**
   * @param {number} x
   * @param {number} z
   * @returns {number}
   */
  function height(x, z) {
    x = x * mirror - shift
    // Calm warp and micro-roughness near base and summit so endpoints sit on
    // natural approach/crest snow rather than a warped cliff edge.
    const ds = Math.hypot(x - 125, z + 225)
    const db = Math.hypot(x + 125, z - 300)
    const calm = (1 - Math.exp(-((ds / 65) ** 2))) * (1 - Math.exp(-((db / 60) ** 2)))
    const u = x + 0.5 * calm * (21 * n(x, z, 85) + 9 * n(x, z, 33)),
      v = z + 0.5 * calm * (16 * n(x, z, 72))
    /**
     * @param {number} cx
     * @param {number} cz
     * @param {number} w
     * @param {number} d
     * @param {number} h
     * @param {number} [tilt]
     * @returns {number}
     */
    function peak(cx, cz, w, d, h, tilt = 0) {
      return h * Math.exp(-Math.pow(Math.hypot((u - cx + (v - cz) * tilt) / w, (v - cz) / d), 1.65))
    }
    /**
     * @param {number} cx
     * @param {number} cz
     * @param {number} w
     * @param {number} d
     * @param {number} h
     * @param {number} tilt
     * @returns {number}
     */
    function spine(cx, cz, w, d, h, tilt) {
      const q = (u - cx + (v - cz) * tilt) / w
      return h * Math.exp(-Math.hypot(q, 0.45) + 0.45 - ((v - cz) / d) ** 2)
    }
    const hills =
      peak(westPeak, -170 + variation * 80, 165, 205, 128 + 20 * Math.cos(phase), -0.32) +
      peak(125, -225, 175, 190, 146, 0.35) +
      peak(eastPeak, -75 - variation * 65, 110, 165, 116 + variation * 24, -0.26) +
      peak(-85, 12 + variation * 85, 115, 165, 66 + variation * 20, -0.38)
    const ribs =
      spine(-201, 50, 65, 225, 46, -0.48 + variation * 0.35) +
      spine(75, -16, 90, 255, 56, 0.25) +
      spine(277, 71, 65, 175, 68, 0.37)
    const valley = -peak(-28, 128, 72, 200, 35, 0.24) - peak(173, 96, 68, 138, 38, 0.36)
    const rough =
      (0.3 + 0.7 * calm) *
      (13 * n(x, z, 115) + 4.8 * n(x, z, 52) + 1.6 * n(x, z, 22) + 0.35 * n(x, z, 9))
    return 70 - 0.18 * z + hills + ribs + valley + rough
  }
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) data[j * size + i] = height(i * spacing - 600, j * spacing - 600)
  /**
   * @param {number} x
   * @param {number} z
   * @returns {number}
   */
  function sample(x, z) {
    const u = Math.max(0, Math.min(size - 1.001, (x + 600) / spacing)),
      v = Math.max(0, Math.min(size - 1.001, (z + 600) / spacing))
    const i = Math.floor(u),
      j = Math.floor(v),
      a = u - i,
      b = v - j,
      k = j * size + i
    return a + b <= 1
      ? data[k] * (1 - a - b) + data[k + 1] * a + data[k + size] * b
      : data[k + size + 1] * (a + b - 1) + data[k + 1] * (1 - b) + data[k + size] * (1 - a)
  }
  /**
   * @param {number} x
   * @param {number} z
   * @returns {TerrainSlope}
   */
  function slope(x, z) {
    const dx = (sample(x + 1, z) - sample(x - 1, z)) / 2,
      dz = (sample(x, z + 1) - sample(x, z - 1)) / 2
    return { dx, dz, angle: (Math.atan(Math.hypot(dx, dz)) * 180) / Math.PI }
  }
  /**
   * @param {number} x
   * @param {number} z
   * @returns {number}
   */
  function piste(x, z) {
    return z > 25 && Math.abs(x * mirror - 210 - 55 * Math.sin(z / 65)) < 16 ? 1 : 0
  }
  return {
    spacing,
    sample,
    slope,
    base,
    summit,
    seed,
    height,
    riskExtent: { ox: 500, oz: 500, spanX: 1000, spanZ: 1000, width: 500, height: 500 },
    /**
     * @param {number} x
     * @param {number} z
     * @returns {number}
     */
    forest(x, z) {
      const limit = seed === 2 ? 128 : 92
      return sample(x, z) < limit + 45 * n(x, z, 142) &&
        n(x + 323, z, 82) > 0.08 &&
        Math.abs(x - base.x + 45 * Math.cos(z / 53)) > 44 &&
        !piste(x, z)
        ? 1
        : 0
    },
    piste,
  }
}
