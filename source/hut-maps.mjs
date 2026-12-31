// Bake seamless, linear PBR data, in metres. Only needed to regenerate the
// bundled maps. Run with Node and FFmpeg from the root of the checkout.
import { spawnSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { makeRandom } from '../src/sim/random.js'

mkdirSync('assets/huts', { recursive: true })
const random = makeRandom(61329)
const fade = (t) => t * t * (3 - 2 * t)
const lerp = (a, b, t) => a + (b - a) * t
const clamp = (x) => Math.min(1, Math.max(0, x))

// All octave grids wrap, including the coordinates used to warp the grain.
function field(w, h = w) {
  const grid = Float32Array.from({ length: w * h }, () => random() * 2 - 1)
  return (u, v) => {
    const x = (u - Math.floor(u)) * w,
      y = (v - Math.floor(v)) * h
    const a = Math.floor(x),
      b = (a + 1) % w,
      i = Math.floor(y) * w,
      j = (i + w) % grid.length
    const t = fade(x - a)
    return lerp(
      lerp(grid[i + a], grid[i + b], t),
      lerp(grid[j + a], grid[j + b], t),
      fade(y - Math.floor(y)),
    )
  }
}
function bake(name, width, height, metersX, metersY, material) {
  const size = width * height,
    relief = new Float32Array(size),
    pixels = Buffer.alloc(size * 3)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const [h, r] = material(x / width, y / height)
      const k = x + width * y
      relief[k] = h
      pixels[k * 3 + 1] = Math.round(255 * clamp(r))
    }
  // X and Y slopes in R and B, roughness in Three's usual green channel.
  // Limit extreme microfacets and let texture mipmaps average the slopes.
  const encode = (s) => Math.round(255 * clamp(0.5 + s))
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const k = x + width * y
      pixels[3 * k] = encode(
        ((relief[k + (x ? -1 : width - 1)] - relief[k + (x === width - 1 ? 1 - width : 1)]) *
          width) /
          (2 * metersX),
      )
      pixels[3 * k + 2] = encode(
        ((relief[(k + size - width) % size] - relief[(k + width) % size]) * height) / (2 * metersY),
      )
    }
  // RGB components are independent. Retain all three at full resolution.
  const result = spawnSync(
    'ffmpeg',
    [
      '-v',
      'error',
      '-y',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      '-s',
      width + 'x' + height,
      '-i',
      'pipe:0',
      '-vf',
      'vflip',
      '-frames:v',
      '1',
      '-pix_fmt',
      'yuvj444p',
      '-q:v',
      '2',
      'assets/huts/' + name + '.jpg',
    ],
    { input: pixels },
  )
  if (result.status !== 0) throw result.error ?? Error(result.stderr.toString())
}
const sweep = field(4, 5),
  warp = field(12, 21),
  knots = field(23, 13)
const grain = field(31, 295),
  fibers = field(86, 677),
  checks = field(12, 384)
bake('pine', 2048, 1024, 3.8, 1.1, (u, v) => {
  const knot = Math.max(0, knots(u, v) - 0.47) * 1.9
  const t = v + 0.038 * sweep(u, v) + 0.007 * warp(u, v) + 0.025 * knot * knot
  const g = grain(u, t),
    f = fibers(u, t)
  const rings = Math.pow(
    0.5 + 0.5 * Math.sin(2 * Math.PI * (t * 95 + 1.6 * warp(u, t) + g * 0.19)),
    5,
  )
  const split = Math.max(0, checks(u, t) - 0.68) * 3.1
  const ridge = 0.55 * g + 0.23 * f - 0.7 * rings - 0.9 * knot
  return [0.00062 * ridge - 0.0018 * split, 0.65 - 0.19 * ridge + 0.23 * split + 0.055 * f]
})
const grainA = field(9),
  grainB = field(29),
  grainC = field(68),
  grainD = field(172),
  grainE = field(410),
  grainF = field(878)
bake('granite', 1024, 1024, 1.25, 1.25, (u, v) => {
  const a = grainA(u, v),
    b = grainB(u, v),
    c = grainC(u, v),
    d = grainD(u, v),
    e = grainE(u, v),
    f = grainF(u, v)
  const chip = Math.abs(b + 0.51 * c + 0.19 * d)
  const pit = Math.max(0, e + f * 0.42 - 0.59)
  return [
    0.006 * a + 0.003 * chip + 0.0017 * c + 0.00078 * d + 0.00036 * e + 0.00018 * f - 0.00077 * pit,
    0.8 - 0.076 * a + 0.11 * chip - 0.085 * d - 0.095 * f + 0.12 * pit,
  ]
})
bake('lime', 1024, 1024, 0.74, 0.74, (u, v) => {
  const a = grainB(u, v),
    b = grainD(u, v),
    c = grainE(u, v),
    d = grainF(u, v)
  const pits = Math.max(0, b * 0.43 + c + 0.38 * d - 0.67)
  return [
    0.0009 * a + 0.00028 * b + 0.00016 * c + 0.00011 * d - 0.00062 * pits,
    0.86 + 0.05 * a + 0.06 * b - 0.08 * d + 0.18 * pits,
  ]
})
const scratches = field(24, 780)
bake('metal', 1024, 1024, 0.52, 0.52, (u, v) => {
  const patina = 0.4 * grainB(u, v) + 0.31 * grainC(u, v) + 0.29 * grainD(u, v)
  const scuff = Math.max(0, scratches(u, v) - 0.56)
  return [
    0.000085 * patina + 0.000018 * grainF(u, v) - 0.000075 * scuff,
    0.46 + 0.32 * patina + 0.36 * scuff + 0.04 * grainE(u, v),
  ]
})
