// @ts-check
// Garment gathering, female fit tailoring, per-bone geometry baking, and rig template cache.
import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import {
  add,
  buildHeadAndHelmet,
  buildLimbsAndPole,
  buildSkiAndBoot,
  buildTorsoAndPack,
  group,
  part,
  right,
  sharedGeometries,
  up,
  V,
} from './skier-parts.js'
import { buildBackpack } from './skier-pack.js'
import { fabric, slots, specs, wardrobe } from './skier-wardrobe.js'

export { add, fabric, group, right, up, V, wardrobe }

// skiSink moved to src/sim/debug-state.js (debugState.skiSink) so it can be
// adjusted live from the Debug settings panel for visual testing.

export const fits = {
  male: { shoulder: 0.203, hip: 0.091, height: 1 },
  female: { shoulder: 0.181, hip: 0.098, height: 0.94 },
}

// Gather shell fabric at the elbow, cuff and knee. Positions are local to
// each garment piece. Leave the end rings intact at the articulated joints.
function gather(geometry, name) {
  const spec = {
    Sleeve: [0.335, 0.06],
    Cuff: [0.3, 0.22],
    Pants: [0.45, 0.085],
    Calf: [0.425, 0.32],
    Jacket: [0.55, 0.105],
  }[name]
  if (!spec) return geometry
  const g = geometry.clone(),
    p = g.attributes.position
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i),
      a = Math.atan2(z, x)
    const blend =
      T.MathUtils.smoothstep(y, 0, 0.04) * (1 - T.MathUtils.smoothstep(y, spec[0] - 0.04, spec[0]))
    const fold =
      69 * y +
      0.74 * Math.sin(4 * a - 21 * y) +
      2.7 * Math.sin(a * 2 + 8 * y) +
      1.4 * Math.cos(a * 3 - 5 * y)
    const compression = Math.exp(-90 * (y - spec[1]) ** 2)
    const pinch = 0.022 * Math.sin(fold) - 0.018 * Math.max(0, Math.cos(fold + 0.45)) ** 4
    const scale = 1 + blend * (pinch * compression + 0.005 * Math.sin(6 * a + 13 * y))
    p.setXYZ(i, x * scale, name === 'Jacket' && y < 0 ? y * 0.64 : y, z * scale)
  }
  // Soften the short ripples already present in the GLB. Average across
  // connected faces in the cross-section only, preserving length and cuffs.
  if (g.index) {
    const sum = new Float32Array(p.count * 3)
    const indices = g.index.array
    for (let pass = 0; pass < 4; pass++) {
      sum.fill(0)
      for (let j = 0; j < indices.length; j++) {
        const i = indices[j] * 3
        const neighbor = indices[j % 3 === 2 ? j - 2 : j + 1]
        sum[i] += p.getX(neighbor)
        sum[i + 1]++
        sum[i + 2] += p.getZ(neighbor)
      }
      for (let i = 0; i < p.count; i++) {
        const n = sum[3 * i + 1],
          y = p.getY(i)
        if (!n || y <= 0 || y >= spec[0]) continue
        p.setX(i, T.MathUtils.lerp(p.getX(i), sum[3 * i] / n, 0.58))
        p.setZ(i, T.MathUtils.lerp(p.getZ(i), sum[3 * i + 2] / n, 0.58))
      }
    }
  }
  g.computeVertexNormals()
  return g
}

function copyVec3(attr) {
  const arr = new Float32Array(attr.count * 3)
  for (let i = 0; i < attr.count; i++) {
    arr[i * 3] = attr.getX(i)
    arr[i * 3 + 1] = attr.getY(i)
    arr[i * 3 + 2] = attr.getZ(i)
  }
  return new T.BufferAttribute(arr, 3)
}

function bakeGeometry(sourceGeo, matrix, spec) {
  const g = new T.BufferGeometry()
  const posAttr = sourceGeo.attributes.position
  const count = posAttr.count
  g.setAttribute('position', copyVec3(posAttr))
  if (sourceGeo.attributes.normal) g.setAttribute('normal', copyVec3(sourceGeo.attributes.normal))
  if (sourceGeo.index) {
    const src = sourceGeo.index
    const idx = count > 65535 ? new Uint32Array(src.count) : new Uint16Array(src.count)
    for (let i = 0; i < src.count; i++) idx[i] = src.getX(i)
    g.setIndex(new T.BufferAttribute(idx, 1))
  } else {
    const idx = count > 65535 ? new Uint32Array(count) : new Uint16Array(count)
    for (let i = 0; i < count; i++) idx[i] = i
    g.setIndex(new T.BufferAttribute(idx, 1))
  }
  if (!g.attributes.normal) g.computeVertexNormals()
  if (matrix) g.applyMatrix4(matrix)
  if (spec.kind === 'shell') {
    const y = new Float32Array(count)
    for (let i = 0; i < count; i++) {
      const h = posAttr.getY(i)
      y[i] = spec.name === 'Sleeve' ? h + 0.14 : spec.name === 'Cuff' ? h - 0.16 : h
    }
    g.setAttribute('panelY', new T.BufferAttribute(y, 1))
  } else if (spec.kind === 'cloth' || spec.kind === 'solid') {
    g.setAttribute(
      'kitSlot',
      new T.BufferAttribute(new Uint8Array(count).fill(slots.indexOf(spec.tint) + 1), 1),
    )
  }
  if (spec.kind === 'solid') {
    const col = new Float32Array(count * 3),
      surf = new Float32Array(count * 2)
    const { r, g: gg, b } = spec.color,
      { roughness, metalness } = spec
    for (let i = 0; i < count; i++) {
      col[i * 3] = r
      col[i * 3 + 1] = gg
      col[i * 3 + 2] = b
      surf[i * 2] = roughness
      surf[i * 2 + 1] = metalness
    }
    g.setAttribute('color', new T.BufferAttribute(col, 3))
    g.setAttribute('surface', new T.BufferAttribute(surf, 2))
  } else if (spec.kind === 'cloth') {
    const col = new Float32Array(count * 3),
      ld = new Float32Array(count)
    const { r, g: gg, b } = spec.color,
      { load } = spec
    for (let i = 0; i < count; i++) {
      col[i * 3] = r
      col[i * 3 + 1] = gg
      col[i * 3 + 2] = b
      ld[i] = load
    }
    g.setAttribute('color', new T.BufferAttribute(col, 3))
    g.setAttribute('clothLoad', new T.BufferAttribute(ld, 1))
  }
  return g
}

// Fit the shell, seams and webbing together after merging. Keep a wider
// hem, draw in the waist and narrow the shoulder yoke and sleeves.
function tailor(g, key) {
  if (key.startsWith('arm_') || key.startsWith('fore_')) g.scale(0.9, 1, 0.92)
  if (key === 'head') g.scale(0.95, 1, 0.98)
  if (key !== 'body') return
  const { position: p, normal: n } = g.attributes,
    v = V()
  function width(y, z) {
    const waist = 0.065 * Math.exp(-((y - 0.205) ** 2) / 0.008)
    const shell = 0.89 + 0.17 * (1 - T.MathUtils.smoothstep(y, 0, 0.18)) - waist
    return T.MathUtils.lerp(shell, 0.94, T.MathUtils.smoothstep(z, 0.08, 0.2))
  }
  // Transform the original smooth normals with the local inverse transpose.
  // Recomputing them from split faces loses the stitching at UV seams.
  const h = 0.0001
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i),
      w = width(y, z)
    const dy = (width(y + h, z) - width(y - h, z)) / (2 * h)
    const dz = (width(y, z + h) - width(y, z - h)) / (2 * h)
    const nx = n.getX(i) / w
    v.set(nx, n.getY(i) - nx * x * dy, n.getZ(i) - nx * x * dz).normalize()
    n.setXYZ(i, v.x, v.y, v.z)
    p.setX(i, x * w)
  }
}

// Approximate soft contact shadows in bone space once, before the rig is
// animated. The shoulder straps and belts move with the torso on both fits.
function shadeFabric(g, key, kind) {
  const { position: p, normal: n } = g.attributes
  const shade = new Uint8Array(p.count)
  const falloff = (distance, width) => Math.exp(-((distance / width) ** 2))
  for (let i = 0; i < p.count; i++) {
    const x = Math.abs(p.getX(i)),
      y = p.getY(i),
      z = p.getZ(i)
    let light = 1
    if (key === 'body') {
      if (kind === 'shell') {
        const strap =
          0.115 +
          0.03 * T.MathUtils.smoothstep(y, 0.39, 0.53) +
          0.041 * (1 - T.MathUtils.smoothstep(y, 0.08, 0.23))
        const front = T.MathUtils.smoothstep(-z, 0.035, 0.1)
        light *= 1 - 0.56 * front * falloff(x - strap, 0.04)
        light *= 1 - 0.45 * front * falloff(y - 0.36, 0.019)
        light *= 1 - 0.57 * falloff(y - 0.071, 0.038)
        light *= 1 - 0.31 * front * falloff(x, 0.012)
        light *= 1 - 0.47 * T.MathUtils.smoothstep(z, 0.035, 0.13)
      } else if (z > 0.29) {
        // Recessed front pocket, lid overhang and compression webbing.
        light *= 1 - 0.45 * falloff(y - 0.442, 0.027)
        light *= 1 - 0.32 * falloff(x - 0.109, 0.021)
        light *= 1 - 0.31 * falloff(y - 0.179, 0.018)
      } else if (y < 0) {
        light *= 1 - 0.55 * T.MathUtils.smoothstep(y, -0.16, -0.055)
      }
    } else if (key === 'head') {
      light *= 1 - 0.55 * T.MathUtils.smoothstep(y, 0.065, 0.114)
    } else if (key.startsWith('thigh_')) {
      light *= 1 - 0.5 * T.MathUtils.smoothstep(y, 0.29, 0.45)
    } else if (key.startsWith('arm_')) {
      const inner = key === 'arm_1' ? -n.getX(i) : n.getX(i)
      light *= 1 - 0.47 * Math.max(0, inner) * T.MathUtils.smoothstep(y, 0, 0.24)
    }
    shade[i] = Math.round(255 * light)
  }
  g.setAttribute('shade', new T.BufferAttribute(shade, 1, true))
}

const rigTemplates = { male: new WeakMap(), female: new WeakMap() }

export function buildRigTemplate(library, sex) {
  const cached = rigTemplates[sex].get(library)
  if (cached) return cached
  const garments = new Map(),
    ownedGarments = new Set()
  function cloth(p, name, spec, ...args) {
    if (!garments.has(name)) {
      const src = library.getObjectByName(name).geometry
      const gathered = gather(src, name)
      garments.set(name, gathered)
      if (gathered !== src) ownedGarments.add(gathered)
    }
    return part(
      p,
      garments.get(name),
      spec === specs.shell ? { ...specs.shell, name } : spec,
      ...args,
    )
  }

  const root = new T.Group()
  const base = group(root),
    body = group(base),
    head = group(body, 0, 0.564, -0.032)

  buildTorsoAndPack(body, cloth)
  buildHeadAndHelmet(body, head, cloth, sex)

  const boneEntries = [
    ['body', body],
    ['head', head],
  ]
  for (const s of [-1, 1]) {
    const { ski, boot } = buildSkiAndBoot(base, s)
    const { thigh, shin, kneecap, arm, fore, hand, pole } = buildLimbsAndPole(base, s, cloth)
    boneEntries.push(
      ['ski_' + s, ski],
      ['boot_' + s, boot],
      ['thigh_' + s, thigh],
      ['shin_' + s, shin],
      ['kneecap_' + s, kneecap],
      ['arm_' + s, arm],
      ['fore_' + s, fore],
      ['hand_' + s, hand],
      ['pole_' + s, pole],
    )
  }

  root.updateMatrixWorld(true)
  const boneSet = new Set(boneEntries.map(([, node]) => node))
  const glbGeos = new Set(garments.values())
  const invBone = new T.Matrix4(),
    rel = new T.Matrix4()
  const bones = {}
  for (const [key, boneNode] of boneEntries) {
    invBone.copy(boneNode.matrixWorld).invert()
    const buckets = new Map()
    const collect = (node) => {
      for (const child of node.children) {
        if (boneSet.has(child)) continue
        if (child.isMesh) {
          const spec = child.userData.spec
          rel.multiplyMatrices(invBone, child.matrixWorld)
          const baked = bakeGeometry(child.geometry, rel, spec)
          let list = buckets.get(spec.kind)
          if (!list) {
            list = []
            buckets.set(spec.kind, list)
          }
          list.push(baked)
          if (!sharedGeometries.has(child.geometry) && !glbGeos.has(child.geometry))
            child.geometry.dispose()
        }
        collect(child)
      }
    }
    collect(boneNode)
    const entries = []
    for (const [kind, list] of buckets) {
      const geometry = list.length > 1 ? mergeGeometries(list, false) : list[0]
      if (list.length > 1) for (const g of list) g.dispose()
      if (kind === 'shell' || kind === 'cloth') shadeFabric(geometry, key, kind)
      if (sex === 'female') tailor(geometry, key)
      geometry.computeBoundingBox()
      geometry.computeBoundingSphere()
      // Accent-only piping/zipper meshes on limbs are hidden on distant companions.
      const detailOnly = kind === 'solid' && (key.startsWith('thigh_') || key.startsWith('arm_'))
      entries.push({ geometry, kind, detailOnly, key, index: entries.length })
    }
    bones[key] = entries
  }
  for (const g of ownedGarments) g.dispose()
  const template = { bones }
  rigTemplates[sex].set(library, template)
  return template
}

// Bake the detachable pack with the same attributes and materials as the
// gameplay rig, then center it on a ground plane for the isolated Studio view.
export function buildBackpackPreview(look) {
  const source = new T.Group()
  buildBackpack(source)
  source.updateMatrixWorld(true)
  const buckets = new Map(),
    sourceGeometries = new Set()
  source.traverse((child) => {
    if (!child.isMesh) return
    const spec = child.userData.spec,
      baked = bakeGeometry(child.geometry, child.matrixWorld, spec)
    sourceGeometries.add(child.geometry)
    let list = buckets.get(spec.kind)
    if (!list) {
      list = []
      buckets.set(spec.kind, list)
    }
    list.push(baked)
  })

  const model = new T.Group(),
    bounds = new T.Box3(),
    materials = wardrobe(look)
  for (const [kind, list] of buckets) {
    const geometry = list.length > 1 ? mergeGeometries(list, false) : list[0]
    if (list.length > 1) for (const g of list) g.dispose()
    if (kind === 'cloth' || kind === 'shell') shadeFabric(geometry, 'body', kind)
    if (look.sex === 'female') tailor(geometry, 'body')
    geometry.computeBoundingBox()
    bounds.union(geometry.boundingBox)
    const mesh = add(model, new T.Mesh(geometry, materials[kind]))
    mesh.userData.kind = kind
  }
  const size = bounds.getSize(new T.Vector3()),
    center = bounds.getCenter(new T.Vector3())
  for (const mesh of model.children) {
    mesh.geometry.translate(-center.x, -bounds.min.y, -center.z)
    mesh.geometry.computeBoundingBox()
    mesh.geometry.computeBoundingSphere()
  }
  model.userData.feature = 'ski-touring-backpack-preview'
  model.userData.frame = {
    size: size.y,
    width: Math.max(size.x, size.z),
    targetY: size.y * 0.5,
  }
  for (const geometry of sourceGeometries) if (!sharedGeometries.has(geometry)) geometry.dispose()
  return model
}
