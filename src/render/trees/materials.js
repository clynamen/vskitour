// @ts-check
import * as T from 'three'
import { lodDefaults } from '../../sim/graphics.js'
import { makeRandom } from '../../sim/random.js'
import { treeWind } from './wind.js'

// Foliage look controls, shared by every foliage material like treeWind is
// shared by every swaying material.
export const treeLook = {
  spec: { value: 0.22 },
  rim: { value: 0.1 },
  round: { value: 0.7 },
}

// Inject a height-squared bend into a Lambert material's vertex shader: the
// base stays planted, the crown leans downwind, and a fast flutter rides on
// top during gusts. Instanced trees derive their local wind direction and a
// per-tree phase from the instance matrix, so a forest sways coherently
// downwind without moving in lockstep. The gust front travels up the stem
// (height-dependent phase lag), so the crown trails the trunk instead of the
// whole tree leaning as one rigid piece. A per-instance pushData attribute
// (push.js) additionally bends the contact-side whorl band around the height
// the player brushed through, weighted by radial distance so branch tips move
// while the trunk attachment and the trunk itself stay planted. Foliage
// materials also get a backlit translucency term in the fragment shader
// (strength per material).
// Foliage cards get extra fragment work so flat spray ribbons shade like
// rounded needle masses: normals bend sideways across each card (cylinder
// trick driven by the atlas v coordinate), a waxy specular glints off the
// needles, and a fresnel rim lifts silhouettes. Non-foliage materials keep
// just the sway and translucency.
function addSway(material, translucency = 0, foliage = false) {
  // The uniform object is created up front and stashed on userData so the
  // Settings sliders can retune translucency live, before or after compile.
  const translucencyUniform = { value: translucency }
  material.userData.translucency = translucencyUniform
  material.customProgramCacheKey = () => (foliage ? 'sway-foliage' : 'sway-solid')
  material.onBeforeCompile = (s) => {
    s.uniforms.treeTime = treeWind.time
    s.uniforms.treeGust = treeWind.gust
    s.uniforms.treeDir = treeWind.dir
    s.uniforms.treeTranslucency = translucencyUniform
    // Foliage shares the live look controls; other materials get zeros so
    // their spec/rim block is skipped.
    s.uniforms.treeSpec = foliage ? treeLook.spec : { value: 0 }
    s.uniforms.treeRim = foliage ? treeLook.rim : { value: 0 }
    s.uniforms.treeRound = foliage ? treeLook.round : { value: 0 }
    s.vertexShader =
      'uniform float treeTime;uniform float treeGust;uniform vec2 treeDir;\n' +
      '#ifdef USE_INSTANCING\nattribute vec4 pushData;\n#endif\n' +
      s.vertexShader
    s.vertexShader = s.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
    #ifdef USE_INSTANCING
      vec3 swayDir=normalize(transpose(mat3(instanceMatrix))*vec3(treeDir.x,0.,treeDir.y));
      float swayPhase=dot(instanceMatrix[3].xz,vec2(.37,.23));
    #else
      vec3 swayDir=vec3(treeDir.x,0.,treeDir.y);
      float swayPhase=0.;
    #endif
    float swayH=clamp(transformed.y,0.,1.);
    float swayLag=swayH*1.35;
    float swayWave=sin(treeTime*2.3-swayLag+swayPhase*6.2831);
    float swayAmt=treeGust*.13*swayH*swayH*(.75+.5*fract(swayPhase*7.3))*(.78+.34*swayWave);
    float swayFlutter=1.+.16*sin(treeTime*7.+swayPhase*5.)*min(treeGust,1.);
    vec2 swayCross=vec2(-swayDir.z,swayDir.x);
    transformed.xz+=swayDir.xz*swayAmt*swayFlutter+swayCross*(treeGust*.035*swayH*swayH*swayH*sin(treeTime*1.7-swayLag*1.4+swayPhase*4.));
    #ifdef USE_INSTANCING
      // Branch push (push.js): bend only the whorl band around the contact
      // height, only on the side facing the player, weighted by radial
      // distance so tips move and the trunk attachment stays planted. The
      // epsilon guard also skips NaN garbage from unbound attributes.
      float pushBend=pushData.z;
      if(pushBend>0.0001||pushBend<-0.0001){
        vec2 pushDirW=pushData.xy;
        float pushLen=length(pushDirW);
        vec3 pushDir=pushLen>0.0001?normalize(transpose(mat3(instanceMatrix))*vec3(pushDirW.x,0.,pushDirW.y)):vec3(1.,0.,0.);
        vec2 pushRadial=transformed.xz;
        float pushRadialLen=length(pushRadial);
        vec2 pushRadialDir=pushRadialLen>0.0001?pushRadial/pushRadialLen:vec2(1.,0.);
        float pushAlign=max(0.,-dot(pushRadialDir,pushDir.xz));
        float pushRadialW=smoothstep(0.03,0.25,pushRadialLen);
        float pushDY=(transformed.y-pushData.w)/0.18;
        float pushHeightW=exp(-pushDY*pushDY);
        transformed.xz+=pushDir.xz*(pushBend*pushAlign*pushRadialW*pushHeightW);
      }
    #endif`,
    )
    s.fragmentShader =
      'uniform float treeTranslucency;uniform float treeSpec;uniform float treeRim;uniform float treeRound;\n' +
      s.fragmentShader
    if (foliage) {
      // Round the flat cards in both directions: the atlas v coordinate
      // encodes the position across each spray (-1..1) and u runs along it,
      // so bend the normal sideways and lengthwise and the card shades like
      // a curved frond of needles instead of a flat ribbon.
      s.fragmentShader = s.fragmentShader.replace(
        '#include <lights_fragment_begin>',
        `{
      vec3 cardView=normalize(vViewPosition);
      vec3 cardSide=cross(normal,cardView);
      float cardSideLen=length(cardSide);
      cardSide=cardSideLen>0.001?cardSide/cardSideLen:vec3(1.,0.,0.);
      vec3 cardLong=cardView-normal*dot(normal,cardView);
      float cardLongLen=length(cardLong);
      cardLong=cardLongLen>0.001?cardLong/cardLongLen:vec3(0.,1.,0.);
      float cardT=(1.-vMapUv.y)*4.;
      float cardAcross=clamp((cardT-floor(cardT)-.5)/.465,-1.,1.);
      float cardAlong=clamp(vMapUv.x*2.-1.,-1.,1.);
      normal=normalize(normal+cardSide*cardAcross*treeRound+cardLong*cardAlong*treeRound*.5);
    }
    #include <lights_fragment_begin>`,
      )
    }
    // Backlit translucency, waxy specular and fresnel rim need the sun light
    // (directLight); the daylight patch's shadow factor applies when bound.
    s.fragmentShader = s.fragmentShader.replace(
      '#include <lights_fragment_end>',
      `#include <lights_fragment_end>
    #if NUM_DIR_LIGHTS > 0
      vec3 transView=normalize(vViewPosition);
      float sunVis=1.;
      #ifdef VSKITOUR_DAYLIGHT
        sunVis=sunlight;
      #endif
      float transBack=pow(saturate(dot(-directLight.direction,transView)),2.2);
      float transFace=abs(dot(normal,transView));
      reflectedLight.directDiffuse+=diffuseColor.rgb*directLight.color*
        (transBack*mix(.4,1.,transFace)*treeTranslucency);
      if(treeSpec>0.||treeRim>0.){
        vec3 halfDir=normalize(directLight.direction+transView);
        float nh=saturate(dot(normal,halfDir));
        // Dark needle texels are waxy; bright snow texels stay rough. The
        // glint is neutral-tinted so low sun does not turn needles gold.
        float wax=1.-smoothstep(.5,.8,dot(diffuseColor.rgb,vec3(.3333)));
        float spec=(pow(nh,140.)*.3+pow(nh,16.)*.015)*wax;
        reflectedLight.directDiffuse+=directLight.color*spec*treeSpec*vec3(.9,1.,.95);
        float fres=pow(1.-saturate(dot(normal,transView)),4.);
        reflectedLight.indirectDiffuse+=vec3(.55,.68,.85)*fres*treeRim*sunVis;
      }
    #endif`,
    )
  }
  return material
}

// View-dependent relief for bark. The geometric tangent frame is computed
// before albedo sampling, then a short ray march finds the height-field
// intersection. All color/normal/ORM lookups use the resulting UV, so cracks
// move and occlude correctly as the camera moves instead of looking painted on.
function addBarkRelief(material, map) {
  const reliefScale = { value: 0.05 }
  const heightUniform = { value: map.userData.displacementMap }
  material.userData.reliefScale = reliefScale
  material.userData.barkHeight = heightUniform
  const compile = material.onBeforeCompile
  const cacheKey = material.customProgramCacheKey
  material.customProgramCacheKey = () => cacheKey() + '-bark-relief-v3'
  material.onBeforeCompile = function (shader, renderer) {
    compile.call(this, shader, renderer)
    shader.uniforms.barkHeightMap = heightUniform
    shader.uniforms.barkReliefScale = reliefScale
    shader.fragmentShader =
      `uniform sampler2D barkHeightMap;
uniform float barkReliefScale;
vec2 barkParallaxUv(vec2 uv,vec3 tangentView,float fade){
  vec2 stepUv=tangentView.xy/max(tangentView.z,.18)*(barkReliefScale*fade/12.);
  vec2 previousUv=uv,currentUv=uv;
  float previousDepth=0.,currentDepth=0.;
  float previousHeight=texture2D(barkHeightMap,uv).r,currentHeight=previousHeight;
  for(int i=0;i<12;i++){
    float previousDifference=previousDepth-(1.-previousHeight);
    if(previousDifference>=0.)return previousUv;
    currentUv-=stepUv;
    currentDepth+=1./12.;
    currentHeight=texture2D(barkHeightMap,currentUv).r;
    float currentDifference=currentDepth-(1.-currentHeight);
    if(currentDifference>=0.){
      float weight=clamp(currentDifference/max(currentDifference-previousDifference,.0001),0.,1.);
      return mix(previousUv,currentUv,weight);
    }
    previousUv=currentUv;
    previousDepth=currentDepth;
    previousHeight=currentHeight;
  }
  return currentUv;
}
` + shader.fragmentShader
    // Normal begin supplies both the geometric normal and tangent frame. Move
    // it ahead of map sampling, then replace only the lookups that need the
    // parallax UV; the tangent frame itself keeps the original surface UV.
    shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>', '')
    const reliefMain = `
vec2 barkUv=vMapUv;
float barkReliefFade=1.-smoothstep(24.,58.,length(vViewPosition));
float barkCavity=0.;
if(barkReliefFade>.001&&barkReliefScale>.0001){
  vec3 barkView=isOrthographic?vec3(0.,0.,1.):normalize(vViewPosition);
  vec3 barkTangentView=vec3(dot(barkView,tbn[0]),dot(barkView,tbn[1]),dot(barkView,tbn[2]));
  barkUv=barkParallaxUv(vMapUv,barkTangentView,barkReliefFade);
  barkCavity=1.-texture2D(barkHeightMap,barkUv).r;
}
`
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      '#include <normal_fragment_begin>\n' +
        reliefMain +
        '\n' +
        T.ShaderChunk.map_fragment.replaceAll('vMapUv', 'barkUv'),
    )
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <roughnessmap_fragment>',
      T.ShaderChunk.roughnessmap_fragment.replaceAll('vRoughnessMapUv', 'barkUv'),
    )
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <normal_fragment_maps>',
      T.ShaderChunk.normal_fragment_maps.replaceAll('vNormalMapUv', 'barkUv'),
    )
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <aomap_fragment>',
      T.ShaderChunk.aomap_fragment.replaceAll('vAoMapUv', 'barkUv'),
    )
    // A cheap cavity self-shadow complements the ray-marched UV offset. It is
    // faded out with the relief work at distance and leaves raised plates lit.
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      'outgoingLight*=1.-barkCavity*barkReliefFade*.32;\n#include <opaque_fragment>',
    )
  }
  return material
}

// Read luminance once for the procedural surface-map generators. Alpha
// weighting keeps transparent foliage atlas gaps flat.
function canvasLuminance(canvas) {
  const w = canvas.width,
    h = canvas.height
  const src = canvas.getContext('2d').getImageData(0, 0, w, h).data
  const lum = new Float32Array(w * h)
  for (let i = 0; i < w * h; i++) {
    const a = src[i * 4 + 3] / 255
    lum[i] = ((src[i * 4] * 0.299 + src[i * 4 + 1] * 0.587 + src[i * 4 + 2] * 0.114) / 255) * a
  }
  return { lum, w, h }
}

// Derive a tangent-space normal map from height samples via wrapped central
// differences. Keeping this separate from color sampling lets bark use a
// relief field rather than treating every pigment change as a surface bump.
function normalFromHeight(lum, w, h, strength = 2) {
  const out = document.createElement('canvas')
  out.width = w
  out.height = h
  const ctx = out.getContext('2d')
  const img = ctx.createImageData(w, h)
  const at = (x, y) => lum[((y + h) % h) * w + ((x + w) % w)]
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength
      const len = Math.hypot(dx, dy, 1)
      const i = (y * w + x) * 4
      img.data[i] = ((-dx / len) * 0.5 + 0.5) * 255
      img.data[i + 1] = ((dy / len) * 0.5 + 0.5) * 255
      img.data[i + 2] = ((1 / len) * 0.5 + 0.5) * 255
      img.data[i + 3] = 255
    }
  }
  ctx.putImageData(img, 0, 0)
  const texture = new T.CanvasTexture(out)
  texture.anisotropy = 4
  return texture
}

function normalFromCanvas(canvas, strength = 2) {
  const { lum, w, h } = canvasLuminance(canvas)
  return normalFromHeight(lum, w, h, strength)
}

// Integer hash and periodic value noise keep the procedural height tileable
// without relying on a network texture or unseeded Math.random().
function hash01(x, y, seed) {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295
}

function noiseLayer(w, h, periodX, periodY, seed) {
  const grid = new Float32Array(periodX * periodY)
  for (let y = 0; y < periodY; y++)
    for (let x = 0; x < periodX; x++) grid[y * periodX + x] = hash01(x, y, seed)
  const out = new Float32Array(w * h)
  for (let y = 0; y < h; y++) {
    const gy = (y / h) * periodY,
      y0 = Math.floor(gy),
      y1 = (y0 + 1) % periodY,
      fy = gy - y0,
      sy = fy * fy * (3 - 2 * fy)
    for (let x = 0; x < w; x++) {
      const gx = (x / w) * periodX,
        x0 = Math.floor(gx),
        x1 = (x0 + 1) % periodX,
        fx = gx - x0,
        sx = fx * fx * (3 - 2 * fx)
      const a = grid[y0 * periodX + x0],
        b = grid[y0 * periodX + x1],
        c = grid[y1 * periodX + x0],
        d = grid[y1 * periodX + x1]
      out[y * w + x] = (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy
    }
  }
  return out
}

function smooth01(edge0, edge1, value) {
  const t = T.MathUtils.clamp((value - edge0) / (edge1 - edge0), 0, 1)
  return t * t * (3 - 2 * t)
}

// Warped, periodic Voronoi cells make irregular raised bark plates. F2-F1 is
// small at cell borders, giving deep branching fissures instead of parallel
// stripes; the nearest-cell tone adds subtle plate-to-plate color variation.
function cellularLayer(w, h, periodX, periodY, seed, warpX, warpY) {
  const points = new Float32Array(periodX * periodY * 2)
  for (let y = 0; y < periodY; y++) {
    for (let x = 0; x < periodX; x++) {
      const p = (y * periodX + x) * 2
      points[p] = 0.12 + hash01(x, y, seed) * 0.76
      points[p + 1] = 0.12 + hash01(x, y, seed + 19) * 0.76
    }
  }
  const height = new Float32Array(w * h)
  const tone = new Float32Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const gx = (x / w) * periodX + (warpX[i] - 0.5) * 1.05
      const gy = (y / h) * periodY + (warpY[i] - 0.5) * 1.05
      const cellX = Math.floor(gx),
        cellY = Math.floor(gy)
      let nearest = Infinity,
        second = Infinity,
        nearestCell = 0
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          const cx = cellX + ox,
            cy = cellY + oy
          const wrappedX = ((cx % periodX) + periodX) % periodX
          const wrappedY = ((cy % periodY) + periodY) % periodY
          const cell = wrappedY * periodX + wrappedX
          const p = cell * 2
          const dx = gx - (cx + points[p]),
            dy = gy - (cy + points[p + 1])
          const distance = Math.hypot(dx, dy)
          if (distance < nearest) {
            second = nearest
            nearest = distance
            nearestCell = cell
          } else if (distance < second) second = distance
        }
      }
      const plate = smooth01(0.018, 0.095, second - nearest)
      const dome = 1 - smooth01(0.12, 0.85, nearest)
      const cellTone = hash01(nearestCell % periodX, Math.floor(nearestCell / periodX), seed + 31)
      height[i] = plate * (0.78 + dome * 0.22) * (0.76 + cellTone * 0.24)
      tone[i] = cellTone
    }
  }
  return { height, tone }
}

// Build a dedicated bark height/displacement field and its derived PBR maps.
// Warped cellular plates supply the large fissure network, while periodic fBm
// adds chipped edges and granular relief at several scales. Pigment brightness
// only contributes secondary detail: gray weathering must not become a bump.
function barkSurfaceMaps(canvas) {
  const { lum, w, h } = canvasLuminance(canvas)
  const clamp = T.MathUtils.clamp
  const fbm = new Float32Array(w * h)
  const octaves = [
    [4, 8, 0.25, 101],
    [8, 16, 0.23, 202],
    [16, 32, 0.2, 303],
    [32, 64, 0.16, 404],
    [64, 128, 0.1, 505],
    [128, 256, 0.06, 606],
  ]
  for (const [periodX, periodY, weight, seed] of octaves) {
    const layer = noiseLayer(w, h, periodX, periodY, seed)
    for (let i = 0; i < fbm.length; i++) fbm[i] += layer[i] * weight
  }
  const warpX = noiseLayer(w, h, 8, 16, 707)
  const warpY = noiseLayer(w, h, 8, 16, 708)
  const cells = cellularLayer(w, h, 5, 10, 808, warpX, warpY)
  const height = new Float32Array(w * h)
  const at = (x, y) => lum[((y + h) % h) * w + ((x + w) % w)]
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const local = (at(x - 4, y) + at(x + 4, y) + at(x, y - 4) + at(x, y + 4)) * 0.25
      const relief = clamp(0.5 + (lum[i] - local) * 2.6 + (local - 0.42) * 0.12, 0, 1)
      const micro = hash01(x, y, 9217) - 0.5
      const base =
        relief * 0.12 + cells.height[i] * 0.68 + (fbm[i] - 0.5) * 0.42 + micro * 0.1 + 0.02
      height[i] = clamp((base - 0.5) * 1.6 + 0.5, 0, 1)
    }
  }
  const normalMap = normalFromHeight(height, w, h, 2.8)
  normalMap.wrapS = normalMap.wrapT = T.RepeatWrapping
  const heightCanvas = document.createElement('canvas')
  heightCanvas.width = w
  heightCanvas.height = h
  const heightCtx = heightCanvas.getContext('2d')
  const heightImage = heightCtx.createImageData(w, h)
  const ormCanvas = document.createElement('canvas')
  ormCanvas.width = w
  ormCanvas.height = h
  const ormCtx = ormCanvas.getContext('2d')
  const ormImage = ormCtx.createImageData(w, h)
  const heightAt = (x, y) => height[((y + h) % h) * w + ((x + w) % w)]
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x,
        p = i * 4,
        value = height[i] * 255
      heightImage.data[p] = heightImage.data[p + 1] = heightImage.data[p + 2] = value
      heightImage.data[p + 3] = 255
      const cavity = Math.max(
        0,
        (heightAt(x - 3, y) + heightAt(x + 3, y) + heightAt(x, y - 3) + heightAt(x, y + 3)) * 0.25 -
          height[i],
      )
      const ao = clamp(0.99 - (1 - height[i]) * 0.58 - cavity * 1.8, 0.16, 1)
      const roughness = clamp(0.98 - height[i] * 0.38 + (hash01(x, y, 9217) - 0.5) * 0.12, 0.55, 1)
      ormImage.data[p] = ao * 255
      ormImage.data[p + 1] = roughness * 255
      ormImage.data[p + 2] = 0
      ormImage.data[p + 3] = 255
    }
  }
  heightCtx.putImageData(heightImage, 0, 0)
  ormCtx.putImageData(ormImage, 0, 0)
  const displacementMap = new T.CanvasTexture(heightCanvas)
  displacementMap.name = 'Bark multi-scale displacement'
  displacementMap.wrapS = displacementMap.wrapT = T.RepeatWrapping
  displacementMap.anisotropy = 4
  const ormMap = new T.CanvasTexture(ormCanvas)
  ormMap.wrapS = ormMap.wrapT = T.RepeatWrapping
  ormMap.anisotropy = 4
  return { normalMap, ormMap, displacementMap, height, tone: cells.tone }
}

// Let the height field reinforce the painted fissures with granular albedo
// variation. Deep crevices stay dark even before direct-light shadowing.
function shadeBarkCanvas(canvas, height, tone) {
  const w = canvas.width,
    h = canvas.height
  const ctx = canvas.getContext('2d')
  const image = ctx.getImageData(0, 0, w, h)
  const clamp = T.MathUtils.clamp
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x,
        p = i * 4,
        shade =
          (0.5 + height[i] * 0.5) * (0.86 + tone[i] * 0.24) * (0.92 + hash01(x, y, 9217) * 0.16)
      image.data[p] = clamp(image.data[p] * shade, 0, 255)
      image.data[p + 1] = clamp(image.data[p + 1] * shade, 0, 255)
      image.data[p + 2] = clamp(image.data[p + 2] * shade, 0, 255)
    }
  }
  ctx.putImageData(image, 0, 0)
}

// A low-frequency procedural sky supplies image-based lighting for the bark's
// dielectric BRDF. It is cached and contains no sun disk: direct sunlight and
// shadows remain owned by daylight(), while the sky and snow hemispheres add
// broad ambient/specular response without an external HDR download.
let barkEnvMap = null
function barkEnvironment() {
  if (barkEnvMap) return barkEnvMap
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 128
  const ctx = canvas.getContext('2d')
  const gradient = ctx.createLinearGradient(0, 0, 0, 128)
  gradient.addColorStop(0, '#7299c2')
  gradient.addColorStop(0.42, '#c4d8e8')
  gradient.addColorStop(0.5, '#edf3f5')
  gradient.addColorStop(0.54, '#c2d0d9')
  gradient.addColorStop(1, '#8fa5b5')
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, 256, 128)
  barkEnvMap = new T.CanvasTexture(canvas)
  barkEnvMap.name = 'Alpine sky bark IBL'
  barkEnvMap.mapping = T.EquirectangularReflectionMapping
  barkEnvMap.colorSpace = T.SRGBColorSpace
  barkEnvMap.wrapS = T.RepeatWrapping
  barkEnvMap.wrapT = T.ClampToEdgeWrapping
  return barkEnvMap
}

// Granular wind-packed snow for the branch cushions: cool base, soft shadow
// and crust patches, fine grains and a few sparkle dots. Every mark is drawn
// wrapped at the canvas edges so the texture tiles seamlessly under the
// cushions' position-based UVs.
function snowTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 512
  const ctx = canvas.getContext('2d')
  const rand = makeRandom(4242)
  const wrapped = (draw) => {
    for (const ox of [-512, 0, 512])
      for (const oy of [-512, 0, 512]) {
        ctx.save()
        ctx.translate(ox, oy)
        draw()
        ctx.restore()
      }
  }
  ctx.fillStyle = '#e4edf5'
  ctx.fillRect(0, 0, 512, 512)
  // Soft blue-gray shadow pockets and bright wind-crust patches.
  for (let i = 0; i < 46; i++) {
    const x = rand() * 512,
      y = rand() * 512,
      r = 18 + rand() * 60,
      dark = rand() < 0.55
    wrapped(() => {
      const g = ctx.createRadialGradient(x, y, 0, x, y, r)
      g.addColorStop(0, dark ? 'rgba(146,168,190,0.30)' : 'rgba(255,255,255,0.35)')
      g.addColorStop(1, 'rgba(255,255,255,0)')
      ctx.fillStyle = g
      ctx.beginPath()
      ctx.arc(x, y, r, 0, Math.PI * 2)
      ctx.fill()
    })
  }
  // Fine grains.
  const grains = ['#ffffff', '#f4f9fd', '#d3e0ea', '#b3c4d3', '#93a8ba']
  for (let i = 0; i < 9000; i++) {
    const x = rand() * 512,
      y = rand() * 512,
      r = 0.6 + rand() * 1.7
    ctx.fillStyle = grains[(rand() * grains.length) | 0]
    ctx.globalAlpha = 0.25 + rand() * 0.5
    wrapped(() => {
      ctx.beginPath()
      ctx.arc(x, y, r, 0, Math.PI * 2)
      ctx.fill()
    })
  }
  // Sparkle dots that catch the glare pass.
  ctx.fillStyle = '#ffffff'
  for (let i = 0; i < 130; i++) {
    const x = rand() * 512,
      y = rand() * 512,
      r = 0.7 + rand() * 1.1
    ctx.globalAlpha = 0.75 + rand() * 0.25
    wrapped(() => {
      ctx.beginPath()
      ctx.arc(x, y, r, 0, Math.PI * 2)
      ctx.fill()
    })
  }
  ctx.globalAlpha = 1
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.anisotropy = 4
  const normalMap = normalFromCanvas(canvas, 1.7)
  normalMap.wrapS = normalMap.wrapT = T.RepeatWrapping
  map.userData.normalMap = normalMap
  return map
}

// Branch snow gets its own material (geometry group 1) so cushions carry
// granular color and normal-mapped relief instead of the flat white swatch.
// Shared across worlds; sway and a soft backlit glow come from addSway.
let snowMaterial = null
export function firSnowMaterial() {
  if (!snowMaterial) {
    const map = snowTexture()
    snowMaterial = addSway(
      new T.MeshLambertMaterial({
        map,
        normalMap: map.userData.normalMap,
        normalScale: new T.Vector2(0.85, 0.85),
        vertexColors: true,
        side: T.DoubleSide,
      }),
      0.25,
    )
  }
  return snowMaterial
}

// Tileable conifer bark: gray-brown base, irregular scaly plates, secondary
// fissures, lenticel dashes and fine speckle. All randomness is hoisted out of
// the wrapped draw closures (each copy must be identical), and the fissure
// meander uses integer sine cycles over the canvas height so the texture tiles
// seamlessly when repeated along the trunk. Cellular relief is added later.
function barkTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 1024
  const ctx = canvas.getContext('2d')
  const rand = makeRandom(771)
  const wrapped = (draw) => {
    for (const ox of [-512, 0, 512])
      for (const oy of [-1024, 0, 1024]) {
        ctx.save()
        ctx.translate(ox, oy)
        draw()
        ctx.restore()
      }
  }
  ctx.fillStyle = '#756657'
  ctx.fillRect(0, 0, 512, 1024)
  // Broad, irregular color variation (weathered gray vs warm brown).
  for (let i = 0; i < 7; i++) {
    const x = rand() * 512,
      w = 30 + rand() * 90,
      warm = rand() < 0.5
    const g = ctx.createLinearGradient(x - w, 0, x + w, 0)
    g.addColorStop(0, 'rgba(0,0,0,0)')
    g.addColorStop(0.5, warm ? 'rgba(122,88,58,0.14)' : 'rgba(90,92,88,0.12)')
    g.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = g
    wrapped(() => ctx.fillRect(x - w, 0, w * 2, 1024))
  }
  // Small irregular flakes add pigment variation beneath the cellular relief.
  const plates = ['#7d6e5c', '#8a7a66', '#5c4f42', '#94836d', '#6f5f4d', '#7a6247']
  for (let i = 0; i < 70; i++) {
    const x = rand() * 512,
      y = rand() * 1024,
      w = 4 + rand() * 18,
      h = 5 + rand() * 24,
      rot = (rand() - 0.5) * 1.2,
      color = plates[(rand() * plates.length) | 0],
      alpha = 0.08 + rand() * 0.16
    ctx.fillStyle = color
    ctx.globalAlpha = alpha
    wrapped(() => {
      ctx.beginPath()
      ctx.ellipse(x, y, w, h, rot, 0, Math.PI * 2)
      ctx.fill()
    })
  }
  // A few meandering fissures remain as secondary grain. The warped cellular
  // height field, rather than evenly spaced lines, forms the main plate network.
  ctx.lineCap = 'round'
  for (let i = 0; i < 3; i++) {
    const x0 = rand() * 512,
      w = 0.7 + rand() * 1.5,
      ph1 = rand() * 6.283,
      ph2 = rand() * 6.283,
      ph3 = rand() * 6.283,
      amp = 10 + rand() * 22,
      dark = rand() < 0.7,
      alpha = 0.12 + rand() * 0.18
    const pts = []
    for (let y = -24; y <= 1072; y += 24) {
      const t = (y / 1024) * 6.2832
      pts.push([
        x0 +
          Math.sin(t + ph1) * amp +
          Math.sin(t * 3 + ph2) * amp * 0.35 +
          Math.sin(t * 7 + ph3) * 2,
        y,
      ])
    }
    ctx.strokeStyle = dark ? '#2e2823' : '#1f1a16'
    ctx.globalAlpha = alpha
    ctx.lineWidth = w
    wrapped(() => {
      ctx.beginPath()
      ctx.moveTo(pts[0][0], pts[0][1])
      for (const [px, py] of pts) ctx.lineTo(px, py)
      ctx.stroke()
    })
    // A thinner highlight ridge beside some fissures catches the light.
    if (rand() < 0.45) {
      const off = 3 + rand() * 4
      ctx.strokeStyle = '#9a8a74'
      ctx.globalAlpha = 0.15 + rand() * 0.2
      ctx.lineWidth = 1 + rand() * 1.5
      wrapped(() => {
        ctx.beginPath()
        ctx.moveTo(pts[0][0] + off, pts[0][1])
        for (const [px, py] of pts) ctx.lineTo(px + off, py)
        ctx.stroke()
      })
    }
  }
  // Horizontal cracks breaking the fissures into scaly plates.
  for (let i = 0; i < 80; i++) {
    const x = rand() * 512,
      y = rand() * 1024,
      len = 14 + rand() * 60,
      lw = 1 + rand() * 2,
      ph = rand() * 6.283,
      alpha = 0.2 + rand() * 0.3
    const pts = []
    for (let k = 0; k <= 6; k++) {
      const t = k / 6
      pts.push([x + len * t, y + Math.sin(t * 6.2832 + ph) * 2.5])
    }
    ctx.strokeStyle = '#241f1a'
    ctx.globalAlpha = alpha
    ctx.lineWidth = lw
    wrapped(() => {
      ctx.beginPath()
      ctx.moveTo(pts[0][0], pts[0][1])
      for (const [px, py] of pts) ctx.lineTo(px, py)
      ctx.stroke()
    })
  }
  // Short horizontal lenticel dashes.
  for (let i = 0; i < 160; i++) {
    const x = rand() * 512,
      y = rand() * 1024,
      w = 2 + rand() * 9,
      dy = (rand() - 0.5) * 2,
      color = rand() < 0.5 ? '#2e2823' : '#4a3f35',
      alpha = 0.15 + rand() * 0.25,
      lw = 1 + rand() * 1.5
    ctx.strokeStyle = color
    ctx.globalAlpha = alpha
    ctx.lineWidth = lw
    wrapped(() => {
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.lineTo(x + w, y + dy)
      ctx.stroke()
    })
  }
  // Fine speckle.
  for (let i = 0; i < 9000; i++) {
    const x = rand() * 512,
      y = rand() * 1024,
      w = 1 + rand() * 2,
      h = 1 + rand() * 2,
      color = rand() < 0.5 ? '#8a7a66' : '#3a322b',
      alpha = 0.15 + rand() * 0.3
    ctx.fillStyle = color
    ctx.globalAlpha = alpha
    wrapped(() => ctx.fillRect(x, y, w, h))
  }
  ctx.globalAlpha = 1
  const { normalMap, ormMap, displacementMap, height, tone } = barkSurfaceMaps(canvas)
  shadeBarkCanvas(canvas, height, tone)
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.anisotropy = 4
  map.userData.normalMap = normalMap
  map.userData.ormMap = ormMap
  map.userData.displacementMap = displacementMap
  return map
}

// One bark material shared by trunks, branch wood and snag stubs. Geometries
// carry scaled UVs and vertex-color modulation (base darkening, AO). The
// standard dielectric BRDF supplies energy-conserving sun specular; the
// packed ORM map adds cavity occlusion and spatially varying roughness while
// metalness stays at zero. A cached alpine sky map adds image-based fill and
// grazing reflections. A faint backlit warmth comes from addSway.
let barkMaterial = null
export function firBarkMaterial() {
  if (!barkMaterial) {
    const map = barkTexture()
    const material = addSway(
      new T.MeshStandardMaterial({
        name: 'Fir bark PBR',
        map,
        envMap: barkEnvironment(),
        envMapIntensity: 0.4,
        displacementMap: map.userData.displacementMap,
        displacementScale: 0.0018,
        displacementBias: -0.0009,
        normalMap: map.userData.normalMap,
        normalScale: new T.Vector2(0.9, 0.9),
        aoMap: map.userData.ormMap,
        aoMapIntensity: 0.85,
        roughnessMap: map.userData.ormMap,
        roughness: 1,
        metalness: 0,
        vertexColors: true,
      }),
      0.025,
    )
    barkMaterial = addBarkRelief(material, map)
  }
  return barkMaterial
}

// Four branch sprays share a texture. Keep individual needles dark, then
// layer shaded cushions of snow over the sun-facing shoots.
function boughAtlas(close = false) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1024
  const ctx = canvas.getContext('2d')
  const rand = makeRandom(79)
  function line(x, y, X, Y, w, color) {
    ctx.strokeStyle = color
    ctx.lineWidth = w
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(X, Y)
    ctx.stroke()
  }
  ctx.lineCap = 'round'
  for (let strip = 0; strip < 4; strip++) {
    ctx.setTransform(1, 0, 0, 1, 0, strip * 256 + 128)
    const axis = (u) => 7 * Math.sin(10 * u + strip) * Math.sin(Math.PI * u)
    for (let i = 0; i < 32; i++)
      line(6 + 31 * i, axis(i / 32), 37 + 31 * i, axis((i + 1) / 32), 14 - i * 0.37, '#49362b')
    const snow = []
    // Nearby forks overlap in 3D. Leave space between the individual
    // sprays so a dense alpha mask cannot hide the branches behind them.
    const shoots = close ? 37 : 94
    for (let i = 0; i < shoots; i++) {
      const side = i % 2 ? 1 : -1,
        u = 0.03 + (0.93 * (i + rand())) / shoots
      const x = u * 985,
        y = axis(u)
      const reach = (0.57 + rand() * 0.43) * Math.pow(1 - u, 0.47)
      const dx = reach * (close ? 115 : 184),
        dy = side * reach * 103
      line(x, y, x + dx, y + dy, 5, '#21362d')
      const loaded = rand() < (close ? [0.11, 0.4, 0.71, 0.9] : [0.23, 0.56, 0.81, 0.94])[strip]
      for (let j = 0; j < 21; j++) {
        const f = j / 21,
          a = x + dx * f,
          b = y + dy * f
        const l = (18 + rand() * 39) * (1 - 0.5 * f)
        const X = a + l,
          Y = b + side * l * (rand() - 0.28)
        line(a, b, X, Y, 5, '#193b34')
        for (let k = 0; k < 11; k++) {
          const t = k / 11,
            A = a + (X - a) * t,
            B = b + (Y - b) * t
          const len = 8 + rand() * 18
          line(
            A,
            B,
            A + len,
            B + (rand() - 0.5) * len * 1.25,
            1.9,
            rand() < 0.52 ? '#285046' : '#456854',
          )
        }
        if (loaded && j < 15 && rand() > 0.21) snow.push([a, b, X, Y, 4 + rand() * 9 + strip * 1.7])
      }
    }
    // Granular caps: a soft base shade with speckled grains instead of smooth
    // painted stripes, so needle snow reads as clumped powder.
    for (const [x, y, X, Y, w] of snow) {
      line(x, y, X, Y, w + 3, 'rgba(120,147,170,0.8)')
      line(x, y - 2, X, Y - 2, w, 'rgba(194,213,225,0.85)')
      const n = Math.max(3, Math.round(w * 1.6))
      for (let k = 0; k < n; k++) {
        const t = rand(),
          px = x + (X - x) * t + (rand() - 0.5) * w * 0.8,
          py = y + (Y - y) * t - 1.5 - rand() * 3.5
        ctx.fillStyle = rand() < 0.35 ? '#ffffff' : rand() < 0.6 ? '#eef6fc' : '#c2d5e1'
        ctx.globalAlpha = 0.45 + rand() * 0.55
        ctx.beginPath()
        ctx.arc(px, py, 0.7 + rand() * w * 0.3, 0, Math.PI * 2)
        ctx.fill()
      }
    }
    ctx.globalAlpha = 1
  }
  ctx.resetTransform()
  ctx.fillStyle = '#fff'
  ctx.fillRect(504, 0, 16, 6)
  const texture = new T.CanvasTexture(canvas)
  texture.colorSpace = T.SRGBColorSpace
  texture.anisotropy = 4
  texture.userData.normalMap = normalFromCanvas(canvas, 2.4)
  return texture
}

// Base alpha-coverage and backlit-translucency steps for the close, mid and
// distant foliage materials. The steps are even so crossing a LOD boundary
// changes brightness and card coverage only slightly; the Settings sliders
// scale both live through lodQuality.
const foliageBase = {
  alphaTest: [0.23, 0.28, 0.33],
  translucency: [0.55, 0.47, 0.39],
}

// Retune live worlds, releasing temporary previews when their material is disposed.
const foliageByQuality = new WeakMap()

const clampAlpha = (v) => Math.min(0.95, Math.max(0.05, v))

export function firMaterial(close, distant = false, map = null, lodQuality = lodDefaults) {
  let foliageMaterials = foliageByQuality.get(lodQuality)
  if (!foliageMaterials) {
    foliageMaterials = new Set()
    foliageByQuality.set(lodQuality, foliageMaterials)
  }
  const atlas = map ?? boughAtlas(close)
  const step = close ? 0 : distant ? 2 : 1
  const material = addSway(
    new T.MeshLambertMaterial({
      map: atlas,
      normalMap: atlas.userData.normalMap ?? null,
      normalScale: new T.Vector2(0.6, 0.6),
      alphaTest: clampAlpha(foliageBase.alphaTest[step] * lodQuality.alpha),
      alphaToCoverage: !distant,
      vertexColors: true,
      side: T.DoubleSide,
    }),
    foliageBase.translucency[step] * lodQuality.translucency,
    true,
  )
  material.userData.lodStep = step
  foliageMaterials.add(material)
  material.addEventListener('dispose', () => foliageMaterials.delete(material))
  return material
}

// Retune every live foliage material from lodQuality (Settings sliders).
export function applyFoliageParams(lodQuality = lodDefaults) {
  const foliageMaterials = foliageByQuality.get(lodQuality)
  if (!foliageMaterials) return
  for (const material of foliageMaterials) {
    const step = material.userData.lodStep
    material.alphaTest = clampAlpha(foliageBase.alphaTest[step] * lodQuality.alpha)
    material.userData.translucency.value = foliageBase.translucency[step] * lodQuality.translucency
  }
}
