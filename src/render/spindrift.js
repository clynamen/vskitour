import * as T from 'three'
import { makeRandom } from '../sim/random.js'

// One transparent draw for low wind streaks, loose powder and falling chunks.
// Positions are stored in map metres. Only the upload uses the skier's origin.
const drift = 0,
  mist = 1,
  clump = 2,
  grain = 3
const capacity = 384
const density = [0.36, 0.55, 0.8, 1]

function snowCloud() {
  const geometry = new T.InstancedBufferGeometry()
  const quad = new T.PlaneGeometry(2, 2)
  geometry.setIndex(quad.index)
  geometry.setAttribute('position', quad.attributes.position)
  for (const [name, n] of [
    ['center', 3],
    ['radii', 2],
    ['plume', 4],
  ]) {
    const attribute = new T.InstancedBufferAttribute(new Float32Array(capacity * n), n)
    geometry.setAttribute(name, attribute.setUsage(T.DynamicDrawUsage))
  }
  geometry.instanceCount = 0
  const material = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { wind: { value: new T.Vector2() }, clock: { value: 0 }, opacity: { value: 1 } },
    vertexShader: `
      attribute vec3 center;
      attribute vec2 radii;
      attribute vec4 plume;
      uniform vec2 wind;
      uniform float opacity;
      varying vec2 uv0;
      varying vec4 info;
      void main(){
        vec4 p=modelViewMatrix*vec4(center,1.);
        vec3 flow=mat3(viewMatrix)*vec3(wind.x,plume.w,wind.y);
        float span=length(flow.xy);
        vec2 axis=span>.001&&plume.z<1.5?flow.xy/span:vec2(1.,0.);
        float width=mix(radii.y,radii.x,min(span,1.));
        p.xy+=axis*position.x*width+vec2(-axis.y,axis.x)*position.y*radii.y;
        info=vec4(plume.x*opacity*smoothstep(.55,2.1,-p.z)*(1.-smoothstep(24.,38.,-p.z)),
                  plume.yz,dot(position.xy,axis.yx));
        uv0=position.xy;
        gl_Position=projectionMatrix*p;
      }`,
    fragmentShader: `
      uniform float clock;
      varying vec2 uv0;
      varying vec4 info;
      float hash(vec2 p){
        vec3 a=fract(p.xyx*vec3(.1031,.103,.0973));
        a+=dot(a,a.yzx+33.33);
        return fract((a.x+a.y)*a.z);
      }
      float noise(vec2 p){
        vec2 i=floor(p),f=fract(p);
        f=f*f*(3.-2.*f);
        return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
                   mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
      }
      void main(){
        float r=dot(uv0,uv0);
        if(r>=1.||info.x<.002)discard;
        float alpha=info.x,seed=info.y,kind=info.z;
        vec3 color;
        if(kind>1.5){
          float rim=r+.69*(noise(uv0*3.+seed)-.5)+.28*(noise(uv0*7.+seed)-.5);
          alpha*=1.-smoothstep(.27,.91,rim);
          float light=clamp(.53+.38*uv0.y-.32*rim,0.,1.);
          color=mix(vec3(.22,.31,.48),vec3(.87,.94,1.02),light);
        }else{
          // Advect details inside each expanding plume. Wind streaks stretch
          // along the projected slope, while falling snow tumbles in clumps.
          vec2 p=uv0*vec2(1.7,2.4)+seed;
          p-=vec2(.73,.28)*clock;
          float roll=noise(p);
          float billow=.47*roll+.34*noise(p*2.7+roll*2.)+.19*noise(p*6.8+roll*3.);
          alpha*=(1.-r)*(1.-r)*smoothstep(.17,.78,billow);
          float light=smoothstep(.32,.81,billow+.31*info.w);
          color=mix(vec3(.29,.40,.58),vec3(1.09,1.16,1.23),light);
        }
        gl_FragColor=vec4(color,alpha);
        #include <colorspace_fragment>
      }`,
  })
  const mesh = new T.Mesh(geometry, material)
  mesh.name = 'Local powder'
  mesh.frustumCulled = false
  return mesh
}

export function spindrift(scene, snow, random) {
  // Separate weather randomness from the gameplay and avalanche draws.
  random ??= makeRandom((performance.now() * 1000) >>> 0)
  const cloud = snowCloud(),
    { geometry, material } = cloud
  scene.add(cloud)
  const particles = Array.from({ length: capacity }, () => ({}))
  const forward = new T.Vector3(),
    tip = new T.Vector3(),
    source = new T.Vector3(),
    screen = new T.Vector3()
  let count, clock, nextGust, nextDrop, gust, tour

  function reset(next) {
    tour = next
    count = clock = geometry.instanceCount = 0
    cloud.visible = false
    gust = null
    nextGust = 0.65 + random() * 1.25
    nextDrop = 0.9 + random() * 1.7
  }
  reset(null)

  function add(kind, x, y, z, vx, vy, vz, radius, life, alpha) {
    if (count === capacity) return
    const p = particles[count++]
    p.kind = kind
    p.x = x
    p.y = y
    p.z = z
    p.vx = vx
    p.vy = vy
    p.vz = vz
    p.radius = radius
    p.life = life
    p.alpha = alpha
    p.seed = random() * 89
    // Break the load up over a fraction of a second as it slips off the limb.
    p.age = kind === clump ? -0.22 * (p.seed % 1) : 0
  }
  function puff(x, y, z, amount) {
    for (let i = 0; i < amount; i++) {
      const a = random() * Math.PI * 2,
        speed = 0.18 + random() * 0.84
      add(
        mist,
        x,
        y,
        z,
        Math.cos(a) * speed,
        random() * 0.93,
        Math.sin(a) * speed,
        0.31 + random() * 0.54,
        1.1 + random() * 0.84,
        0.32,
      )
    }
  }

  function burst(matrix, loads, power) {
    if (!loads?.length) return
    // Sample across the crown so a full tree leaves room for wind and landing puffs.
    const samples = Math.min(24, loads.length)
    for (let i = 0; i < samples; i++) {
      const load = loads[Math.floor((i * loads.length) / samples)]
      if (count === capacity) break
      tip.copy(load).applyMatrix4(matrix)
      shed(tip, power >= 1 ? 0.06 : 0.035)
    }
  }

  function unload(camera, scale) {
    const trees = snow.nearbyFirs
    if (!trees?.length) return false
    // Sample a few real branch tips per nearby fir. Prefer visible branches,
    // with an independent chance for trees to either side of the skier.
    let total = 0
    for (const tree of trees) {
      if (!tree.loads.length) continue
      for (let j = 0; j < 10; j++) {
        tip.copy(tree.loads[Math.floor(random() * tree.loads.length)]).applyMatrix4(tree.matrix)
        const x = tip.x + snow.offset.x,
          z = tip.z + snow.offset.y
        const height = tip.y - snow.altitude
        screen.set(x, height, z)
        const d2 = screen.distanceToSquared(camera.position)
        if (d2 < 4 || d2 > 26 * 26 || height - snow.height(x, z) < 0.62) continue
        screen.project(camera)
        const visible =
          Math.abs(screen.x) < 0.94 && Math.abs(screen.y) < 0.9 && Math.abs(screen.z) < 1
        // Prefer the near side of a crown, where the needles are less likely
        // to hide the falling snow.
        const m = tree.matrix.elements
        const near =
          (tip.x - m[12]) * (camera.position.x - x) + (tip.z - m[14]) * (camera.position.z - z) > 0
        const weight = ((visible ? 1 : 0.006) * (near ? 1 : 0.18)) / d2
        total += weight
        if (random() * total < weight) source.copy(tip)
      }
    }
    if (!total) return false
    shed(source, scale)
    return true
  }

  function shed({ x, y, z }, scale) {
    puff(x, y, z, Math.ceil(6 * scale))
    for (let i = 0; i < 52 * scale; i++) {
      const angle = random() * Math.PI * 2,
        speed = 0.12 + random() * 0.64
      const heavy = i < 13 * scale
      add(
        heavy ? clump : grain,
        x + (random() - 0.5) * 0.24,
        y + random() * 0.12,
        z + (random() - 0.5) * 0.24,
        Math.sin(angle) * speed,
        -random() * 1.37,
        Math.cos(angle) * speed,
        heavy ? 0.018 + 0.041 * random() : 0.003 + 0.011 * random(),
        heavy ? 4 : 1.6 + random() * 1.2,
        heavy ? 0.95 : 0.76,
      )
    }
  }

  function beginGust(camera, wx, wz) {
    const d = 6 + random() * 10,
      across = (random() - 0.5) * d * 0.82
    const norm = Math.hypot(forward.x, forward.z) || 1
    const x =
      camera.position.x - snow.offset.x + (d * forward.x + across * forward.z) / norm - 4 * wx
    const z =
      camera.position.z - snow.offset.y + (d * forward.z - across * forward.x) / norm - 4 * wz
    if (tour?.forest?.(x, z) > 0.68) return
    gust = { x, z, age: 0, life: 1.1 + random() * 1.16, speed: 3.3 + 2.6 * random(), budget: 0 }
  }
  function blow(dt, wx, wz, scale) {
    gust.age += dt
    const strength = Math.sin((Math.PI * gust.age) / gust.life)
    if (gust.age >= gust.life) {
      gust = null
      return
    }
    gust.budget += dt * scale * 53 * strength
    while (gust.budget >= 1) {
      gust.budget--
      const across = (random() - 0.5) * 3.9,
        along = random() * 1.5
      const x = gust.x + along * wx - across * wz,
        z = gust.z + along * wz + across * wx
      const v = gust.speed * (0.76 + 0.41 * random())
      if (random() < 0.54) {
        add(
          drift,
          x,
          0.085 + random() * 0.18,
          z,
          v * wx,
          0.07 + 0.61 * random() ** 2,
          v * wz,
          0.22 + 0.28 * random(),
          1.7 + random() * 1.54,
          0.49 + 0.16 * random(),
        )
      } else {
        const bed = snow.altitude + snow.height(x + snow.offset.x, z + snow.offset.y)
        add(
          grain,
          x,
          bed + 0.06,
          z,
          wx * v,
          0.48 + 1.4 * random(),
          wz * v,
          0.009 + random() * 0.012,
          0.6 + random() * 0.5,
          0.76,
        )
      }
    }
  }

  function update(dt, camera, wind, level, hidden = false, treeGust = 0) {
    if (hidden) {
      cloud.visible = false
      return
    }
    material.uniforms.opacity.value = snow.overlayActive ? 0.32 : 1
    if (!dt) return
    const [wx, wz] = wind,
      scale = density[level]
    clock += dt
    camera.getWorldDirection(forward)
    nextGust -= dt
    if (nextGust <= 0) {
      beginGust(camera, wx, wz)
      nextGust = gust ? 4.6 + random() * 4 : 1.6
    }
    if (gust) blow(dt, wx, wz, scale)
    // Strong crown sway can bring the next ambient drop forward.
    nextDrop -= dt * (treeGust >= 0.85 ? 4 : 1)
    if (nextDrop <= 0) nextDrop = unload(camera, scale) ? 3.7 + random() * 5 : 0.75

    for (let i = count - 1; i >= 0; i--) {
      const p = particles[i],
        heavy = p.kind === clump,
        haze = p.kind === mist
      const streak = p.kind === drift
      p.age += dt
      if (p.age < 0) continue
      const drag = 1 - Math.exp(-dt * (heavy ? 0.37 : haze ? 1.12 : 2.2))
      const speed = heavy ? 0.64 : haze ? 1.4 : streak ? 4.9 : 3.1
      p.vx += (wx * speed - p.vx) * drag
      p.vz += (wz * speed - p.vz) * drag
      const curl = Math.sin(p.seed + p.age * 3.1) * 0.43
      p.x += (p.vx - wz * curl) * dt
      p.z += (p.vz + wx * curl) * dt
      const x = p.x + snow.offset.x,
        z = p.z + snow.offset.y
      if (!streak) {
        p.vy -= dt * (heavy ? 9.81 : haze ? 1.1 : 5.6)
        p.vy *= 1 - drag
        p.y += p.vy * dt
      }
      const ground = streak ? 0 : snow.height(x, z) + snow.altitude
      const hit = !streak && p.y <= ground
      if (hit || p.age >= p.life || Math.abs(x) > 46 || Math.abs(z) > 46) {
        count--
        particles[i] = particles[count]
        particles[count] = p
        if (heavy && hit) puff(p.x, ground + 0.055, p.z, 2)
      } else if (
        heavy &&
        Math.floor(p.age * 3 + p.seed) !== Math.floor((p.age - dt) * 3 + p.seed)
      ) {
        // A little powder separates from each chunk as it falls.
        add(mist, p.x, p.y, p.z, p.vx, p.vy * 0.35, p.vz, 0.23 + random() * 0.27, 0.86, 0.29)
      }
    }

    // Pack after simulation so newly spawned puffs and swapped particles
    // always use this frame's floating origin and terrain height.
    const { center, radii, plume } = geometry.attributes
    for (let i = 0; i < count; i++) {
      const p = particles[i],
        streak = p.kind === drift,
        haze = p.kind === mist,
        t = p.age / p.life
      const x = p.x + snow.offset.x,
        z = p.z + snow.offset.y
      const y = streak
        ? snow.height(x, z) + p.y + p.vy * Math.sin(t * Math.PI)
        : p.y - snow.altitude
      const radius = p.radius * (streak || haze ? 0.45 + 1.31 * t : 1)
      const width = streak ? radius * 4.8 : haze ? radius * 1.25 : radius
      const slope = streak
        ? (snow.height(x + wx * 0.6, z + wz * 0.6) - snow.height(x - wx * 0.6, z - wz * 0.6)) / 1.2
        : 0
      const alpha = p.alpha * Math.max(0, Math.min(1, t * (streak ? 5 : 21), (1 - t) * 2.1))
      center.setXYZ(i, x, y, z)
      radii.setXY(i, width, radius)
      plume.setXYZW(i, alpha, p.seed, p.kind, slope)
    }
    geometry.instanceCount = count
    cloud.visible = count > 0
    if (!count) return
    material.uniforms.clock.value = clock
    material.uniforms.wind.value.set(wx, wz)
    center.needsUpdate = radii.needsUpdate = plume.needsUpdate = true
  }
  return { reset, update, burst }
}
