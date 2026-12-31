import * as T from 'three'

// One azimuth profile per house. Store the sine of the elevation of the
// local slope, distant ridge, base of the nearest forest and canopy top.
// Reflections therefore stay anchored to the map as the skier moves.
export function hutHorizons(tour) {
  const {
    resort: { buildings },
    sample,
    panorama,
    forest,
  } = tour
  const width = 256,
    rows = buildings.length,
    data = new Uint8Array(width * rows * 4)
  const encode = (slope) => Math.round(127.5 * (1 + slope / Math.hypot(slope, 1)))
  for (const [row, [x, z, w, d]] of buildings.entries()) {
    const eye = sample(x, z) + (w * d > 150 ? 3.8 : 2)
    for (let i = 0; i < width; i++) {
      const a = ((i + 0.5) / width - 0.5) * Math.PI * 2,
        c = Math.cos(a),
        s = Math.sin(a)
      // A stand-in landscape surrounds the three isolated studio models.
      let bank = -0.22 + 0.12 * s,
        ridge = 0.16 + 0.073 * Math.sin(5 * a) + 0.035 * Math.cos(17 * a)
      let base = -0.16 + 0.085 * Math.cos(3 * a),
        crown = base + 0.23 + 0.115 * Math.sin(9 * a)
      if (panorama) {
        bank = ridge = base = crown = -2
        for (let r = Math.max(6, Math.min(w, d) * 0.65); r < 32000; r *= 1.24) {
          const u = x + r * c,
            v = z + r * s
          const slope = (panorama.elevation(u, v) - eye - panorama.curvature(u, v, r * r)) / r
          if (r < 150) {
            bank = Math.max(bank, slope)
            if (base === -2 && forest(u, v) > 0.48) {
              base = slope
              crown = base + 14 / r
            }
          } else ridge = Math.max(ridge, slope)
        }
      }
      const k = (row * width + i) * 4
      data[k] = encode(bank)
      data[k + 1] = encode(ridge)
      data[k + 2] = encode(base)
      data[k + 3] = encode(crown)
    }
  }
  const texture = new T.DataTexture(data, width, rows)
  texture.wrapS = T.RepeatWrapping
  texture.magFilter = texture.minFilter = T.LinearFilter
  texture.needsUpdate = true
  return texture
}

const varyings = `
  varying vec2 faceUV,partUV,span;
  varying float seed,clearance,skyRow,kind;
`
// Prebuilt GLB hut models (src/render/hut-model.js) carry the same per-part
// data as baked vertex attributes instead of instanced ones. The wood UV
// axis swap and kind derivation happen at bake time (source/gnifetti-model.mjs).
const modelAttributes =
  'attribute vec2 hutPartUV; attribute vec2 hutSpan; attribute float hutSeed;' +
  ' attribute float hutKind; attribute float hutClearance; attribute float hutSkyRow;\n'
const modelVertex = `
  faceUV=uv;partUV=hutPartUV;span=hutSpan;
  seed=hutSeed;kind=hutKind;clearance=hutClearance;skyRow=hutSkyRow;
`
const vertex = `
  vec3 dims=vec3(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz),length(instanceMatrix[2].xyz));
  vec3 local=position*dims;
  vec3 delta=mat3(instanceMatrix)*position;
  faceUV=abs(normal.x)>.7?local.zy:(abs(normal.y)>.7?local.xz:local.xy);
  partUV=abs(normal.x)>.7?position.zy:(abs(normal.y)>.7?position.xz:position.xy);
  span=abs(normal.x)>.7?dims.zy:(abs(normal.y)>.7?dims.xz:dims.xy);
  kind=finish;
  seed=fract(dot(instanceMatrix[3].xz,vec2(.0731,.1327))+.376*instanceMatrix[3].y);
  clearance=site.x+delta.y-dot(delta.xz,site.yz);
  skyRow=site.w;
`
const noise = `
  float hashHut(vec2 p){
    vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));
    q+=dot(q,q.yzx+33.33);
    return fract((q.x+q.y)*q.z);
  }
  float grainNoise(vec2 p){
    vec2 i=floor(p),f=fract(p);
    f=f*f*(3.-2.*f);
    return mix(mix(hashHut(i),hashHut(i+vec2(1,0)),f.x),
               mix(hashHut(i+vec2(0,1)),hashHut(i+1.),f.x),f.y);
  }
`

// Reflection radiance in linear light. The sun's sharp specular highlight
// comes from the regular Three.js BRDF, separate from the reflected sky.
const alpineLight = `
  uniform sampler2D hutSky;
  vec3 environmentLight(vec3 ray,vec3 sun,float blur){
    float angle=atan(ray.z,ray.x);
    vec4 angles=texture2D(hutSky,vec2(angle*.15915494+.5,skyRow))*2.-1.;
    float haze=pow(max(0.,dot(ray,sun)),6.);
    float clouds=grainNoise(ray.xz*7.+ray.y*4.);
    vec3 sky=mix(vec3(.69,.825,.98),vec3(.095,.21,.365),1.-exp(-max(0.,ray.y)*4.35));
    sky+=vec3(1.,.79,.61)*haze*.52+.21*clouds;
    float grit=grainNoise(vec2(angle,ray.y)*vec2(54.,28.));
    float edge=max(blur,.003);
    float h=ray.y+.024*(grit-.5);
    vec3 peak=vec3(.22,.31,.43)+vec3(.58,.6,.62)*smoothstep(.41,.72,grit);
    vec3 snow=mix(vec3(.28,.44,.66),vec3(.92,.97,1.),.26+.54*grit);
    vec3 land=mix(peak,sky,smoothstep(angles.g-edge,angles.g+edge,h));
    land=mix(snow,land,smoothstep(angles.r-edge,angles.r+edge,h));
    // Break up the canopy into overlapping firs. Integer numbers of trees
    // around the horizon keep the silhouette continuous at the azimuth seam.
    float needles=0.;
    for(int i=0;i<2;i++){
      float layer=float(i);
      float u=(angle*.15915494+.5)*(183.+116.*layer);
      float size=hashHut(vec2(floor(u),layer));
      float level=(h-angles.b)/max(.001,angles.a-angles.b);
      float branches=grainNoise(vec2(u*5.,level*21.+size));
      float spread=abs(fract(u)-.38-.24*size);
      float top=mix(angles.b,angles.a,(.42+.54*size)*(1.-1.84*spread)+.24*(branches-.5));
      needles=max(needles,smoothstep(angles.b-edge,angles.b+edge,h)*(1.-smoothstep(top-edge,top+edge,h)));
    }
    return mix(land,vec3(.031,.057,.085)+.22*grit,needles);
  }
`
const reflected = `
  vec3 eye=normalize(vViewPosition);
  vec3 polished=normalize(mix(normal,nonPerturbedNormal,material.roughness));
  vec3 ray=inverseTransformDirection(reflect(-eye,polished),viewMatrix);
  vec3 sun=inverseTransformDirection(directionalLights[0].direction,viewMatrix);
  vec3 outside=environmentLight(ray,sun,material.roughness*material.roughness*.33);
  float grazing=pow(1.-clamp(dot(eye,normal),0.,1.),5.);
`
const pane = `
  // A double pane catches the landscape over a recessed, shaded room.
  // Local coordinates keep the jambs and curtains attached to the frame.
  vec2 paneUV=partUV+.5;
  float edge=min(.5-abs(partUV.x),.5-abs(partUV.y));
  float dust=grainNoise(faceUV*vec2(38.,4.)+seed*32.);
  float frost=(1.-smoothstep(.0,.026+.034*dust,edge))*(.2+.65*dust);
  float drape=smoothstep(.279,.32,abs(partUV.x)+.071*seed-.068*sin(paneUV.y*3.14));
  float folds=.68+.24*sin(faceUV.x*109.)+.08*sin(faceUV.x*201.);
  float light=exp(-5.*length((paneUV-vec2(.23+.53*seed,.68))*vec2(.76,1.)));
  vec3 room=kind>6.5?vec3(.94,.38,.096)*(.16+1.2*light+.25*drape*folds):
    vec3(.005,.012,.02)+vec3(.052,.042,.032)*drape*folds;
  room*=.34+.66*smoothstep(0.,.11,edge);
  float fresnel=.092+.908*grazing;
  outside*=vec3(.59,.87,1.08)*mix(.91,1.21,paneUV.y);
  outgoingLight=totalSpecular+mix(room,outside,fresnel)+vec3(.13,.185,.23)*frost;
`

const finishes = {
  pine: {
    scale: 'vec2(3.8,1.1)',
    detail: `
    float row=uvM.y/.185;
    float tint=hashHut(vec2(floor(row),seed));
    float seam=(fract(row)-.5)*.185;
    float joint=.0925-abs(seam);
    float groove=kind*(1.-smoothstep(.002,.006+pixel*.48,joint));
    float bevel=kind*(1.-smoothstep(.002,.013+pixel*.36,joint));
    float fade=smoothstep(.36,.86,weather+.21*grainNoise(uvM*vec2(.9,37.)));
    float fiber=1.+1.55*(.65-packedMap.g);
    vec3 timber=diffuseColor.rgb*mix(1.,.69+.6*tint,kind)*clamp(fiber,.4,1.46);
    vec3 silver=vec3(dot(timber,vec3(.3,.6,.1)))*vec3(1.13,1.07,1.);
    timber=mix(timber,silver,.42*fade);
    diffuseColor.rgb=mix(diffuseColor.rgb*.91,timber*(1.-.73*groove),detail);
    slopes.y+=sign(seam)*bevel*.52*detail;
    roughnessFactor+=.09*fade+.09*groove*detail;
  `,
  },
  granite: {
    scale: 'vec2(1.25)',
    detail: `
    vec2 block=uvM*vec2(2.18,4.7);
    block+=vec2(.083,.059)*(grainNoise(uvM*14.)-.5)+.026*(grainNoise(uvM*46.)-.5);
    block.x*=.8+.41*hashHut(vec2(floor(block.y),.85));
    block.x+=hashHut(vec2(floor(block.y),seed));
    vec2 cell=fract(block)-.5;
    float tone=hashHut(floor(block));
    vec2 dist=(.5-abs(cell))/vec2(2.18,4.7);
    float joint=min(dist.x,dist.y);
    float mortar=1.-smoothstep(.002,.009+pixel*.26,joint);
    vec3 stone=diffuseColor.rgb*mix(vec3(.54,.62,.7),vec3(1.24,1.15,1.06),tone);
    stone*=1.+1.15*(.83-packedMap.g)+.24*(grainNoise(uvM*23.)-.5);
    diffuseColor.rgb=mix(diffuseColor.rgb*.89,mix(stone,vec3(.124,.118,.106),mortar),detail);
    slopes+=sign(cell)*(1.-smoothstep(vec2(.003),vec2(.018),dist))*.41*detail;
    roughnessFactor+=.09*mortar;
  `,
  },
  lime: {
    scale: 'vec2(.74)',
    detail: `
    float stain=.81+.16*grainNoise(uvM*2.7)+.09*grainNoise(uvM*24.)*detail;
    diffuseColor.rgb*=stain*(1.+.62*(.86-packedMap.g));
  `,
  },
  metal: {
    scale: 'vec2(.52)',
    detail: `
    float oxidation=smoothstep(.5,.71,packedMap.g+.09*(weather-.5));
    diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.16,.075,.039),oxidation*.48);
    metalnessFactor*=1.-.62*oxidation;
    roughnessFactor+=.22*oxidation;
  `,
  },
}

// Metre-scale UVs give Three's tangent frame the same scale along both
// axes. The packed maps supply both normal components and roughness.
function solid(name, map, sky, model = false) {
  const metal = name === 'metal',
    wood = name === 'pine' && !model
  const { scale, detail } = finishes[name]
  const m = new T.MeshStandardMaterial({
    name,
    normalMap: map ?? null,
    roughnessMap: map ?? null,
    roughness: 1,
    metalness: metal ? 0.94 : 0,
    vertexColors: model,
  })
  if (!map) return m
  m.customProgramCacheKey = () => (model ? 'hut-model-' : 'hut-') + name
  m.onBeforeCompile = (s) => {
    s.vertexShader =
      varyings +
      (model ? modelAttributes : 'attribute vec4 site; attribute float finish;\n') +
      s.vertexShader.replace(
        '#include <begin_vertex>',
        `
      #include <begin_vertex>
      ${model ? modelVertex : vertex}
      ${
        wood
          ? `
        // A post or sash is a single piece, not a row of short boards.
        if(finish==2. || (finish==0. && dims.y>max(dims.x,dims.z))){
          faceUV=faceUV.yx;partUV=partUV.yx;span=span.yx;
        }
        kind=finish>0.&&span.y>.32?1.:0.;`
          : ''
      }
      vec2 uvM=faceUV+seed*17.;
      vNormalMapUv=uvM;
      vRoughnessMapUv=uvM/${scale};`,
      )
    if (metal) s.uniforms.hutSky = { value: sky }
    s.fragmentShader =
      varyings +
      noise +
      (metal ? alpineLight : '') +
      s.fragmentShader.replace(
        '#include <normal_fragment_maps>',
        `
        vec2 uvM=vNormalMapUv;
        vec4 packedMap=texelRoughness;
        vec2 slopes=(packedMap.rb-.5)*normalScale;
        ${metal ? 'slopes*=.48;' : ''}
        float pixel=max(length(fwidth(faceUV)),.0001);
        float detail=1.-smoothstep(.034,.2,pixel);
        // Vertical melt streaks and a broken wet line at the snowbank.
        float streak=grainNoise(faceUV*vec2(11.,.69)+seed*31.);
        float weather=.57*grainNoise(faceUV*vec2(2.,.84)+seed*13.)+.43*streak;
        float damp=1.-smoothstep(.02,.23+.61*weather,clearance);
        ${detail}
        // Catch grazing light along the exposed edges of timber and fittings.
        vec2 border=(.5-abs(partUV))*span;
        vec2 chamfer=1.-smoothstep(vec2(0.),vec2(${metal ? '.004' : '.009'}),border);
        slopes+=sign(partUV)*chamfer*.53*detail;
        diffuseColor.rgb*=mix(vec3(1.),vec3(.48,.44,.38),damp*(.58+.42*streak));
        diffuseColor.rgb*=1.-.22*smoothstep(.57,.93,weather);
        roughnessFactor=clamp(roughnessFactor-.29*damp,.14,.98);
        normal=normalize(tbn*vec3(slopes,1.));
      `,
      )
    if (metal)
      s.fragmentShader = s.fragmentShader.replace(
        '#include <opaque_fragment>',
        `
      ${reflected}
      outgoingLight+=outside*mix(material.specularColor,vec3(1.),grazing)*(1.-.6*material.roughness);
      #include <opaque_fragment>`,
      )
  }
  return m
}

function glazing(sky, model = false) {
  const m = new T.MeshStandardMaterial({ name: 'Glass', roughness: 0.088 })
  m.customProgramCacheKey = () => (model ? 'hut-model-glass' : 'hut-glass')
  m.onBeforeCompile = (s) => {
    s.uniforms.hutSky = { value: sky }
    s.vertexShader =
      varyings +
      (model ? modelAttributes : 'attribute vec4 site; attribute float finish;\n') +
      s.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\n' + (model ? modelVertex : vertex),
      )
    s.fragmentShader =
      varyings +
      noise +
      alpineLight +
      s.fragmentShader.replace(
        '#include <opaque_fragment>',
        `
      ${reflected}
      ${pane}
      #include <opaque_fragment>`,
      )
  }
  return m
}

// Use the same metre grid as the ground, independent of the skier's moving
// origin. The isolated developer stage has its own moving directional light.
// Prebuilt models bake the map-space XZ per vertex (hutSnowXZ) at placement.
function roofSnow({ snowMaps, snowSurface }, model = false) {
  if (!snowSurface)
    return new T.MeshStandardMaterial({
      name: 'Snow',
      color: 0xf1f6ff,
      roughness: 0.79,
      vertexColors: model,
    })
  const m = new T.MeshStandardMaterial({
    name: 'Snow',
    roughness: snowSurface.roughness,
    color: snowSurface.color,
    vertexColors: model,
  })
  if (model) m.customProgramCacheKey = () => 'hut-model-snow'
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, snowMaps)
    s.vertexShader =
      (model ? 'attribute vec2 hutSnowXZ;\n' : '') +
      'varying vec2 snowXZ;\n' +
      s.vertexShader.replace(
        '#include <begin_vertex>',
        `
      #include <begin_vertex>
      ${model ? 'snowXZ=hutSnowXZ;' : 'snowXZ=(instanceMatrix*vec4(position,1.)).xz;'}`,
      )
    s.fragmentShader =
      'varying vec2 snowXZ; uniform sampler2D snow,crust; uniform float snowLevel; uniform bool snowHDR;\n' +
      s.fragmentShader
        .replace(
          '#include <normal_fragment_maps>',
          `
        vec2 p=snowXZ;
        float range=length(vViewPosition);
        ${snowSurface.sample}
        normal=normalize(normal+mat3(viewMatrix)*vec3(ripple.x,0.,ripple.y));
      `,
        )
        .replace(
          '#include <opaque_fragment>',
          `
        float illumination=dot(normal,directionalLights[0].direction);
        ${snowSurface.light}
        ${snowSurface.sparkle}
        #include <opaque_fragment>`,
        )
  }
  return m
}

export function hutMaterials(tour, maps = {}) {
  const sky = hutHorizons(tour)
  return {
    wood: solid('pine', maps.pine, sky),
    stone: solid('granite', maps.granite, sky),
    plaster: solid('lime', maps.lime, sky),
    metal: solid('metal', maps.metal, sky),
    glass: glazing(sky),
    snow: roofSnow(maps),
    sky,
  }
}

// Material set for prebuilt GLB hut models, keyed by the GLB material names.
// Shares every fragment stage with the instanced materials above; only the
// vertex input changes (baked attributes instead of instance attributes).
export function hutModelMaterials(maps, sky) {
  return {
    wood: solid('pine', maps.pine, sky, true),
    stone: solid('granite', maps.granite, sky, true),
    plaster: solid('lime', maps.lime, sky, true),
    metal: solid('metal', maps.metal, sky, true),
    glass: glazing(sky, true),
    snow: roofSnow(maps, true),
  }
}
