// @ts-check
// Three.js avalanche visual effects (fracture plates, tumbling debris, powder cloud).
// The pure avalanche simulation and snow ledger live in sim/avalanche-sim.js,
// sim/snow-ledger.js and sim/snow-transport.js; consumers import those directly
// rather than through this render module.
import * as T from 'three'
import { ImprovedNoise } from 'three/addons/math/ImprovedNoise.js'
import { release, routeSlide, profile, distanceAt, crown, slabToe } from '../sim/avalanche-sim.js'
import { snowLedger, snowTransport } from '../sim/snow-ledger.js'
import { makeRandom } from '../sim/random.js'

const { smoothstep, clamp } = T.MathUtils

// A noisy, translucent edge and a shaded core give each powder billow depth.
function powderMap() {
  const n = new ImprovedNoise(),
    size = 128,
    bytes = new Uint8Array(size * size * 4)
  for (let i = 0; i < size * size; i++) {
    const x = (((i % size) + 0.5) * 2) / size - 1,
      y = ((Math.floor(i / size) + 0.5) * 2) / size - 1
    let noise = 0
    for (let f = 2; f <= 32; f *= 2) noise += n.noise(x * f, y * f, 7.23) / f ** 0.8
    const radius = Math.hypot(x, y) + 0.36 * noise
    bytes.set(
      [
        255 * clamp(0.65 + 0.4 * noise - 0.32 * radius, 0, 1),
        0,
        0,
        255 * (1 - smoothstep(radius, 0.13, 0.94)),
      ],
      i * 4,
    )
  }
  const map = new T.DataTexture(bytes, size, size)
  map.magFilter = T.LinearFilter
  map.minFilter = T.LinearMipmapLinearFilter
  map.generateMipmaps = true
  map.needsUpdate = true
  return map
}

function billows() {
  const geo = new T.InstancedBufferGeometry().copy(new T.PlaneGeometry(2, 2))
  const centers = new T.InstancedBufferAttribute(new Float32Array(160 * 4), 4)
  const details = new T.InstancedBufferAttribute(new Float32Array(160 * 2), 2)
  geo.setAttribute('centerSize', centers)
  geo.setAttribute('spinAlpha', details)
  const mesh = new T.Mesh(
    geo,
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { cloud: { value: powderMap() }, subject: { value: new T.Vector4() } },
      vertexShader: `
      uniform vec4 subject;
      varying vec3 separation;
      attribute vec4 centerSize;
      attribute vec2 spinAlpha;
      varying vec2 coord;
      varying float shade,alpha;
      void main(){
        float c=cos(spinAlpha.x),s=sin(spinAlpha.x);
        coord=mat2(c,s,-s,c)*position.xy*.5+.5;
        shade=position.y*.25-position.x*.09;
        vec4 v=modelViewMatrix*vec4(centerSize.xyz,1.);
        alpha=spinAlpha.y*smoothstep(.15,1.3,-v.z);
        v.xy+=position.xy*centerSize.w;
        // Thin only the powder between the lens and a fallen skier.
        vec4 target=modelViewMatrix*vec4(subject.xyz,1.);
        separation=vec3(v.xy*target.z/min(-.1,v.z)-target.xy,subject.w);
        gl_Position=projectionMatrix*v;
      }`,
      fragmentShader: `
      uniform sampler2D cloud;
      varying vec3 separation;
      varying vec2 coord;
      varying float shade,alpha;
      void main(){
        vec4 t=texture2D(cloud,coord);
        vec3 color=mix(vec3(.58,.70,.84),vec3(1.,1.,1.),clamp(t.r+shade,.0,1.));
        float veil=mix(1.,.09+.91*smoothstep(.55,2.1,length(separation.xy)),separation.z);
        gl_FragColor=sRGBTransferEOTF(vec4(color,t.a*alpha*veil));
        #include <colorspace_fragment>
      }`,
    }),
  )
  mesh.frustumCulled = false
  mesh.renderOrder = 3
  return { mesh, centers, details }
}

// Neighbouring plates start with shared jagged boundaries. As the fracture
// crosses the slope each plate detaches, pitches and breaks into debris.
function plateField(root, snow) {
  const cols = 12,
    rows = 5,
    rim = 12,
    stride = rim * 2 + 1
  const indices = []
  for (let cell = 0; cell < rows * cols; cell++) {
    const base = cell * stride
    for (let i = 0; i < rim; i++) {
      const a = base + i,
        b = base + ((i + 1) % rim)
      indices.push(base + rim * 2, a, b, a, a + rim, b + rim, a, b + rim, b)
    }
  }
  const geo = new T.BufferGeometry()
  const positions = new T.BufferAttribute(new Float32Array(cols * rows * stride * 3), 3)
  const uv = new T.BufferAttribute(new Float32Array(cols * rows * stride * 2), 2)
  geo.setAttribute('position', positions)
  geo.setAttribute('uv', uv)
  geo.setIndex(indices)
  const material = new T.MeshStandardMaterial({
    color: 0xe9f5ff,
    side: T.DoubleSide,
    roughness: 1,
    flatShading: true,
    bumpMap: snow.grain || null,
    bumpScale: 0.035,
  })
  const mesh = new T.Mesh(geo, material)
  mesh.castShadow = mesh.receiveShadow = true
  mesh.frustumCulled = false
  root.add(mesh)
  let cells = []
  function reset(slide, rand) {
    mesh.visible = slide.kind !== 'loose'
    // Wet glide slabs carry meltwater and soil, so they look duller.
    material.color.set(slide.kind === 'glide' ? 0xd8dfe3 : 0xe9f5ff)
    if (!mesh.visible) return
    const points = [],
      edges = new Map()
    // Share fracture vertices in reverse order with the neighbouring plate.
    function edge(a, b) {
      const key = Math.min(a, b) * 1000 + Math.max(a, b)
      if (!edges.has(key)) {
        const [u, v] = points[a],
          [x, z] = points[b]
        const mid = [0.32, 0.68].map((t) => [
          T.MathUtils.lerp(u, x, t) + (rand() - 0.5) * 0.043,
          T.MathUtils.lerp(v, z, t) + (rand() - 0.5) * slide.length * 0.048,
        ])
        edges.set(key, mid)
      } else edges.get(key).reverse()
      return [points[a], ...edges.get(key)]
    }
    cells = []
    for (let j = 0; j <= rows; j++)
      for (let i = 0; i <= cols; i++) {
        const side = (2 * (i + (i && i < cols ? (rand() - 0.5) * 0.83 : 0))) / cols - 1
        const t = (j + (j && j < rows ? (rand() - 0.5) * 0.81 : 0)) / rows
        points.push([
          side,
          (t - 1) * slide.length * crown(side, slide.phase) +
            (slide.kind === 'glide' ? 0 : t * slabToe(side, slide)) +
            (j === rows ? (rand() - 0.5) * slide.length * 0.07 : 0),
        ])
        if (i && j) {
          const n = points.length - 1
          const ids = [n - cols - 2, n - 1, n, n - cols - 1]
          const corners = ids.flatMap((id, k) => edge(id, ids[(k + 1) % 4]))
          const center = [0, 1].map((k) => corners.reduce((sum, p) => sum + p[k], 0) / rim)
          corners.push(center)
          cells.push({ corners, side: center[0], row: (j - 0.5) / rows, noise: rand() })
        }
      }
  }
  function update(slide, x0, z0, head, open, fade) {
    if (slide.kind === 'loose') return
    const { width, depth, length, path, yaw } = slide,
      c = Math.cos(yaw),
      s = Math.sin(yaw)
    let count = 0
    for (const { corners, side, row, noise } of cells) {
      const wake = smoothstep(open - Math.abs(side) * width * 0.5, 0, Math.min(0.32, width * 0.025))
      if (!wake) continue
      const flow = head * (0.32 + 0.68 * row) * (1 - 0.24 * side * side)
      const breakup = smoothstep(flow, 0, 2 + length * (0.23 + 0.45 * noise))
      const height = depth * wake * fade * (0.47 - 0.39 * breakup)
      const base = count++ * stride
      for (let i = 0; i <= rim; i++) {
        const [u, v] = corners[i]
        const along = flow + v * (1 - 0.48 * breakup) + breakup * (noise - 0.5)
        const lateral =
          profile(path, along, 0) + profile(path, along, 1) * (u + (side - u) * breakup * 0.62)
        const x = x0 + lateral * c + along * s,
          z = z0 - lateral * s + along * c
        const y = snow.height(x, z)
        const top = base + (i === rim ? rim * 2 : i)
        const lift = 0.31 + 0.23 * noise + (0.06 + 0.31 * breakup) * Math.sin(i + noise * 6)
        positions.setXYZ(top, x, y + height * lift, z)
        uv.setXY(top, u * width * 0.3, v * 0.6)
        if (i < rim) {
          positions.setXYZ(top + rim, x, y - 0.06, z)
          uv.setXY(top + rim, u * width * 0.3, v * 0.6 - 0.09)
        }
      }
    }
    geo.setDrawRange(0, count * rim * 9)
    positions.needsUpdate = uv.needsUpdate = true
  }
  return { reset, update, mesh }
}

export function avalanche(scene, snow) {
  const root = new T.Group()
  scene.add(root)
  root.visible = false
  const plates = plateField(root, snow)
  const puffs = billows()
  root.add(puffs.mesh)
  const chunk = new T.DodecahedronGeometry(0.62, 1)
  const vertices = chunk.attributes.position
  for (let i = 0; i < vertices.count; i++) {
    const x = vertices.getX(i),
      z = vertices.getZ(i),
      y = vertices.getY(i)
    const rough = 1 + 0.14 * Math.sin(13 * x + 27 * y + 9 * z) + 0.08 * Math.sin(31 * z - 19 * x)
    vertices.setXYZ(
      i,
      (x + 0.31 * y * z) * rough,
      clamp(y, -0.38, 0.36) * rough + 0.23 * x * z,
      (z - 0.27 * x * y) * rough,
    )
  }
  chunk.computeVertexNormals()
  const slabs = new T.InstancedMesh(
    chunk,
    new T.MeshStandardMaterial({ color: 0xeef6ff, roughness: 1 }),
    260,
  )
  slabs.frustumCulled = false
  slabs.castShadow = slabs.receiveShadow = true
  const tint = new T.Color()
  for (let i = 0; i < 260; i++) slabs.setColorAt(i, tint.setRGB(1, 1, 1))
  // Glide debris rolls into wet lumps; some carry turf and earth from the bed.
  function tintBlocks(glide, rand) {
    for (let i = 0; i < 260; i++) {
      const dirt = glide ? rand() : 1
      if (!glide) tint.setRGB(1, 1, 1)
      else if (dirt < 0.22) tint.setRGB(0.22 + 0.45 * dirt, 0.15 + 0.32 * dirt, 0.09 + 0.2 * dirt)
      else tint.setRGB(0.86, 0.85, 0.82)
      slabs.setColorAt(i, tint)
    }
    slabs.instanceColor.needsUpdate = true
  }
  root.add(slabs)
  const spray = new T.BufferGeometry()
  const dots = new T.BufferAttribute(new Float32Array(1100 * 3), 3)
  spray.setAttribute('position', dots)
  const grains = new T.Points(
    spray,
    new T.PointsMaterial({ color: 0xf7fcff, size: 0.034, transparent: true, depthWrite: false }),
  )
  grains.frustumCulled = false
  grains.renderOrder = 4
  root.add(grains)
  const obj = new T.Object3D(),
    origin = new T.Vector2(),
    start = new T.Vector2()
  const random = Array.from({ length: 1100 }, () => Array.from({ length: 7 }, Math.random))
  let slide,
    age = 0,
    transport,
    lastFlow = 0
  const ledger = snow.ledger || snowLedger()
  function stop() {
    if (transport) ledger.commit()
    transport = null
    root.visible = false
    snow.scar.value.w = 0
    slide = null
  }
  function trigger(degrees, feet, yaw = 0, options = {}) {
    stop()
    // One reproducible stream for fracture geometry, blocks and powder.
    // Keep the optional random function for callers with custom distributions.
    const seed = options.seed
    const rand = seed === undefined ? Math.random : makeRandom(seed)
    const packDepth = ledger.thickness(feet.x - snow.offset.x, feet.z - snow.offset.y)
    if (packDepth < 0.001) return
    const model = release(degrees, {
      maxWidth: options.terrain ? 60 : 32,
      random: rand,
      ...options,
      yaw,
      packDepth,
    })
    if (seed !== undefined)
      for (const row of random) for (let i = 0; i < row.length; i++) row[i] = rand()
    if (model.strength < 0.04) return
    const c = Math.cos(yaw),
      s = Math.sin(yaw)
    const height = options.terrain
      ? (u, v) => snow.height(feet.x + c * u + s * v, feet.z - s * u + c * v)
      : null
    slide = Object.assign(model, routeSlide(model, height))
    if (!slide.dist) {
      slide = null
      return
    }
    plates.reset(slide, rand)
    tintBlocks(slide.kind === 'glide', rand)
    snow.flowAxis?.set(s, c)
    snow.flowPath?.set(slide.path)
    snow.fracture?.set(slide.length, slide.phase, slide.kind === 'loose' ? 0 : 1, 0)
    start.copy(snow.offset)
    origin.set(feet.x, feet.z)
    transport = snowTransport(slide, ledger, feet.x - start.x, feet.z - start.y, snow.tracks)
    slide.stats = transport.stats
    age = lastFlow = 0
    root.visible = true
    slabs.count = slide.blocks
    puffs.mesh.geometry.instanceCount = slide.clouds
    spray.setDrawRange(
      0,
      Math.round(
        1100 *
          (slide.kind === 'loose'
            ? Math.min(1, 0.35 + slide.strength)
            : slide.kind === 'glide'
              ? slide.strength * 0.25
              : slide.strength),
      ),
    )
    return slide
  }
  function advance(dt, draw = true) {
    if (!slide) return
    age += dt
    const {
      duration,
      strength: k,
      width,
      length,
      pitch,
      path,
      project,
      phase,
      moving,
      creep,
    } = slide
    const time = age / duration
    if (time >= 1) {
      transport.advance(duration, slide.dist)
      stop()
      return
    }
    const x0 = origin.x + (snow.offset.x - start.x),
      z0 = origin.y + (snow.offset.y - start.y)
    const fade = 1 - smoothstep(age, moving + 0.25, duration)
    const head = distanceAt(slide, age),
      front = head / project
    // Glide creep only widens the crack. Every motion clock starts at release.
    const run = age - creep
    const open = Math.max(0, Math.min(width * 0.5, run * (17 + 22 * k)))
    const opening = smoothstep(run, 0, 0.45)
    const loose = slide.kind === 'loose'
    const yaw = slide.yaw,
      cx = Math.cos(yaw),
      sx = Math.sin(yaw)
    // Collision stays at physics frequency. Rebuild the parcel field and
    // visual instances only once per rendered frame at high time scales.
    const zoom =
      k * (1 + Math.min(width, 38) * 0.042) * smoothstep(age, creep * 0.35, creep + 1.35) * fade
    const event = {
      time,
      age,
      front,
      x0,
      z0,
      width,
      project,
      yaw,
      strength: k,
      zoom,
      path,
      open,
      moving,
      creep,
      phase,
      length,
      name: slide.name,
      dist: slide.dist,
      stats: transport.stats,
      focus: x0 * sx + z0 * cx + head * 0.35,
    }
    // Bound the age of the rock contact field during accelerated playback.
    if (draw || age - lastFlow >= 0.1) {
      transport.advance(age, head)
      lastFlow = age
    }
    if (!draw) return event
    snow.scar.value.set(x0, z0, open, fade * (0.45 + 0.55 * k))
    snow.front.value = head
    if (creep) snow.fracture?.setW(slide.gap * smoothstep(age, 0, creep) ** 0.7)
    plates.update(slide, x0, z0, head, open, fade)
    // The slabs tumble and crumble as they travel; loose snow rolls into
    // growing clumps and settles into the lobate runout fan.
    for (let i = 0; i < slabs.count; i++) {
      const [a, b, c, d, e, f, g] = random[i]
      const side = 2 * a - 1,
        delay = (Math.abs(side) * width * 0.5) / (17 + 22 * k) + 0.16 * b
      const life = smoothstep(run, delay, delay + 0.26)
      const lobe = loose ? 0.07 * Math.sin(side * 7.5 + phase * 1.7) : 0
      const flow =
        head *
        (loose ? 0.08 + 0.96 * c : 0.32 + 0.68 * c) *
        (1 - (loose ? 0.2 : 0.24) * side * side + lobe)
      const along = loose
        ? Math.max(-length * 0.35, flow - length * 0.35 * (1 - c))
        : flow - length * crown(side, phase) * (1 - c)
      const cross = profile(path, along, 0) + side * profile(path, along, 1) * (loose ? 0.92 : 1)
      const x = x0 + cross * cx + along * sx,
        z = z0 - cross * sx + along * cx
      const lumpFade = loose ? 1 - smoothstep(age, moving + 0.55, duration) : fade
      const size = loose
        ? (0.09 + 0.21 * d * d) *
          (0.72 + 0.55 * k) *
          life *
          lumpFade *
          (0.55 + 0.45 * smoothstep(along, 0, 7)) *
          (1 - 0.22 * smoothstep(along, 10, 22))
        : (0.15 + 0.62 * d * d) *
          k *
          life *
          fade *
          (0.21 + 0.79 * smoothstep(flow, 0, 2.4)) *
          (1 - 0.38 * smoothstep(flow, 0, 15))
      const settle = loose ? 1 - smoothstep(age, moving * 0.82, moving + 0.45) : 1
      const spin = flow * (e - 0.5) * (loose ? 3.8 : 2.7)
      const bounce = Math.abs(Math.sin(spin * 1.6)) * size * (loose ? 0.34 * settle : 0.63)
      obj.position.set(x, snow.height(x, z) + size * (loose ? 0.2 : 0.15) + bounce, z)
      obj.rotation.set(pitch + spin, f + 0.43 * spin, g * 0.3 + 0.39 * spin)
      if (loose)
        obj.scale.set(size * (0.78 + 0.42 * a), size * (0.62 + 0.38 * g), size * (0.74 + 0.44 * f))
      else obj.scale.set(size * (0.6 + a), size * (0.47 + 0.45 * g), size * (0.5 + f))
      obj.updateMatrix()
      slabs.setMatrixAt(i, obj.matrix)
    }
    slabs.instanceMatrix.needsUpdate = true
    for (let i = 0; i < slide.clouds; i++) {
      const [a, b, c, d, e, f, g] = random[i + 260]
      const side = a * 2 - 1
      const life = smoothstep(
        run,
        loose ? 0.06 + 0.32 * Math.abs(side) + 0.35 * b : 0.13 + 0.5 * Math.abs(side) + 0.49 * b,
        loose ? 0.45 + 0.55 * c : 0.85 + c,
      )
      const lobe = loose ? 0.07 * Math.sin(side * 7.5 + phase * 1.7) : 0
      const along = loose
        ? head * (0.04 + 0.98 * Math.pow(b, 0.65)) * (1 - 0.2 * side * side + lobe) +
          (d - 0.5) * 0.45
        : head * (0.26 + 0.78 * Math.sqrt(b)) * (1 - 0.24 * side * side) +
          (d - 0.53) * length * 0.42
      const halfW = profile(path, along, 1)
      const cross =
        profile(path, along, 0) +
        side * halfW * (loose ? 0.88 : 1) +
        0.42 * k * Math.sin(2 * age + 9 * e) * (loose ? 0.45 : 1)
      const x = x0 + cross * cx + along * sx,
        z = z0 - cross * sx + along * cx
      const radius = loose
        ? Math.min(halfW * 0.62 + 0.22, (0.24 + 0.72 * c) * (0.75 + 0.6 * k)) *
          life *
          (0.35 + 0.65 * smoothstep(along, 0, 5))
        : k * (0.55 + 1.93 * c) * life * (0.25 + smoothstep(head, 0, 5)) * (1 + width * 0.013)
      const y =
        snow.height(x, z) +
        radius *
          (loose
            ? 0.14 + 0.22 * f + 0.06 * Math.sin(3 * age + 7 * d)
            : 0.21 + 0.53 * f + 0.17 * Math.sin(3 * age + 7 * d))
      puffs.centers.setXYZW(i, x, y, z, radius)
      puffs.details.setXY(
        i,
        6 * g + age * (e - 0.5) * 1.6,
        life * fade * (loose ? 0.34 + 0.34 * f : 0.44 + 0.48 * f),
      )
    }
    puffs.centers.needsUpdate = puffs.details.needsUpdate = true
    for (let i = 0; i < spray.drawRange.count; i++) {
      const [a, b, c, d, e, f] = random[i]
      const phase = (age * (loose ? 1.4 + b : 1.1 + b) + c) % 1
      const side = 2 * a - 1
      const along = loose
        ? head * (0.04 + 1.0 * d) * (1 - 0.2 * side * side) + 0.45 * (phase + f - 0.5)
        : head * (0.35 + 0.68 * d) * (1 - 0.24 * side * side) + k * (phase + f - 1)
      const cross =
        profile(path, along, 0) +
        side *
          (profile(path, along, 1) * (loose ? 0.92 : 1) + (loose ? 0.35 : 0.72) * k * phase) *
          opening
      const x = x0 + cross * cx + along * sx,
        z = z0 - cross * sx + along * cx
      dots.setXYZ(
        i,
        x,
        snow.height(x, z) + phase * (1 - phase) * (loose ? 1.8 : 6) * k * e * opening,
        z,
      )
    }
    grains.material.opacity = fade * opening * (loose ? 0.92 : 1)
    grains.material.size = loose ? 0.075 * (0.7 + 0.5 * k) : 0.037 * k
    dots.needsUpdate = true
    return event
  }
  function focusSkier(feet, fallen) {
    puffs.mesh.material.uniforms.subject.value.set(feet.x, feet.y + 0.35, feet.z, fallen ? 1 : 0)
  }
  function layers(powder, debris) {
    puffs.mesh.visible = grains.visible = powder
    slabs.visible = plates.mesh.visible = debris
    if (slide?.kind === 'loose') plates.mesh.visible = false
  }
  return {
    trigger,
    advance,
    stop,
    focusSkier,
    layers,
    get flow() {
      return transport?.flow
    },
  }
}
