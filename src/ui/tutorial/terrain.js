// @ts-check
// Deterministic miniature alpine amphitheater used across Learning Chapters 2–5.
import { MathUtils } from 'three'
import { makeRandom } from '../../sim/random.js'

const { clamp, smoothstep } = MathUtils

// Centered at (0, -64) inside mountainMesh's 360x360 m mesh. Sculpted to
// showcase every avalanche factor cleanly: central ridge, east lee bowl, west
// convex rollover, symmetric N/S steep faces, dense conifer stand, groomed
// piste, and a flat runout bench.
export function tutorialTerrain() {
  const centerZ = -64,
    baseElev = 0,
    elevOffset = 1160
  function height(x, z) {
    const u = x,
      v = z - centerZ
    const dv = Math.max(0, Math.abs(v) - 20)
    const r = Math.hypot(u, dv)
    const core = 52 * Math.exp(-Math.pow(r / 56, 1.9))
    // Concave lee bowl carved into the east flank.
    const bowl = -10 * Math.exp(-((u - 38) ** 2 / 340 + (v + 4) ** 2 / 360))
    // Broad west shelf that rolls sharply over into a steep face around u = -32.
    const shelf =
      8 * smoothstep(-u, 4, 26) * (1 - smoothstep(-u, 28, 50)) * Math.exp(-((v + 4) ** 2) / 900)
    // Subtle natural undulation so flat areas still feel organic.
    const ripple = 0.35 * Math.sin(u * 0.075 + v * 0.055) + 0.28 * Math.cos(v * 0.085 - u * 0.04)
    return baseElev + core + bowl + shelf + ripple
  }
  function sample(x, z) {
    const i = Math.floor(x),
      j = Math.floor(z),
      a = x - i,
      b = z - j
    if (a + b <= 1) return height(i, j) * (1 - a - b) + height(i + 1, j) * a + height(i, j + 1) * b
    return (
      height(i + 1, j + 1) * (a + b - 1) + height(i + 1, j) * (1 - b) + height(i, j + 1) * (1 - a)
    )
  }
  function slope(x, z) {
    const dx = (sample(x + 1, z) - sample(x - 1, z)) * 0.5
    const dz = (sample(x, z + 1) - sample(x, z - 1)) * 0.5
    return { dx, dz, angle: (Math.atan(Math.hypot(dx, dz)) * 180) / Math.PI }
  }
  // Groomed piste corridor descending the SSW flank right beside the open snow.
  const pisteStart = [-10, centerZ + 32],
    pisteEnd = [-20, centerZ + 72]
  function pisteDist(x, z) {
    const dx = pisteEnd[0] - pisteStart[0],
      dz = pisteEnd[1] - pisteStart[1]
    const t = clamp(
      ((x - pisteStart[0]) * dx + (z - pisteStart[1]) * dz) / (dx * dx + dz * dz),
      0,
      1,
    )
    return Math.hypot(x - (pisteStart[0] + t * dx), z - (pisteStart[1] + t * dz))
  }
  function piste(x, z) {
    return pisteDist(x, z) <= 9.5 ? 1 : 0
  }
  // Dense conifer stand on the steep SE flank with sparse feathered edges.
  function forest(x, z) {
    if (piste(x, z) > 0) return 0
    const u = x,
      v = z - centerZ
    const d = Math.hypot((u - 38) / 24, (v - 40) / 22)
    return smoothstep(1 - d, 0.08, 0.7)
  }
  // Deterministic tree placements inside the dense stand.
  const trees = []
  const rand = makeRandom(9143)
  for (let gz = centerZ + 16; gz <= centerZ + 64; gz += 5.5)
    for (let gx = 12; gx <= 64; gx += 5.5) {
      const x = gx + (rand() - 0.5) * 3.4,
        z = gz + (rand() - 0.5) * 3.4
      const f = forest(x, z)
      if (f < 0.34 || rand() > f + 0.2) continue
      trees.push({
        x,
        z,
        h: 6.5 + rand() * 5.5,
        r: 0.45,
        rotation: rand() * Math.PI * 2,
        variant: trees.length % 3,
      })
    }
  const landmarks = {
    ridge: { x: -4, z: centerZ - 16 },
    leeBowl: { x: 38, z: centerZ - 4 },
    rollover: { x: -32, z: centerZ - 4 },
    rolloverLip: { x: -29, z: centerZ - 4 },
    northFace: { x: 0, z: centerZ - 52 },
    southFace: { x: 0, z: centerZ + 52 },
    forestSlope: { x: 38, z: centerZ + 40 },
    openNeighbour: { x: 14, z: centerZ + 44 },
    pisteSlope: { x: -15, z: centerZ + 50 },
    highFlank: { x: 20, z: centerZ - 8 },
    runoutBench: { x: 82, z: centerZ - 4 },
  }
  const summit = sample(0, centerZ)
  return {
    tutorial: true,
    seed: 0,
    peak: 0,
    endZ: centerZ,
    summit,
    baseElev,
    elevOffset,
    ridge: () => 0,
    guide: () => 0,
    height,
    sample,
    slope,
    forest,
    piste,
    trees,
    landmarks,
    pisteLine: [pisteStart, pisteEnd],
    riskExtent: {
      ox: 110,
      oz: 174,
      spanX: 220,
      spanZ: 220,
      width: 110,
      height: 110,
      curvDist: 10,
      traceStep: 4,
      forestStep: 4,
      windRadii: [8, 16, 28, 44],
    },
  }
}
