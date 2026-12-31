// Procedural skier body-part and gear builders (head, hair, helmet, skis,
// boots, limbs, hands, and poles). The backpack lives in skier-pack.js.
import * as T from 'three'
import { buildBackpack } from './skier-pack.js'
import {
  add,
  box,
  group,
  line,
  oval,
  part,
  right,
  sharedGeometries,
  up,
  V,
} from './skier-primitives.js'
import { solidSpec, specs } from './skier-wardrobe.js'
import { halfStance } from '../sim/slope.js'

export { add, group, part, right, sharedGeometries, up, V }

const {
  dark,
  web,
  zipper,
  metal,
  ivory,
  gold,
  face,
  deck,
  skiTrim,
  helmet,
  hair,
  pants,
  rust,
  trim,
  canvas,
  shell,
  lens,
} = specs

function buildFaceGear(head) {
  // Fleece tube gathered under the chin, with a folded upper hem.
  const profile = [
    [0.083, -0.008],
    [0.088, 0.015],
    [0.079, 0.024],
    [0.085, 0.035],
    [0.079, 0.042],
    [0.081, 0.058],
    [0.077, 0.069],
    [0.08, 0.085],
    [0.077, 0.094],
    [0.069, 0.093],
  ]
  const collar = new T.LatheGeometry(
    profile.map((p) => new T.Vector2(...p)),
    40,
  )
  const p = collar.attributes.position
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      z = p.getZ(i),
      y = p.getY(i)
    p.setXYZ(
      i,
      x,
      y + 0.021 * Math.max(0, -z / 0.08) + 0.003 * Math.sin(91 * x + 120 * y),
      1.25 * z - 0.012,
    )
  }
  collar.computeVertexNormals()
  part(head, collar, canvas)
  // Curved polycarbonate shield with a notch over the nose.
  for (const frame of [true, false]) {
    const g = new T.PlaneGeometry(2, 2, 48, 16),
      p = g.attributes.position
    for (let i = 0; i < p.count; i++) {
      const u = p.getX(i),
        v = p.getY(i),
        a = u * (frame ? 1.38 : 1.31) * (1 - 0.055 * v ** 6)
      const nose = 0.017 * Math.exp(-26 * u * u) * (1 - v) * 0.5
      const half = (frame ? 0.045 : 0.039) * (1 - 0.15 * u * u - 0.16 * u ** 8)
      const r = frame ? 0.103 : 0.106
      p.setXYZ(
        i,
        -r * Math.sin(a),
        0.138 + v * half + nose + 0.004 * u * u,
        -0.034 - r * Math.cos(a) + 0.008 * v * v,
      )
    }
    g.computeVertexNormals()
    part(head, g, frame ? dark : lens)
  }
}

// The plait emerges from beneath the helmet, rests over the pack lid and
// follows the torso. Keep the hair at the nape attached to the turning head.
function buildBraid(body, head) {
  oval(head, hair, 0, 0.103, 0.071, 0.077, 0.066, 0.049)
  for (const s of [-1, 1]) {
    line(
      head,
      hair,
      0.012,
      [s * 0.072, 0.14, 0.063],
      [s * 0.077, 0.085, 0.043],
      [s * 0.058, 0.049, 0.067],
      [0.02, 0.04, 0.085],
    )
  }
  const spine = new T.CatmullRomCurve3([
    V(0.008, 0.634, 0.048),
    V(0.034, 0.618, 0.119),
    V(0.063, 0.574, 0.197),
    V(0.088, 0.552, 0.285),
    V(0.104, 0.526, 0.338),
    V(0.106, 0.469, 0.365),
    V(0.083, 0.403, 0.38),
    V(0.068, 0.339, 0.382),
  ])
  const steps = 112,
    frames = spine.computeFrenetFrames(steps, false)
  for (let strand = 0; strand < 3; strand++) {
    const points = []
    for (let i = 0; i <= steps; i++) {
      const t = i / steps,
        a = t * Math.PI * 11 + (strand * Math.PI * 2) / 3
      const r = 0.017 - 0.008 * t
      points.push(
        spine
          .getPointAt(t)
          .addScaledVector(frames.normals[i], Math.sin(a) * r)
          .addScaledVector(frames.binormals[i], Math.sin(2 * a) * r * 0.58),
      )
    }
    const curve = new T.CatmullRomCurve3(points)
    const g = new T.TubeGeometry(curve, steps, 0.014, 7, false),
      p = g.attributes.position
    for (let i = 0; i <= steps; i++) {
      const center = curve.getPointAt(i / steps)
      for (let j = 0; j <= 7; j++) {
        const k = i * 8 + j,
          v = V()
            .fromBufferAttribute(p, k)
            .lerp(center, (0.44 * i) / steps)
        p.setXYZ(k, v.x, v.y, v.z)
      }
    }
    part(body, g, solidSpec([0xffffff, 0xddd4ce, 0xbfb5ac][strand], 0, 0.56, 'hair'))
  }
  oval(body, gold, 0.068, 0.339, 0.382, 0.018, 0.009, 0.018)
  for (let i = -1; i <= 1; i++)
    line(
      body,
      hair,
      0.007,
      [0.068, 0.339, 0.382],
      [0.067 + i * 0.007, 0.314, 0.387],
      [0.069 + i * 0.009, 0.286 + 0.005 * i, 0.382],
    )
}

export function buildHeadAndHelmet(body, head, cloth, sex) {
  cloth(head, 'Face', face)
  cloth(head, 'Beanie', dark)
  oval(head, web, 0, 0.169, 0, 0.091, 0.029, 0.112)
  buildFaceGear(head)
  if (sex === 'female') buildBraid(body, head)
  else {
    oval(head, hair, 0, 0.127, 0.067, 0.079, 0.053, 0.045)
    for (let i = -5; i <= 5; i++) {
      const x = i * 0.012
      line(
        head,
        hair,
        0.007,
        [x, 0.14, 0.106 - x * x * 5],
        [x - 0.003, 0.103, 0.105 - x * x * 5],
        [x - 0.006, 0.077 + 0.006 * Math.cos(i * 2), 0.089 - x * x * 4],
      )
    }
  }

  const hat = group(head, 0, 0.188, 0)
  hat.rotation.x = -0.04
  hat.scale.setScalar(0.91)
  oval(hat, dark, 0, 0, 0, 0.125, 0.084, 0.151)
  oval(hat, helmet, 0, 0.022, 0, 0.128, 0.097, 0.154)

  // Fit the intake lips to the helmet ellipsoid, with dark recessed centres.
  for (const s of [-1, 1]) {
    for (const angle of [0.25, 0.67, 1.22]) {
      const vent = new T.LatheGeometry(
        [
          [0, 0.002],
          [0.24, 0.002],
          [0.48, 0.002],
          [0.72, 0.002],
          [0.84, 0.004],
          [1, 0.0015],
          [1.08, -0.001],
        ].map(([r, h]) => new T.Vector2(r, h)),
        32,
      )
      const p = vent.attributes.position
      for (let i = 0; i < p.count; i++) {
        const a = s * angle + p.getX(i) * 0.089,
          z = -p.getZ(i) * 0.36
        const r = Math.sqrt(1 - z * z) + p.getY(i) / 0.11
        p.setXYZ(i, 0.128 * r * Math.sin(a), 0.022 + 0.097 * r * Math.cos(a), 0.154 * z)
      }
      vent.computeVertexNormals()
      // Each lathe strip duplicates the pole, including an unused seam
      // vertex. Give all copies the same ellipsoid normal.
      const pole = V((s * Math.sin(angle)) / 0.128, Math.cos(angle) / 0.097, 0).normalize()
      for (let i = 0; i < p.count; i += vent.parameters.points.length)
        vent.attributes.normal.setXYZ(i, pole.x, pole.y, pole.z)
      part(hat, vent, zipper)
    }
  }
  // Flat elastic follows the sides and back of the helmet to the lens frame.
  const band = new T.PlaneGeometry(2, 2, 64, 6)
  const p = band.attributes.position
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i),
      v = p.getY(i),
      a = 2.13 * u
    const rise = T.MathUtils.smoothstep(Math.abs(u), 0.42, 1)
    const r = 1 - 0.075 * rise + 0.015 * (1 - v * v)
    p.setXYZ(i, 0.13 * r * Math.sin(a), 0.004 - 0.05 * rise + 0.021 * v, 0.156 * r * Math.cos(a))
  }
  band.computeVertexNormals()
  part(hat, band, web)
  box(hat, dark, 0, 0.005, 0.158, 0.044, 0.058, 0.012, 0.005)
  box(hat, gold, 0, 0.006, 0.165, 0.027, 0.005, 0.003)
  for (const s of [-1, 1]) {
    oval(head, dark, s * 0.085, 0.126, 0.005, 0.024, 0.052, 0.045)
    box(head, dark, s * 0.103, 0.145, -0.057, 0.011, 0.044, 0.026, 0.004).rotation.y = -s * 0.32
    box(head, gold, s * 0.109, 0.145, -0.056, 0.003, 0.026, 0.005).rotation.y = -s * 0.32
  }
}

export function buildTorsoAndPack(body, cloth) {
  cloth(body, 'Jacket', shell)
  cloth(body, 'Collar', rust, 0, 0, -0.019).scale.z = 1.17
  oval(body, pants, 0, -0.041, 0, 0.177, 0.125, 0.129)
  line(
    body,
    zipper,
    0.005,
    [0, -0.052, -0.132],
    [0, 0.012, -0.135],
    [0, 0.14, -0.121],
    [0, 0.35, -0.148],
    [0, 0.47, -0.144],
    [0, 0.51, -0.149],
    [0, 0.57, -0.148],
    [0, 0.62, -0.145],
  )
  box(body, zipper, 0, 0.477, -0.15, 0.014, 0.028, 0.012)
  line(
    body,
    dark,
    0.003,
    [0, 0.47, -0.157],
    [0.008, 0.431, -0.164],
    [0.014, 0.436, -0.164],
    [0.005, 0.47, -0.157],
  )
  line(body, rust, 0.003, [0.049, 0.309, -0.139], [0.055, 0.377, -0.141], [0.061, 0.446, -0.124])

  buildBackpack(body)
}

export function buildSkiAndBoot(base, s) {
  const ski = group(base, s * halfStance, 0, 0)
  // Continuous sidecut and bent tip with outward-facing winding and end caps.
  const points = [],
    indices = []
  for (let i = 0; i <= 60; i++) {
    const z = i * 0.03 - 0.98,
      y =
        0.012 +
        0.002 * Math.cos(10 * z) +
        0.115 * Math.max(0, (-z - 0.74) / 0.24) ** 2 +
        0.03 * Math.max(0, (z - 0.7) / 0.12) ** 2
    const w = (0.047 + 0.017 * z * z) * (i === 0 ? 0.48 : i === 1 ? 0.83 : 1)
    for (const x of [-w, w]) for (const h of [0, 0.017]) points.push(x, y + h, z)
    if (i)
      for (const [a, b] of [
        [0, 1],
        [1, 3],
        [3, 2],
        [2, 0],
      ]) {
        const k = i * 4
        indices.push(k + a - 4, k + a, k + b - 4, k + a, k + b, k + b - 4)
      }
  }
  const end = 60 * 4
  indices.push(0, 1, 2, 1, 3, 2, end, end + 2, end + 1, end + 1, end + 2, end + 3)
  const skiGeo = new T.BufferGeometry()
  skiGeo.setAttribute('position', new T.Float32BufferAttribute(points, 3))
  skiGeo.setIndex(indices)
  skiGeo.computeVertexNormals()
  part(ski, skiGeo, deck)
  box(ski, gold, 0, 0.03, 0.641, 0.106, 0.004, 0.079)
  box(ski, ivory, 0, 0.03, 0.53, 0.039, 0.004, 0.126)
  for (const z of [0.48, 0.52]) box(ski, skiTrim, 0, 0.03, z, 0.097, 0.004, 0.019, 0.001)
  box(ski, metal, 0, 0.023, 0.803, 0.095, 0.023, 0.024, 0.004)
  for (const z of [-0.155, 0.155]) {
    box(ski, dark, 0, 0.048, z, 0.084, 0.04, 0.088)
    box(ski, metal, 0, 0.077, z, 0.079, 0.041, 0.051)
  }

  const boot = group(ski, 0, 0.072, -0.144)
  box(boot, dark, 0, 0.007, 0.145, 0.116, 0.044, 0.315, 0.021)
  box(boot, ivory, 0, 0.061, 0.148, 0.113, 0.09, 0.289, 0.039)
  box(boot, trim, 0, 0.124, 0.213, 0.124, 0.209, 0.146, 0.039).rotation.x = -0.19
  // Walk-mode heel lever, rivets and a protective rubber rand.
  box(boot, dark, 0, 0.119, 0.29, 0.041, 0.134, 0.016, 0.006).rotation.x = -0.19
  box(boot, metal, 0, 0.118, 0.304, 0.022, 0.071, 0.011, 0.004).rotation.x = -0.19
  box(boot, gold, 0, 0.151, 0.3, 0.036, 0.012, 0.013, 0.002)
  oval(boot, metal, s * 0.063, 0.091, 0.213, 0.007, 0.017, 0.017)
  line(
    boot,
    web,
    0.006,
    [-0.052, 0.049, 0.223],
    [-0.045, 0.047, 0.287],
    [0, 0.045, 0.303],
    [0.045, 0.047, 0.287],
    [0.052, 0.049, 0.223],
  )
  for (const y of [0.078, 0.142, 0.197]) {
    box(boot, dark, 0, y, y < 0.1 ? 0.105 : 0.192, 0.128, 0.023, y < 0.1 ? 0.029 : 0.154)
    box(boot, gold, s * 0.064, y, 0.158, 0.018, 0.026, 0.067)
  }
  return { ski, boot }
}

export function buildLimbsAndPole(base, s, cloth) {
  const thigh = group(base),
    shin = group(base)
  cloth(thigh, 'Pants', pants)
  cloth(shin, 'Calf', pants)
  const kneecap = group(base)
  oval(kneecap, pants, 0, 0, 0, 0.068, 0.071, 0.074)
  box(shin, dark, 0, 0.068, 0, 0.129, 0.117, 0.137, 0.03)
  line(
    shin,
    web,
    0.006,
    [s * 0.049, 0.098, 0.035],
    [s * 0.052, 0.236, 0.033],
    [s * 0.049, 0.34, 0.029],
  )
  box(shin, trim, s * 0.032, 0.133, 0.067, 0.048, 0.019, 0.009, 0.003)
  line(
    thigh,
    web,
    0.005,
    [s * 0.071, 0.112, 0.033],
    [s * 0.085, 0.29, 0.036],
    [s * 0.089, 0.392, 0.025],
  )

  const arm = group(base),
    fore = group(base)
  cloth(arm, 'Sleeve', shell)
  cloth(fore, 'Cuff', shell)
  box(arm, rust, s * 0.061, 0.188, 0, 0.05, 0.14, 0.12, 0.021)
  line(
    arm,
    zipper,
    0.003,
    [s * 0.08, 0.137, -0.043],
    [s * 0.087, 0.195, -0.046],
    [s * 0.077, 0.25, -0.043],
  )
  line(
    fore,
    rust,
    0.003,
    [s * 0.048, 0.045, 0.02],
    [s * 0.061, 0.155, 0.035],
    [s * 0.055, 0.246, 0.041],
  )
  oval(fore, canvas, 0, 0.046, 0, 0.056, 0.031, 0.061)
  box(arm, ivory, s * 0.087, 0.192, -0.012, 0.003, 0.012, 0.054)
  oval(fore, dark, 0, 0.022, 0, 0.053, 0.032, 0.055)

  const hand = group(base)
  line(
    hand,
    web,
    0.006,
    [s * 0.024, 0.042, 0.037],
    [s * 0.041, 0.009, 0.021],
    [s * 0.037, -0.023, 0.025],
  )
  oval(hand, dark, 0, 0, 0, 0.045, 0.06, 0.053)
  for (let k = 0; k < 4; k++) {
    const finger = oval(
      hand,
      canvas,
      s * 0.008,
      0.032 - 0.019 * k,
      -0.039,
      0.038 - 0.002 * k,
      0.013,
      0.022,
    )
    finger.rotation.z = -s * 0.18
  }
  oval(hand, web, -s * 0.032, 0.018, -0.029, 0.025, 0.031, 0.042)
  line(
    hand,
    dark,
    0.005,
    [s * 0.007, 0.017, -0.036],
    [s * 0.054, -0.031, 0.02],
    [s * 0.042, 0.036, 0.038],
    [0, 0.052, 0.024],
  )

  const pole = group(base)
  part(pole, new T.CylinderGeometry(0.009, 0.005, 1.24, 10), dark, 0, 0.62, 0)
  part(pole, new T.CylinderGeometry(0.01, 0.009, 0.42, 10), gold, 0, 0.91, 0)
  part(pole, new T.CylinderGeometry(0.019, 0.017, 0.225, 12), zipper, 0, 1.199, 0)
  part(pole, new T.CylinderGeometry(0.054, 0.048, 0.009, 14), dark, 0, 0.061, 0)

  return { thigh, shin, kneecap, arm, fore, hand, pole }
}
