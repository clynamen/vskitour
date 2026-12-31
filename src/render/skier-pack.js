// @ts-check
// Procedural ski-touring backpack, padded harness, and equipment attachment points.
import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { box, group, line, oval, part, V } from './skier-primitives.js'
import { specs } from './skier-wardrobe.js'

const {
  dark,
  web,
  zipper,
  metal,
  ivory,
  gold,
  cord,
  rust,
  pack,
  packTrim,
  canvas,
  rubber,
  reflective,
} = specs

// Rounded, slightly tapered soft goods rather than a stack of rigid boxes.
function softBox(p, spec, x, y, z, w, h, d, r, shape) {
  const g = new RoundedBoxGeometry(w, h, d, 3, r)
  if (shape) {
    const positions = g.attributes.position,
      v = V()
    for (let i = 0; i < positions.count; i++) {
      v.fromBufferAttribute(positions, i)
      shape(v, v.x / (w * 0.5), v.y / (h * 0.5), v.z / (d * 0.5))
      positions.setXYZ(i, v.x, v.y, v.z)
    }
    g.computeVertexNormals()
  }
  return part(p, g, spec, x, y, z)
}

// Sweep flat woven webbing with a stable width axis. Unlike a round tube,
// this keeps compression straps and belt webbing broad and thin at close range.
function webbing(
  p,
  spec,
  points,
  width = 0.018,
  thickness = 0.0032,
  hint = [1, 0, 0],
  segments = 24,
) {
  const curve = new T.CatmullRomCurve3(points.map((point) => V(...point)))
  const positions = [],
    indices = [],
    ring = [
      [-1, -1],
      [0, -1],
      [1, -1],
      [1, 0],
      [1, 1],
      [0, 1],
      [-1, 1],
      [-1, 0],
    ],
    across = V(),
    normal = V(),
    tangent = V(),
    center = V(),
    vertex = V(),
    widthHint = V(...hint)
  for (let i = 0; i <= segments; i++) {
    const t = i / segments
    curve.getPointAt(t, center)
    curve.getTangentAt(t, tangent).normalize()
    across.copy(widthHint).addScaledVector(tangent, -widthHint.dot(tangent))
    if (across.lengthSq() < 1e-8) across.set(0, 1, 0).addScaledVector(tangent, -tangent.y)
    if (across.lengthSq() < 1e-8) across.set(1, 0, 0).addScaledVector(tangent, -tangent.x)
    across.normalize()
    normal.crossVectors(tangent, across).normalize()
    for (const [a, b] of ring) {
      vertex
        .copy(center)
        .addScaledVector(across, (a * width) / 2)
        .addScaledVector(normal, (b * thickness) / 2)
      positions.push(vertex.x, vertex.y, vertex.z)
    }
  }
  const stride = ring.length
  for (let i = 0; i < segments; i++)
    for (let j = 0; j < stride; j++) {
      const a = i * stride + j,
        b = i * stride + ((j + 1) % stride),
        c = (i + 1) * stride + j,
        d = (i + 1) * stride + ((j + 1) % stride)
      indices.push(a, b, c, b, d, c)
    }
  const start = curve.getPointAt(0),
    startCenter = positions.length / 3
  positions.push(start.x, start.y, start.z)
  for (let j = 0; j < stride; j++) indices.push(startCenter, (j + 1) % stride, j)
  const end = curve.getPointAt(1),
    endCenter = positions.length / 3,
    endRing = segments * stride
  positions.push(end.x, end.y, end.z)
  for (let j = 0; j < stride; j++)
    indices.push(endCenter, endRing + j, endRing + ((j + 1) % stride))
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  g.setIndex(indices)
  g.computeVertexNormals()
  return part(p, g, spec)
}

function zipperLine(p, points) {
  line(p, zipper, 0.0032, ...points)
  line(p, metal, 0.001, ...points.map(([x, y, z]) => [x, y + 0.001, z + 0.0018]))
}

// Two fabric tapes and individual metal teeth follow the zip from one side
// panel, over the crown, and down the other side without twisting at the bends.
function topZipper(p, points) {
  const curve = new T.CatmullRomCurve3(points.map((point) => V(...point)))
  for (const offset of [-0.0028, 0.0028])
    line(p, zipper, 0.0018, ...points.map(([x, y, z]) => [x, y, z + offset]))
  const teeth = 120
  for (let i = 0; i <= teeth; i++) {
    const t = i / teeth,
      center = curve.getPointAt(t),
      tangent = curve.getTangentAt(t).normalize(),
      normalHint = V(center.x * 5, (center.y - 0.272) * 2, center.z * 5).normalize(),
      across = V().crossVectors(tangent, normalHint).normalize(),
      normal = V().crossVectors(across, tangent).normalize(),
      position = center.clone().addScaledVector(normal, 0.001),
      tooth = box(p, metal, position.x, position.y, position.z, 0.0028, 0.0018, 0.0065, 0.0006)
    tooth.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(tangent, normal, across))
  }
}

function zipPull(p, x, y, z, angle = 0, yaw = 0) {
  const pull = group(p, x, y, z)
  pull.rotation.z = angle
  pull.rotation.y = yaw
  box(pull, metal, 0, 0, 0, 0.012, 0.015, 0.004, 0.002)
  box(pull, dark, 0, -0.013, 0.001, 0.007, 0.017, 0.003, 0.001)
  box(pull, gold, 0, -0.024, 0.002, 0.011, 0.009, 0.004, 0.002)
}

function buckle(p, x, y, z, yaw = 0, scale = 1) {
  const b = group(p, x, y, z)
  b.rotation.y = yaw
  b.scale.setScalar(scale)
  box(b, dark, 0, 0, 0, 0.034, 0.026, 0.012, 0.004)
  box(b, metal, 0, 0, 0.007, 0.021, 0.0045, 0.003, 0.001)
  for (const side of [-1, 1]) box(b, gold, side * 0.013, 0, 0.007, 0.005, 0.017, 0.004, 0.001)
  return b
}

// Sweep a flat, padded ellipse over the shoulder. Projecting a stable width
// axis keeps the broad face aligned through the bend instead of twisting a tube.
function shoulderStrap(body, side) {
  const curve = new T.CatmullRomCurve3(
    [
      [0.12, 0.391, 0.112],
      [0.138, 0.5, 0.075],
      [0.14, 0.531, -0.056],
      [0.117, 0.39, -0.135],
      [0.115, 0.24, -0.116],
      [0.14, 0.16, -0.084],
    ].map(([x, y, z]) => V(x * side, y, z)),
  )
  const segs = 40,
    rad = 12
  function frame(t) {
    const center = curve.getPointAt(t),
      tangent = curve.getTangentAt(t).normalize(),
      across = V(1, 0, 0).addScaledVector(tangent, -tangent.x).normalize(),
      normal = V().crossVectors(tangent, across).normalize(),
      padding = Math.sin(Math.PI * t)
    return {
      center,
      across,
      normal,
      width: 0.024 + 0.008 * padding,
      thickness: 0.006 + 0.005 * padding,
    }
  }
  const positions = [],
    indices = []
  for (let i = 0; i <= segs; i++) {
    const { center, across, normal, width, thickness } = frame(i / segs)
    for (let j = 0; j <= rad; j++) {
      const angle = (j / rad) * Math.PI * 2,
        v = center
          .clone()
          .addScaledVector(across, Math.cos(angle) * width)
          .addScaledVector(normal, Math.sin(angle) * thickness)
      positions.push(v.x, v.y, v.z)
    }
  }
  const stride = rad + 1
  for (let i = 0; i < segs; i++)
    for (let j = 0; j < rad; j++) {
      const a = i * stride + j,
        b = a + 1,
        c = (i + 1) * stride + j,
        d = c + 1
      indices.push(a, b, c, b, d, c)
    }
  const start = curve.getPointAt(0),
    startCenter = positions.length / 3
  positions.push(start.x, start.y, start.z)
  for (let j = 0; j < rad; j++) indices.push(startCenter, j + 1, j)
  const end = curve.getPointAt(1),
    endCenter = positions.length / 3,
    endRing = segs * stride
  positions.push(end.x, end.y, end.z)
  for (let j = 0; j < rad; j++) indices.push(endCenter, endRing + j, endRing + j + 1)
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  g.setIndex(indices)
  g.computeVertexNormals()
  part(body, g, packTrim)
  for (const edge of [-1, 1]) {
    const points = []
    for (let i = 0; i <= segs; i++) {
      const { center, across, normal, width, thickness } = frame(i / segs),
        v = center
          .clone()
          .addScaledVector(across, edge * width * 0.94)
          .addScaledVector(normal, thickness * 0.35)
      points.push([v.x, v.y, v.z])
    }
    line(body, web, 0.0016, ...points)
  }
  webbing(
    body,
    web,
    [
      [side * 0.126, 0.488, -0.117],
      [side * 0.115, 0.392, -0.148],
      [side * 0.115, 0.27, -0.139],
      [side * 0.134, 0.169, -0.108],
    ],
    0.016,
    0.003,
  )
  webbing(
    body,
    web,
    [
      [side * 0.14, 0.17, -0.09],
      [side * 0.155, 0.125, -0.02],
      [side * 0.145, 0.095, 0.092],
    ],
    0.016,
    0.003,
    [1, 0, 0],
    12,
  )
  box(body, dark, side * 0.116, 0.333, -0.153, 0.038, 0.03, 0.013, 0.005)
  box(body, metal, side * 0.116, 0.335, -0.161, 0.025, 0.005, 0.004, 0.002)
  box(body, reflective, side * 0.143, 0.225, -0.128, 0.016, 0.042, 0.004, 0.001)
}

function buildHarness(body) {
  for (const side of [-1, 1]) {
    shoulderStrap(body, side)
    box(body, web, side * 0.12, 0.377, -0.163, 0.041, 0.046, 0.017)
    const hipPad = softBox(body, packTrim, side * 0.143, 0.074, 0.024, 0.072, 0.058, 0.17, 0.024)
    hipPad.rotation.y = side * 0.18
    webbing(
      body,
      web,
      [
        [side * 0.025, 0.071, -0.158],
        [side * 0.12, 0.071, -0.145],
        [side * 0.18, 0.071, -0.075],
        [side * 0.19, 0.071, 0.02],
        [side * 0.15, 0.071, 0.105],
        [side * 0.11, 0.071, 0.112],
      ],
      0.026,
      0.004,
      [0, 1, 0],
    )
    box(body, dark, side * 0.11, 0.088, 0.092, 0.038, 0.042, 0.018, 0.005)
  }
  webbing(
    body,
    web,
    [
      [-0.12, 0.36, -0.161],
      [0, 0.356, -0.172],
      [0.12, 0.36, -0.161],
    ],
    0.016,
    0.003,
    [0, 1, 0],
    20,
  )
  buckle(body, 0.022, 0.36, -0.178, 0, 0.85)
  box(body, web, 0, 0.071, -0.158, 0.07, 0.034, 0.012, 0.004)
  buckle(body, 0, 0.071, -0.17, 0, 1.7)
}

export function buildBackpack(body) {
  const bag = group(body, 0, -0.017, 0.222)
  bag.userData.feature = 'ski-touring-backpack'

  // Anatomical main bag: fuller through the middle, with a broad shoulder
  // that supports the lid instead of narrowing into a neck below it.
  softBox(bag, pack, 0, 0.272, 0, 0.302, 0.538, 0.202, 0.052, (v, nx, ny) => {
    const top = T.MathUtils.smoothstep(ny, -0.2, 1)
    const bottom = 1 - T.MathUtils.smoothstep(ny, -1, -0.45)
    v.x *= 1 - 0.06 * top - 0.045 * bottom
    v.z *= 1 - 0.03 * top
    const bulge = Math.max(0, 1 - nx * nx) * Math.max(0, 1 - ny * ny)
    if (Math.abs(v.z) > 1e-6) v.z += Math.sign(v.z) * 0.007 * bulge
  })
  softBox(bag, rubber, 0, 0.036, 0.005, 0.286, 0.072, 0.208, 0.025)
  line(
    bag,
    web,
    0.0025,
    [-0.133, 0.068, 0.065],
    [-0.112, 0.068, 0.108],
    [0, 0.068, 0.119],
    [0.112, 0.068, 0.108],
    [0.133, 0.068, 0.065],
  )

  // The crown belongs to the main bag rather than a separate cap. Only the
  // low retention straps, top-access zip, and woven handle sit above it.
  for (const side of [-1, 1]) {
    box(bag, dark, side * 0.086, 0.462, 0.103, 0.024, 0.018, 0.008, 0.003)
    box(bag, dark, side * 0.052, 0.536, 0, 0.022, 0.014, 0.032, 0.004)
    webbing(
      bag,
      web,
      [
        [side * 0.086, 0.468, 0.104],
        [side * 0.086, 0.518, 0.104],
        [side * 0.086, 0.54, 0.072],
        [side * 0.086, 0.548, 0.035],
        [side * 0.086, 0.548, -0.035],
        [side * 0.086, 0.54, -0.072],
        [side * 0.086, 0.508, -0.103],
      ],
      0.016,
      0.0028,
    )
    buckle(bag, side * 0.086, 0.478, 0.11, 0, 0.7)
  }
  webbing(
    bag,
    web,
    [
      [-0.052, 0.543, 0],
      [-0.045, 0.556, 0],
      [0, 0.562, 0],
      [0.045, 0.556, 0],
      [0.052, 0.543, 0],
    ],
    0.018,
    0.0035,
    [0, 0, 1],
  )

  // Side-to-side top-access zip: left side panel -> crown -> right side panel.
  // The tape passes below the compression straps and ends in a side-mounted pull.
  for (const side of [-1, 1]) box(bag, dark, side * 0.156, 0.24, 0, 0.012, 0.022, 0.018, 0.003)
  topZipper(bag, [
    [-0.156, 0.24, 0],
    [-0.156, 0.34, 0],
    [-0.156, 0.44, 0],
    [-0.156, 0.45, 0],
    [-0.146, 0.47, 0],
    [-0.141, 0.5, 0],
    [-0.118, 0.533, 0],
    [-0.07, 0.544, 0],
    [0, 0.545, 0],
    [0.07, 0.544, 0],
    [0.118, 0.533, 0],
    [0.141, 0.5, 0],
    [0.146, 0.47, 0],
    [0.156, 0.45, 0],
    [0.156, 0.44, 0],
    [0.156, 0.34, 0],
    [0.156, 0.24, 0],
  ])
  zipPull(bag, 0.16, 0.24, 0, 0, Math.PI * 0.5)

  // Two shaped outer pockets: a main access pocket and a diagonal crampon pocket.
  softBox(bag, packTrim, 0, 0.315, 0.111, 0.238, 0.242, 0.064, 0.026, (v, nx, ny) => {
    v.x *= 1 - 0.06 * Math.abs(ny)
    if (Math.abs(v.z) > 1e-6) v.z += Math.sign(v.z) * 0.004 * (1 - nx * nx)
  })
  softBox(bag, pack, 0, 0.112, 0.112, 0.22, 0.112, 0.058, 0.024)
  line(
    bag,
    dark,
    0.0026,
    [-0.108, 0.205, 0.145],
    [-0.119, 0.29, 0.148],
    [-0.11, 0.405, 0.145],
    [0, 0.433, 0.148],
    [0.11, 0.405, 0.145],
    [0.119, 0.29, 0.148],
    [0.108, 0.205, 0.145],
    [0, 0.194, 0.148],
    [-0.108, 0.205, 0.145],
  )
  line(
    bag,
    web,
    0.0013,
    [-0.104, 0.21, 0.148],
    [-0.113, 0.29, 0.151],
    [-0.104, 0.399, 0.148],
    [0, 0.425, 0.151],
    [0.104, 0.399, 0.148],
    [0.113, 0.29, 0.151],
    [0.104, 0.21, 0.148],
  )
  zipperLine(bag, [
    [-0.104, 0.407, 0.15],
    [-0.052, 0.42, 0.154],
    [0, 0.423, 0.155],
    [0.052, 0.42, 0.154],
    [0.104, 0.407, 0.15],
  ])
  zipPull(bag, -0.078, 0.414, 0.162, -0.18)
  zipperLine(bag, [
    [-0.098, 0.145, 0.145],
    [-0.045, 0.126, 0.151],
    [0.012, 0.108, 0.153],
    [0.098, 0.079, 0.145],
  ])
  zipPull(bag, 0.072, 0.091, 0.158, 0.42)

  // Ventilated back system with a recessed spine channel and lumbar padding.
  softBox(bag, canvas, 0, 0.285, -0.108, 0.272, 0.46, 0.034, 0.018)
  box(bag, dark, 0, 0.29, -0.128, 0.026, 0.3, 0.008, 0.003)
  softBox(bag, packTrim, 0, 0.085, -0.13, 0.242, 0.072, 0.044, 0.02)
  for (const side of [-1, 1]) {
    softBox(bag, packTrim, side * 0.078, 0.29, -0.13, 0.088, 0.385, 0.038, 0.018)
    for (const y of [0.16, 0.24, 0.32, 0.4])
      oval(bag, dark, side * 0.078, y, -0.152, 0.021, 0.012, 0.004)
    box(bag, dark, side * 0.12, 0.408, -0.143, 0.04, 0.05, 0.014, 0.004)
    box(bag, dark, side * 0.11, 0.088, -0.13, 0.04, 0.042, 0.016, 0.004)
  }
  part(bag, new T.TorusGeometry(0.012, 0.003, 6, 18), metal, 0, 0.445, -0.134)
  oval(bag, dark, 0, 0.445, -0.134, 0.009, 0.009, 0.003)

  // Reinforced side panels, wraparound compression straps, and ski/axe fixation.
  for (const side of [-1, 1]) {
    softBox(bag, packTrim, side * 0.146, 0.27, 0, 0.014, 0.36, 0.158, 0.006)
    for (const y of [0.17, 0.385]) {
      webbing(
        bag,
        web,
        [
          [side * 0.102, y, 0.154],
          [side * 0.151, y, 0.105],
          [side * 0.165, y, 0],
          [side * 0.151, y, -0.105],
          [side * 0.105, y, -0.133],
        ],
        0.02,
        0.0035,
        [0, 1, 0],
        20,
      )
      buckle(bag, side * 0.112, y, 0.162, 0, 0.82)
      webbing(
        bag,
        web,
        [
          [side * 0.112, y - 0.012, 0.154],
          [side * 0.112, y - 0.052, 0.148],
        ],
        0.015,
        0.003,
        [1, 0, 0],
        6,
      )
      box(bag, dark, side * 0.105, y, -0.137, 0.028, 0.03, 0.012, 0.003)
    }
    webbing(
      bag,
      web,
      [
        [side * 0.163, 0.08, -0.025],
        [side * 0.172, 0.22, -0.025],
        [side * 0.163, 0.4, -0.025],
        [side * 0.12, 0.48, -0.06],
      ],
      0.016,
      0.003,
      [0, 0, 1],
    )
    for (const y of [0.123, 0.396]) buckle(bag, side * 0.171, y, -0.025, side * Math.PI * 0.5, 0.8)
    box(bag, reflective, side * 0.088, 0.073, 0.145, 0.042, 0.012, 0.005, 0.002)
  }
  line(
    bag,
    cord,
    0.0025,
    [-0.16, 0.07, 0.045],
    [-0.185, 0.105, 0.045],
    [-0.184, 0.17, 0.045],
    [-0.158, 0.19, 0.045],
  )
  box(bag, dark, -0.176, 0.125, 0.045, 0.018, 0.026, 0.018, 0.004).rotation.z = -0.3
  line(bag, gold, 0.003, [-0.184, 0.15, 0.045], [-0.17, 0.155, 0.045])

  // Helmet carry shock cord with reinforced anchors and visible cord locks.
  for (const side of [-1, 1]) {
    for (const y of [0.205, 0.435]) {
      box(bag, dark, side * 0.105, y, 0.146, 0.024, 0.028, 0.012, 0.003)
      oval(bag, metal, side * 0.105, y, 0.154, 0.006, 0.006, 0.003)
    }
    line(
      bag,
      cord,
      0.0018,
      [side * 0.105, 0.205, 0.158],
      [0, 0.27, 0.162],
      [-side * 0.105, 0.335, 0.158],
    )
    line(
      bag,
      cord,
      0.0018,
      [-side * 0.105, 0.335, 0.158],
      [0, 0.39, 0.162],
      [side * 0.105, 0.435, 0.158],
    )
  }
  for (const side of [-1, 1]) oval(bag, gold, side * 0.026, 0.286, 0.165, 0.0045, 0.007, 0.0035)
  // Woven label carrying the switchback-track "V" mark: one continuous ivory
  // track, with extra points packed around each bend so the tube keeps the
  // switchback corners crisp instead of smoothing them away.
  box(bag, rust, 0, 0.153, 0.145, 0.126, 0.038, 0.012, 0.006)
  line(
    bag,
    ivory,
    0.0018,
    [-0.043, 0.166, 0.153],
    [-0.0279, 0.1589, 0.153],
    [-0.0237, 0.1569, 0.153],
    [-0.0185, 0.1541, 0.153],
    [-0.0052, 0.1468, 0.153],
    [0, 0.144, 0.153],
    [0.0052, 0.1468, 0.153],
    [0.0185, 0.1541, 0.153],
    [0.0237, 0.1569, 0.153],
    [0.0279, 0.1589, 0.153],
    [0.043, 0.166, 0.153],
  )

  buildHarness(body)
  return bag
}
