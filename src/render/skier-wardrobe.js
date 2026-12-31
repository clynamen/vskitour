// Procedural skier fabric/cloth/solid/lens shaders, wardrobe material cache, and part specs.
import * as T from 'three'
import { lcgStep } from '../sim/random.js'

const mat = (color, metalness = 0, roughness = 0.76) =>
  new T.MeshStandardMaterial({ color, metalness, roughness })

// Fabric detail in garment coordinates stays attached through the entire
// stride. Repeat a single noise tile at thread, frost and wear scales.
function textileNoise() {
  const data = new Uint8Array(256 * 256 * 4)
  let bits = 839
  for (let i = 0; i < data.length; i++) data[i] = (bits = lcgStep(bits)) >>> 24
  const map = new T.DataTexture(data, 256, 256)
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.generateMipmaps = true
  map.minFilter = T.LinearMipmapLinearFilter
  map.magFilter = T.LinearFilter
  map.needsUpdate = true
  return map
}

const fibers = textileNoise()

function patchFabricFragment(fragmentShader, loadExpr, detailExpr) {
  return fragmentShader
    .replace(
      '#include <color_fragment>',
      `
    #include <color_fragment>
    vec3 nap=normalize(clothN);
    // Blend orthogonal projections where the front mapping becomes edge-on.
    float side=smoothstep(.35,.9,abs(nap.x));
    vec2 front=clothP.xy+clothP.z*vec2(.24,.62);
    vec2 flank=clothP.zy+clothP.x*vec2(-.21,.68);
    vec3 weave=mix(texture2D(fibers,front*2.7),texture2D(fibers,flank*2.7),side).rgb-.5;
    vec3 grit=mix(texture2D(fibers,front*.83),texture2D(fibers,flank*.83),side).rgb-.5;
    vec3 patches=mix(texture2D(fibers,front*.092),texture2D(fibers,flank*.092),side).rgb-.5;
    float detail=${detailExpr};
    weave*=detail;
    grit*=detail;
    patches*=detail;
    float ledge=smoothstep(.12,.86,nap.y);
    float field=patches.x*.53+grit.r*.77+weave.z*.66;
    float dust=smoothstep(.55,.84,field+.29*ledge+${loadExpr});
    float flecks=smoothstep(.39,.55,grit.g+.36*patches.z);
    float weaveLight=.96+.29*weave.x+.14*grit.b+.085*patches.g;
    diffuseColor.rgb*=weaveLight*(.72+.28*smoothstep(-.8,.22,nap.y));
    float coverage=clamp(dust*.66+flecks*(.045+.15*ledge)+ledge*.018*detail,0.,.85);
    diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.69,.78,.9),coverage)*vShade;`,
    )
    .replace(
      '#include <roughnessmap_fragment>',
      `#include <roughnessmap_fragment>
      roughnessFactor=clamp(roughnessFactor+.17*grit.r+.12*patches.y+.18*coverage,.42,1.);`,
    )
    .replace(
      '#include <normal_fragment_maps>',
      `
    normal=normalize(normal+vec3(.16*weave.xy+.095*grit.xy+.045*patches.yz,0.));`,
    )
    .replace(
      '#include <opaque_fragment>',
      `
    outgoingLight+=vShade*vec3(.036,.045,.059)*pow(1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.),3.);
    #include <opaque_fragment>`,
    )
}

export function fabric(color, load, { panel, accent, cut }) {
  const m = mat(color, 0, 0.62)
  m.customProgramCacheKey = () => 'skier-fabric'
  m.onBeforeCompile = (s) => {
    s.uniforms.fibers = { value: fibers }
    s.uniforms.load = { value: load }
    s.uniforms.panelColor = { value: new T.Color(panel) }
    s.uniforms.piping = { value: new T.Color(accent) }
    s.uniforms.cut = { value: cut }
    s.vertexShader =
      'attribute float shade; attribute float panelY; varying float vPanelY; varying float vShade; varying vec3 clothP,clothN;\n' +
      s.vertexShader.replace(
        '#include <begin_vertex>',
        `
      #include <begin_vertex>
      clothP=position*vec3(length(modelMatrix[0].xyz),1.,length(modelMatrix[2].xyz));
      clothN=normal; vShade=shade;
      vPanelY=panelY;`,
      )
    s.fragmentShader =
      `varying float vShade; varying vec3 clothP,clothN; uniform sampler2D fibers; uniform float load;
      varying float vPanelY; uniform vec3 panelColor,piping; uniform float cut;
    ` +
      patchFabricFragment(s.fragmentShader, 'load', '0.36').replace(
        '#include <color_fragment>',
        `
      #include <color_fragment>
      // Continuous shoulder yoke, dipped hem or asymmetrical chest band.
      float seam=cut<.5?vPanelY-.395-.31*abs(clothP.x):
        cut<1.5?.098+.45*abs(clothP.x)-vPanelY:
        .065-abs(vPanelY-.33+.45*clothP.x);
      float aa=max(.0006,fwidth(seam));
      diffuseColor.rgb=mix(diffuseColor.rgb,panelColor,smoothstep(-aa,aa,seam));
      diffuseColor.rgb=mix(diffuseColor.rgb,piping,(1.-smoothstep(.0008,.0018+aa,abs(seam)))*min(1.,.003/aa));
      float stitch=abs(abs(seam)-.004);
      diffuseColor.rgb*=1.-.33*(1.-smoothstep(0.,.001+aa,stitch))*min(1.,.002/aa);
    `,
      )
  }
  return m
}

// Shared vertex-colored materials collapse static rigid sub-meshes per bone
// without sacrificing per-part color, roughness, metalness or snow-dust load.
function solidShader(s) {
  s.vertexShader =
    'attribute vec2 surface; varying vec2 vSurface;\n' +
    s.vertexShader.replace(
      '#include <begin_vertex>',
      `
    #include <begin_vertex>
    vSurface=surface;`,
    )
  s.fragmentShader =
    'varying vec2 vSurface;\n' +
    s.fragmentShader
      .replace(
        '#include <roughnessmap_fragment>',
        `
      #include <roughnessmap_fragment>
      roughnessFactor*=vSurface.x;`,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `
      #include <metalnessmap_fragment>
      metalnessFactor*=vSurface.y;`,
      )
}

function clothShader(s) {
  s.uniforms.fibers = { value: fibers }
  s.vertexShader =
    'attribute float shade; attribute float clothLoad; varying float vLoad,vDetail; varying float vShade; varying vec3 clothP,clothN;\n' +
    s.vertexShader.replace(
      '#include <begin_vertex>',
      `
    #include <begin_vertex>
    clothP=position*vec3(length(modelMatrix[0].xyz),1.,length(modelMatrix[2].xyz));
    clothN=normal; vShade=shade;
    vLoad=clothLoad;
    // Smooth technical outerwear, heavier weave on the pack and gloves.
    vDetail=(kitSlot==${slots.indexOf('pants') + 1}. || kitSlot==${slots.indexOf('panel') + 1}.) ? .36 : 1.;`,
    )
  s.fragmentShader =
    'varying float vLoad,vDetail; varying float vShade; varying vec3 clothP,clothN; uniform sampler2D fibers;\n' +
    patchFabricFragment(s.fragmentShader, 'vLoad', 'vDetail')
}

const lensMat = mat(0x296077, 0.55, 0.13)
lensMat.customProgramCacheKey = () => 'skier-lens'
// A sky-to-snow reflection follows the viewing angle on the goggles.
lensMat.onBeforeCompile = (s) => {
  s.fragmentShader = s.fragmentShader.replace(
    '#include <opaque_fragment>',
    `
    vec3 reflected=inverseTransformDirection(reflect(-normalize(vViewPosition),normal),viewMatrix);
    // Two ridgelines in the mirrored coating. Keep the horizon continuous
    // as the skier turns through the full azimuth.
    vec2 dir=reflected.xz;
    float ridge=.065+.105*abs(sin(dot(dir,vec2(8.,5.))))+.035*sin(29.*dir.x+16.*dir.y)
      +.014*sin(71.*dir.y)+.007*cos(134.*dir.x);
    float blur=max(.012,fwidth(reflected.y)*.85);
    vec3 sky=mix(vec3(.19,.42,.65),vec3(.008,.045,.19),smoothstep(.08,.72,reflected.y));
    vec3 peaks=mix(vec3(.016,.052,.11),vec3(.27,.53,.74),smoothstep(ridge-.067,ridge,reflected.y));
    vec3 mirror=mix(peaks,sky,smoothstep(ridge-blur,ridge+blur,reflected.y));
    float slope=reflected.y+.09+.08*sin(4.*dir.x+dir.y);
    vec3 snow=mix(vec3(.022,.12,.26),vec3(.49,.88,1.16),exp(2.8*min(0.,slope)));
    mirror=mix(snow,mirror,smoothstep(-blur-.035,blur,slope));
    float edge=pow(1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.),3.);
    outgoingLight=outgoingLight*.38+mirror*(.78+.22*edge)+edge*vec3(.28,.14,.08);
    #include <opaque_fragment>`,
  )
}

// One small uniform palette per look. Static components have slot zero
// (white), so the vertex colours baked into the shared mesh are preserved.
export const slots = ['panel', 'pants', 'pack', 'helmet', 'accent', 'skin', 'hair']
const wardrobes = new Map()

export function wardrobe(look) {
  if (wardrobes.has(look)) return wardrobes.get(look)
  const colors = { ...look.outfit, ...look.portrait }
  const palette = [new T.Color(0xffffff), ...slots.map((k) => new T.Color(colors[k]))]
  function tinted(kind, prepare) {
    const material = new T.MeshStandardMaterial({
      metalness: kind === 'solid' ? 1 : 0,
      roughness: kind === 'solid' ? 1 : 0.79,
      vertexColors: true,
    })
    material.customProgramCacheKey = () => 'skier-' + kind
    material.onBeforeCompile = (s) => {
      prepare(s)
      s.uniforms.kit = { value: palette }
      s.vertexShader =
        `attribute float kitSlot; uniform vec3 kit[${palette.length}];\n` +
        s.vertexShader.replace(
          '#include <color_vertex>',
          `
          #include <color_vertex>
          vColor.rgb*=kit[int(kitSlot)];`,
        )
    }
    return material
  }
  const materials = {
    solid: tinted('solid', solidShader),
    cloth: tinted('cloth', clothShader),
    shell: fabric(colors.shell, 0.075, colors),
    lens: lensMat,
  }
  wardrobes.set(look, materials)
  return materials
}

export const solidSpec = (color, metalness = 0, roughness = 0.76, tint) => ({
  kind: 'solid',
  color: new T.Color(color),
  roughness,
  metalness,
  tint,
})

const clothSpec = (color, load, tint) => ({ kind: 'cloth', color: new T.Color(color), load, tint })

export const specs = {
  dark: solidSpec(0x171f29),
  web: solidSpec(0x303841),
  zipper: solidSpec(0x11151c),
  metal: solidSpec(0xb7bdbe, 0.7, 0.25),
  ivory: solidSpec(0xf5ebd7, 0.08, 0.36),
  rubber: solidSpec(0x111a22, 0, 0.94),
  reflective: solidSpec(0xdbe7e8, 0.28, 0.24),
  gold: solidSpec(0xffffff, 0, 0.7, 'accent'),
  cord: solidSpec(0xffffff, 0.03, 0.77, 'accent'),
  face: solidSpec(0xffffff, 0, 0.76, 'skin'),
  deck: solidSpec(0xffffff, 0.06, 0.46, 'pack'),
  skiTrim: solidSpec(0x173b42),
  helmet: solidSpec(0xffffff, 0.08, 0.36, 'helmet'),
  hair: solidSpec(0xffffff, 0, 0.63, 'hair'),
  pants: clothSpec(0xffffff, 0.048, 'pants'),
  rust: clothSpec(0xffffff, 0.03, 'panel'),
  pack: clothSpec(0xffffff, 0.035, 'pack'),
  packTrim: clothSpec(0x9aa4ae, 0.012, 'pack'),
  trim: clothSpec(0xaaaeb8, 0.025, 'pack'),
  canvas: clothSpec(0x283942, 0.044),
  shell: { kind: 'shell' },
  lens: { kind: 'lens' },
}
