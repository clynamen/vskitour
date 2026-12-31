// @ts-check
import * as T from 'three'
import { buildings } from './buildings.js'

const steel = 0x46525c,
  cable = 0x262f38,
  snow = 0xf5f9ff
export const pisteColors = {
  easy: 0x186cbe,
  novice: 0x186cbe,
  intermediate: 0xdf3338,
  advanced: 0x22252f,
  freeride: 0xe69725,
}

// Store signed distance from the mapped shoreline for continuous ice bands.
// RGBA = piste, distance (-8 to +24 m), reflection row, relative lake size.
export function lakeMap(data, lakes, ox, oz) {
  const side = Math.sqrt(data.length / 4)
  for (const [index, { path }] of lakes.entries()) {
    const xs = path.map((p) => p[0] + ox),
      zs = path.map((p) => p[1] + oz)
    const left = Math.min(...xs),
      right = Math.max(...xs),
      top = Math.min(...zs),
      bottom = Math.max(...zs)
    const scale = Math.min(1, Math.max(right - left, bottom - top) / 100)
    for (let j = Math.max(0, Math.floor(top / 4) - 2); j < Math.min(side, bottom / 4 + 2); j++) {
      for (let i = Math.max(0, Math.floor(left / 4) - 2); i < Math.min(side, right / 4 + 2); i++) {
        const x = i * 4 + 2,
          z = j * 4 + 2
        let inside = false,
          dist = Infinity
        for (let k = 1; k < path.length; k++) {
          const a = xs[k - 1],
            b = zs[k - 1],
            dx = xs[k] - a,
            dz = zs[k] - b
          // Point-to-segment distance. Kept inline (not segmentDistanceSq from
          // sim/math.js) because Math.hypot rounds differently than
          // sqrt of the squared distance, and this feed must stay bit-exact.
          const t = T.MathUtils.clamp(
            ((x - a) * dx + (z - b) * dz) / (dx * dx + dz * dz || 1),
            0,
            1,
          )
          dist = Math.min(dist, Math.hypot(x - a - dx * t, z - b - dz * t))
          if (b > z !== zs[k] > z && x < a + (dx * (z - b)) / dz) inside = !inside
        }
        const offset = (i + side * j) * 4
        const value = Math.round(255 * T.MathUtils.clamp((8 + (inside ? dist : -dist)) / 32, 0, 1))
        if (value <= data[offset + 1]) continue
        data[offset + 1] = value
        data[offset + 2] = Math.round((255 * (index + 0.5)) / lakes.length)
        data[offset + 3] = Math.round(255 * scale)
      }
    }
  }
}

// A small azimuth profile per lake gives the ice a local mountain reflection
// without rendering a second scene. Angles are encoded as sine of elevation.
export function lakeHorizons(tour, region) {
  const width = 512,
    rows = tour.resort.lakes.length
  const pixels = new Uint8Array(width * rows)
  tour.resort.lakes.forEach(({ path }, row) => {
    const bounds = new T.Box2().setFromPoints(path.map((p) => new T.Vector2(...p)))
    const { x, y: z } = bounds.getCenter(new T.Vector2())
    const h = tour.sample(x, z) + 0.3
    for (let i = 0; i < width; i++) {
      const a = ((i + 0.5) / width - 0.5) * Math.PI * 2,
        c = Math.cos(a),
        s = Math.sin(a)
      let horizon = 0
      for (let r = 10; r < 40000; r += Math.max(5, r * 0.035)) {
        const u = x + r * c,
          v = z + r * s
        const y = region.elevation(u, v) - h - region.curvature(u, v, r * r)
        horizon = Math.max(horizon, y / r)
      }
      pixels[row * width + i] = Math.round((255 * horizon) / Math.hypot(1, horizon))
    }
  })
  const texture = new T.DataTexture(pixels, width, rows, T.RedFormat)
  texture.wrapS = T.RepeatWrapping
  texture.magFilter = texture.minFilter = T.LinearFilter
  texture.needsUpdate = true
  return texture
}

export const lakeSurface = {
  mask: 'smoothstep(.20,.27,zones.g)',
  shader: `
    uniform sampler2D lakeSky;
    float iceNoise(vec2 p){
      vec2 i=floor(p),f=fract(p);
      f=f*f*(3.-2.*f);
      vec4 v=vec4(i.x,i.x+1.,i.x,i.x+1.)*127.1+vec4(i.yy,i.yy+1.)*311.7;
      vec4 a=fract(sin(mod(v,6.2831853))*4375.61);
      return mix(mix(a.x,a.y,f.x),mix(a.z,a.w,f.x),f.y);
    }
    // Hairline fractures between irregular cells, broken up by snow and
    // filtered to keep subpixel cracks from sparkling on distant lakes.
    float fissure(vec2 p,float width){
      vec2 cell=floor(p),f=fract(p);
      float first=8.,second=8.;
      for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){
        vec2 o=vec2(float(i),float(j)),k=cell+o;
        vec2 jitter=fract(sin(mod(vec2(dot(k,vec2(13.13,77.9)),dot(k,vec2(31.67,19.1))),6.2831853))*897.21);
        vec2 d=o+.13+.74*jitter-f;
        float r=dot(d,d);
        second=min(second,max(first,r));
        first=min(first,r);
      }
      return 1.-smoothstep(.0,width,second-first);
    }
    vec3 frozenLake(vec3 powder,vec2 p,vec4 zones,vec3 eye,vec3 sun,float footprint,float grain,vec2 frostNoise){
      float scale=mix(.28,1.,zones.a);
      vec2 uv=p/scale;
      vec2 warp=vec2(iceNoise(uv*.12),iceNoise(uv*.16+18.))-.5;
      float mist=iceNoise(uv*.047+warp*.45);
      float haze=iceNoise(uv*.22+warp);
      float fleck=iceNoise(uv*1.65);
      float powderGrain=dot(frostNoise-.5,vec2(.65,.35));
      float scratches=iceNoise(uv*vec2(4.,12.)+warp*5.)-.5;
      float fine=1.-smoothstep(.03,.24,footprint);
      float crust=powderGrain+.35*scratches*fine;
      float shore=(zones.g*32.-8.)/scale+1.6*(haze-.5)+.56*(fleck-.5)+.74*crust;
      float deep=smoothstep(.4,21.,shore+.9*mist);
      float edge=1.-smoothstep(-.4,3.8,shore+1.8*warp.x);
      float frost=1.-smoothstep(1.,11.,shore+4.*(mist-.5)+1.4*warp.y);

      vec2 wind=mat2(.91,.42,-.42,.91)*uv;
      float plume=iceNoise(wind*vec2(.044,.27)+warp*.51);
      float streak=iceNoise(wind*vec2(.19,1.3)+warp*1.3);
      float veil=mist*.47+plume*.33+streak*.12+fleck*.08;
      float snowCover=smoothstep(.61,.77,veil+.165*frost+.09*(grain-.5)+.12*crust);
      float specks=smoothstep(.21,.42,crust)*(.19+.55*frost);
      float bloom=smoothstep(.32,.76,haze*.31+veil*.69);
      float crystal=0.;
      if(footprint<1.4){
        vec2 q=uv+warp*.82+.13*(fleck-.5)+.043*crust;
        float w=max(.006,footprint*.075/scale);
        float stress=smoothstep(.29,.64,iceNoise(q*.079+12.)+.23*(fleck-.5));
        float fracture=fissure(q*vec2(.048,.065),w)*stress;
        float hair=fissure(q*.26,w*2.7)*smoothstep(.48,.79,haze);
        crystal=(fracture+.38*hair)*min(1.,.017/w)*(1.-smoothstep(.6,1.4,footprint));
      }
      vec3 color=mix(vec3(.12,.363,.41),vec3(.025,.107,.166),deep);
      color*=.78+.24*mist+.24*grain+.21*crust;
      color=mix(color,vec3(.48,.691,.78),.43*bloom+.18*frost);
      color+=vec3(.51,.68,.77)*crystal*(.22+.78*haze);
      vec3 n=normalize(vec3(warp.x*.03,1.,warp.y*.035)+vec3(.008,0.,.011)*(fleck-.5));
      vec3 ray=reflect(-eye,n);
      float azimuth=atan(ray.z,ray.x)/6.2831853+.5;
      float rows=float(textureSize(lakeSky,0).y);
      float row=(floor(zones.b*rows)+.5)/rows;
      float ridge=texture2D(lakeSky,vec2(azimuth,row)).r;
      float sky=smoothstep(ridge-.016,ridge+.016,ray.y);
      vec3 clouds=mix(vec3(.71,.81,.94),vec3(.13,.29,.49),smoothstep(.0,.9,ray.y));
      vec3 reflection=mix(vec3(.11,.18,.26)+.10*mist,clouds,sky);
      float fresnel=.12+.82*pow(1.-clamp(dot(n,eye),0.,1.),4.);
      color=mix(color,reflection,fresnel);
      float highlight=max(0.,dot(ray,sun));
      color+=vec3(1.,.87,.67)*sky*(.25*pow(highlight,32.)+1.15*pow(highlight,520.));
      color*=.74+.37*clamp(dot(sun,n),0.,1.);
      color=mix(color,vec3(.60,.74,.83),.54*frost*(.65+.35*haze));
      vec3 rim=powder*(.94+.09*fleck+.08*streak+.14*crust);
      rim*=1.-.24*exp(-abs(shore-.85)*1.8);
      color+=specks*vec3(.51,.6,.62);
      return mix(color,rim,max(edge,snowCover));
    }
  `,
  light: `
    if(lake>0.){
      vec3 eye=inverseTransformDirection(normalize(vViewPosition),viewMatrix);
      outgoingLight=mix(outgoingLight,frozenLake(outgoingLight,p,zones,eye,sunDir,icePixel,grain,vec2(flake.b,chunk.a)),lake);
    }
  `,
}

// Rounded horizontal sections, from the roof down to the rubber bumper.
// The narrow bands form the window seals and the trim around the doors.
function gondolaGeometry() {
  const positions = [],
    colors = [],
    indices = []
  const sections = [
    [0, 0.83, 0x84919a],
    [-0.06, 0.96, 0x687883],
    [-0.13, 0.99, steel],
    [-0.2, 0.98, 0x202c33],
    [-0.23, 0.974, 0x1e3445],
    [-0.32, 0.98, 0x547387],
    [-0.87, 1, 0x263e52],
    [-1.22, 1, 0x3e5360],
    [-1.42, 0.994, 0x223342],
    [-1.46, 1, 0x111f2a],
    [-1.5, 1, 0xbcc9d0],
    [-1.55, 1, 0xdbe0e6],
    [-1.56, 1, 0xb62220],
    [-1.93, 0.974, 0xc3362c],
    [-2.08, 0.91, 0x9b221d],
    [-2.12, 0.88, 0x323e46],
    [-2.2, 0.75, 0x1b262f],
  ]
  const count = 20
  for (const [y, scale, color] of sections) {
    const tint = new T.Color(color)
    const start = positions.length / 3
    for (let i = 0; i < count; i++) {
      const corner = Math.floor(i / 5),
        a = ((corner + (i % 5) / 4) * Math.PI) / 2
      const x = (corner === 0 || corner === 3 ? 0.82 : -0.82) + 0.43 * Math.cos(a)
      const z = (corner < 2 ? 0.61 : -0.61) + 0.43 * Math.sin(a)
      positions.push(x * scale, y, z * scale)
      colors.push(tint.r, tint.g, tint.b)
      if (!start) continue
      const u = start + i,
        v = start + ((i + 1) % count)
      indices.push(u - count, v - count, u, v - count, v, u)
    }
  }
  const last = positions.length / 3 - count
  for (let i = 1; i < count - 1; i++) indices.push(0, i + 1, i, last, last + i, last + i + 1)
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

// Place repeated parts in map coordinates, sharing one draw per primitive.
export function buildResort(tour, hutMaps) {
  const { sample, resort } = tour
  const group = new T.Group(),
    boxes = [],
    rods = [],
    cabins = [],
    up = new T.Vector3(0, 1, 0)
  const part = new T.Object3D()
  function add(batch, color) {
    part.updateMatrix()
    batch.push([part.matrix.clone(), color])
  }
  function box(x, y, z, w, h, d, color, yaw = 0, tilt = 0) {
    part.position.set(x, y, z)
    part.scale.set(w, h, d)
    part.rotation.set(tilt, -yaw, 0, 'YXZ')
    add(boxes, color)
  }
  function rod(a, b, r, color) {
    const v = new T.Vector3().subVectors(b, a)
    part.position.lerpVectors(a, b, 0.5)
    part.scale.set(r, v.length(), r)
    part.quaternion.setFromUnitVectors(up, v.normalize())
    add(rods, color)
  }
  function gondola(p, angle, sign) {
    const { x, y, z } = p,
      c = Math.cos(angle),
      s = Math.sin(angle)
    const local = (u, h, v) => new T.Vector3(x + c * u - s * v, y + h, z + s * u + c * v)
    const roof = local(0, -1.95, 0),
      elbow = local(0, -0.42, sign * 0.46)
    part.position.copy(roof)
    part.scale.setScalar(1)
    part.rotation.set(0, -angle, 0)
    add(cabins, 0xffffff)
    box(x, y, z, 0.74, 0.18, 0.21, steel, angle)
    rod(p, elbow, 0.088, steel)
    rod(elbow, roof, 0.07, steel)
    box(x, roof.y, z, 1.14, 0.18, 0.42, steel, angle)
    for (const side of [-1, 1]) {
      for (const u of [-0.78, 0, 0.78]) {
        rod(local(u, -2.16, side * 1.01), local(u, -3.44, side * 1.035), 0.033, cable)
      }
      const step = local(0, -4, side * 1.05)
      box(step.x, step.y, step.z, 1.48, 0.09, 0.26, steel, angle)
    }
  }
  if (resort.buildings.length) group.add(buildings(tour, hutMaps))
  for (const lift of resort.lifts) {
    const chair = lift.kind === 'chair_lift',
      belt = lift.kind === 'magic_carpet'
    const cabin = lift.kind === 'gondola',
      aerial = chair || cabin
    const span = cabin ? 2.9 : chair ? 2.45 : 1.35,
      height = cabin ? 17 : chair ? 11 : 5.2
    const towers = [],
      nextCabin = [18, 56]
    for (let i = 1; i < lift.path.length; i++) {
      const [x, z] = lift.path[i - 1],
        [X, Z] = lift.path[i]
      const n = Math.ceil(Math.hypot(X - x, Z - z) / (belt ? 4 : cabin ? 190 : chair ? 110 : 68))
      for (let j = i === 1 ? 0 : 1; j <= n; j++) {
        const u = x + ((X - x) * j) / n,
          v = z + ((Z - z) * j) / n
        towers.push(new T.Vector3(u, sample(u, v), v))
      }
    }
    for (let i = 0; i < towers.length; i++) {
      const { x, y, z } = towers[i],
        end = i === 0 || i === towers.length - 1
      const next = towers[i + 1] || towers[i],
        prev = towers[i - 1] || towers[i]
      const a = Math.atan2(next.z - prev.z, next.x - prev.x)
      if (belt) {
        if (i) rod(prev, next, 1.1, steel)
        continue
      }
      const top = y + (end ? (cabin ? 7 : 4.6) : height)
      towers[i].y = top
      rod(new T.Vector3(x, y - 0.7, z), towers[i], aerial ? 0.36 : 0.2, steel)
      box(x, top - 0.24, z, 0.7, 0.5, span * 2 + 0.6, steel, a)
      box(x, y + 1, z, 1, 2.4, 1, 0xe47529, a)
      if (end) {
        box(x, top, z, aerial ? 10 : 4, 1.8, span * 2 + 1, 0x2d5265, a)
        box(x, top + 1, z, aerial ? 10.4 : 4.4, 0.28, span * 2 + 1.4, snow, a)
      }
      if (!i) continue
      const angle = Math.atan2(z - prev.z, x - prev.x)
      const length = Math.hypot(x - prev.x, z - prev.z)
      const n = Math.max(2, Math.ceil(length / 10))
      for (const sign of [-1, 1]) {
        function point(t) {
          const p = prev.clone().lerp(towers[i], t)
          p.x -= sign * span * Math.sin(angle)
          p.z += sign * span * Math.cos(angle)
          p.y = Math.max(
            p.y - 0.07 * length * t * (1 - t),
            sample(p.x, p.z) + (cabin ? 7 : chair ? 4.4 : 3.3),
          )
          return p
        }
        let last = point(0)
        for (let j = 1; j <= n; j++) {
          const p = point(j / n)
          rod(last, p, 0.045, cable)
          last = p
        }
        if (cabin) {
          // Carry spacing through supports and stagger the two directions.
          const lane = sign > 0 ? 1 : 0
          for (; nextCabin[lane] < length; nextCabin[lane] += 76)
            gondola(point(nextCabin[lane] / length), angle, sign)
          nextCabin[lane] -= length
          continue
        }
        const count = Math.round(length / (chair ? 32 : 21))
        for (let j = 0; j < count; j++) {
          const p = point((j + 0.5) / count),
            seat = p.clone()
          seat.y -= chair ? 2.8 : 2.5
          rod(p, seat, 0.055, steel)
          if (chair) {
            const width = 0.57 * lift.seats + 0.32
            box(seat.x, seat.y, seat.z, 0.8, 0.18, width, cable, angle)
            box(
              seat.x - 0.36 * sign * Math.cos(angle),
              seat.y + 0.39,
              seat.z - 0.36 * sign * Math.sin(angle),
              0.15,
              0.85,
              width,
              0x335570,
              angle,
            )
          } else
            box(
              seat.x,
              seat.y,
              seat.z,
              0.17,
              0.13,
              lift.kind === 'platter' ? 0.38 : 1.1,
              0xe04b28,
              angle,
            )
        }
      }
    }
  }
  for (const { path, grade, width, area } of resort.pistes) {
    if (area) continue
    let offset = 14
    for (let i = 1; i < path.length; i++) {
      const [x, z] = path[i - 1],
        [X, Z] = path[i]
      const dx = X - x,
        dz = Z - z,
        len = Math.hypot(dx, dz)
      for (; offset < len; offset += 44)
        for (const side of [-width / 2, width / 2]) {
          const u = x + (dx * offset - dz * side) / len,
            v = z + (dz * offset + dx * side) / len
          const y = sample(u, v)
          box(u, y + 0.8, v, 0.085, 2, 0.085, pisteColors[grade])
          box(u, y + 1.65, v, 0.115, 0.15, 0.115, snow)
        }
      offset -= len
    }
  }
  const resortTile = 640
  const material = new T.MeshStandardMaterial({ roughness: 0.82 })
  const boxGeometry = new T.BoxGeometry(),
    rodGeometry = new T.CylinderGeometry(1, 1, 1, 6)
  boxGeometry.computeBoundingSphere()
  rodGeometry.computeBoundingSphere()
  const batches = [
    [boxes, boxGeometry, 'Resort boxes', material],
    [rods, rodGeometry, 'Resort rods', material],
  ]
  if (cabins.length)
    batches.push([
      cabins,
      gondolaGeometry(),
      'Gondolas',
      new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.32, metalness: 0.18 }),
    ])
  for (const [parts, geometry, name, finish] of batches) {
    if (!parts.length) continue
    const tiles = new Map()
    for (const entry of parts) {
      const e = entry[0].elements
      const key = Math.round(e[12] / resortTile) + ',' + Math.round(e[14] / resortTile)
      let bucket = tiles.get(key)
      if (!bucket) {
        bucket = []
        tiles.set(key, bucket)
      }
      bucket.push(entry)
    }
    for (const bucket of tiles.values()) {
      const mesh = new T.InstancedMesh(geometry, finish, bucket.length)
      bucket.forEach(([matrix, color], i) => {
        mesh.setMatrixAt(i, matrix)
        mesh.setColorAt(i, new T.Color(color))
      })
      mesh.name = name
      mesh.castShadow = mesh.receiveShadow = true
      mesh.computeBoundingSphere()
      group.add(mesh)
    }
  }
  return group
}
