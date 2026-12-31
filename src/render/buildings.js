// @ts-check
import * as T from 'three'
import { hutMaterials, hutModelMaterials } from './hut-materials.js'
import { placeHutModel } from './hut-model.js'

const beams = 0x523528,
  edge = 0x382a27,
  snow = 0xffffff,
  iron = 0x606465
const plain = 0,
  wood = 1,
  boards = 2,
  stone = 3,
  plaster = 4,
  glass = 5,
  ice = 6,
  warm = 7,
  metal = 8
const pick = (list, n) => list[Math.floor(n * list.length)]

function gableGeometry() {
  const g = new T.BoxGeometry(1, 1, 1, 1, 1, 2),
    p = g.attributes.position
  for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) > 0 ? 1 - 2 * Math.abs(p.getZ(i)) : 0)
  g.computeVertexNormals()
  return g
}

// A continuous mantle over both roof slopes, with a soft ridge and rolled lip.
function mantleGeometry() {
  const g = new T.BoxGeometry(1, 1, 1, 8, 2, 10),
    p = g.attributes.position
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i),
      v = p.getZ(i),
      t = p.getY(i) + 0.5
    const e = Math.max(Math.abs(u), Math.abs(v)) * 2
    const lip = T.MathUtils.smoothstep(e, 0.85, 1)
    const drift = 0.018 * Math.sin(13 * u + 5 * v) + 0.012 * Math.cos(21 * v - 8 * u)
    const roll =
      1 -
      0.018 * (2 * t - 1) ** 2 +
      lip * (0.003 * Math.cos(27 * u + 11 * v) + 0.0018 * Math.sin(28 * v))
    p.setXYZ(
      i,
      u * roll,
      1 - Math.hypot(2 * v, 0.045) + 0.185 * t + drift * (0.4 + t) - 0.045 * lip * t,
      v * roll,
    )
  }
  g.computeVertexNormals()
  return g
}

// Soften the snow over sills, chimney caps and balcony rails.
function ledgeGeometry() {
  const g = new T.BoxGeometry(1, 1, 1, 4, 1, 3)
  const p = g.attributes.position
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i),
      v = p.getZ(i),
      t = p.getY(i) + 0.5
    const edgeDist = Math.max(Math.abs(u), Math.abs(v)) * 2
    const lip = T.MathUtils.smoothstep(edgeDist, 0.66, 1)
    p.setXYZ(
      i,
      u * (1 - 0.024 * t * t),
      t * (1.15 - 0.27 * lip + 0.08 * Math.sin(u * 11 + v * 5)) - 0.5,
      v * (1 - 0.085 * t * t),
    )
  }
  g.computeVertexNormals()
  return g
}

// Share base vertex and index buffers across tiles while keeping per-mesh
// instanced attributes (finish, site) isolated on each BufferGeometry wrapper.
function deriveGeometry(base) {
  const g = new T.BufferGeometry()
  if (base.index) g.setIndex(base.index)
  for (const [name, attr] of Object.entries(base.attributes)) g.setAttribute(name, attr)
  if (base.boundingSphere) g.boundingSphere = base.boundingSphere.clone()
  return g
}

export function profile(sample, [x, z, w, d, a]) {
  const c = Math.cos(a),
    s = Math.sin(a)
  const seed = Math.abs(Math.sin(x * 5.79 + z * 2.7 + w * 1.23 + d) * 319.71) % 1
  const ground = (u, v) => sample(x + c * u - s * v, z + s * u + c * v)
  const corners = [
    ground(-w / 2, -d / 2),
    ground(w / 2, -d / 2),
    ground(-w / 2, d / 2),
    ground(w / 2, d / 2),
  ]
  const bottom = Math.min(...corners) - 0.6,
    floor = Math.max(...corners) + 0.21
  const lodge = w * d > 150,
    levels = lodge ? 2 : 1,
    storey = w * d < 32 ? 2.45 : 2.79,
    h = storey * levels
  const eaves = floor + h,
    pitch = Math.atan(Math.min(0.55, 6 / d, 0.39 + seed * 0.16))
  return {
    c,
    s,
    seed,
    ground,
    bottom,
    floor,
    lodge,
    h,
    levels,
    storey,
    eaves,
    pitch,
    rise: (Math.tan(pitch) * d) / 2,
    over: Math.min(0.83, d * 0.16),
  }
}

// Project the roof silhouette onto the moving ground-shadow atlas. Intersect
// the sunlight ray with the DEM so a downhill shadow reaches farther.
export function buildingShadows(ctx, tour, sun, origin) {
  for (const footprint of tour.resort.buildings) {
    const [x, z, w, d, a] = footprint,
      u = x - origin.x,
      v = z - origin.y
    if (Math.abs(u) > 210 || Math.abs(v) > 210) continue
    const { c, s, eaves, rise, over } = profile(tour.sample, footprint)
    ctx.setTransform(4, 0, 0, 4, 512 + 4 * u, 512 + 4 * v)
    ctx.rotate(a)
    for (const margin of [1.2, 0.7, 0.35]) {
      ctx.fillStyle = 'rgba(0,0,0,.24)'
      ctx.fillRect(-w / 2 - margin, -d / 2 - margin, w + 2 * margin, d + 2 * margin)
    }
    ctx.setTransform(4, 0, 0, 4, 512 + 4 * u, 512 + 4 * v)
    const points = []
    for (const i of [-1, 1])
      for (const j of [-1, 0, 1]) {
        const dx = i * (w / 2 + over),
          dz = j * (d / 2 + over)
        const X = c * dx - s * dz,
          Z = s * dx + c * dz
        const y = eaves + (j === 0 ? rise : 0)
        let lo = 0,
          hi = 70
        for (let k = 0; k < 9; k++) {
          const t = (hi + lo) / 2
          if (y - t * sun.y > tour.sample(x + X - t * sun.x, z + Z - t * sun.z)) lo = t
          else hi = t
        }
        points.push([X, Z], [X - lo * sun.x, Z - lo * sun.z])
      }
    points.sort((a, b) => a[0] - b[0] || a[1] - b[1])
    ctx.beginPath()
    for (let i = 0; i < 2; i++) {
      const chain = []
      for (const p of points) {
        while (chain.length > 1) {
          const a = chain.at(-2),
            b = chain.at(-1)
          if ((b[0] - a[0]) * (p[1] - a[1]) > (b[1] - a[1]) * (p[0] - a[0])) break
          chain.pop()
        }
        chain.push(p)
      }
      for (const p of chain) ctx.lineTo(...p)
      points.reverse()
    }
    ctx.fillStyle = 'rgba(0,0,0,.82)'
    ctx.fill()
  }
}

export function buildings(tour, maps) {
  const {
    sample,
    resort: { buildings: footprints },
  } = tour
  const root = new T.Group(),
    materials = hutMaterials(tour, maps),
    modelMaterials = tour.hutModels ? hutModelMaterials(maps, materials.sky) : null,
    part = new T.Object3D()
  const finishMaterial = [
    materials.wood,
    materials.wood,
    materials.wood,
    materials.stone,
    materials.plaster,
    materials.glass,
    materials.snow,
    materials.glass,
    materials.metal,
  ]
  const baseBox = new T.BoxGeometry(),
    baseGable = gableGeometry()
  const baseMantle = mantleGeometry(),
    baseLedge = ledgeGeometry()
  for (const g of [baseBox, baseGable, baseMantle, baseLedge]) g.computeBoundingSphere()
  const heavyTile = 640,
    lightTile = 1280
  const heavyTiles = new Map(),
    lightTiles = new Map(),
    tiles = new Map()
  const bucket = (map, key, init) => {
    let entry = map.get(key)
    if (!entry) {
      entry = init()
      map.set(key, entry)
    }
    return entry
  }
  function batch(parts, baseGeometry, name, material, castShadow = true) {
    const geometry = deriveGeometry(baseGeometry)
    const mesh = new T.InstancedMesh(geometry, material, parts.length)
    const finish = new Float32Array(parts.length),
      site = new Float32Array(parts.length * 4)
    parts.forEach(([matrix, color, kind, height, dx, dz, row], i) => {
      mesh.setMatrixAt(i, matrix)
      mesh.setColorAt(i, new T.Color(color))
      finish[i] = kind
      site.set([height, dx, dz, row], i * 4)
    })
    geometry.setAttribute('finish', new T.InstancedBufferAttribute(finish, 1))
    geometry.setAttribute('site', new T.InstancedBufferAttribute(site, 4))
    mesh.name = name
    mesh.castShadow = castShadow
    mesh.receiveShadow = true
    mesh.computeBoundingSphere()
    return mesh
  }
  // Group by physical material within each existing visibility block.
  // Child batches share the timber batch's transform and distance cutoff.
  function fittings(parts, name, castShadow = true) {
    const groups = new Map()
    for (const entry of parts) {
      const m = finishMaterial[entry[2]]
      if (!groups.has(m)) groups.set(m, [])
      groups.get(m).push(entry)
    }
    const timber = batch(groups.get(materials.wood), baseBox, name, materials.wood, castShadow)
    for (const [m, items] of groups) {
      if (m === materials.wood) continue
      const shape = m === materials.snow ? baseLedge : baseBox
      timber.add(batch(items, shape, name + ' · ' + m.name, m, castShadow))
    }
    return timber
  }
  for (const [row, [x, z, w, d, a]] of footprints.entries()) {
    // Prebuilt GLB models replace the procedural generation for their row.
    if (tour.hutModels?.has(row)) continue
    const {
      c,
      s,
      seed,
      ground,
      bottom,
      floor,
      lodge,
      h,
      levels,
      storey,
      eaves,
      pitch,
      rise,
      over,
    } = profile(sample, [x, z, w, d, a])
    // Approximate the local snow line across every face using one plane
    // through the footprint. A downhill foundation can be several metres tall.
    const dx = (sample(x + w / 2, z) - sample(x - w / 2, z)) / w
    const dz = (sample(x, z + d / 2) - sample(x, z - d / 2)) / d
    const base = sample(x, z)
    const wall = pick([0x996141, 0x88573a, 0x78472f, 0xa46e49], seed)
    const shutters = pick([0x31534a, 0x873a30, 0x416456, 0x4c6066], seed)
    const heavy = bucket(
      heavyTiles,
      Math.round(x / heavyTile) + ',' + Math.round(z / heavyTile),
      () => ({ shells: [], caps: [] }),
    )
    const light = bucket(
      lightTiles,
      Math.round(x / lightTile) + ',' + Math.round(z / lightTile),
      () => ({ shells: [], gables: [] }),
    )
    const detail = bucket(tiles, Math.round(x / 160) + ',' + Math.round(z / 160), () => [])
    const shells = heavy.shells,
      gables = light.gables,
      caps = heavy.caps
    const front = ground(0, d / 2) >= ground(0, -d / 2) ? 1 : -1
    function put(list, u, y, v, width, height, depth, color, kind = plain, tilt = 0, turn = 0) {
      part.position.set(x + c * u - s * v, y, z + s * u + c * v)
      part.scale.set(width, height, depth)
      part.rotation.set(tilt, -a - turn, 0, 'YXZ')
      part.updateMatrix()
      const heightAboveSnow = y - base - dx * (part.position.x - x) - dz * (part.position.z - z)
      const target =
        list === shells && finishMaterial[kind] !== materials.wood ? light.shells : list
      target.push([
        part.matrix.clone(),
        color,
        kind,
        heightAboveSnow,
        dx,
        dz,
        (row + 0.5) / footprints.length,
      ])
    }
    const plinth = floor + 0.36
    put(shells, 0, (bottom + plinth) / 2, 0, w + 0.12, plinth - bottom, d + 0.12, 0x94877a, stone)
    put(shells, 0, floor + h / 2, 0, w, h, d, lodge ? 0xe9dcc3 : wall, lodge ? plaster : wood)
    if (lodge) put(shells, 0, eaves - storey / 2, 0, w + 0.08, storey, d + 0.08, wall, wood)
    put(gables, 0, eaves, 0, w + 0.02, rise, d, wall, boards)
    const half = d / 2 + over,
      roofWidth = w + over * 2,
      run = half / Math.cos(pitch)
    put(
      caps,
      0,
      eaves - over * Math.tan(pitch) + 0.1,
      0,
      roofWidth + 0.22,
      half * Math.tan(pitch),
      half * 2 + 0.24,
      snow,
      ice,
    )
    for (const sign of [-1, 1]) {
      const mid = eaves + rise - (half * Math.tan(pitch)) / 2
      put(shells, 0, mid, (sign * half) / 2, roofWidth, 0.19, run + 0.055, edge, wood, sign * pitch)
      put(
        detail,
        0,
        eaves - over * Math.tan(pitch) - 0.04,
        sign * half,
        roofWidth + 0.08,
        0.28,
        0.11,
        beams,
        wood,
      )
      const rafters = Math.ceil(w / 0.86)
      for (let j = 0; j <= rafters; j++)
        put(
          detail,
          (j / rafters - 0.5) * w,
          mid - 0.14,
          (sign * half) / 2,
          0.115,
          0.18,
          run,
          beams,
          wood,
          sign * pitch,
        )
      for (const end of [-1, 1]) {
        put(
          detail,
          end * (w / 2 - 0.05),
          floor + h / 2,
          (sign * d) / 2,
          0.21,
          h,
          0.23,
          beams,
          boards,
        )
        put(
          detail,
          (end * roofWidth) / 2,
          mid - 0.065,
          (sign * half) / 2,
          0.12,
          0.32,
          run + 0.12,
          wall,
          wood,
          sign * pitch,
        )
      }
    }
    if (w > 3.8) {
      const u = 0.26 * w,
        v = -0.15 * d,
        y = eaves + rise
      put(shells, u, y + 0.1, v, 0.62, 2.1 + 0.6 * rise, 0.63, 0xa59584, stone)
      const top = y + 1.15 + 0.3 * rise
      put(detail, u, top, v, 0.82, 0.12, 0.83, iron, metal)
      put(detail, u, top + 0.085, v, 0.85, 0.075, 0.86, snow, ice)
      put(detail, u, top + 0.24, v, 0.29, 0.36, 0.29, iron, metal)
      put(detail, u, top + 0.45, v, 0.46, 0.085, 0.46, iron, metal)
    }
    // Place each facade in a local frame, including the two gable ends.
    for (let side = 0; side < 4; side++) {
      const sign = side % 2 ? -1 : 1,
        end = side >= 2
      const length = end ? d : w,
        offset = (end ? w : d) / 2
      const turn = end ? (-sign * Math.PI) / 2 : sign < 0 ? Math.PI : 0
      function face(list, u, y, v, width, height, depth, color, kind) {
        const outward = sign * (offset + v)
        put(
          list,
          end ? outward : sign * u,
          y,
          end ? -sign * u : outward,
          width,
          height,
          depth,
          color,
          kind,
          0,
          turn,
        )
      }
      const entrance = !end && sign === front
      const count = Math.max(1, Math.min(11, Math.floor(length / 2.42)))
      if (length < 1.6) continue
      for (let level = 0; level < levels; level++) {
        const sill = floor + storey * level
        face(detail, 0, sill + storey - 0.19, 0.06, length + 0.14, 0.21, 0.17, beams, wood)
        for (let i = 0; i < count; i++) {
          const u = length * ((i + 0.5) / count - 0.5)
          if (entrance && level === 0 && i === Math.floor(count / 2)) {
            face(shells, u, sill + 1.02, 0.08, 1.27, 2.2, 0.19, edge)
            face(detail, u, sill + 1, 0.19, 1.02, 2.02, 0.095, 0x915935, boards)
            for (const y of [0.27, 1.35])
              face(detail, u, sill + y, 0.245, 0.98, 0.068, 0.035, iron, metal)
            face(detail, u + 0.37, sill + 0.98, 0.26, 0.085, 0.24, 0.048, iron, metal)
            face(detail, u + 0.31, sill + 1.03, 0.31, 0.19, 0.05, 0.085, 0xd1ad6a, metal)
            face(detail, u, sill + 1.67, 0.25, 0.49, 0.33, 0.045, 0x243b4e, warm)
            for (let j = 0; j < 3; j++)
              face(
                detail,
                u,
                sill - 0.09 - j * 0.15,
                0.22 + j * 0.31,
                1.55,
                0.18,
                0.38,
                0x74675b,
                stone,
              )
            continue
          }
          const y = sill + 1.43
          face(shells, u, y, 0.075, 1.21, 1.37, 0.14, edge)
          face(
            detail,
            u,
            y,
            0.155,
            1,
            1.13,
            0.055,
            0x304356,
            (i + side + level) % 5 === 0 ? warm : glass,
          )
          for (const k of [-1, 1]) {
            face(detail, u + k * 0.508, y, 0.179, 0.064, 1.2, 0.068, 0xc3ac88, boards)
            face(detail, u, y + k * 0.568, 0.18, 1.04, 0.064, 0.067, 0xc3ac88, wood)
          }
          face(detail, u, y, 0.193, 0.055, 1.15, 0.048, 0xe3d2b3)
          face(detail, u, y + 0.16, 0.198, 1.04, 0.055, 0.048, 0xe3d2b3)
          face(detail, u, y - 0.69, 0.16, 1.39, 0.105, 0.35, beams)
          face(detail, u, y - 0.61, 0.251, 1.34, 0.073, 0.19, snow, ice)
          if (length / count > 2.3)
            for (const k of [-1, 1]) {
              face(detail, u + k * 0.86, y, 0.105, 0.42, 1.29, 0.085, shutters, boards)
              for (const m of [-1, 1]) {
                face(detail, u + k * 0.86, y + m * 0.43, 0.16, 0.44, 0.066, 0.044, iron, metal)
                face(detail, u + k * 0.68, y + m * 0.43, 0.19, 0.038, 0.105, 0.04, iron, metal)
              }
            }
        }
      }
      if (end && rise > 0.94) {
        face(detail, 0, eaves + rise * 0.36, 0.035, 0.61, 0.54, 0.11, edge)
        for (let i = -1; i <= 1; i++)
          face(detail, 0, eaves + rise * 0.36 + i * 0.13, 0.103, 0.58, 0.055, 0.07, wall)
      }
      if (lodge && !end) {
        const y = floor + storey
        face(shells, 0, y, 0.55, length + 0.28, 0.22, 1.26, beams, wood)
        face(detail, 0, y + 0.142, 0.62, length + 0.22, 0.084, 1.1, snow, ice)
        face(detail, 0, y + 1.04, 1.12, length + 0.24, 0.125, 0.18, edge)
        face(detail, 0, y + 1.14, 1.12, length + 0.28, 0.09, 0.19, snow, ice)
        const bars = Math.ceil(length / 0.21)
        for (let j = 0; j <= bars; j++)
          face(detail, length * (j / bars - 0.5), y + 0.54, 1.12, 0.128, 0.94, 0.085, wall, boards)
        for (const k of [-1, 1]) {
          face(detail, (k * length) / 2, y + 0.57, 0.55, 0.13, 0.92, 1.09, wall, wood)
          face(detail, (k * length) / 2, y + 1.04, 0.55, 0.16, 0.14, 1.16, edge)
          face(detail, (k * length) / 2, y + 1.14, 0.55, 0.175, 0.091, 1.13, snow, ice)
        }
      }
    }
  }
  for (const { shells, caps } of heavyTiles.values()) {
    root.add(
      batch(shells, baseBox, 'Facades', materials.wood),
      batch(caps, baseMantle, 'Roof snow', materials.snow),
    )
  }
  for (const { shells, gables } of lightTiles.values()) {
    const groups = new Map()
    for (const entry of shells) {
      const m = finishMaterial[entry[2]]
      if (!groups.has(m)) groups.set(m, [])
      groups.get(m).push(entry)
    }
    for (const [m, items] of groups) root.add(batch(items, baseBox, 'Facades · ' + m.name, m))
    root.add(batch(gables, baseGable, 'Gables', materials.wood))
  }
  // Render small fittings only in nearby blocks, also in the free camera.
  // On full maps, Facades + Gables + Roof snow already cast the complete
  // building shadow, so skip shadow casting on fine joinery sub-parts.
  const detailShadow = footprints.length === 1
  for (const parts of tiles.values()) {
    const joinery = fittings(parts, 'Joinery', detailShadow)
    const center = joinery.boundingSphere.center
    const lod = new T.LOD()
    lod.position.copy(center)
    joinery.position.copy(center).negate()
    lod.addLevel(joinery, 0)
    lod.addLevel(new T.Group(), 175 + joinery.boundingSphere.radius, 0.1)
    root.add(lod)
  }
  // Place prebuilt models on their footprints (footprint data, shadows and
  // label anchors stay procedural; only the rendered geometry is replaced).
  if (tour.hutModels)
    for (const [row, model] of tour.hutModels) {
      const footprint = footprints[row]
      if (footprint)
        root.add(
          placeHutModel(model, tour, footprint, row, profile(sample, footprint), modelMaterials),
        )
    }
  return root
}
