// Procedural wind-crust normal/height texture and shared snow-surface GLSL chunks.
import * as T from 'three'
import { makeRandom } from '../sim/random.js'

// Bake a seamless wind crust once. Flatten the windward face and leave
// a short, steep lip on the lee side. RG stores the surface gradient,
// B the height, A the fine grains that break up the edges of ski tracks.
// Uses gradient (Perlin) noise instead of value noise — value noise on
// regular grids creates axis-aligned cell artifacts visible as tiling
// patterns on large snow surfaces.
export function windCrust(size = 512) {
  const heights = new Float32Array(size * size),
    pixels = new Uint8Array(size * size * 4)
  const at = (i, j) => ((j + size) % size) * size + ((i + size) % size)
  const rand = makeRandom(3814)
  function octave(nx, ny, gain, lip) {
    // Random gradient angle at each grid point (Perlin-style gradient noise).
    const angles = Float32Array.from({ length: nx * ny }, () => rand() * Math.PI * 2)
    const gradX = Float32Array.from(angles, Math.cos)
    const gradY = Float32Array.from(angles, Math.sin)
    for (let j = 0; j < size; j++) {
      const v = (j * ny) / size,
        y = Math.floor(v),
        t = v - y,
        f = t * t * (3 - 2 * t)
      const a = y * nx,
        b = ((y + 1) % ny) * nx
      for (let i = 0; i < size; i++) {
        const u = (i * nx) / size,
          x = Math.floor(u),
          z = (x + 1) % nx,
          q = u - x,
          w = q * q * (3 - 2 * q)
        // Dot product of distance vector with gradient at each corner.
        const n00 = gradX[a + x] * q + gradY[a + x] * t
        const n10 = gradX[a + z] * (q - 1) + gradY[a + z] * t
        const n01 = gradX[b + x] * q + gradY[b + x] * (t - 1)
        const n11 = gradX[b + z] * (q - 1) + gradY[b + z] * (t - 1)
        const lo = n00 * (1 - w) + n10 * w,
          hi = n01 * (1 - w) + n11 * w
        const h = (lo * (1 - f) + hi * f) * 1.414
        // Sharpen only slopes facing the wind so lips do not form rings.
        const edge = lip
          ? T.MathUtils.smoothstep(-lo, 0.09, 0.38) * T.MathUtils.smoothstep(hi, 0.05, 0.33)
          : 0
        heights[j * size + i] += gain * (h + edge * (T.MathUtils.smoothstep(h, -0.09, 0.05) - f))
      }
    }
  }
  octave(6, 12, 0.052, false)
  octave(12, 39, 0.024, true)
  octave(29, 83, 0.009, true)
  octave(94, 147, 0.003, false)
  octave(225, 227, 0.0016, false)
  const pack = (v) => Math.round(T.MathUtils.clamp(0.5 + v, 0, 1) * 255)
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      const k = j * size + i
      pixels[4 * k] = pack(((heights[at(i - 1, j)] - heights[at(i + 1, j)]) * size) / 16)
      pixels[4 * k + 1] = pack(((heights[at(i, j - 1)] - heights[at(i, j + 1)]) * size) / 16)
      pixels[4 * k + 2] = pack(heights[k] * 10)
      pixels[4 * k + 3] = 255 * rand()
    }
  const map = new T.DataTexture(pixels, size, size)
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.generateMipmaps = true
  map.minFilter = T.LinearMipmapLinearFilter
  map.magFilter = T.LinearFilter
  map.needsUpdate = true
  return map
}

// Seamless periodic gradient-noise fBm baked once for the exposed-bedrock
// grain. Replaces the photo rock texture in that term: generated, tileable,
// and sampled at two rotated scales (snowSurface.grain) so no repeat lines
// up. R stores the grain in [0,1] with mean near 0.5.
export function rockGrain(size = 512) {
  const heights = new Float32Array(size * size),
    pixels = new Uint8Array(size * size * 4)
  const rand = makeRandom(9157)
  function octave(n, gain) {
    // Random gradient angle at each grid point (periodic Perlin noise).
    const angles = Float32Array.from({ length: n * n }, () => rand() * Math.PI * 2)
    const gradX = Float32Array.from(angles, Math.cos)
    const gradY = Float32Array.from(angles, Math.sin)
    for (let j = 0; j < size; j++) {
      const v = (j * n) / size,
        y = Math.floor(v),
        t = v - y,
        f = t * t * (3 - 2 * t)
      const a = y * n,
        b = ((y + 1) % n) * n
      for (let i = 0; i < size; i++) {
        const u = (i * n) / size,
          x = Math.floor(u),
          z = (x + 1) % n,
          q = u - x,
          w = q * q * (3 - 2 * q)
        const n00 = gradX[a + x] * q + gradY[a + x] * t
        const n10 = gradX[a + z] * (q - 1) + gradY[a + z] * t
        const n01 = gradX[b + x] * q + gradY[b + x] * (t - 1)
        const n11 = gradX[b + z] * (q - 1) + gradY[b + z] * (t - 1)
        const lo = n00 * (1 - w) + n10 * w,
          hi = n01 * (1 - w) + n11 * w
        heights[j * size + i] += gain * (lo * (1 - f) + hi * f) * 1.414
      }
    }
  }
  octave(4, 0.5)
  octave(8, 0.25)
  octave(16, 0.125)
  octave(32, 0.0625)
  octave(64, 0.03125)
  for (let k = 0; k < size * size; k++) {
    const g = Math.round(T.MathUtils.clamp(0.5 + heights[k] * 0.9, 0, 1) * 255)
    pixels[4 * k] = pixels[4 * k + 1] = pixels[4 * k + 2] = g
    pixels[4 * k + 3] = 255
  }
  const map = new T.DataTexture(pixels, size, size)
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.generateMipmaps = true
  map.minFilter = T.LinearMipmapLinearFilter
  map.magFilter = T.LinearFilter
  map.needsUpdate = true
  return map
}

// Both surfaces use the same metre-scale horizontal coordinates, normal
// layers and light response. Only the ground adds tracks and slide scars.
export const snowSurface = {
  color: new T.Color(0xf1f6ff),
  roughness: 0.79,
  sample: `
      mat2 wind=mat2(.87,.49,-.49,.87);
      // Per-octave rotations decorrelate texture repeats so stacked octaves
      // of the same texture do not interfere into visible moire grids.
      mat2 rotA=mat2(.996,.089,-.089,.996);
      mat2 rotB=mat2(.921,-.389,.389,.921);
      mat2 rotC=mat2(.782,.623,-.623,.782);
      mat2 rotD=mat2(.362,-.932,.932,.362);
      vec2 n=vec2(0.),fine=vec2(0.),ripple=vec2(0.);
      vec4 swell=vec4(.5),flake=vec4(.5),chunk=vec4(.5);
      #ifdef VSKITOUR_GROUND
        if(range<68.){
          float snowFade=1.-smoothstep(42.,68.,range);
      #endif
          n=texture2D(snow,rotA*p*.068+vec2(.13,.71)).rg-.5;
          fine=texture2D(snow,rotB*p*.63+vec2(.47,.29)).rg-.5;
          swell=texture2D(crust,wind*rotC*p*.041+vec2(.23,.57));
          // Bend the shorter ridges around larger drifts. Use a filtered
          // height channel so fine-scale normal noise cannot kink their edges.
          vec2 bend=vec2(swell.b,texture2D(crust,rotD*p*.053+vec2(.31,.67),2.).b)-.5;
          flake=texture2D(crust,wind*rotA*p*.125+.095*bend+vec2(.61,.17));
          chunk=texture2D(crust,rotB*p*.337+.047*flake.bb+vec2(.83,.41));
          float drift=smoothstep(.22,.74,swell.b);
          vec2 dunes=transpose(wind)*((flake.rg-.5)*(.18+1.12*drift)+(swell.rg-.5)*.49);
          ripple=n*1.32+fine*.68+dunes+(chunk.rg-.5)*.22;
      #ifdef VSKITOUR_GROUND
          ripple*=snowFade;
          swell=mix(vec4(.5),swell,snowFade);
          flake=mix(vec4(.5),flake,snowFade);
          chunk=mix(vec4(.5),chunk,snowFade);
        }
      #endif`,
  light: `
      #ifndef VSKITOUR_DAYLIGHT
        float sunlight=1.;
      #endif
      // Distant snow shares the same cast shadows. Skylight persists in shade.
      vec3 horizon=vec3(.306,.399,.535)+vec3(.86,.79,.69)*max(0.,illumination)*sunlight;
      outgoingLight=mix(outgoingLight*vec3(1.,1.,.945),horizon,smoothstep(5.,22.,range));
      outgoingLight=mix(outgoingLight,vec3(dot(outgoingLight,vec3(.22,.7,.08))),.16);
      // Shade gets a broad sky lobe. Keep wind ripples visible where the
      // direct sun disappears and let the lee sides of drifts cool down.
      float shelter=(1.-sunlight)*(1.-smoothstep(12.,38.,range));
      float skyRelief=.18*(flake.b-.5)+.095*(swell.b-.5)+.14*(illumination-.45);
      outgoingLight*=1.+shelter*skyRelief;
      outgoingLight*=.975+.084*(flake.b-.5)+.061*(swell.b-.5)+.038*(chunk.a-.5);
      // The HDR lens handles highlights. Direct output needs its own roll-off.
      if(!snowHDR){
        vec3 highlight=max(outgoingLight-.72,vec3(0.));
        outgoingLight=min(outgoingLight,vec3(.72))+.27*(1.-exp(-highlight/.27));
      }`,
  sparkle: `
      #if NUM_DIR_LIGHTS > 0
        vec3 eye=normalize(vViewPosition);
        vec3 sunView=directionalLights[0].direction;
        float footprint=max(length(dFdx(p)),length(dFdy(p)));
        float visibility=sunlight*(1.-smoothstep(.014,.054,footprint));
        if(snowLevel>0. && visibility>0.){
          // View-dependent highlights on a fixed field of tiny ice facets.
          vec3 facet=normalize(normal+mat3(viewMatrix)*vec3(chunk.r-.5,0.,chunk.g-.5)*1.9);
          vec3 halfDir=normalize(eye+sunView);
          float facing=max(0.,dot(facet,halfDir));
          float crystals=smoothstep(.73,.97,chunk.a)*smoothstep(.37,.72,flake.a);
          float flash=pow(facing,42.+snowLevel*20.)*crystals;
          outgoingLight+=vec3(1.,.985,.935)*flash*visibility*snowLevel*max(0.,illumination);
          if(snowLevel>2.){
            // Light transmitted through thin, backlit lips of powder.
            float back=pow(max(0.,dot(-eye,sunView)),3.);
            float lip=smoothstep(.42,.82,flake.b)*(1.-smoothstep(.08,.65,illumination));
            #ifdef VSKITOUR_GROUND
              lip+=rim*.72;
            #endif
            outgoingLight+=vec3(.075,.106,.133)*lip*visibility*(.26+back);
          }
        }
      #endif`,
  // Exposed-bedrock grain from the generated rockGrain texture, sampled at two
  // rotated scales so the tile repeat never lines up (same decorrelation as
  // the snow octaves). Replaces the photo rock texture in that term.
  grain: `
      float bedrockGrain(vec2 p){
        return texture2D(grainMap,mat2(.996,.089,-.089,.996)*p*.052+vec2(.13,.71)).r*.65
             + texture2D(grainMap,mat2(.921,-.389,.389,.921)*p*.131+vec2(.47,.29)).r*.35;
      }
`,
}
