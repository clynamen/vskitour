// Development snow-surface inspector: isolates the production snow shader on a
// large sloped plane so tiling patterns and seams can be reproduced and tuned.
// Sun direction, light rig, textures, HDR state and the ground distance fade
// mirror the game, so grazing-angle shading artifacts reproduce here exactly.
// Toggleable real-map ground terms (bedrock grain, satellite cover, baked rock
// shadows, ski-track tint, air haze) close the gap to the in-game look.
import * as T from 'three'
import { ImprovedNoise } from 'three/addons/math/ImprovedNoise.js'
import { daylight } from '../../render/daylight.js'
import { maps } from '../../render/real.js'
import { presets } from '../../sim/graphics.js'
import { makeRandom } from '../../sim/random.js'
import { rockGrain, snowSurface, windCrust } from '../../render/snow-surface.js'
import { tex } from '../../render/terrain/textures.js'
import { $ } from '../dom.js'

// Same sun as the production landscape (src/render/terrain.js). The streaky
// shading artifacts only appear at this grazing light geometry, so the lab
// must not invent its own sun angle.
const SUN = new T.Vector3(-0.88, 0.48, 0.12).normalize()

// Real slopes are never perfectly planar. This gentle relief gives the plane
// varying base normals like a DEM, which is what makes the streaky shading
// patchy and banded in game instead of a uniform sheen.
const noise = new ImprovedNoise()
function relief(lx, lz) {
  return noise.noise(lx * 0.07, lz * 0.07, 3.7) * 0.45 + noise.noise(lx * 0.3, lz * 0.3, 8.2) * 0.1
}

// Procedural stand-in for the rock-shadow canvas rockField bakes at runtime:
// soft down-sun footprints plus tighter contact shadows, 256 m span, sampled
// exactly like the production rockShade texture.
function bakeRockShade() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1024
  const ctx = canvas.getContext('2d')
  const rand = makeRandom(97)
  for (let i = 0; i < 80; i++) {
    const a = (rand() - 0.5) * 220,
      b = (rand() - 0.5) * 220
    const r = 0.3 + rand() * 2.2,
      h = r * (0.5 + rand() * 0.9),
      yaw = rand() * Math.PI * 2
    for (const cast of [true, false]) {
      ctx.save()
      const len = cast ? h * 0.68 : 0
      ctx.translate(512 + 4 * (a - len * SUN.x), 512 + 4 * (b - len * SUN.z))
      ctx.rotate(cast ? Math.atan2(-SUN.z, -SUN.x) : -yaw)
      ctx.scale(4 * (r * 1.12 + len), 4 * r * (cast ? 0.92 : 1.24))
      const fade = ctx.createRadialGradient(0, 0, 0, 0, 0, 1)
      fade.addColorStop(cast ? 0.56 : 0.4, cast ? '#0009' : '#000c')
      fade.addColorStop(1, '#0000')
      ctx.fillStyle = fade
      ctx.fillRect(-1, -1, 2, 2)
      ctx.restore()
    }
  }
  const texture = new T.CanvasTexture(canvas)
  texture.flipY = false
  return texture
}

// Procedural stand-in for the skiTracks window: meandering groove pairs plus
// fainter banks, 64 m span at 32 px/m, red channel = groove depth like production.
function bakePrints() {
  const scale = 32,
    span = 64,
    size = 2048
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, size, size)
  ctx.lineCap = ctx.lineJoin = 'round'
  const rand = makeRandom(4242)
  const px = (x, z) => [(x + span / 2) * scale, (z + span / 2) * scale]
  // Tracks run mostly down the default fall line, some traverse across it.
  const fall = Math.atan2(-0.94, -0.342)
  for (let i = 0; i < 8; i++) {
    const angle = fall + (rand() - 0.5) * (i < 5 ? 0.9 : 2.6)
    const dx = Math.cos(angle),
      dz = Math.sin(angle)
    const len = 30 + rand() * 45,
      startX = (rand() - 0.5) * span,
      startZ = (rand() - 0.5) * span
    const meander = 1.5 + rand() * 3,
      freq = 1 + rand() * 2,
      phase = rand() * 6.28
    const path = (offset) => {
      ctx.beginPath()
      for (let k = 0; k <= 40; k++) {
        const t = k / 40,
          w = Math.sin(t * freq * 6.28 + phase) * meander * t
        const x = startX + dx * len * (t - 0.5) - dz * (w + offset)
        const z = startZ + dz * len * (t - 0.5) + dx * (w + offset)
        const [cx, cy] = px(x, z)
        k ? ctx.lineTo(cx, cy) : ctx.moveTo(cx, cy)
      }
      ctx.stroke()
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.20)'
    ctx.lineWidth = 0.55 * scale
    path(0)
    ctx.strokeStyle = 'rgba(255,255,255,0.85)'
    ctx.lineWidth = 0.13 * scale
    path(-0.55)
    path(0.55)
  }
  const texture = new T.CanvasTexture(canvas)
  texture.flipY = false
  texture.magFilter = texture.minFilter = T.LinearFilter
  return texture
}

export function snowLab(background, snowMaps = null) {
  const scene = new T.Scene()
  scene.background = background
  const camera = new T.PerspectiveCamera(49, 1, 0.1, 2000)

  // Production light rig: same intensities, shadow blending and snow bounce as
  // the game (VSKITOUR_DAYLIGHT), not an ad-hoc sun/hemisphere pair.
  const lights = daylight(scene, SUN)
  const profile =
    Object.values(presets).find((p) => p.level === (snowMaps?.snowLevel.value ?? 2)) ?? presets.high
  lights.setup(profile)
  lights.align({ x: 0, y: 0 }, 0)

  // Share the game's textures and snow uniforms when given, so graphics
  // quality and HDR state stay identical; fall back to local copies when the
  // lab is exercised standalone.
  const loads = []
  const blankCover = new T.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1)
  blankCover.needsUpdate = true
  const terms = {
    uBedrock: { value: true },
    uCover: { value: false },
    uRockShade: { value: true },
    uTracks: { value: true },
    uAir: { value: true },
  }
  const coverCenter = { value: new T.Vector2() }
  const coverSize = { value: 4000 }
  const printOrigin = { value: new T.Vector2(-32, -32) }
  const printSpan = { value: 64 }
  const uniforms = snowMaps
    ? {
        snow: snowMaps.snow,
        crust: snowMaps.crust,
        snowLevel: snowMaps.snowLevel,
        snowHDR: snowMaps.snowHDR,
        sunDir: { value: SUN },
        debugMode: { value: 0 },
        grainMap: snowMaps.grainMap,
        coverMap: { value: blankCover },
        rockShadeTex: { value: bakeRockShade() },
        printsTex: { value: bakePrints() },
        ...terms,
        uCoverCenter: coverCenter,
        uCoverSize: coverSize,
        uPrintOrigin: printOrigin,
        uPrintSpan: printSpan,
      }
    : {
        snow: { value: tex('snow', loads) },
        crust: { value: windCrust() },
        snowLevel: { value: 2 },
        snowHDR: { value: false },
        sunDir: { value: SUN },
        debugMode: { value: 0 },
        grainMap: { value: rockGrain() },
        coverMap: { value: blankCover },
        rockShadeTex: { value: bakeRockShade() },
        printsTex: { value: bakePrints() },
        ...terms,
        uCoverCenter: coverCenter,
        uCoverSize: coverSize,
        uPrintOrigin: printOrigin,
        uPrintSpan: printSpan,
      }
  const debugMode = uniforms.debugMode

  // Load a real map's satellite cover and center sampling on its finish, so
  // the lab reproduces the ground shading of the area in game screenshots.
  const coverCache = new Map()
  async function selectCover(mapId) {
    const map = maps.find((m) => m.id === mapId)
    if (!map) return
    let entry = coverCache.get(mapId)
    if (!entry) {
      entry = Promise.all([
        new T.TextureLoader().loadAsync('assets/' + mapId + '/cover.png'),
        fetch('assets/' + mapId + '/route.json').then((r) => r.json()),
      ]).then(([texture, route]) => {
        const finish = route[route.length - 1]
        return {
          texture,
          center: new T.Vector2(finish[0] / map.size, finish[1] / map.size),
          size: map.size,
        }
      })
      coverCache.set(mapId, entry)
    }
    try {
      const { texture, center, size } = await entry
      uniforms.coverMap.value = texture
      coverCenter.value.copy(center)
      coverSize.value = size
      terms.uCover.value = $('snowCover')?.checked ?? true
    } catch (error) {
      // Warn-and-fallback: the lab keeps the previous (or blank) cover, so the
      // inspector stays usable when a map's satellite texture is missing.
      console.warn('snow_lab_cover', mapId, error)
    }
  }

  const SIZE = 400
  const SEGMENTS = 200
  const geometry = new T.PlaneGeometry(SIZE, SIZE, SEGMENTS, SEGMENTS)
  geometry.rotateX(-Math.PI / 2)

  const material = new T.MeshStandardMaterial({
    color: snowSurface.color,
    roughness: snowSurface.roughness,
  })
  material.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms)
    s.vertexShader =
      'varying vec3 local; varying vec3 terrainN;\n' +
      s.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nlocal=(modelMatrix*vec4(position,1.)).xyz;\nterrainN=normalize(mat3(modelMatrix)*normal);\n',
      )
    // VSKITOUR_GROUND reproduces the game's ground distance fade (ripples fade
    // out beyond 68 m); forestSun and rim stand in for the game-only terms.
    s.fragmentShader =
      '#define VSKITOUR_GROUND\n' +
      'varying vec3 local; varying vec3 terrainN; uniform sampler2D snow,crust,grainMap,coverMap,rockShadeTex,printsTex; uniform float snowLevel,uCoverSize,uPrintSpan; uniform bool snowHDR,uBedrock,uCover,uRockShade,uTracks,uAir; uniform vec3 sunDir; uniform vec2 uCoverCenter,uPrintOrigin; uniform int debugMode;\n' +
      snowSurface.grain +
      s.fragmentShader
        .replace(
          '#include <normal_fragment_maps>',
          `
      vec2 p=local.xz;
      float range=length(vViewPosition);
      float forestSun=1.;
      ${snowSurface.sample}
      // Lab-only: isolate individual octaves to find which one causes patterns.
      if(debugMode==1)ripple=(swell.rg-.5)*.49;
      else if(debugMode==2)ripple=(flake.rg-.5)*1.3;
      else if(debugMode==3)ripple=(chunk.rg-.5)*.22;
      else if(debugMode==4)ripple=n*1.32;
      else if(debugMode==5)ripple=fine*.68;
      if(dot(ripple,ripple)>0.)normal=normalize(normal+mat3(viewMatrix)*vec3(ripple.x,0.,ripple.y));
      `,
        )
        .replace(
          '#include <opaque_fragment>',
          `
      float illumination=dot(normal,mat3(viewMatrix)*sunDir);
      ${snowSurface.light}
      float rim=0.;
      ${snowSurface.sparkle}
      // Real-map ground terms, copied from src/render/terrain.js and toggled
      // from the lab panel, in the same order as the production shader.
      if(uBedrock && 1.-terrainN.y>.07){
        float grain=bedrockGrain(p);
        float exposed=smoothstep(.22,.42,1.-terrainN.y+.35*(.42-grain));
        outgoingLight=mix(outgoingLight,vec3(.18,.21,.25)*(.4+grain)*(.85+.5*illumination),exposed);
      }
      if(uCover){
        vec2 cuv=p/uCoverSize+uCoverCenter;
        vec3 data=texture2D(coverMap,vec2(cuv.x,1.-cuv.y)).rgb;
        float dist=length(local);
        outgoingLight*=.79+.15*data.g+.21*data.b;
        float canopy=data.r*smoothstep(220.,500.,dist);
        outgoingLight=mix(outgoingLight,vec3(.069,.145,.16)+.14*data.g,canopy*.92);
        if(uAir){
          float air=1.-exp(-.000038*dist-.22*(1.-exp(-dist*.00038)));
          outgoingLight=mix(outgoingLight,vec3(.59,.746,.93),air);
        }
      }
      if(uRockShade){
        vec2 stoneUV=p/256.+.5;
        if(all(lessThan(abs(stoneUV-.5),vec2(.5)))){
          float shade=texture2D(rockShadeTex,stoneUV).a;
          outgoingLight*=mix(vec3(1.),vec3(.36,.5,.72),shade);
        }
      }
      if(uTracks){
        vec2 uvTrack=(p-uPrintOrigin)/uPrintSpan;
        if(all(lessThan(abs(uvTrack-.5),vec2(.495)))){
          vec2 tap=1./vec2(textureSize(printsTex,0));
          vec2 uv=uvTrack+tap*(1.38*(chunk.rg-.5)+.46*(flake.ar-.5));
          float mouth=texture2D(printsTex,uv).r;
          float edgeFade=1.-smoothstep(.34,.495,max(abs(uvTrack.x-.5),abs(uvTrack.y-.5)));
          vec3 packedSnow=vec3(.59,.695,.79)+.23*(chunk.b-.5)+.095*(flake.a-.5);
          outgoingLight*=mix(vec3(1.),packedSnow,edgeFade*mouth);
        }
      }
      #include <opaque_fragment>`,
        )
  }

  const ground = new T.Mesh(geometry, material)
  ground.receiveShadow = true
  scene.add(ground)
  // Chain the production daylight patch (shadow blending, bounce) onto the
  // snow material after its own onBeforeCompile is in place.
  lights.bind(ground)

  let orbit = null
  let slopeDeg = 35
  let reliefOn = true
  // Slope rotation around the vertical axis. Sweep it to find the sun angle
  // where the game shows streaky shading; 200° gives bright snow with dark
  // ripple troughs like the real maps, 98° faces away from the sun.
  let aspectDeg = 200

  function groundAt(x, z) {
    const phi = (aspectDeg * Math.PI) / 180
    const lx = x * Math.cos(phi) - z * Math.sin(phi)
    const lz = x * Math.sin(phi) + z * Math.cos(phi)
    return -lz * Math.tan((slopeDeg * Math.PI) / 180) + (reliefOn ? relief(lx, lz) : 0)
  }

  function applyAspect(deg) {
    aspectDeg = deg
    ground.rotation.y = (deg * Math.PI) / 180
  }

  function applySlope(deg) {
    slopeDeg = deg
    const rad = (deg * Math.PI) / 180
    const pos = geometry.attributes.position
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i),
        z = pos.getZ(i)
      pos.setY(i, -z * Math.tan(rad) + (reliefOn ? relief(x, z) : 0))
    }
    pos.needsUpdate = true
    geometry.computeVertexNormals()
    geometry.computeBoundingSphere()
  }

  function reset() {
    const top = $('studioTop').getBoundingClientRect().bottom
    const bottom = $('studioBottom').getBoundingClientRect().top
    camera.setViewOffset(
      innerWidth,
      innerHeight,
      0,
      (innerHeight - top - bottom) / 2,
      innerWidth,
      innerHeight,
    )
    // Hug the surface like the game's chase camera: the ripple normals fade
    // out beyond 68 m (VSKITOUR_GROUND), so the near band must fill the frame.
    const phi = (aspectDeg * Math.PI) / 180
    const fx = Math.sin(phi),
      fz = Math.cos(phi) // downhill direction
    orbit.target.set(-fx * 25, groundAt(-fx * 25, -fz * 25), -fz * 25)
    camera.position.set(fx * 8, groundAt(fx * 8, fz * 8) + 2.5, fz * 8)
    orbit.minDistance = 2
    orbit.maxDistance = 500
    camera.far = 2000
    camera.updateProjectionMatrix()
    orbit.update()
  }

  function enter(controls) {
    orbit = controls
    orbit.autoRotate = false
    applySlope(Number($('snowSlope')?.value ?? 35))
    applyAspect(Number($('snowAspect')?.value ?? aspectDeg))
    const dbg = $('snowDebug')
    if (dbg) debugMode.value = Number(dbg.value)
    syncToggles()
    reset()
  }

  function render(_seconds) {
    // Sync debug controls each frame in case they changed.
    const dbg = $('snowDebug')
    if (dbg) debugMode.value = Number(dbg.value)
    const slopeInput = $('snowSlope')
    if (slopeInput && Number(slopeInput.value) !== slopeDeg) applySlope(Number(slopeInput.value))
    const aspectInput = $('snowAspect')
    if (aspectInput && Number(aspectInput.value) !== aspectDeg)
      applyAspect(Number(aspectInput.value))
  }

  // Wire up controls if the panel exists.
  const slopeInput = $('snowSlope')
  const slopeOut = $('snowSlopeOut')
  if (slopeInput)
    slopeInput.oninput = () => {
      applySlope(Number(slopeInput.value))
      if (slopeOut) slopeOut.textContent = slopeInput.value + '°'
    }
  const aspectInput = $('snowAspect')
  const aspectOut = $('snowAspectOut')
  if (aspectInput)
    aspectInput.oninput = () => {
      applyAspect(Number(aspectInput.value))
      if (aspectOut) aspectOut.textContent = aspectInput.value + '°'
    }
  const debugSel = $('snowDebug')
  if (debugSel) debugSel.onchange = () => (debugMode.value = Number(debugSel.value))
  const resetBtn = $('snowReset')
  if (resetBtn) resetBtn.onclick = reset

  function syncToggles() {
    const bind = (id, uniform) => {
      const el = $(id)
      if (el) uniform.value = el.checked
    }
    bind('snowBedrock', terms.uBedrock)
    bind('snowRockShade', terms.uRockShade)
    bind('snowTracks', terms.uTracks)
    bind('snowAir', terms.uAir)
    const reliefBox = $('snowRelief')
    if (reliefBox) reliefOn = reliefBox.checked
    const coverBox = $('snowCover')
    if (coverBox?.checked) selectCover($('snowCoverMap')?.value ?? 'vincent')
    else terms.uCover.value = false
  }

  for (const [id, uniform] of [
    ['snowBedrock', terms.uBedrock],
    ['snowRockShade', terms.uRockShade],
    ['snowTracks', terms.uTracks],
    ['snowAir', terms.uAir],
  ]) {
    const el = $(id)
    if (el) el.onchange = () => (uniform.value = el.checked)
  }
  const coverBox = $('snowCover')
  if (coverBox)
    coverBox.onchange = () => {
      if (coverBox.checked) selectCover($('snowCoverMap')?.value ?? 'vincent')
      else terms.uCover.value = false
    }
  const coverSel = $('snowCoverMap')
  if (coverSel)
    coverSel.onchange = () => {
      if (coverBox?.checked) selectCover(coverSel.value)
    }
  const reliefBox = $('snowRelief')
  if (reliefBox)
    reliefBox.onchange = () => {
      reliefOn = reliefBox.checked
      applySlope(slopeDeg)
    }

  applySlope(35)
  applyAspect(aspectDeg)
  syncToggles()

  return {
    scene,
    camera,
    enter,
    reset,
    render,
    ground: groundAt,
  }
}
