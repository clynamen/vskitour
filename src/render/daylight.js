import * as T from 'three'
import { presets } from '../sim/graphics.js'

const nearDepth = 44,
  farDepth = 92,
  farRadius = 43

// Both orthographic cameras look along the same sun. The wider one supplies
// depth only. Replace just the directional part of Three's lighting chunk so
// the two samples attenuate one light, including on the skier and foliage.
const begin = T.ShaderChunk.lights_fragment_begin
const directional = begin.indexOf('#if ( NUM_DIR_LIGHTS > 0 )')
const rect = begin.indexOf('#if ( NUM_RECT_AREA_LIGHTS > 0 )', directional)
const lighting =
  begin.slice(0, directional) +
  `
  float sunlight=1.;
  #if NUM_DIR_LIGHTS > 0 && defined(RE_Direct)
    getDirectionalLightInfo(directionalLights[0],directLight);
    #ifdef VSKITOUR_GROUND
      sunlight=forestSun;
    #endif
    #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
      if(receiveShadow){
        #if NUM_DIR_LIGHT_SHADOWS > 1
          vec3 nearEdge=abs(vDirectionalShadowCoord[0].xyz/vDirectionalShadowCoord[0].w-.5);
          if(max(max(nearEdge.x,nearEdge.y),nearEdge.z)>.375){
            blendSun(sunlight,directionalShadowMap[1],directionalLightShadows[1],vDirectionalShadowCoord[1],${2 * farRadius}.,${2 * farDepth - 1}.);
          }
        #endif
        blendSun(sunlight,directionalShadowMap[0],directionalLightShadows[0],vDirectionalShadowCoord[0],${2 * presets.ultra.radius}.,${2 * nearDepth - 1}.);
      }
    #endif
    directLight.color*=sunlight;
    RE_Direct(directLight,geometryPosition,geometryNormal,geometryViewDir,geometryClearcoatNormal,material,reflectedLight);
  #endif
` +
  begin.slice(rect)

const shadowBlend = `
  #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
    // On snow, soften the shadow of a high branch more than the shadow
    // of a ski. Blocker distance is linear in an orthographic shadow map.
    #if defined(VSKITOUR_GROUND) && NUM_DIR_LIGHT_SHADOWS > 1
      float penumbra(sampler2D depths,vec3 p,float width,float depth,float sharp){
        if(dot(vViewPosition,vViewPosition)>2025.)return sharp;
        const mat2 turn=mat2(-.73737,.67549,-.67549,-.73737);
        float ign=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
        float phi=ign*6.2831853;
        vec2 axis=vec2(cos(phi),sin(phi));
        float separation=0.,blockers=0.;
        for(int i=0;i<6;i++){
          vec2 offset=axis*(float(i)+.5+.5*ign)*.01867/width;
          float gap=(p.z-unpackRGBAToDepth(texture2D(depths,p.xy+offset)))*depth;
          separation+=max(gap,0.);
          blockers+=step(.001,gap);
          axis=turn*axis;
        }
        if(blockers<=0.)return sharp;
        float radius=min(.18,.00465*separation/blockers);
        float amount=smoothstep(.002,.018,radius);
        if(amount<=0.)return sharp;
        float soft=0.;
        for(int i=0;i<12;i++){
          vec2 offset=axis*sqrt((float(i)+.5)/12.)*radius/width;
          soft+=texture2DCompare(depths,p.xy+offset,p.z);
          axis=turn*axis;
        }
        return mix(sharp,soft/12.,amount);
      }
    #endif
    void blendSun(inout float visibility,sampler2D depths,DirectionalLightShadow shadow,vec4 coord,float width,float depth){
      vec3 edge=abs(coord.xyz/coord.w-.5);
      float weight=1.-smoothstep(.375,.495,max(max(edge.x,edge.y),edge.z));
      if(weight>0.){
        float lit=getShadow(depths,shadow.shadowMapSize,shadow.shadowIntensity,shadow.shadowBias,shadow.shadowRadius,coord);
        #if defined(VSKITOUR_GROUND) && NUM_DIR_LIGHT_SHADOWS > 1
          vec3 q=coord.xyz/coord.w;
          q.z+=shadow.shadowBias;
          lit=penumbra(depths,q,width,depth,lit);
        #endif
        visibility=mix(visibility,lit,weight);
      }
    }
  #endif
`

const bounce = `
  #include <lights_fragment_end>
  #if NUM_DIR_LIGHT_SHADOWS > 1
    // A snowfield is a large diffuse source below the subject. Approximate
    // its contribution with the visible ground hemisphere and local shade.
    vec3 surfaceUp=inverseTransformDirection(normal,viewMatrix);
    float groundView=.5-.5*surfaceUp.y;
    reflectedLight.indirectDiffuse+=material.diffuseColor*groundView*
      mix(vec3(.03,.048,.067),vec3(.205,.198,.18),sunlight);
  #endif
`

const bound = new WeakSet()
function bind(material) {
  if (
    bound.has(material) ||
    !(
      material.isMeshStandardMaterial ||
      material.isMeshLambertMaterial ||
      material.isMeshPhongMaterial
    )
  )
    return
  bound.add(material)
  // Keep the original program identity and any custom cloth, stone, or
  // snow modifications. Do not patch ShaderChunk globally (studio scenes).
  const key = material.customProgramCacheKey(),
    prepare = material.onBeforeCompile
  material.customProgramCacheKey = () => key + '-daylight'
  material.onBeforeCompile = function (shader, renderer) {
    prepare.call(this, shader, renderer)
    shader.fragmentShader =
      '#define VSKITOUR_DAYLIGHT\n' +
      shader.fragmentShader
        .replace(
          '#include <shadowmap_pars_fragment>',
          '#include <shadowmap_pars_fragment>\n' + shadowBlend,
        )
        .replace('#include <lights_fragment_begin>', lighting)
        .replace('#include <lights_fragment_end>', bounce)
  }
  material.needsUpdate = true
}

function configure(light, size, width, depth) {
  const shadow = light.shadow
  shadow.mapSize.set(size, size)
  shadow.map?.setSize(size, size)
  Object.assign(shadow.camera, {
    left: -width,
    right: width,
    bottom: -width,
    top: width,
    near: 1,
    far: 2 * depth,
  })
  shadow.camera.updateProjectionMatrix()
  shadow.normalBias = (1.5 * width) / size
  shadow.bias = (-0.52 * width) / (size * depth)
}

export function daylight(scene, sun) {
  const near = new T.DirectionalLight(0xffebd0, 2.78)
  const far = new T.DirectionalLight(0xffffff, 0)
  near.castShadow = far.castShadow = true
  near.position.copy(sun).multiplyScalar(nearDepth)
  far.position.copy(sun).multiplyScalar(farDepth)
  far.visible = false
  const sky = new T.HemisphereLight(0xc8dcff, 0xd4e1f4, 1.88)
  scene.add(near, near.target, far, far.target, sky)

  // The scene origin follows the skier. Snap light-space X/Y to the fixed
  // terrain grid, otherwise distant branch shadows crawl during a turn.
  const right = new T.Vector3(sun.z, 0, -sun.x).normalize()
  const up = new T.Vector3().crossVectors(sun, right)
  const origin = new T.Vector3()
  function align(light, depth) {
    const step = (2 * light.shadow.camera.right) / light.shadow.mapSize.x
    const x = origin.dot(right),
      y = origin.dot(up)
    light.target.position
      .copy(right)
      .multiplyScalar(x - Math.round(x / step) * step)
      .addScaledVector(up, y - Math.round(y / step) * step)
    light.position.copy(light.target.position).addScaledVector(sun, depth)
  }
  return {
    near,
    far,
    sun,
    setup(profile) {
      configure(near, profile.shadow, profile.radius, nearDepth)
      far.visible = profile.level === presets.ultra.level
      if (far.visible) configure(far, profile.shadow, farRadius, farDepth)
      else if (far.shadow.map) {
        far.shadow.map.dispose()
        far.shadow.map = null
      }
    },
    align(offset, altitude) {
      origin.set(offset.x, -altitude, offset.y)
      align(near, nearDepth)
      if (far.visible) align(far, farDepth)
    },
    bind(root) {
      root.traverse((obj) => {
        if (!obj.material) return
        if (Array.isArray(obj.material)) obj.material.forEach(bind)
        else bind(obj.material)
      })
    },
    bindScene() {
      this.bind(scene)
    },
  }
}
