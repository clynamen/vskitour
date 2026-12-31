// @ts-check
import * as T from 'three'
import { lodDefaults } from '../../sim/graphics.js'
import { makeRandom } from '../../sim/random.js'
import { firBarkMaterial } from './materials.js'

const { clamp } = T.MathUtils

const leaderLean = [-0.014, 0.019, -0.008]

// Crown silhouette per variant: whorl base height, maximum radius fraction
// and the fade exponent of the crown taper. Shared with branch-push contact
// detection (tour-collisions.js) so the physics agrees with the rendered
// canopy. Variant 3 is a dead snag and carries no crown.
export const crownProfile = [
  { base: 0.16, radius: 0.162, fade: 0.61 },
  { base: 0.22, radius: 0.205, fade: 0.71 },
  { base: 0.14, radius: 0.191, fade: 0.56 },
]

// Identical branch skeletons at every detail level keep the outer silhouette
// stable as the curved branch fans and hanging shoots simplify with distance.
export function fir(variant, lod, lodQuality = lodDefaults) {
  const rand = makeRandom(372 + variant * 257)
  const positions = [],
    colors = [],
    uv = [],
    indices = [],
    snowIndices = [],
    barkIndices = [],
    snowLoads = []
  const whorls = [27, 24, 28][variant],
    profile = crownProfile[variant],
    base = profile.base
  const lean = leaderLean[variant]
  function fan(b, offset, side) {
    const steps = side ? 2 : [0, 4, 1, 1][lod]
    const first = positions.length / 3
    for (let k = 0; k <= steps; k++) {
      const t = k / steps,
        u = offset + t * (1 - offset)
      const a = b.angle + b.bend * u * u
      const radius = 0.003 + b.length * u
      const sag = b.length * b.drop * u * (1.55 - 0.55 * u)
      const h = b.y - sag + b.length * 0.055 * u ** 6
      const width =
        steps === 1
          ? b.length * (0.3 + 0.11 * u) * (lod === 3 ? lodQuality.width3 : 1.28)
          : b.length * (0.12 + 0.32 * Math.sin(Math.PI * u * 0.89))
      for (let j = -1; j <= 1; j++) {
        const lateral = side ? side * width * (0.47 + 0.35 * t) + j * width * 0.16 : j * width
        const down = side
          ? width * (0.25 + 1.23 * t) + j * width * 0.35
          : Math.abs(j) * width * 0.61
        const x = radius * Math.cos(a) - lateral * Math.sin(a) + lean * b.y * b.y
        const z = radius * Math.sin(a) + lateral * Math.cos(a)
        positions.push(x, h - down, z)
        const strip = side ? Math.max(0, b.strip - 1) : b.strip
        uv.push(0.006 + 0.988 * t, 1 - (strip + 0.5 + 0.465 * j) / 4)
        const light = b.light * (0.47 + 0.61 * u) * (side ? 0.73 : j === 0 ? 1.18 : 0.86)
        colors.push(light * 0.96, light, light * 1.04)
        if (k && j > -1) {
          const n = first + 3 * k + j + 1
          indices.push(n - 4, n - 3, n - 1, n - 1, n - 3, n)
        }
      }
    }
  }
  // Closed tapered sections share one white atlas texel with the textured
  // foliage, keeping the bark, needles and snow in one instanced draw.
  function solid(sections, angle, paint, jitter, sides = 6, snow = false, bark = false) {
    const dx = -Math.sin(angle),
      dz = Math.cos(angle),
      target = snow ? snowIndices : bark ? barkIndices : indices
    let prev,
      cum = 0,
      lx,
      ly,
      lz
    for (const [x, y, z, w, h] of sections) {
      if (lx !== undefined) cum += Math.hypot(x - lx, y - ly, z - lz)
      lx = x
      ly = y
      lz = z
      const start = positions.length / 3,
        point = w === 0
      for (let j = 0; j < (point ? 1 : sides); j++) {
        const theta = (2 * Math.PI * j) / sides
        const u = Math.cos(theta),
          v = Math.sin(theta)
        const scale = jitter?.() ?? 1
        const px = x + w * scale * u * dx,
          py = y + h * scale * v,
          pz = z + w * scale * u * dz
        positions.push(px, py, pz)
        colors.push(...paint(point ? 0 : v))
        // Snow cushions sample the granular snow texture projected on XZ;
        // branch wood wraps the bark texture cylindrically (u around,
        // v along the limb); other solids keep the flat white atlas swatch.
        if (snow) uv.push(px * 6, pz * 6)
        else if (bark) uv.push(j / sides, cum * 60)
        else uv.push(0.5, 0.998)
        if (prev === undefined) continue
        const k = (j + 1) % sides
        if (point) {
          for (let m = 0; m < sides; m++) target.push(prev + m, start, prev + ((m + 1) % sides))
        } else if (start === prev + 1) target.push(prev, start + j, start + k)
        else target.push(prev + j, start + j, prev + k, prev + k, start + j, start + k)
      }
      prev = start
    }
  }

  function branch(b, j, i) {
    // Use a separate stream so changing twig density never shifts a whorl.
    const roll = makeRandom(817 + j * 3719 + i * 83 + variant * 13)
    const length = b.length,
      shade = b.light
    function spine(t) {
      const a = b.angle + b.bend * t * t,
        r = 0.003 + length * t
      const y = b.y - length * (b.drop * t * (1.55 - 0.55 * t) - 0.055 * t ** 6)
      return [r * Math.cos(a) + lean * b.y * b.y, y, r * Math.sin(a)]
    }
    // Branch wood modulates the bark map instead of replacing its color.
    const bark = (v) => {
      const s = (0.72 + 0.4 * v) * shade
      return [s, s * 0.96, s * 0.9]
    }
    const snow = (v) => {
      const light = shade * (0.51 + 0.48 * v)
      return [light * (0.77 + 0.16 * v), light * (0.87 + 0.09 * v), light]
    }
    const r = length * 0.019
    solid(
      [
        [...spine(-0.04), 0, 0],
        [...spine(0), r, r],
        [...spine(0.38), r * 0.76, r * 0.76],
        [...spine(0.71), r * 0.43, r * 0.43],
        [...spine(0.98), 0, 0],
      ],
      b.angle,
      bark,
      null,
      6,
      false,
      true,
    )

    function spray(root, a, len, sag, width, strip, load, pendant = false) {
      const c = Math.cos(a),
        s = Math.sin(a)
      const curve = (t) => [
        root[0] + c * len * t,
        root[1] - sag * t * (1.55 - 0.55 * t) + len * 0.09 * t ** 5,
        root[2] + s * len * t,
      ]
      if (!pendant && b.y < 0.85) {
        const radius = len * 0.015
        solid(
          [
            [...root, 0, 0],
            [...curve(0.04), radius, radius],
            [...curve(0.5), radius * 0.61, radius * 0.61],
            [...curve(0.92), 0, 0],
          ],
          a,
          bark,
          null,
          3,
          false,
          true,
        )
      }
      const tilt = (roll() - 0.5) * 0.8
      const start = positions.length / 3
      for (let k = 0; k < 3; k++) {
        const t = k * 0.5,
          [x, y, z] = curve(t)
        for (let side = -1; side <= 1; side++) {
          const across =
            side * width * (0.37 + 0.66 * Math.sin(Math.PI * t) - 0.1 * t) * (0.81 + 0.37 * roll())
          positions.push(
            x - s * across,
            y - Math.abs(across) * 0.74 + tilt * across,
            z + c * across,
          )
          const light = shade * (0.61 + 0.37 * t) * (side === 0 ? 1.13 : 0.77)
          colors.push(0.94 * light, light, 1.04 * light)
          uv.push(0.006 + 0.988 * t, 1 - (strip + 0.5 + 0.465 * side) / 4)
          if (k && side > -1) {
            const n = start + 3 * k + side + 1
            indices.push(n - 4, n - 3, n - 1, n - 1, n - 3, n)
          }
        }
      }
      // Short, independently pitched sprays hang off the lateral forks.
      // Keep the undersides dark where the snow screens the skylight.
      if (!pendant && b.y < 0.85) {
        const hand = roll() < 0.5 ? -1 : 1
        spray(
          curve(0.36 + 0.24 * roll()),
          a + hand * (0.5 + roll()),
          len * (0.21 + 0.23 * roll()),
          len * (0.36 + 0.32 * roll()),
          width * 0.55,
          strip > 1 ? 1 : 0,
          false,
          true,
        )
      }
      if (!load) return
      // An uneven lens of powder sits above the needles. The underside
      // narrows into the fork, leaving the drooping green ends exposed.
      const w = width * (0.38 + 0.22 * roll()),
        h = w * (0.27 + 0.18 * roll())
      const tip = 0.54 + 0.29 * roll()
      const cushion = (t, scale) => {
        const p = curve(t)
        const drift = w * (roll() - 0.5) * 0.49
        p[0] -= s * drift
        p[2] += c * drift
        p[1] += h * (0.05 + 0.45 * roll()) + tilt * drift
        return [...p, w * scale, h * scale]
      }
      const mound = [
        cushion(0.02, 0),
        cushion(0.1, 0.66),
        cushion(0.26 * tip + 0.04, 0.97),
        cushion(0.48 * tip, 1.08),
        cushion(0.66 * tip, 0.86),
        cushion(0.8 * tip, 0.98),
        cushion(0.93 * tip, 0.52),
        cushion(tip, 0),
      ]
      solid(
        mound,
        a,
        (v) => {
          const c = snow(v),
            n = 0.88 + 0.24 * roll()
          return [c[0] * n, c[1] * n, c[2] * n]
        },
        () => 0.6 + 0.8 * roll(),
        7,
        true,
      )
      // One overhanging pocket per loaded lower branch. These are actual
      // points on the mesh, before the tree's scale, rotation and translation.
      const [x, y, z] = mound[6]
      if (!b.marked && y > 0.09 && y < 0.56 && Math.hypot(x, z) > 0.72 * length) {
        snowLoads.push(new T.Vector3(x, y, z))
        b.marked = true
      }
    }
    // A terminal spray and staggered lateral forks break up the tree's
    // profile even from directly underneath the crown.
    spray(
      spine(0.44),
      b.angle + 1.55 * b.bend,
      0.61 * length,
      0.27 * b.drop * length,
      0.158 * length,
      Math.min(2, b.strip),
      b.strip > 0,
    )
    const pairs = b.y > 0.86 ? 2 : 4
    for (let k = 0; k < pairs; k++)
      for (const side of [-1, 1]) {
        const t = 0.07 + (0.72 * (k + roll() * 0.67)) / pairs
        const a = b.angle + b.bend * t * t + side * (0.59 + 0.68 * roll())
        const len = length * (0.34 + 0.23 * roll()) * (1 - 0.46 * t)
        const sag = len * (0.36 + 0.65 * roll())
        const loaded = roll() < [0.07, 0.36, 0.66, 0.9][b.strip]
        spray(spine(t), a, len, sag, len * (0.32 + 0.14 * roll()), loaded ? 2 : 0, loaded)
      }
  }
  for (let j = 0; j < whorls; j++) {
    // Tighter growth near the leader, longer bare stem on older trees.
    const t = 1 - (1 - j / whorls) ** 1.39
    const y = base + (1 - base) * t
    const r = 0.005 + profile.radius * Math.pow(1 - t, profile.fade)
    const count = Math.round(9 - 4 * t + rand() * 2)
    const start = j * 2.39 + rand() * 0.57
    const isTop = j === whorls - 1
    // LOD 2 thins every whorl uniformly instead of dropping alternate whorls,
    // keeping the crown's vertical profile continuous with LOD 1 so the 65 m
    // switch reads as slight thinning rather than missing branch layers.
    // Densities and the LOD 3 card width are live tuning params (lodQuality).
    const keep =
      lod === 2
        ? isTop
          ? Math.min(count, 4)
          : Math.max(2, Math.round(count * lodQuality.keep2))
        : lod === 3
          ? isTop
            ? 2
            : Math.max(2, Math.round(count * lodQuality.keep3))
          : count
    for (let i = 0; i < count; i++) {
      const angle = start + (Math.PI * 2 * (i + 0.33 * rand())) / count
      const b = {
        angle,
        y: y + 0.031 * rand() * (1 - 0.82 * t),
        length: r * (0.69 + 0.48 * rand()),
        drop: 0.26 + 0.32 * rand() + 0.12 * (1 - t),
        bend: (rand() - 0.5) * 0.44,
        strip: Math.min(3, Math.floor(rand() * 3.4 + 0.68 * t + 0.33 * variant)),
        light: 0.74 + rand() * 0.32 + 0.19 * t,
      }
      if (lod === 0) {
        branch(b, j, i)
        continue
      }
      if (lod === 2 && Math.floor((i * keep) / count) === Math.floor(((i - 1) * keep) / count))
        continue
      if (
        lod === 3 &&
        ((!isTop && j % 3 !== 0) ||
          Math.floor((i * keep) / count) === Math.floor(((i - 1) * keep) / count))
      )
        continue
      fan(b, 0, 0)
      if (lod === 1 && t < 0.9) {
        fan(b, 0.17, -1)
        fan(b, 0.28, 1)
      }
    }
  }
  // Bake crown ambient occlusion into the vertex colors: skylight reaches
  // the outer, upper sprays while the inner, lower crown stays shaded. One
  // pass over the finished arrays keeps every LOD and variant consistent,
  // and the darkening also dims the backlit translucency deep in the crown.
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i],
      y = positions[i + 1],
      z = positions[i + 2]
    const t = clamp((y - base) / (1 - base), 0, 1)
    const crownR = 0.005 + 0.19 * Math.pow(1 - t, 0.65)
    const inner = 1 - clamp(Math.hypot(x, z) / crownR, 0, 1)
    const low = 1 - t
    const ao = 1 - 0.5 * inner * (0.3 + 0.7 * low) - 0.2 * low * low
    colors[i] *= ao
    colors[i + 1] *= ao
    colors[i + 2] *= ao
  }
  // Cushion and branch-wood triangles move to the end of the index buffer so
  // they render as geometry groups 1 (snow) and 2 (bark).
  const snowStart = indices.length
  for (const i of snowIndices) indices.push(i)
  const barkStart = indices.length
  for (const i of barkIndices) indices.push(i)
  const g = new T.BufferGeometry()
  g.userData.snowLoads = snowLoads
  g.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  g.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  g.setIndex(indices)
  if (snowIndices.length || barkIndices.length) {
    g.addGroup(0, snowStart, 0)
    if (snowIndices.length) g.addGroup(snowStart, snowIndices.length, 1)
    if (barkIndices.length) g.addGroup(barkStart, barkIndices.length, 2)
  }
  g.computeVertexNormals()
  // Pad the bounds so gust sway at the crown cannot pop at frustum edges.
  g.computeBoundingSphere()
  g.boundingSphere.radius += 0.25
  return g
}

// Refine lathe profiles for the bark displacement map without changing the
// underlying taper. Distant cone LODs deliberately keep their small vertex
// count; nearby trunks need enough rings/segments for a chipped silhouette.
function latheGeometry(points, segments, steps) {
  const refined = []
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i],
      b = points[i + 1]
    for (let j = 0; j < steps; j++) {
      const t = j / steps
      refined.push(new T.Vector2(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t))
    }
  }
  refined.push(points[points.length - 1].clone())
  return new T.LatheGeometry(refined, segments)
}

// Lathe and cone seams duplicate positions for UV continuity. Compute their
// normals together so the photo detail does not reveal a hard lighting seam;
// the UV attributes themselves remain untouched for bark mapping.
function smoothTrunkNormals(geometry) {
  geometry.computeVertexNormals()
  const positions = geometry.attributes.position,
    normals = geometry.attributes.normal
  const groups = new Map()
  for (let i = 0; i < positions.count; i++) {
    const key = [positions.getX(i), positions.getY(i), positions.getZ(i)]
      .map((value) => Math.round(value * 100000))
      .join(',')
    const group = groups.get(key)
    if (group) group.push(i)
    else groups.set(key, [i])
  }
  const sum = new T.Vector3(),
    normal = new T.Vector3()
  for (const group of groups.values()) {
    if (group.length < 2) continue
    sum.set(0, 0, 0)
    for (const i of group) sum.add(normal.fromBufferAttribute(normals, i))
    if (sum.lengthSq() < 1e-12) continue
    sum.normalize()
    for (const i of group) normals.setXYZ(i, sum.x, sum.y, sum.z)
  }
  // Cylindrical UV tangents are stable across the duplicated seam. Lathe V
  // rises along the profile; cone V points down, hence the handedness flip.
  const tangents = new Float32Array(positions.count * 4),
    tangent = new T.Vector3(),
    handedness = geometry.type === 'LatheGeometry' ? 1 : -1
  for (let i = 0; i < positions.count; i++) {
    normal.fromBufferAttribute(normals, i)
    tangent.set(positions.getZ(i), 0, -positions.getX(i))
    if (tangent.lengthSq() < 1e-12) tangent.set(1, 0, 0)
    tangent.addScaledVector(normal, -tangent.dot(normal))
    if (tangent.lengthSq() < 1e-12) tangent.set(1, 0, 0).addScaledVector(normal, -normal.x)
    tangent.normalize()
    tangents[i * 4] = tangent.x
    tangents[i * 4 + 1] = tangent.y
    tangents[i * 4 + 2] = tangent.z
    tangents[i * 4 + 3] = handedness
  }
  geometry.setAttribute('tangent', new T.Float32BufferAttribute(tangents, 4))
  normals.needsUpdate = true
  return geometry
}

// Long fissures in the outer bark and a flared base at the snow line.
// Trunk wood shares the bark material: UVs are scaled for texel density,
// vertex colors carry a base-darkening gradient, and optional radial noise
// breaks the perfect lathe silhouette. Living trunks use 1×4 UV repeats and
// snags use 1×2, matching the portrait crust tile without stretching plates
// into vertical fibres.
function trunkGeometry(geometry, around = 2, along = 6, noise = 0) {
  const uv = geometry.attributes.uv,
    pos = geometry.attributes.position
  const colors = new Float32Array(pos.count * 3)
  for (let i = 0; i < pos.count; i++) {
    uv.setXY(i, uv.getX(i) * around, uv.getY(i) * along)
    const y = pos.getY(i)
    if (noise) {
      const a = Math.atan2(pos.getZ(i), pos.getX(i))
      const k = 1 + noise * (Math.sin(a * 3 + y * 9) * 0.6 + Math.sin(a * 7 - y * 17) * 0.4)
      pos.setX(i, pos.getX(i) * k)
      pos.setZ(i, pos.getZ(i) * k)
    }
    const ao = 0.72 + 0.28 * clamp((y + 0.05) * 1.6, 0, 1)
    colors[i * 3] = ao
    colors[i * 3 + 1] = ao * 0.98
    colors[i * 3 + 2] = ao * 0.95
  }
  geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  return smoothTrunkNormals(geometry)
}

export function firTrunk() {
  const material = firBarkMaterial()
  const geometry = trunkGeometry(
    latheGeometry(
      [
        new T.Vector2(0.027, -0.05),
        new T.Vector2(0.021, 0.0),
        new T.Vector2(0.016, 0.04),
        new T.Vector2(0.013, 0.1),
        new T.Vector2(0.011, 0.18),
        new T.Vector2(0.0095, 0.3),
        new T.Vector2(0.008, 0.44),
        new T.Vector2(0.006, 0.62),
        new T.Vector2(0.004, 0.8),
        new T.Vector2(0.002, 0.98),
      ],
      32,
      3,
    ),
    1,
    4,
    0.07,
  )
  geometry.computeBoundingSphere()
  geometry.boundingSphere.radius += 0.25
  const stems = leaderLean.map((lean) => {
    const stem = geometry.clone(),
      pos = stem.attributes.position
    for (let i = 0; i < pos.count; i++) pos.setX(i, pos.getX(i) + lean * pos.getY(i) ** 2)
    smoothTrunkNormals(stem)
    return stem
  })
  const simpleGeo = trunkGeometry(
    new T.ConeGeometry(0.022, 0.95, 5, 1, true).translate(0, 0.425, 0),
    1,
    4,
  )
  simpleGeo.computeBoundingSphere()
  simpleGeo.boundingSphere.radius += 0.25
  const simpleStems = leaderLean.map((lean) => {
    const stem = simpleGeo.clone(),
      pos = stem.attributes.position
    for (let i = 0; i < pos.count; i++) pos.setX(i, pos.getX(i) + lean * pos.getY(i) ** 2)
    smoothTrunkNormals(stem)
    return stem
  })
  // Dead snags keep a blunt, broken-off trunk instead of the pointed leader.
  const snagGeo = trunkGeometry(
    latheGeometry(
      [
        new T.Vector2(0.028, -0.05),
        new T.Vector2(0.022, 0.0),
        new T.Vector2(0.017, 0.05),
        new T.Vector2(0.014, 0.12),
        new T.Vector2(0.012, 0.22),
        new T.Vector2(0.01, 0.36),
        new T.Vector2(0.009, 0.55),
        new T.Vector2(0.007, 0.68),
        new T.Vector2(0.002, 0.72),
      ],
      24,
      2,
    ),
    1,
    2,
    0.09,
  )
  snagGeo.computeBoundingSphere()
  snagGeo.boundingSphere.radius += 0.25
  const snagSimpleGeo = trunkGeometry(
    new T.ConeGeometry(0.03, 0.77, 5, 1, true).translate(0, 0.335, 0),
    1,
    2,
  )
  snagSimpleGeo.computeBoundingSphere()
  snagSimpleGeo.boundingSphere.radius += 0.25
  return { stems, simpleStems, material, snagStem: snagGeo, snagSimpleStem: snagSimpleGeo }
}

// A dead standing snag's broken branch stubs (the blunt stem is separate, see
// firTrunk). Bark-colored vertex colors share the foliage material's white
// atlas texel, so stubs shade like the living branch bark inside fir().
export function snag(lod = 0) {
  const rand = makeRandom(913 + lod * 77)
  const positions = [],
    colors = [],
    uv = [],
    indices = []
  const stubs = [9, 6, 4, 2][lod]
  for (let i = 0; i < stubs; i++) {
    const y = 0.16 + rand() * 0.52,
      angle = rand() * Math.PI * 2,
      len = 0.05 + rand() * 0.1,
      r = 0.005 + rand() * 0.006,
      droop = 0.15 + rand() * 0.35
    const dx = Math.cos(angle),
      dz = Math.sin(angle)
    // Three rings along the stub: base at the stem, mid, near-collapsed tip.
    const rings = [
      [0, y, 0, r],
      [dx * len * 0.5, y + len * 0.08, dz * len * 0.5, r * 0.62],
      [dx * len, y - len * droop, dz * len, r * 0.18],
    ]
    const start = positions.length / 3
    for (const [ri, [cx, cy, cz, cr]] of rings.entries()) {
      for (let j = 0; j < 3; j++) {
        const a = (j / 3) * Math.PI * 2
        positions.push(
          cx + Math.cos(a) * cr * -dz,
          cy + Math.sin(a) * cr,
          cz + Math.cos(a) * cr * dx,
        )
        const t = clamp(Math.hypot(cx, cz) / len, 0, 1)
        const shade = (0.68 + 0.32 * t) * (0.8 + 0.25 * y)
        colors.push(shade, shade * 0.96, shade * 0.9)
        uv.push(j / 3, ri * len * 30)
      }
    }
    for (let k = 0; k < 2; k++) {
      for (let j = 0; j < 3; j++) {
        const a = start + k * 3 + j,
          b = start + k * 3 + ((j + 1) % 3)
        indices.push(a, a + 3, b, b, a + 3, b + 3)
      }
    }
  }
  const g = new T.BufferGeometry()
  g.userData.snowLoads = []
  g.userData.snag = true
  g.userData.lod = lod
  g.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  g.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  g.setIndex(indices)
  g.computeVertexNormals()
  g.computeBoundingSphere()
  g.boundingSphere.radius += 0.25
  return g
}
