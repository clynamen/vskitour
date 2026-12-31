// @ts-check
import * as T from 'three'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { ImprovedNoise } from 'three/addons/math/ImprovedNoise.js'
import { makeRandom } from '../sim/random.js'
import { segmentDistanceSq } from '../sim/math.js'

// Intersect a rough ellipsoid with oblique joint planes. Shared directions
// receive identical displacement, including at the edges of the triangles.
export function crag(index, detail = 10) {
  const rand = makeRandom(1763 + index * 137),
    noise = new ImprovedNoise()
  const geo = new T.IcosahedronGeometry(1, detail),
    p = geo.attributes.position
  const cuts = []
  for (let j = 0; j < 9; j++) {
    const a = 2.4 * j + rand() * 0.65
    cuts.push([
      new T.Vector3(Math.cos(a), rand() * 1.7 - 0.58, Math.sin(a)).normalize(),
      0.59 + rand() * 0.37,
    ])
  }
  cuts.push([
    new T.Vector3(rand() * 0.7 - 0.35, 1, rand() * 0.4 - 0.2).normalize(),
    0.67 + rand() * 0.27,
  ])
  const dip = rand() * 1.34 - 0.67,
    strike = rand() * 0.84 - 0.42,
    offset = rand() * 0.63 - 0.21
  const slip = 0.16 * Math.sin(index * 31)
  const v = new T.Vector3()
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i)
    let r = 1
    for (const [axis, d] of cuts) r = Math.min(r, d / Math.max(0.01, axis.dot(v)))
    const { x, y, z } = v
    const seam = y + dip * x + strike * z
    const fault = x - 0.31 * z + 0.18 * y + slip
    // Break the silhouette along two intersecting joint sets.
    r -= 0.079 * Math.exp(-86 * fault * fault) * T.MathUtils.smoothstep(y, -0.51, 0.45)
    r += 0.052 * Math.tanh(28 * (seam - offset)) + 0.032 * Math.tanh(32 * fault)
    r +=
      0.12 * noise.noise(x * 2 + index, seam * 3, z * 2) +
      0.052 * noise.noise(x * 6, seam * 9, z * 6)
    r -= 0.055 * Math.exp(-90 * (seam - offset) ** 2)
    p.setXYZ(i, r * (x + 0.13 * y), r * y, r * z)
  }
  geo.deleteAttribute('normal')
  geo.deleteAttribute('uv')
  const solid = mergeVertices(geo)
  solid.computeVertexNormals()
  // Lift the load-bearing ledges into a rounded snow lip. Keep the
  // underlying rock normal for the snow mask and texture projection.
  const pos = solid.attributes.position,
    n = solid.attributes.normal
  const joints = new T.BufferAttribute(new Float32Array(pos.count * 2), 2)
  const mantle = new T.BufferAttribute(new Float32Array(pos.count), 1)
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i),
      y = pos.getY(i),
      z = pos.getZ(i)
    const radial = Math.hypot(x - 0.13 * y, y, z)
    joints.setXY(
      i,
      y + dip * (x - 0.13 * y) + strike * z - offset * radial,
      x + 0.05 * y - 0.31 * z + slip * radial,
    )
    const wind = noise.noise(x * 3.1 + index, 1.31 + y, z * 3.1)
    const cover = T.MathUtils.smoothstep(n.getY(i) + 0.33 * y + 0.25 * wind, 0.42, 0.91)
    const lift = cover * (0.061 + 0.071 * Math.max(0, y) + 0.036 * wind)
    mantle.setX(i, cover)
    pos.setXYZ(i, x + n.getX(i) * lift * 0.34, y + lift, z + n.getZ(i) * lift * 0.34)
  }
  solid.setAttribute('joints', joints)
  solid.setAttribute('mantle', mantle)
  solid.setAttribute('bedNormal', n.clone())
  solid.computeVertexNormals()
  return solid
}

function clearRoute(tour, x, z, r) {
  if (!tour) return Math.abs(x) > 4 + r
  if (!tour.real) return Math.abs(x - tour.ridge(-z)) > 5 + 1.25 * r
  if (tour.cleared?.(x, z) || tour.forest(x, z) > 0.48) return false
  for (let i = 1; i < tour.route.length; i++) {
    const [a, b] = tour.route[i - 1]
    if (segmentDistanceSq(x, z, a, b, tour.route[i][0], tour.route[i][1]) < (3 + r) ** 2)
      return false
  }
  return true
}

// Seed each outcrop independently so moving the render window never
// reshuffles a boulder. Small fragments share the parent rock's strike.
export function scatter(tour, cx, cz) {
  const stones = []
  function cluster(a, b, r, rand, shape) {
    const strike = rand() * Math.PI,
      aspect = 0.62 + rand() * 0.56
    const count = 4 + Math.floor(rand() * 7)
    for (let i = 0; i < count; i++) {
      const radius = i ? r * (0.055 + 0.48 * rand() ** 2) : r
      const angle = rand() * Math.PI * 2,
        d = i ? r * (0.7 + rand() * 1.65) : 0
      const x = a + d * Math.cos(angle),
        z = b + d * Math.sin(angle)
      const h = radius * aspect * (0.74 + 0.58 * rand()),
        yaw = strike + rand() * 0.64
      const variant = Math.floor(rand() * 6),
        width = 0.61 + rand() * 0.38
      if (!tour && (Math.abs(x) > 19 || Math.abs(z) > 26)) continue
      if (
        tour?.real &&
        (x < -tour.ox || x > tour.size - tour.ox || z < -tour.oz || z > tour.size - tour.oz)
      )
        continue
      if (clearRoute(tour, x, z, radius))
        stones.push({
          x,
          z,
          radius,
          h,
          yaw,
          variant: !i && shape !== undefined ? shape : variant,
          width,
        })
    }
  }
  if (!tour) {
    const rand = makeRandom(154)
    const groups = [
      [-6, -10, 2.1],
      [9, -16, 3.8],
      [13, 6, 2.7],
      [-8, 13, 1.8],
      [-16, -21, 4.4],
      [6, -5, 0.74],
    ]
    groups.forEach((c, i) => cluster(...c, rand, i))
  } else {
    // Put prominent outcrops along alternating shoulders of the ridge.
    if (!tour.real) {
      const rand = makeRandom(tour.seed)
      for (let j = 0; j < 7; j++) {
        const n = 14 + j * 18 + rand() * 5,
          r = 1.6 + rand() * 2.2
        cluster(tour.ridge(n) + (j % 2 ? 1 : -1) * (5.2 + 1.25 * r), -n, r, rand)
      }
    }
    for (let i = Math.floor((cx - 98) / 18); i <= Math.floor((cx + 98) / 18); i++)
      for (let j = Math.floor((cz - 98) / 18); j <= Math.floor((cz + 98) / 18); j++) {
        const rand = makeRandom(
          Math.imul(i, 73856093) ^ Math.imul(j, 19349663) ^ (tour.seed || 18631),
        )
        const x = (i + rand()) * 18,
          z = (j + rand()) * 18
        const slope = tour.slope(x, z).angle
        if (rand() > (tour.real ? 0.26 : 0.48) + 0.011 * slope) continue
        cluster(x, z, 0.5 + (2.6 + 0.055 * slope) * rand() ** 1.6, rand)
      }
  }
  return stones
}

export const rockRadius = (stone) => stone.radius * (0.44 + 0.33 * stone.width)

// Position of the rock centre relative to the snow under the skier.
export function rockContact(stone, x, z, slope) {
  return {
    x: stone.x,
    z: stone.z,
    radius: rockRadius(stone),
    height: stone.h,
    lift: stone.lift || 0,
    base: (stone.x - x) * slope.dx + (stone.z - z) * slope.dz + (stone.lift || 0),
  }
}

export function hitRock(stones, x, z, X, Z, mover, crossing, clearance = 0) {
  const dx = X - x,
    dz = Z - z,
    d2 = dx * dx + dz * dz
  let best = null
  for (const stone of stones) {
    if (stone === mover || stone.h < 0.38) continue
    if (clearance > 0 && clearance > stone.h + (stone.lift || 0)) continue
    // While crossing, the ragdoll resolves this specific rock in 3D.
    if (
      crossing &&
      stone.x === crossing.x &&
      stone.z === crossing.z &&
      Math.hypot(x - stone.x, z - stone.z) <= rockRadius(stone) + 0.27
    )
      continue
    const u = x - stone.x,
      v = z - stone.z,
      b = u * dx + v * dz
    if (b >= 0) continue
    const r = rockRadius(stone) + (mover ? mover.radius * 0.65 : 0.26)
    const disc = b * b - d2 * (u * u + v * v - r * r)
    if (disc < 0) continue
    const t = Math.max(0, (-b - Math.sqrt(disc)) / d2)
    if (t <= 1 && (!best || t < best.t)) best = { t, stone }
  }
  return best
}

// The render window is regenerated from seeds. Keep only the stones whose
// original positions have changed, keyed by their exact seeded coordinates.
export function rockMotion() {
  const moved = new Map(),
    rolling = new Set()
  const key = (stone) => stone.x + ',' + stone.z
  const axis = new T.Vector3(),
    turn = new T.Quaternion()
  function populate(generated, cx, cz) {
    const visible = generated.filter((stone) => !moved.has(key(stone)))
    for (const stone of moved.values()) {
      if (rolling.has(stone) || Math.hypot(stone.x - cx, stone.z - cz) < 145) visible.push(stone)
    }
    return visible
  }
  function advance(stones, dt, flow, height, depth, trees) {
    if (!dt || (!flow && !rolling.size)) return false
    // Approximate flow force with submerged area times speed squared.
    // Resistance grows with volume. Large outcrops remain rooted in bedrock.
    if (flow)
      for (const rock of stones) {
        if (rock.radius >= 1.15 || rolling.has(rock)) continue
        const snow = flow(rock.x, rock.z)
        if (!snow) continue
        const load = Math.min(1, snow.depth / (2 * rock.h)) * (snow.vx ** 2 + snow.vz ** 2)
        if (load < 3 + 36 * rock.radius) continue
        if (!rock.rotation) {
          moved.set(key(rock), rock)
          rock.rotation = new T.Quaternion().setFromAxisAngle(upAxis, rock.yaw)
          rock.vx = rock.vz = rock.lift = rock.vy = 0
        }
        rolling.add(rock)
      }
    if (!rolling.size) return false
    const steps = Math.ceil(dt * 60),
      h = dt / steps
    for (const rock of rolling) {
      const r = rock.radius
      for (let i = 0; i < steps; i++) {
        const { x, z } = rock
        const snow = flow?.(x, z)
        const wet = snow ? Math.min(1, snow.depth / (2 * rock.h)) : 0
        const dx = height(x + 0.5, z) - height(x - 0.5, z)
        const dz = height(x, z + 0.5) - height(x, z - 0.5)
        const gravity = 9.81 / (1 + dx * dx + dz * dz)
        const coupling = 1 - Math.exp((-h * wet * 1.6) / (0.18 + r))
        rock.vx += ((snow?.vx || 0) - rock.vx) * coupling - gravity * dx * h
        rock.vz += ((snow?.vz || 0) - rock.vz) * coupling - gravity * dz * h
        const speed = Math.hypot(rock.vx, rock.vz)
        // Snow resists rolling more strongly as the moving layer drains.
        const friction =
          (1 - 0.92 * wet) * (2.2 + gravity * Math.hypot(dx, dz)) + 0.09 * speed * speed
        const scale = Math.max(0, 1 - (h * friction) / (speed || 1))
        rock.vx *= scale
        rock.vz *= scale
        const X = x + h * rock.vx,
          Z = z + h * rock.vz
        const stone = hitRock(stones, x, z, X, Z, rock)
        const tree = trees?.(x, z, X, Z)
        const hit = stone && (!tree || stone.t < tree.t) ? stone : tree
        const fraction = hit ? Math.max(0, hit.t - 0.002) : 1
        rock.x += (X - x) * fraction
        rock.z += (Z - z) * fraction
        if (hit) {
          const other = hit.stone || hit.tree
          const a = rock.x - other.x,
            b = rock.z - other.z
          const impulse = (1.22 * (a * rock.vx + b * rock.vz)) / (a * a + b * b || 1)
          rock.vx = (rock.vx - a * impulse) * 0.68
          rock.vz = (rock.vz - b * impulse) * 0.68
        }
        const travel = Math.hypot(rock.x - x, rock.z - z)
        if (travel) {
          axis.set(rock.z - z, 0, x - rock.x).normalize()
          rock.rotation
            .premultiply(turn.setFromAxisAngle(axis, travel / Math.max(0.09, 0.8 * r)))
            .normalize()
        }
        // Rise with the flow, then sink partway into the compacted deposit.
        const target = depth(rock.x, rock.z) + rock.h * (0.15 + 0.45 * wet)
        rock.vy += h * (85 * (target - rock.lift) - 15 * rock.vy)
        rock.lift += h * rock.vy
        if (
          !wet &&
          scale * speed < 0.025 &&
          Math.abs(rock.vy) < 0.035 &&
          Math.abs(target - rock.lift) < 0.01
        ) {
          rock.vx = rock.vz = rock.vy = 0
          rock.lift = target
          rolling.delete(rock)
          break
        }
      }
    }
    return true
  }
  return {
    advance,
    populate,
    get active() {
      return rolling.size > 0
    },
    reset() {
      moved.clear()
      rolling.clear()
    },
  }
}
const upAxis = new T.Vector3(0, 1, 0)

export function rockMaterial(texture, snowMaps, snowSurface) {
  const material = new T.MeshStandardMaterial({ roughness: 0.88 })
  material.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, snowMaps, {
      stoneMap: { value: texture },
      snowColor: { value: snowSurface.color },
      snowRoughness: { value: snowSurface.roughness },
    })
    const varyings =
      'varying vec2 jointDistance; varying vec3 stoneP,stoneN,stoneLocal; varying float snowCap;\n'
    s.vertexShader =
      'attribute vec2 joints; attribute float mantle; attribute vec3 bedNormal;\n' +
      varyings +
      s.vertexShader.replace(
        '#include <begin_vertex>',
        `
      #include <begin_vertex>
      stoneP=(instanceMatrix*vec4(position,1.)).xyz;
      stoneLocal=position;
      stoneN=normalize(mat3(instanceMatrix)*(bedNormal/vec3(
        dot(instanceMatrix[0].xyz,instanceMatrix[0].xyz),
        dot(instanceMatrix[1].xyz,instanceMatrix[1].xyz),
        dot(instanceMatrix[2].xyz,instanceMatrix[2].xyz))));
      jointDistance=joints;
      snowCap=mantle;`,
      )
    s.fragmentShader =
      varyings +
      `
      uniform sampler2D stoneMap,snow,crust;
      uniform vec3 snowColor;
      uniform float snowRoughness,snowLevel; uniform bool snowHDR;
      vec3 sampleFace(vec3 q,vec3 w){
        return texture2D(stoneMap,q.zy).rgb*w.x+texture2D(stoneMap,q.xz).rgb*w.y+texture2D(stoneMap,q.xy).rgb*w.z;
      }
    ` +
      s.fragmentShader
        .replace(
          '#include <map_fragment>',
          `
      vec3 w=pow(abs(normalize(stoneN)),vec3(4.));
      w/=dot(w,vec3(1.));
      vec3 q=stoneP;
      q.y+=q.x*.19-q.z*.12;
      vec3 grain=sampleFace(q*.258,w);
      vec3 chip=sampleFace(q*1.41+vec3(.17,.61,.41),w);
      float fleck=sampleFace(q*5.2,w).r;
      float fissure=jointDistance.x;
      float split=jointDistance.y;
      float warp=.18*(grain.r-.45)+.06*(chip.g-.44);
      float gap=min(abs(fissure+warp),abs(split+.6*warp)+.045*abs(stoneLocal.z));
      float crack=(1.-smoothstep(.001,.018+fwidth(gap),gap))*smoothstep(.19,.51,chip.r);
      float mineral=smoothstep(.47,.67,grain.r+.32*(chip.g-.47));
      vec3 tone=mix(vec3(.44,.55,.65),vec3(.79,.77,.71),mineral);
      vec3 basalt=pow(grain,vec3(2.15))*tone*(.35+chip.g+.48*fleck)*(1.-.78*crack);
      float dust=smoothstep(.57,.84,stoneN.y+.18*stoneLocal.y+.79*(grain.g-.44)+.86*(chip.g-.44));
      float frost=smoothstep(.31,.67,snowCap+warp*1.86+.26*(fleck-.45));
      frost=max(frost,.83*dust);
      // Project onto the fixed map plane, independent of the moving
      // scene origin and of the orbit camera in the development scene.
      vec2 p=stoneP.xz;
      float range=length(vViewPosition);
${snowSurface.sample}
      float occlusion=.42+.58*smoothstep(-.35,.32,stoneLocal.y);
      diffuseColor.rgb=mix(basalt,snowColor,frost)*occlusion;`,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `
      #include <roughnessmap_fragment>
      roughnessFactor=mix(.56+.36*chip.g,snowRoughness,frost);`,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `
      vec3 faceN=normalize(cross(dFdx(vViewPosition),dFdy(vViewPosition)));
      normal=normalize(mix(normal,faceN,.24*(1.-frost)));
      vec3 dp=dFdx(vViewPosition),dq=dFdy(vViewPosition);
      vec3 a=cross(dq,normal),b=cross(normal,dp);
      float det=dot(dp,a);
      float relief=.066*grain.g+.016*chip.g+.003*fleck-.012*crack;
      vec3 stoneNormal=normalize(abs(det)*normal+sign(det)*(dFdx(relief)*a+dFdy(relief)*b));
      // Blend in side projections as the cap rolls over the rock lip.
      // Keep horizontal ledges identical to the surrounding snowfield.
      vec3 slope=inverseTransformDirection(normal,viewMatrix);
      float side=1.-smoothstep(.24,.81,abs(slope.y));
      float sideX=slope.x*slope.x/max(.0001,dot(slope.xz,slope.xz));
      vec4 acrossX=texture2D(crust,wind*stoneP.zy*.125);
      vec4 acrossZ=texture2D(crust,wind*stoneP.xy*.125);
      vec2 lipX=transpose(wind)*(acrossX.rg-.5)+(texture2D(snow,stoneP.zy*.63).rg-.5)*.68;
      vec2 lipZ=transpose(wind)*(acrossZ.rg-.5)+(texture2D(snow,stoneP.xy*.63).rg-.5)*.68;
      vec3 lip=mix(vec3(lipZ,0.),vec3(0.,lipX.yx),sideX);
      vec3 reliefNormal=mix(vec3(ripple.x,0.,ripple.y),lip,side);
      flake=mix(flake,mix(acrossZ,acrossX,sideX),side);
      vec3 capNormal=normalize(normal+mat3(viewMatrix)*reliefNormal);
      normal=normalize(mix(stoneNormal,capNormal,frost));`,
        )
        .replace(
          '#include <opaque_fragment>',
          `
      vec3 bareLight=outgoingLight;
      float illumination=0.;
      #if NUM_DIR_LIGHTS > 0
        illumination=dot(normal,directionalLights[0].direction);
      #endif
${snowSurface.light}
${snowSurface.sparkle}
      outgoingLight=mix(bareLight,outgoingLight,frost);
      #include <opaque_fragment>`,
        )
  }
  return material
}

export function rockField(scene, material, sun) {
  const group = new T.Group()
  scene.add(group)
  const batches = Array.from({ length: 12 }, (_, i) => {
    const mesh = new T.InstancedMesh(crag(i % 6, i < 6 ? 10 : 3), material, 2048)
    mesh.count = 0
    mesh.receiveShadow = true
    group.add(mesh)
    return mesh
  })
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1024
  const ctx = canvas.getContext('2d'),
    shadow = new T.CanvasTexture(canvas)
  shadow.flipY = false
  const center = new T.Vector2(),
    obj = new T.Object3D()
  const motion = rockMotion()
  let stones = [],
    last,
    dirty = false,
    shadowAge = 0
  function advance(dt, flow, height, depth, trees) {
    if (motion.advance(stones, dt, flow, height, depth, trees)) {
      dirty = true
      shadowAge += dt
    }
  }
  function update(tour, x, z, height, force = false) {
    group.position.set(tour ? -x : 0, tour ? -tour.sample(x, z) : 0, tour ? -z : 0)
    const rebuild = force || last !== tour || Math.hypot(center.x - x, center.y - z) >= 16
    if (!rebuild && !dirty) return
    if (force || last !== tour) motion.reset()
    if (rebuild) {
      last = tour
      center.set(x, z)
      stones = motion.populate(scatter(tour, x, z), x, z)
    }
    const shade = rebuild || !motion.active || shadowAge >= 0.2
    dirty = false
    if (shade) {
      shadowAge = 0
      ctx.clearRect(0, 0, 1024, 1024)
    }
    for (const mesh of batches) mesh.count = 0
    for (const stone of stones) {
      const { x: a, z: b, radius: r, h, yaw, variant, width, rotation, lift = 0 } = stone
      // Keep the full silhouette close to the camera and on large outcrops.
      const distance = Math.hypot(a - x, b - z)
      if (r < 0.18 && distance > 54) continue
      const mesh = batches[variant + (distance > 17 + 12 * r ? 6 : 0)]
      if (rotation || stone.ground === undefined) stone.ground = height(a, b)
      obj.position.set(a, stone.ground - h * 0.13 + lift, b)
      if (rotation) obj.quaternion.copy(rotation)
      else obj.rotation.set(0, yaw, 0)
      obj.scale.set(r, h, r * width)
      obj.updateMatrix()
      mesh.setMatrixAt(mesh.count++, obj.matrix)
      if (!shade) continue
      // Project a soft footprint down-sun and a tighter contact shadow.
      for (const cast of [true, false]) {
        ctx.save()
        const len = cast ? h * 0.68 : 0
        ctx.translate(
          512 + 4 * (a - center.x - len * sun.x),
          512 + 4 * (b - center.y - len * sun.z),
        )
        ctx.rotate(cast ? Math.atan2(-sun.z, -sun.x) : -yaw)
        ctx.scale(4 * (r * 1.12 + len), 4 * r * (cast ? 0.92 : 1.24 * width))
        const fade = ctx.createRadialGradient(0, 0, 0, 0, 0, 1)
        fade.addColorStop(cast ? 0.56 : 0.4, cast ? '#0009' : '#000c')
        fade.addColorStop(1, '#0000')
        ctx.fillStyle = fade
        ctx.fillRect(-1, -1, 2, 2)
        ctx.restore()
      }
    }
    if (shade) shadow.needsUpdate = true
    for (const mesh of batches) {
      mesh.instanceMatrix.needsUpdate = true
      mesh.computeBoundingSphere()
    }
  }
  function clear() {
    ctx.clearRect(0, 0, 1024, 1024)
    shadow.needsUpdate = true
    for (const mesh of batches) mesh.count = 0
  }
  return {
    group,
    clear,
    update,
    advance,
    center,
    shadow,
    hit: (...args) => hitRock(stones, ...args),
  }
}
