// @ts-check
import * as T from 'three'

const half = 150,
  side = 301,
  layerSize = side * side
// Earth diameter in metres (2 × the 6371 km mean radius): the curvature drop
// over a distance d is d² / EARTH_DIAMETER. The vertex shader below interpolates
// the same constant so the JS bounding boxes and the GPU displacement agree.
const EARTH_DIAMETER = 2 * 6371000
const drop = 1 / EARTH_DIAMETER
export function panorama(tour, heights, summits) {
  if (heights.length !== 5 * layerSize) throw Error('Incomplete panorama')
  const { ox, oz, east, north } = tour
  const radius = tour.size / 2,
    cx = radius - ox,
    cz = radius - oz
  function vertex(level, i, j) {
    const step = 25 << level
    const x = i * step,
      z = j * step
    const h = heights[level * layerSize + (j + half) * side + i + half]
    // Blend the 30 m surface model into the bare-ground playable map.
    if (level > 0 || Math.max(Math.abs(x), Math.abs(z)) >= radius + 150) return h
    const f = T.MathUtils.smoothstep(Math.max(Math.abs(x), Math.abs(z)), radius, radius + 150)
    return T.MathUtils.lerp(tour.sample(x + cx, z + cz), h, f)
  }
  function elevation(x, z) {
    const u = x - cx,
      v = z - cz,
      r = Math.max(Math.abs(u), Math.abs(v))
    // Float32 mesh coordinates can land just outside a shared edge.
    if (r <= radius + 0.002) return tour.sample(x, z)
    if (r > 60000) return 0
    let l = 0
    while (r > (3750 << l) + 0.002) l++
    const a = Math.max(-half, u / (25 << l)),
      b = Math.max(-half, v / (25 << l))
    const i = Math.min(149, Math.floor(a)),
      j = Math.min(149, Math.floor(b))
    const s = a - i,
      t = b - j
    return s + t <= 1
      ? vertex(l, i, j) * (1 - s - t) + vertex(l, i + 1, j) * s + vertex(l, i, j + 1) * t
      : vertex(l, i + 1, j + 1) * (s + t - 1) +
          vertex(l, i + 1, j) * (1 - t) +
          vertex(l, i, j + 1) * (1 - s)
  }
  function curvature(x, z, distanceSquared) {
    const range = Math.max(Math.abs(x - cx), Math.abs(z - cz))
    return T.MathUtils.smoothstep(range, radius, radius + 500) * distanceSquared * drop
  }
  const peaks = summits.map(([name, e, n, alt]) => {
    const x = e - east - ox,
      z = north - n - oz
    return { name, x, z, alt, y: elevation(x, z) }
  })
  // Sight lines use the same local DEM and progressively coarser rings as the mesh.
  function visible(eye, peak) {
    const x = peak.x - eye.x,
      z = peak.z - eye.z,
      d = Math.hypot(x, z)
    if (d < 30 || d > 59000) return false
    const dy = peak.y - eye.y - curvature(peak.x, peak.z, d * d)
    for (let r = 3; r < d - 3; ) {
      const a = eye.x + (x * r) / d,
        b = eye.z + (z * r) / d
      const range = Math.max(Math.abs(a - cx), Math.abs(b - cz))
      const step =
        range <= radius
          ? 3
          : range <= 3750
            ? 12
            : range <= 7500
              ? 24
              : range <= 15000
                ? 48
                : range <= 30000
                  ? 96
                  : 192
      if (elevation(a, b) - curvature(a, b, r * r) > eye.y + (dy * r) / d + Math.min(3, r * 0.0009))
        return false
      r += step
    }
    return true
  }
  return { cx, cz, radius, spacing: tour.spacing, vertex, elevation, peaks, visible, curvature }
}

// Each ring doubles the grid spacing. Split its innermost faces at the
// finer ring's vertices so the two silhouettes meet even on steep ridges.
export function ridgeGeometry(region, level) {
  const step = 25 << level,
    hole = level ? 75 : region.radius / step,
    segments = level ? 2 : step / region.spacing
  const positions = [],
    indices = [],
    ids = new Int32Array(layerSize).fill(-1)
  function id(i, j) {
    const k = (j + half) * side + i + half
    if (ids[k] < 0) {
      ids[k] = positions.length / 3
      positions.push(region.cx + i * step, region.vertex(level, i, j), region.cz + j * step)
    }
    return ids[k]
  }
  function triangle(i, j, sign) {
    const a = id(i, j),
      b = id(i, j + sign),
      c = id(i + sign, j)
    const vertical = Math.abs(i) === hole && Math.abs(j + sign * 0.5) < hole
    const horizontal = Math.abs(j) === hole && Math.abs(i + sign * 0.5) < hole
    if (!vertical && !horizontal) {
      indices.push(a, b, c)
      return
    }
    let prev = a
    for (let m = 1; m <= segments; m++) {
      const x = region.cx + (i + (horizontal ? (sign * m) / segments : 0)) * step
      const z = region.cz + (j + (vertical ? (sign * m) / segments : 0)) * step
      let next = vertical ? b : c
      if (m < segments) {
        next = positions.length / 3
        positions.push(x, region.elevation(x, z), z)
      }
      if (vertical) indices.push(prev, next, c)
      else indices.push(prev, b, next)
      prev = next
    }
  }
  for (let j = -half; j < half; j++)
    for (let i = -half; i < half; i++) {
      if (Math.max(Math.abs(i + 0.5), Math.abs(j + 0.5)) < hole) continue
      triangle(i, j, 1)
      triangle(i + 1, j + 1, -1)
    }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

// Split each 360° ring into compact 4×4 grid sectors (12 tiles around the inner
// hole) so frustum culling discards the horizon behind the camera. Normals are
// copied from the unsplit ring so sector borders have zero shading seams, and
// bounding boxes extend downward for the Earth curvature vertex displacement.
export function ridgeSectors(region, level) {
  const full = ridgeGeometry(region, level)
  const pos = full.attributes.position,
    norm = full.attributes.normal,
    idx = full.index.array
  const R = 3750 << level,
    cell = R / 2
  const buckets = Array.from({ length: 16 }, () => [])
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t],
      b = idx[t + 1],
      c = idx[t + 2]
    const mx = (pos.getX(a) + pos.getX(b) + pos.getX(c)) / 3 - region.cx
    const mz = (pos.getZ(a) + pos.getZ(b) + pos.getZ(c)) / 3 - region.cz
    const bx = T.MathUtils.clamp(Math.floor((mx + R) / cell), 0, 3)
    const bz = T.MathUtils.clamp(Math.floor((mz + R) / cell), 0, 3)
    buckets[bx + bz * 4].push(a, b, c)
  }
  const maxDist = Math.SQRT2 * R + region.radius + 1000
  const maxDrop = (maxDist * maxDist) / EARTH_DIAMETER
  const remap = new Int32Array(pos.count).fill(-1)
  const touched = []
  const sectors = []
  for (const tris of buckets) {
    if (!tris.length) continue
    const positions = [],
      normals = [],
      indices = []
    for (let i = 0; i < tris.length; i++) {
      const src = tris[i]
      let dst = remap[src]
      if (dst < 0) {
        dst = positions.length / 3
        remap[src] = dst
        touched.push(src)
        positions.push(pos.getX(src), pos.getY(src), pos.getZ(src))
        normals.push(norm.getX(src), norm.getY(src), norm.getZ(src))
      }
      indices.push(dst)
    }
    for (let i = 0; i < touched.length; i++) remap[touched[i]] = -1
    touched.length = 0
    const geometry = new T.BufferGeometry()
    geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
    geometry.setAttribute('normal', new T.Float32BufferAttribute(normals, 3))
    geometry.setIndex(indices)
    geometry.computeBoundingBox()
    geometry.boundingBox.min.y -= maxDrop
    geometry.boundingSphere = new T.Sphere()
    geometry.boundingBox.getBoundingSphere(geometry.boundingSphere)
    sectors.push(geometry)
  }
  full.dispose()
  return sectors
}

// The outer strip of the playable map shares this lighting with the rings.
export const ridgeLight = `
  vec3 ridgeLight(vec3 land,vec3 surfaceNormal,vec3 ray,vec3 sun,sampler2D rockMap){
    float d=length(ray);
    vec3 normal=normalize(surfaceNormal);
    vec2 p=land.xz+land.y*vec2(.31,.47);
    float grit=texture2D(rockMap,p*.013).r-.45;
    float ribs=texture2D(rockMap,vec2(p.x-p.y,land.y*2.)*.0025).g-.45;
    float strata=texture2D(rockMap,vec2(p.y*.008,land.y*.031+p.x*.003)).r-.46;
    float relief=.29*grit+.22*ribs+.19*strata;
    float direct=max(0.,dot(normal,sun)+relief*.6);
    float snow=smoothstep(.60,.86,normal.y+relief);
    float forest=(1.-smoothstep(1220.,1650.,land.y+grit*250.))*smoothstep(.48,.8,normal.y);
    vec3 ice=vec3(.29,.397,.56)+vec3(1.,.91,.78)*direct;
    vec3 cliff=vec3(.054,.074,.11)+vec3(.32,.265,.205)*direct;
    vec3 col=mix(cliff,ice,snow);
    col=mix(col,vec3(.052,.105,.139)+direct*.12,forest*.85);
    col*=.94+relief;
    float glow=pow(max(0.,dot(normalize(ray),sun)),5.);
    vec3 haze=mix(vec3(.59,.746,.93),vec3(.98,.77,.58),glow);
    float air=1.-exp(-.000038*d-.22*(1.-exp(-d*.00038)));
    col=mix(col,haze,air);
    col=mix(col,vec3(.69,.825,.98),smoothstep(48000.,60000.,d));
    return col;
  }`

export function buildHorizon(region, sun, rock) {
  const group = new T.Group()
  const material = new T.ShaderMaterial({
    uniforms: {
      center: { value: new T.Vector2(region.cx, region.cz) },
      radius: { value: region.radius },
      sun: { value: sun },
      stone: { value: rock },
    },
    vertexShader: `
      uniform vec2 center;
      uniform float radius;
      varying vec3 land,world,n;
      void main(){
        land=position;
        n=normal;
        world=(modelMatrix*vec4(position,1.)).xyz;
        vec2 delta=world.xz-cameraPosition.xz;
        // The playable mesh is flat in UTM. Ease curvature in past its edge.
        vec2 edge=abs(position.xz-center);
        world.y-=smoothstep(radius,radius+500.,max(edge.x,edge.y))*dot(delta,delta)/${EARTH_DIAMETER}.;
        gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
      }`,
    fragmentShader: `
      uniform vec3 sun;
      uniform sampler2D stone;
      ${ridgeLight}
      varying vec3 land,world,n;
      void main(){
        vec3 ray=world-cameraPosition;
        vec3 col=ridgeLight(land,n,ray,sun,stone);
        gl_FragColor=vec4(col,1.);
        #include <colorspace_fragment>
      }`,
  })
  for (let level = 0; level < 5; level++)
    for (const geometry of ridgeSectors(region, level)) group.add(new T.Mesh(geometry, material))
  return group
}
