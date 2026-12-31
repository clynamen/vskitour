// @ts-check
import { MathUtils } from 'three'
import { ImprovedNoise } from 'three/addons/math/ImprovedNoise.js'
import { makeRandom } from './random.js'

export const mapLength = 128,
  halfWidth = 72
const noise = new ImprovedNoise()
const { smoothstep, clamp } = MathUtils
// The climb runs from the start (n=0) to the summit at n=summitN. The map
// window spans z in [-mapLength-8, 8], so the summit at z=-mapLength/2 lands at
// the centre of the map, with the back side visible north of it.
const summitN = mapLength / 2
export function mountainTour(seed) {
  const random = makeRandom(seed)
  const peak = Math.round(random() * 12) - 6
  const bend = (random() < 0.5 ? -1 : 1) * (3.5 + random() * 1.5)
  const wave = random() * 2 * Math.PI
  const frequency = 0.042 + random() * 0.013
  const phase = random() * 200
  // A gently winding spine connects both endpoints. Its lateral rate is
  // bounded by 6/64 + 5*2*pi/64 < 0.59 m per metre north.
  function ridge(n) {
    const t = clamp(n / summitN, 0, 1)
    if (t === 1) return peak
    return peak * t + bend * Math.sin(2 * Math.PI * t)
  }
  function spine(n) {
    return 0.35 * n + (0.075 / frequency) * (Math.sin(frequency * n + wave) - Math.sin(wave))
  }
  const top = spine(summitN)
  function terrain(x, z) {
    const n = -z,
      d = Math.abs(x - ridge(n))
    const y = n <= summitN ? spine(n) : top - (n - summitN) * 0.63
    const outer = smoothstep(d, 5, 26)
    const cap = smoothstep(n, summitN - 12, summitN)
    const rib = noise.noise(x * 0.046, z * 0.038, phase)
    const detail = noise.noise(x * 0.125, z * 0.113, phase + 8)
    const floor = -12 + rib * 4 + detail
    // Keep a broad climbable crest, then break its flanks into ribs and bowls.
    // The crest shares the flanks' floor: without it the back-side descent
    // drops below the surrounding plain and cuts a straight slot canyon
    // along the ridge.
    if (d <= 5 && n >= -4) return Math.max(floor, y - (0.006 * d * d) / (1 + d) - cap * 0.065 * d)
    const flank = Math.max(0, d - 5) * (0.47 + 0.24 * rib) + outer * (7 * rib + 1.6 * detail)
    const drop = Math.max((0.006 * d * d) / (1 + d), flank) + cap * 0.065 * d
    return Math.max(floor, y - drop)
  }
  // Keep the starting snow surface at zero in the generated world's local
  // coordinates. Snow builds with elevation and drifts across the flanks.
  const baseDepth = 1
  function groundVertex(x, z) {
    return terrain(x, z) - baseDepth
  }
  function packVertex(x, z) {
    const offset = x - ridge(-z)
    return (
      baseDepth +
      0.42 * clamp(-z / summitN, 0, 1) +
      0.27 * smoothstep(Math.abs(offset), 5, 30) * Math.sin(phase + x * 0.06 - z * 0.04)
    )
  }
  function height(x, z) {
    return groundVertex(x, z) + packVertex(x, z)
  }
  const summit = height(peak, -summitN)
  // Match PlaneGeometry's two triangles in every one-metre cell.
  function interpolate(vertex, x, z) {
    const i = Math.floor(x),
      j = Math.floor(z),
      u = x - i,
      v = z - j
    if (!u && !v) return vertex(i, j)
    const b = vertex(i + 1, j),
      c = vertex(i, j + 1)
    if (u + v <= 1) return vertex(i, j) * (1 - u - v) + b * u + c * v
    return vertex(i + 1, j + 1) * (u + v - 1) + b * (1 - v) + c * (1 - u)
  }
  const sample = (x, z) => interpolate(height, x, z)
  const ground = (x, z) => interpolate(groundVertex, x, z)
  const snowDepth = (x, z) => interpolate(packVertex, x, z)
  function slope(x, z) {
    const dx = (sample(x + 1, z) - sample(x - 1, z)) * 0.5
    const dz = (sample(x, z + 1) - sample(x, z - 1)) * 0.5
    return { dx, dz, angle: (Math.atan(Math.hypot(dx, dz)) * 180) / Math.PI }
  }
  function guide(x, z) {
    const delta = ridge(-z + 2) - x
    return z <= -summitN ? Math.sign(delta) : (2 * Math.atan2(delta, 2)) / Math.PI
  }
  return {
    seed,
    peak,
    summit,
    endZ: -summitN,
    ridge,
    height,
    ground,
    snowDepth,
    sample,
    slope,
    guide,
  }
}
