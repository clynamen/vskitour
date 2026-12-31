// Prebuilt 3D reconstruction of the Rifugio Capanna Giovanni Gnifetti
// (Monte Rosa, 3647 m), replacing the generic procedural building at
// footprint index 0 of the vincent (Piramide Vincent) Real Tour map.
//
// Run from the project root: node source/gnifetti-model.mjs
//
// Created with Mistral AI as an original project asset; this script
// regenerates the model procedurally. Massing: a long stone
// masonry base stepped into the ridge, two reddish timber stories over a
// continuous south balcony, a
// lower dark west annex with solar panels, a raised dark east tower, low
// gable metal roofs with snow patches, external timber stairs, stilt
// foundations on the downhill side, flag poles, antennas and twin chimneys.
//
// The model is authored in the footprint's local frame: X along the long
// axis (47.676 m), Z along the short axis (14.913 m, +Z downhill south),
// Y up from the floor level. At export the whole model is sunk SINK metres
// into the ridge: the rendered snow surface drops ~12 m across the footprint,
// so sinking buries every foundation edge while keeping the north facade and
// the balcony clear of the snow (measured with the game's own snowSurface).
// Per-part shader data is baked into vertex attributes so the runtime can
// dress the merged geometry with the shared hut materials (see
// src/render/hut-model.js and src/render/hut-materials.js):
//   uv          faceUV, part-local metres (box-projected per face)
//   _hutpartuv  partUV, position within the part face, [-0.5, 0.5]
//   _hutspan    span, part face dimensions in metres
//   _hutseed    per-part random seed
//   _hutkind    finish kind (matches the procedural finish constants)
//   color       albedo (vertex colors)
import * as T from 'three'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { writeFileSync } from 'node:fs'
import { makeRandom } from '../src/sim/random.js'

// GLTFExporter's binary path reads its Blob through FileReader.
globalThis.FileReader = class {
  readAsArrayBuffer(blob) {
    blob.arrayBuffer().then((buffer) => {
      this.result = buffer
      this.onloadend?.()
    })
  }
}

// Footprint from assets/vincent/resort.json (building index 0).
const W = 47.676,
  D = 14.913,
  HW = W / 2,
  HD = D / 2

// Finish kinds, matching src/render/buildings.js.
const PLAIN = 0,
  WOOD = 1,
  BOARDS = 2,
  STONE = 3,
  GLASS = 5,
  ICE = 6,
  WARM = 7,
  METAL = 8

// Vertical levels, metres above the floor (y = 0).
const SINK = 3 // metres the whole model is lowered into the ridge at export
const BALCONY = 3.3,
  STORY1 = 6.1,
  EAVES = 8.9,
  RIDGE = 11.9,
  ANNEX_U = -16,
  ANNEX_TOP = 6.0,
  TOWER_U = 17.5,
  TOWER_TOP = 11.6,
  TOWER_RIDGE = 12.9

// Palette for the stone, timber and metal finishes.
const stone = 0x8a8178,
  stoneDark = 0x6f675e,
  recess = 0x1c1512,
  wood = 0x8a4f2f,
  woodLight = 0x96593a,
  woodDark = 0x4a3226,
  woodBeam = 0x5d3d28,
  trim = 0xd8c9a8,
  metal = 0x9aa3a8,
  metalDark = 0x2e3338,
  glass = 0x1a2733,
  snow = 0xf4f8ff,
  solar = 0x1c2a3a,
  railRed = 0x7a3b2a,
  flagGreen = 0x159957,
  flagRed = 0xcd212a,
  flagWhite = 0xf4f4f4,
  barrelBlue = 0x2f6db5,
  tankGray = 0x33383d

const rand = makeRandom(20251230)

const batches = new Map()
const batch = (material) => {
  if (!batches.has(material)) batches.set(material, [])
  return batches.get(material)
}

// Box projection matching the procedural shader's faceUV/partUV/span.
function project(v, n, out) {
  if (Math.abs(n.x) > 0.7) return out.set(v.z, v.y)
  if (Math.abs(n.y) > 0.7) return out.set(v.x, v.z)
  return out.set(v.x, v.y)
}

// Bake the per-part shader attributes on a geometry authored in metres,
// centred on the part origin. Cylinders get arc-length UVs on their side.
// The procedural wood vertex stage (UV axis swap for vertical boards and
// posts, kind derived from the face span) is replicated here per vertex.
function bake(geo, dims, color, finish, material, cylindrical = false) {
  const partSeed = rand()
  const pos = geo.attributes.position,
    nor = geo.attributes.normal,
    count = pos.count,
    uv = new Float32Array(count * 2),
    partUV = new Float32Array(count * 2),
    span = new Float32Array(count * 2),
    seeds = new Float32Array(count).fill(partSeed),
    kinds = new Float32Array(count),
    colors = new Float32Array(count * 3)
  const p = new T.Vector3(),
    n = new T.Vector3(),
    dimsV = new T.Vector3(...dims),
    face = new T.Vector2(),
    part = new T.Vector2(),
    faceSpan = new T.Vector2()
  const isWood = material === 'wood'
  const swap =
    isWood && (finish === BOARDS || (finish === PLAIN && dims[1] > Math.max(dims[0], dims[2])))
  const tint = 0.92 + 0.16 * rand()
  const c = new T.Color(color).multiplyScalar(tint)
  for (let i = 0; i < count; i++) {
    p.fromBufferAttribute(pos, i)
    n.fromBufferAttribute(nor, i)
    if (cylindrical && Math.abs(n.y) < 0.5) {
      const angle = Math.atan2(p.z, p.x)
      face.set(angle * (dims[0] / 2), p.y)
      part.set(angle / (2 * Math.PI), p.y / dims[1])
      faceSpan.set(Math.PI * dims[0], dims[1])
    } else {
      project(p, n, face)
      project(p.clone().divide(dimsV), n, part)
      project(dimsV, n, faceSpan)
    }
    if (swap) {
      face.set(face.y, face.x)
      part.set(part.y, part.x)
      faceSpan.set(faceSpan.y, faceSpan.x)
    }
    // The runtime vertex shader adds the seed offset, as in the procedural one.
    uv[i * 2] = face.x
    uv[i * 2 + 1] = face.y
    partUV[i * 2] = part.x
    partUV[i * 2 + 1] = part.y
    span[i * 2] = faceSpan.x
    span[i * 2 + 1] = faceSpan.y
    kinds[i] = isWood ? (finish > 0 && faceSpan.y > 0.32 ? 1 : 0) : finish
    colors[i * 3] = c.r
    colors[i * 3 + 1] = c.g
    colors[i * 3 + 2] = c.b
  }
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  geo.setAttribute('_hutpartuv', new T.Float32BufferAttribute(partUV, 2))
  geo.setAttribute('_hutspan', new T.Float32BufferAttribute(span, 2))
  geo.setAttribute('_hutseed', new T.Float32BufferAttribute(seeds, 1))
  geo.setAttribute('_hutkind', new T.Float32BufferAttribute(kinds, 1))
  geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  return geo
}

const partMatrix = new T.Matrix4(),
  partQuat = new T.Quaternion(),
  partEuler = new T.Euler(0, 0, 0, 'YXZ'),
  partPos = new T.Vector3(),
  unitScale = new T.Vector3(1, 1, 1)

// Place a baked geometry into the model with YXZ euler rotation.
function place(geo, material, x, y, z, rx = 0, ry = 0, rz = 0) {
  partEuler.set(rx, ry, rz)
  partQuat.setFromEuler(partEuler)
  partPos.set(x, y, z)
  partMatrix.compose(partPos, partQuat, unitScale)
  geo.applyMatrix4(partMatrix)
  batch(material).push(geo)
}

function box(material, color, finish, cx, cy, cz, w, h, d, rx = 0, ry = 0, rz = 0) {
  const geo = new T.BoxGeometry(w, h, d)
  bake(geo, [w, h, d], color, finish, material)
  place(geo, material, cx, cy, cz, rx, ry, rz)
}

function cylinder(
  material,
  color,
  finish,
  cx,
  cy,
  cz,
  r,
  h,
  rx = 0,
  ry = 0,
  rz = 0,
  segments = 10,
) {
  const geo = new T.CylinderGeometry(r, r, h, segments)
  bake(geo, [r * 2, h, r * 2], color, finish, material, true)
  place(geo, material, cx, cy, cz, rx, ry, rz)
}

// Square beam between two points (railings, braces, stringers). Baked along
// +X so the timber grain follows the beam axis after rotation.
function beam(material, color, finish, a, b, r) {
  const dir = new T.Vector3().subVectors(b, a)
  const len = dir.length()
  const geo = new T.BoxGeometry(len, r, r)
  bake(geo, [len, r, r], color, finish, material)
  partQuat.setFromUnitVectors(new T.Vector3(1, 0, 0), dir.normalize())
  partPos.copy(a).add(b).multiplyScalar(0.5)
  partMatrix.compose(partPos, partQuat, unitScale)
  geo.applyMatrix4(partMatrix)
  batch(material).push(geo)
}

// Triangular gable wall in the Z-Y plane at fixed X, extruded along X.
function gable(material, color, finish, cx, thickness, yEaves, yRidge, halfV = HD - 0.15) {
  const h = yRidge - yEaves
  const shape = new T.Shape()
  shape.moveTo(-halfV, -h / 2)
  shape.lineTo(halfV, -h / 2)
  shape.lineTo(0, h / 2)
  shape.closePath()
  let geo = new T.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false })
  geo.translate(0, 0, -thickness / 2)
  geo.rotateY(Math.PI / 2)
  geo.computeVertexNormals()
  bake(geo, [thickness, h, halfV * 2], color, finish, material)
  geo = mergeVertices(geo)
  place(geo, material, cx, (yEaves + yRidge) / 2, 0)
}

// --- Facade openings -------------------------------------------------------

// Window assembly on a facade. face: 'S' (+Z), 'N' (-Z), 'E' (+X), 'W' (-X).
// (u, y) is the opening centre along the facade; plane is the wall's outer
// face coordinate on the facade axis.
function windowAt(face, u, y, plane, w = 1.05, h = 1.25, opts = {}) {
  const { warm = false, mullions = true, sill = true, wall = 'wood' } = opts
  const horizontal = face === 'S' || face === 'N'
  const sign = face === 'S' || face === 'E' ? 1 : -1
  // Local facade frame: (s along the wall, out along the normal).
  const put = (mat, color, finish, s, out, yOff, sw, sh, sd) => {
    if (horizontal) box(mat, color, finish, u + s, y + yOff, plane + sign * out, sw, sh, sd)
    else box(mat, color, finish, plane + sign * out, y + yOff, u + s, sd, sh, sw)
  }
  put(wall, recess, PLAIN, 0, -0.06, 0, w + 0.2, h + 0.2, 0.14) // reveal
  put('glass', glass, warm ? WARM : GLASS, 0, 0.03, 0, w, h, 0.05) // pane
  put('wood', trim, PLAIN, 0, 0.06, h / 2 + 0.045, w + 0.18, 0.09, 0.07) // head
  put('wood', trim, PLAIN, 0, 0.06, -h / 2 - 0.045, w + 0.18, 0.09, 0.07) // sill frame
  put('wood', trim, PLAIN, -w / 2 - 0.045, 0.06, 0, 0.09, h, 0.07) // jambs
  put('wood', trim, PLAIN, w / 2 + 0.045, 0.06, 0, 0.09, h, 0.07)
  if (mullions) {
    put('wood', trim, PLAIN, 0, 0.055, 0, 0.045, h, 0.05)
    put('wood', trim, PLAIN, 0, 0.055, 0.12, w, 0.045, 0.05)
  }
  if (sill) {
    put('wood', woodBeam, WOOD, 0, 0.14, -h / 2 - 0.13, w + 0.34, 0.08, 0.24)
    put('snow', snow, ICE, 0, 0.16, -h / 2 - 0.06, w + 0.3, 0.05, 0.19)
  }
}

function doorAt(face, u, y, plane, w = 1.15, h = 2.25, opts = {}) {
  const { steps = 0, wall = 'wood' } = opts
  const horizontal = face === 'S' || face === 'N'
  const sign = face === 'S' || face === 'E' ? 1 : -1
  const put = (mat, color, finish, s, out, yOff, sw, sh, sd) => {
    if (horizontal) box(mat, color, finish, u + s, y + yOff, plane + sign * out, sw, sh, sd)
    else box(mat, color, finish, plane + sign * out, y + yOff, u + s, sd, sh, sw)
  }
  put(wall, recess, PLAIN, 0, -0.06, 0, w + 0.2, h + 0.14, 0.14)
  put('wood', woodLight, BOARDS, 0, 0.04, -0.05, w, h, 0.08)
  put('glass', glass, GLASS, 0, 0.09, h / 2 - 0.42, w - 0.34, 0.72, 0.04)
  put('wood', trim, PLAIN, 0, 0.08, h / 2 + 0.05, w + 0.2, 0.1, 0.08)
  put('wood', trim, PLAIN, -w / 2 - 0.05, 0.08, 0, 0.1, h, 0.08)
  put('wood', trim, PLAIN, w / 2 + 0.05, 0.08, 0, 0.1, h, 0.08)
  put('metal', metalDark, METAL, w / 2 - 0.18, 0.12, -0.05, 0.06, 0.2, 0.06)
  for (let i = 0; i < steps; i++)
    put('stone', stone, STONE, 0, 0.35 + i * 0.32, -h / 2 - 0.09 - i * 0.16, w + 0.5, 0.16, 0.36)
}

// Railing along a straight run: posts, top rail, mid rail, optional snow cap.
function railing(a, b, y, height = 1.05, color = woodBeam, snowCap = false, spacing = 1.7) {
  const dx = b[0] - a[0],
    dz = b[1] - a[1]
  const len = Math.hypot(dx, dz)
  const n = Math.max(1, Math.round(len / spacing))
  for (let i = 0; i <= n; i++) {
    const t = i / n
    box('wood', color, PLAIN, a[0] + dx * t, y + height / 2, a[1] + dz * t, 0.09, height, 0.09)
  }
  beam(
    'wood',
    color,
    WOOD,
    new T.Vector3(a[0], y + height, a[1]),
    new T.Vector3(b[0], y + height, b[1]),
    0.07,
  )
  beam(
    'wood',
    color,
    WOOD,
    new T.Vector3(a[0], y + height * 0.55, a[1]),
    new T.Vector3(b[0], y + height * 0.55, b[1]),
    0.05,
  )
  if (snowCap)
    beam(
      'snow',
      snow,
      ICE,
      new T.Vector3(a[0], y + height + 0.05, a[1]),
      new T.Vector3(b[0], y + height + 0.05, b[1]),
      0.09,
    )
}

// Stair flight between two points with treads, stringers, rail and posts.
function stair(top, bottom, width = 1.05, railSide = 1) {
  const dir = new T.Vector3().subVectors(bottom, top)
  const run = Math.hypot(dir.x, dir.z)
  const drop = top.y - bottom.y
  const steps = Math.max(3, Math.round(drop / 0.29))
  const side = new T.Vector3(-dir.z, 0, dir.x).normalize().multiplyScalar(width / 2)
  for (const s of [-1, 1])
    beam(
      'wood',
      woodBeam,
      WOOD,
      new T.Vector3(top.x + side.x * s, top.y - 0.12, top.z + side.z * s),
      new T.Vector3(bottom.x + side.x * s, bottom.y - 0.12, bottom.z + side.z * s),
      0.09,
    )
  const yaw = Math.atan2(dir.x, dir.z)
  for (let i = 0; i < steps; i++) {
    const t = (i + 0.5) / steps
    box(
      'wood',
      woodLight,
      BOARDS,
      top.x + dir.x * t,
      top.y + dir.y * t - 0.04,
      top.z + dir.z * t,
      width,
      0.06,
      run / steps + 0.06,
      0,
      yaw,
    )
  }
  beam(
    'wood',
    woodBeam,
    WOOD,
    new T.Vector3(top.x + side.x * railSide, top.y + 0.95, top.z + side.z * railSide),
    new T.Vector3(bottom.x + side.x * railSide, bottom.y + 0.95, bottom.z + side.z * railSide),
    0.06,
  )
  const posts = Math.max(2, Math.round(run / 1.8))
  for (let i = 0; i <= posts; i++) {
    const t = i / posts
    box(
      'wood',
      woodBeam,
      PLAIN,
      top.x + dir.x * t + side.x * railSide,
      top.y + dir.y * t + 0.48,
      top.z + dir.z * t + side.z * railSide,
      0.07,
      0.96,
      0.07,
    )
  }
}

// === Stone base: three plinth boxes stepped into the ridge -----------------
// +Z is downhill (south); the terrain drops ~12 m across the footprint.
box('stone', stone, STONE, 0, (-5.5 + BALCONY) / 2, (-HD - 2) / 2, W, BALCONY + 5.5, HD - 2) // north
box('stone', stone, STONE, 0, (-8.5 + BALCONY) / 2, 0.5, W, BALCONY + 8.5, 5) // middle
box('stone', stoneDark, STONE, 0, (-12 + BALCONY) / 2, (3 + HD) / 2, W, BALCONY + 12, HD - 3) // south
// Plinth cap course just under the balcony level.
box('stone', stoneDark, STONE, 0, BALCONY - 0.14, 0, W + 0.16, 0.28, D + 0.16)

// Ground-story openings in the stone.
for (const u of [-10, -4, 2, 8, 14])
  windowAt('S', u, 2.0, HD, 0.75, 0.95, { mullions: false, wall: 'stone' })
for (const u of [-16, -8, 0, 8])
  windowAt('N', u, 2.0, -HD, 0.75, 0.95, { mullions: false, wall: 'stone' })
for (const u of [-16, -8, 0, 8, 16]) {
  // Arched storage vents partway up the downhill wall, above the snow line.
  box('stone', recess, PLAIN, u, -6.5, HD - 0.08, 1.3, 1.8, 0.2)
  box('stone', stoneDark, STONE, u, -5.52, HD + 0.02, 1.5, 0.18, 0.3)
}
doorAt('N', -20, 1.5, -HD, 1.15, 2.2, { steps: 2, wall: 'stone' })

// === Timber superstructure -------------------------------------------------
const wallT = 0.3,
  inset = 0.15
// Storey band between the two timber floors.
box('wood', woodBeam, WOOD, (ANNEX_U + HW) / 2, STORY1, 0, HW - ANNEX_U + 0.1, 0.14, D - 0.1)
// Main block, storey 1 (south face reddish, north face weathered dark).
box(
  'wood',
  wood,
  WOOD,
  (ANNEX_U + HW) / 2,
  (BALCONY + STORY1) / 2,
  HD - inset - wallT / 2,
  HW - ANNEX_U,
  STORY1 - BALCONY,
  wallT,
)
box(
  'wood',
  woodDark,
  WOOD,
  (ANNEX_U + HW) / 2,
  (BALCONY + STORY1) / 2,
  -HD + inset + wallT / 2,
  HW - ANNEX_U,
  STORY1 - BALCONY,
  wallT,
)
box(
  'wood',
  woodLight,
  WOOD,
  HW - inset - wallT / 2,
  (BALCONY + STORY1) / 2,
  0,
  wallT,
  STORY1 - BALCONY,
  D - inset * 2,
)
// Main block, storey 2.
box(
  'wood',
  wood,
  WOOD,
  (ANNEX_U + HW) / 2,
  (STORY1 + EAVES) / 2,
  HD - inset - wallT / 2,
  HW - ANNEX_U,
  EAVES - STORY1,
  wallT,
)
box(
  'wood',
  woodDark,
  WOOD,
  (ANNEX_U + HW) / 2,
  (STORY1 + EAVES) / 2,
  -HD + inset + wallT / 2,
  HW - ANNEX_U,
  EAVES - STORY1,
  wallT,
)
box(
  'wood',
  woodLight,
  WOOD,
  HW - inset - wallT / 2,
  (STORY1 + EAVES) / 2,
  0,
  wallT,
  EAVES - STORY1,
  D - inset * 2,
)
box(
  'wood',
  wood,
  WOOD,
  ANNEX_U + inset + wallT / 2,
  (STORY1 + EAVES) / 2,
  0,
  wallT,
  EAVES - STORY1,
  D - inset * 2,
)
// Corner boards.
for (const u of [ANNEX_U + 0.1, HW - 0.1])
  for (const v of [HD - 0.2, -HD + 0.2])
    box('wood', woodBeam, BOARDS, u, (BALCONY + EAVES) / 2, v, 0.22, EAVES - BALCONY, 0.22)

// West gable above the annex roof.
gable('wood', wood, BOARDS, ANNEX_U + inset + wallT / 2, wallT, EAVES, RIDGE)
windowAt('W', 0, 10.1, ANNEX_U + inset, 0.8, 0.9, { mullions: false })

// West annex: single dark storey with a shed roof and solar panels.
box(
  'wood',
  woodDark,
  WOOD,
  (-HW + ANNEX_U) / 2,
  (BALCONY + ANNEX_TOP) / 2,
  HD - inset - wallT / 2,
  ANNEX_U + HW,
  ANNEX_TOP - BALCONY,
  wallT,
)
box(
  'wood',
  woodDark,
  WOOD,
  (-HW + ANNEX_U) / 2,
  (BALCONY + ANNEX_TOP) / 2,
  -HD + inset + wallT / 2,
  ANNEX_U + HW,
  ANNEX_TOP - BALCONY,
  wallT,
)
box(
  'wood',
  woodDark,
  WOOD,
  -HW + inset + wallT / 2,
  (BALCONY + ANNEX_TOP) / 2,
  0,
  wallT,
  ANNEX_TOP - BALCONY,
  D - inset * 2,
)
const annexRun = ANNEX_U + HW + 0.5,
  annexSlope = Math.atan2(0.7, annexRun),
  annexCX = (-HW - 0.5 + ANNEX_U) / 2,
  annexCY = (ANNEX_TOP + ANNEX_TOP - 0.7) / 2 + 0.06
const annexRoofY = (u) => annexCY + (u - annexCX) * Math.tan(annexSlope)
box(
  'metal',
  metal,
  METAL,
  annexCX,
  annexCY,
  0,
  Math.hypot(annexRun, 0.7),
  0.14,
  D + 0.9,
  0,
  0,
  annexSlope,
)
for (const u of [-21.4, -18.6])
  for (const v of [-2.2, 2.2]) {
    box('metal', metalDark, METAL, u, annexRoofY(u) + 0.14, v, 1.8, 0.05, 1.15, 0.5)
    box('metal', solar, METAL, u, annexRoofY(u) + 0.2, v, 1.7, 0.07, 1.05, 0.5)
  }
// Small levelled roof deck at the annex's high edge.
box('wood', woodLight, BOARDS, -17.3, ANNEX_TOP + 0.14, 0, 2.4, 0.1, 6.4)
for (const u of [-18.3, -16.3])
  for (const v of [-3, 3]) box('wood', woodBeam, PLAIN, u, ANNEX_TOP + 0.05, v, 0.1, 0.2, 0.1)
railing([-18.5, -3.2], [-18.5, 3.2], ANNEX_TOP + 0.19, 0.95)
railing([-18.5, 3.2], [-16.1, 3.2], ANNEX_TOP + 0.19, 0.95)
railing([-18.5, -3.2], [-16.1, -3.2], ANNEX_TOP + 0.19, 0.95)

// East tower: raised dark section with its own gable roof.
box(
  'wood',
  woodDark,
  WOOD,
  (TOWER_U + HW) / 2,
  (EAVES + TOWER_TOP) / 2,
  HD - inset - wallT / 2,
  HW - TOWER_U,
  TOWER_TOP - EAVES,
  wallT,
)
box(
  'wood',
  woodDark,
  WOOD,
  (TOWER_U + HW) / 2,
  (EAVES + TOWER_TOP) / 2,
  -HD + inset + wallT / 2,
  HW - TOWER_U,
  TOWER_TOP - EAVES,
  wallT,
)
box(
  'wood',
  woodDark,
  WOOD,
  HW - inset - wallT / 2,
  (EAVES + TOWER_TOP) / 2,
  0,
  wallT,
  TOWER_TOP - EAVES,
  D - inset * 2,
)
box(
  'wood',
  woodDark,
  WOOD,
  TOWER_U + inset + wallT / 2,
  (EAVES + TOWER_TOP) / 2,
  0,
  wallT,
  TOWER_TOP - EAVES,
  D - inset * 2,
)

// === Roofs -----------------------------------------------------------------
// Main gable roof over the main block, ridge along X, abutting the tower.
const roofOver = 0.7,
  roofRun = HD + roofOver,
  pitch = Math.atan2(RIDGE - EAVES, roofRun),
  slopeLen = Math.hypot(roofRun, RIDGE - EAVES),
  roofU0 = ANNEX_U - roofOver,
  roofU1 = TOWER_U + 0.3,
  roofW = roofU1 - roofU0,
  roofCU = (roofU0 + roofU1) / 2
for (const sign of [1, -1]) {
  box(
    'metal',
    metal,
    METAL,
    roofCU,
    (EAVES + RIDGE) / 2,
    (sign * roofRun) / 2,
    roofW,
    0.16,
    slopeLen,
    sign * pitch,
  )
  // Patchy snow cover, broken into irregular overlapping slabs like the reference.
  const slabs = [
    [roofU0 + 1, roofU0 + roofW * 0.22, 0.66, 0.3],
    [roofU0 + roofW * 0.18, roofU0 + roofW * 0.42, 0.48, 0.24],
    [roofU0 + roofW * 0.38, roofU0 + roofW * 0.62, 0.62, 0.3],
    [roofU0 + roofW * 0.58, roofU0 + roofW * 0.8, 0.4, 0.22],
    [roofU0 + roofW * 0.76, roofU1 - 0.8, 0.6, 0.28],
  ]
  for (const [u0, u1, vFrac, depthFrac] of slabs) {
    const v = sign * roofRun * vFrac
    const y = RIDGE - Math.abs(v) * Math.tan(pitch) + 0.14
    box('snow', snow, ICE, (u0 + u1) / 2, y, v, u1 - u0, 0.1, slopeLen * depthFrac, sign * pitch)
  }
}
box('metal', metalDark, METAL, roofCU, RIDGE + 0.06, 0, roofW, 0.12, 0.46)
box('snow', snow, ICE, roofCU, RIDGE + 0.14, 0, roofW * 0.6, 0.08, 0.4)
// Tower gable roof.
const tRun = HD + 0.5,
  tPitch = Math.atan2(TOWER_RIDGE - TOWER_TOP, tRun),
  tSlope = Math.hypot(tRun, TOWER_RIDGE - TOWER_TOP)
for (const sign of [1, -1])
  box(
    'metal',
    metalDark,
    METAL,
    (TOWER_U - 0.5 + HW + 0.5) / 2,
    (TOWER_TOP + TOWER_RIDGE) / 2,
    (sign * tRun) / 2,
    HW - TOWER_U + 1,
    0.14,
    tSlope,
    sign * tPitch,
  )
box(
  'metal',
  metalDark,
  METAL,
  (TOWER_U + HW) / 2,
  TOWER_RIDGE + 0.05,
  0,
  HW - TOWER_U + 1,
  0.1,
  0.4,
)
box('snow', snow, ICE, (TOWER_U + HW) / 2, TOWER_RIDGE + 0.12, 0, (HW - TOWER_U) * 0.7, 0.07, 0.34)

// === Balcony, decks and railings -------------------------------------------
// Continuous south balcony at the top of the stone base.
box(
  'wood',
  woodLight,
  BOARDS,
  (-HW + 0.5 + TOWER_U) / 2,
  BALCONY + 0.05,
  HD + 0.6,
  TOWER_U + HW - 0.5,
  0.12,
  1.9,
)
// West supply deck, wider, with stored barrels and a tank.
box('wood', woodLight, BOARDS, (-HW - 14) / 2, BALCONY + 0.05, HD + 1.45, HW - 14, 0.12, 3.6)
// East viewing deck with red-brown railings.
box(
  'wood',
  woodLight,
  BOARDS,
  (14 + HW + 1.2) / 2,
  BALCONY + 0.05,
  HD + 0.95,
  HW + 1.2 - 14,
  0.12,
  2.6,
)
railing([-HW + 0.5, HD + 1.5], [14, HD + 1.5], BALCONY + 0.11, 1.05, woodBeam, true)
railing([14, HD + 2.2], [HW + 1.2, HD + 2.2], BALCONY + 0.11, 1.05, railRed, true)
railing([HW + 1.2, HD + 2.2], [HW + 1.2, HD - 2], BALCONY + 0.11, 1.05, railRed)
railing([-HW, HD + 3.2], [-14, HD + 3.2], BALCONY + 0.11, 1.05, woodBeam, true)
railing([-HW, HD - 0.3], [-HW, HD + 3.2], BALCONY + 0.11, 1.05, woodBeam)
// Deck support struts and posts down to the stilts.
for (const u of [-HW + 1.5, -19.5, -15.5]) {
  beam(
    'wood',
    woodBeam,
    WOOD,
    new T.Vector3(u, 0.2, HD - 0.1),
    new T.Vector3(u, BALCONY - 0.05, HD + 3.0),
    0.11,
  )
  box('wood', woodDark, PLAIN, u, (BALCONY - 16.5) / 2, HD + 2.9, 0.24, BALCONY + 16.5, 0.24)
}
for (const u of [-6, 2, 10])
  beam(
    'wood',
    woodBeam,
    WOOD,
    new T.Vector3(u, 0.6, HD - 0.1),
    new T.Vector3(u, BALCONY - 0.05, HD + 1.4),
    0.09,
  )
// Props on the supply deck: blue barrel, dark tank, crate.
cylinder('metal', barrelBlue, METAL, -20.2, BALCONY + 0.56, HD + 2.3, 0.3, 0.9, 0, 0, 0, 12)
box('metal', tankGray, METAL, -17.6, BALCONY + 0.5, HD + 2.5, 1.2, 0.8, 0.8)
box('wood', woodLight, BOARDS, -22.2, BALCONY + 0.45, HD + 1.6, 0.8, 0.7, 0.8, 0, 0.3)

// === Windows and doors on the timber facades -------------------------------
const S = HD - inset,
  N = -HD + inset
for (const u of [-12, -8.5, -5, -1.5, 2, 9, 12.5, 16])
  windowAt('S', u, (BALCONY + STORY1) / 2 + 0.15, S, 1.05, 1.25, { warm: u === 2 })
for (const u of [-15.5, -12, -8.5, -5, -1.5, 2, 5.5, 9, 12.5, 16])
  windowAt('S', u, (STORY1 + EAVES) / 2 + 0.1, S, 1.05, 1.25, { warm: u === 9 })
for (const u of [-12, -8, -4, 0, 4, 8, 12, 16]) {
  windowAt('N', u, (BALCONY + STORY1) / 2 + 0.15, N, 1.0, 1.2, { mullions: false })
  windowAt('N', u, (STORY1 + EAVES) / 2 + 0.1, N, 1.0, 1.2, { mullions: false })
}
doorAt('S', -15.5, BALCONY + 1.18, S)
doorAt('S', 6, BALCONY + 1.18, S)
for (const u of [-22, -18.5]) {
  windowAt('S', u, (BALCONY + ANNEX_TOP) / 2 + 0.1, S, 0.95, 1.1, { mullions: false })
  windowAt('N', u, (BALCONY + ANNEX_TOP) / 2 + 0.1, N, 0.95, 1.1, { mullions: false })
}
for (const v of [-2, 2])
  windowAt('W', v, (BALCONY + ANNEX_TOP) / 2 + 0.1, -HW + inset, 0.95, 1.1, { mullions: false })
for (const v of [-3, 0, 3]) {
  windowAt('E', v, (BALCONY + STORY1) / 2 + 0.15, HW - inset, 1.0, 1.2)
  windowAt('E', v, (STORY1 + EAVES) / 2 + 0.1, HW - inset, 1.0, 1.2)
}
for (const v of [-2.5, 2.5])
  windowAt('W', v, (STORY1 + EAVES) / 2 + 0.1, ANNEX_U + inset, 1.0, 1.2, { mullions: false })
for (const v of [-2.5, 2.5])
  windowAt('E', v, (EAVES + TOWER_TOP) / 2, HW - inset, 0.9, 1.1, { mullions: false })
windowAt('S', 20.5, (EAVES + TOWER_TOP) / 2, S, 0.9, 1.1, { mullions: false })
windowAt('N', 20.5, (EAVES + TOWER_TOP) / 2, N, 0.9, 1.1, { mullions: false })

// === External stairs --------------------------------------------------------
// Both flights end at the measured snow line (see the SINK note above).
stair(new T.Vector3(HW + 0.55, BALCONY + 0.05, 5.0), new T.Vector3(HW + 0.55, -1.8, -1.5), 1.05, 1)
for (const v of [2.5, 0]) box('wood', woodDark, PLAIN, HW + 0.55, -2.5, v, 0.2, 7, 0.2)
stair(
  new T.Vector3(-HW - 0.45, BALCONY + 0.05, 8.0),
  new T.Vector3(-HW - 0.45, -3.0, -4.0),
  1.0,
  -1,
)
for (const v of [4, 0, -3.5])
  box('wood', woodDark, PLAIN, -HW - 0.45, (-12 + BALCONY) / 2 - 1.5, v, 0.2, BALCONY + 10.5, 0.2)

// === Foundations -------------------------------------------------------------
// With the SINK above, every plinth bottom sits 2-4 m below the measured snow
// surface, so no under-footprint stilts are needed: the stone base meets the
// snow directly. The tall supply-deck posts (above) provide the stilt look
// where the deck overhangs the slope.

// === Roof furniture ----------------------------------------------------------
// Italian flag and a second club flag on the main ridge.
cylinder('metal', metalDark, METAL, 1, (RIDGE + 15.3) / 2, 0, 0.05, 15.3 - RIDGE, 0, 0, 0, 8)
box('metal', flagGreen, PLAIN, 1.55, 14.95, 0, 1.0, 0.3, 0.03, 0, 0.12)
box('metal', flagWhite, PLAIN, 1.55, 14.63, 0, 1.0, 0.3, 0.03, 0, 0.12)
box('metal', flagRed, PLAIN, 1.55, 14.31, 0, 1.0, 0.3, 0.03, 0, 0.12)
cylinder('metal', metalDark, METAL, -9.5, (RIDGE + 14.3) / 2, 0, 0.045, 14.3 - RIDGE, 0, 0, 0, 8)
box('metal', flagRed, PLAIN, -8.95, 13.9, 0, 0.9, 0.55, 0.03, 0, -0.1)
box('metal', flagWhite, PLAIN, -8.95, 13.9, 0.02, 0.9, 0.18, 0.03, 0, -0.1)
cylinder(
  'metal',
  metalDark,
  METAL,
  20.5,
  (TOWER_RIDGE + 14.1) / 2,
  0,
  0.04,
  14.1 - TOWER_RIDGE,
  0,
  0,
  0,
  8,
)
box('metal', flagRed, PLAIN, 21.0, 13.8, 0, 0.7, 0.4, 0.03, 0, 0.15)
// Antenna masts with cross elements.
for (const [u, h] of [
  [-13, 2.6],
  [6.5, 3.1],
  [15.5, 2.3],
]) {
  cylinder('metal', metalDark, METAL, u, RIDGE + h / 2, 0, 0.045, h, 0, 0, 0, 8)
  box('metal', metalDark, METAL, u, RIDGE + h - 0.35, 0, 0.7, 0.05, 0.05)
  box('metal', metalDark, METAL, u, RIDGE + h - 0.7, 0, 0.5, 0.05, 0.05, 0, Math.PI / 2)
}
// Twin chimney pipes on the north slope.
for (const du of [-0.28, 0.28]) {
  const v = -2.2,
    y = RIDGE - Math.abs(v) * Math.tan(pitch)
  cylinder('metal', metalDark, METAL, -4.5 + du, (y + 13.2) / 2, v, 0.15, 13.2 - y, 0, 0, 0, 10)
  cylinder('metal', metalDark, METAL, -4.5 + du, 13.24, v, 0.21, 0.08, 0, 0, 0, 10)
}
// Mushroom vents on the south slope.
for (const u of [8, 12.5]) {
  const v = 3.0,
    y = RIDGE - v * Math.tan(pitch)
  cylinder('metal', metal, METAL, u, y + 0.25, v, 0.11, 0.5, 0, 0, 0, 8)
  cylinder('metal', metalDark, METAL, u, y + 0.52, v, 0.17, 0.07, 0, 0, 0, 8)
}
// Satellite dish on the annex west wall.
cylinder('metal', metalDark, METAL, -HW + 0.25, 4.9, -2.5, 0.04, 0.7, 0, 0, 0, 8)
cylinder('metal', 0xd8d8d8, METAL, -HW + 0.42, 5.15, -2.5, 0.34, 0.07, 0.9, 0, 0, 12)

// Snow ledge along the north plinth top where drift accumulates.
box('snow', snow, ICE, 0, BALCONY + 0.12, -HD + 0.35, W - 0.4, 0.16, 0.7)

// === Merge and export --------------------------------------------------------
const placeholder = {
  stone: [stone, 0.92, 0],
  wood: [wood, 0.85, 0],
  metal: [metal, 0.45, 0.7],
  glass: [glass, 0.1, 0.1],
  snow: [snow, 0.8, 0],
}
const scene = new T.Scene()
scene.name = 'gnifetti'
let triangles = 0
for (const [name, geometries] of batches) {
  const merged = mergeGeometries(geometries, false)
  if (!merged) throw new Error('Failed to merge ' + name)
  merged.translate(0, -SINK, 0) // sink the whole model into the ridge
  merged.computeBoundingSphere()
  triangles += (merged.index ? merged.index.count : merged.attributes.position.count) / 3
  const [color, roughness, metalness] = placeholder[name] ?? [0xffffff, 0.8, 0]
  const material = new T.MeshStandardMaterial({
    name,
    color,
    roughness,
    metalness,
    vertexColors: true,
  })
  const mesh = new T.Mesh(merged, material)
  mesh.name = 'gnifetti-' + name
  scene.add(mesh)
  for (const g of geometries) g.dispose()
}

const exporter = new GLTFExporter()
const glb = await exporter.parseAsync(scene, { binary: true })
writeFileSync('assets/huts/gnifetti.glb', Buffer.from(glb))
console.log(
  `gnifetti.glb: ${Buffer.from(glb).length} bytes, ${triangles} triangles,`,
  [...batches.keys()].join(', '),
)
