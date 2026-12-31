// @ts-check
import * as T from 'three'
import { atmosphere } from './atmosphere.js'

// A small camera model between the scene and the canvas. The scene renders
// into a multisampled half-float buffer so the sun and ice glints keep their
// real intensity. Light above white spills into a glare pyramid, then a
// filmic shoulder, mild grade, lens falloff and sensor grain finish the frame.
const vertexShader = `varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}`

// 13-tap Karis downsample (Jimenez 2014) for pass 0: weights each block by
// inverse luminance so isolated snow crystals cannot flicker the glare.
const downFirstShader = `
  uniform sampler2D source;uniform vec2 texel;uniform float threshold,knee;
  varying vec2 vUv;
  vec3 tap(vec2 o){return texture2D(source,vUv+o*texel).rgb;}
  float luma(vec3 c){return dot(c,vec3(.2126,.7152,.0722));}
  vec3 karis(vec3 a,vec3 b,vec3 c,vec3 d){
    float wa=1./(1.+luma(a)),wb=1./(1.+luma(b)),wc=1./(1.+luma(c)),wd=1./(1.+luma(d));
    return (a*wa+b*wb+c*wc+d*wd)/(wa+wb+wc+wd);
  }
  void main(){
    vec3 a=tap(vec2(-2,-2)),b=tap(vec2(0,-2)),c=tap(vec2(2,-2));
    vec3 d=tap(vec2(-1,-1)),e=tap(vec2(1,-1));
    vec3 f=tap(vec2(-2,0)),g=tap(vec2(0,0)),h=tap(vec2(2,0));
    vec3 i=tap(vec2(-1,1)),j=tap(vec2(1,1));
    vec3 k=tap(vec2(-2,2)),l=tap(vec2(0,2)),m=tap(vec2(2,2));
    vec3 col=karis(d,e,i,j)*.5+karis(a,b,f,g)*.125+karis(b,c,g,h)*.125+karis(f,g,k,l)*.125+karis(g,h,l,m)*.125;
    // Soft knee keeps the transition into glare free of a visible edge.
    float br=max(col.r,max(col.g,col.b));
    float soft=clamp(br-threshold+knee,0.,2.*knee);
    soft=soft*soft/(4.*knee+1e-4);
    col*=max(soft,br-threshold)/max(br,1e-4);
    gl_FragColor=vec4(col,1.);
  }`

// 5-tap bilinear Dual-Kawase downsample for subsequent mips (smooth 4x4 kernel).
const downShader = `
  uniform sampler2D source;uniform vec2 texel;
  varying vec2 vUv;
  void main(){
    vec3 c=texture2D(source,vUv).rgb*.5;
    c+=(texture2D(source,vUv-texel).rgb+texture2D(source,vUv+texel).rgb
      +texture2D(source,vUv+vec2(texel.x,-texel.y)).rgb+texture2D(source,vUv+vec2(-texel.x,texel.y)).rgb)*.125;
    gl_FragColor=vec4(c,1.);
  }`

// 4-tap bilinear tent upsample (equivalent to 3x3 tent), added onto next level.
const upShader = `
  uniform sampler2D source;uniform vec2 texel;uniform float radius;
  varying vec2 vUv;
  void main(){
    vec2 r=texel*(radius*.5);
    vec3 c=texture2D(source,vUv-r).rgb+texture2D(source,vUv+r).rgb
      +texture2D(source,vUv+vec2(r.x,-r.y)).rgb+texture2D(source,vUv+vec2(-r.x,r.y)).rgb;
    gl_FragColor=vec4(c*.25,1.);
  }`

const finishShader = `
  uniform sampler2D scene,glare,air;uniform vec2 resolution;uniform float time,glareStrength,fringe;uniform bool hasAir;
  varying vec2 vUv;
  vec2 hash2(vec2 p){
    vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));
    q+=dot(q,q.yzx+33.33);
    return fract((q.xx+q.yz)*q.zy);
  }
  // Linear below the knee so the hand-tuned scene values survive, then a
  // smooth exponential roll-off that bleaches only true overexposure.
  vec3 shoulder(vec3 c){
    const float k=.66;
    vec3 x=max(c-k,0.);
    return min(c,vec3(k))+(1.-k)*(1.-exp(-x/(1.-k)));
  }
  vec3 toSRGB(vec3 c){
    return mix(pow(c,vec3(.41666))*1.055-.055,c*12.92,vec3(lessThanEqual(c,vec3(.0031308))));
  }
  void main(){
    vec2 d=vUv-.5;
    float r2=dot(d,d);
    // Lateral chromatic aberration grows toward the corners of the frame.
    vec3 col=texture2D(scene,vUv).rgb;
    if(r2>.06){
      vec2 shift=d*r2*fringe;
      col.r=texture2D(scene,vUv-shift).r;
      col.b=texture2D(scene,vUv+shift).b;
    }
    if(hasAir){
      vec2 a=texture2D(air,vUv).rg;
      // Limit darkening on sunlit surfaces and transparent snow spray.
      float strength=1.-.65*smoothstep(.48,.9,min(min(col.r,col.g),col.b));
      col*=1.-strength*a.r;
      col+=vec3(1.,.945,.84)*a.g;
    }
    vec3 halo=texture2D(glare,vUv).rgb;
    col+=halo*glareStrength;
    // Overexposed light loses saturation the way film and sensors clip.
    float peak=max(col.r,max(col.g,col.b));
    col=mix(col,vec3(dot(col,vec3(.2126,.7152,.0722))),smoothstep(1.,6.,peak)*.6);
    col=shoulder(col);
    // Let the sky and snow supply the color of the shadows.
    float y=dot(col,vec3(.2126,.7152,.0722));
    col=max(vec3(0.),mix(vec3(y),col,1.018));
    col=toSRGB(col);
    // Natural lens falloff, strongest in the corners.
    col*=1.-.2*smoothstep(.12,.5,r2*1.25);
    // Fine luminance grain, weighted to the mid-tones, plus 8-bit dither.
    vec2 rnd=hash2(vUv*resolution+fract(time)*vec2(193.1,71.7))-.5;
    float l=dot(col,vec3(.3333));
    col+=rnd.x*.028*l*(1.-l)*2.+rnd.y/255.;
    gl_FragColor=vec4(col,1.);
  }`

export function supportsLens(renderer) {
  return (
    renderer.capabilities.isWebGL2 &&
    (renderer.extensions.has('EXT_color_buffer_float') ||
      renderer.extensions.has('EXT_color_buffer_half_float'))
  )
}

// The game, studio and tutorial share the lens. Limit the depth pass to
// the gameplay scene, where the shadow matrices and depth agree.
export function cameraLens(renderer, profile, worldScene, ground, perf) {
  const gl = renderer.getContext()
  const lens = { enabled: true, render, dispose }
  let disposed = false
  let busy = false
  function render(world, camera) {
    if (
      disposed ||
      busy ||
      !lens.enabled ||
      renderer.getRenderTarget() !== null ||
      renderer.xr.isPresenting
    )
      return renderer.render(world, camera)
    busy = true
    const autoReset = renderer.info?.autoReset
    const autoClear = renderer.autoClear
    try {
      present(world, camera)
    } finally {
      renderer.setRenderTarget(null)
      renderer.autoClear = autoClear
      if (renderer.info) renderer.info.autoReset = autoReset
      busy = false
    }
  }

  // Prefer packed 32-bit R11F_G11F_B10F over 64-bit RGBA16F when supported:
  // keeps HDR linear range without an unused alpha channel, halving MSAA tile
  // memory and post-processing bandwidth.
  const packedHDR = renderer.extensions.has('EXT_color_buffer_float')
  const options = packedHDR
    ? {
        format: T.RGBFormat,
        type: T.UnsignedInt101111Type,
        depthBuffer: false,
        minFilter: T.LinearFilter,
        magFilter: T.LinearFilter,
      }
    : {
        type: T.HalfFloatType,
        depthBuffer: false,
        minFilter: T.LinearFilter,
        magFilter: T.LinearFilter,
      }
  const ultra = profile.level === 3
  const scene = new T.WebGLRenderTarget(1, 1, {
    ...options,
    depthBuffer: true,
    depthTexture: ultra ? new T.DepthTexture(1, 1) : null,
    samples: Math.min(profile.samples, gl.getParameter(gl.MAX_SAMPLES)),
  })
  const air = ultra ? atmosphere() : null
  const airTarget = ultra
    ? new T.WebGLRenderTarget(1, 1, {
        format: T.RGFormat,
        type: T.HalfFloatType,
        depthBuffer: false,
        minFilter: T.LinearFilter,
        magFilter: T.LinearFilter,
      })
    : null
  const levels = profile.glare
  const pyramid = Array.from({ length: levels }, () => new T.WebGLRenderTarget(1, 1, options))

  const triangle = new T.BufferGeometry()
  triangle.setAttribute(
    'position',
    new T.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3),
  )
  triangle.setAttribute('uv', new T.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2))
  const quad = new T.Mesh(triangle)
  quad.frustumCulled = false
  const flat = new T.Camera()
  const pass = (fragmentShader, uniforms, extra = {}) =>
    new T.ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      ...extra,
    })
  const downFirst = pass(downFirstShader, {
    source: { value: null },
    texel: { value: new T.Vector2() },
    threshold: { value: 1.02 },
    knee: { value: 0.45 },
  })
  const down = pass(downShader, { source: { value: null }, texel: { value: new T.Vector2() } })
  const up = pass(
    upShader,
    { source: { value: null }, texel: { value: new T.Vector2() }, radius: { value: 1 } },
    {
      blending: T.CustomBlending,
      blendEquation: T.AddEquation,
      blendSrc: T.OneFactor,
      blendDst: T.OneFactor,
    },
  )
  const finish = pass(finishShader, {
    scene: { value: scene.texture },
    glare: { value: pyramid[0].texture },
    air: { value: airTarget ? airTarget.texture : scene.texture },
    hasAir: { value: false },
    resolution: { value: new T.Vector2() },
    time: { value: 0 },
    glareStrength: { value: 0.24 },
    fringe: { value: 0.0014 },
  })

  const size = new T.Vector2(),
    current = new T.Vector2()
  function resize() {
    renderer.getDrawingBufferSize(size)
    if (size.equals(current)) return
    current.copy(size)
    scene.setSize(size.x, size.y)
    airTarget?.setSize(Math.max(1, size.x >> 1), Math.max(1, size.y >> 1))
    let w = size.x,
      h = size.y
    for (const level of pyramid) {
      w = Math.max(1, w >> 1)
      h = Math.max(1, h >> 1)
      level.setSize(w, h)
    }
    finish.uniforms.resolution.value.copy(size)
  }
  function draw(material, target) {
    quad.material = material
    renderer.setRenderTarget(target)
    renderer.render(quad, flat)
  }
  function present(world, camera) {
    resize()
    const timing = !!perf?.active
    const info = timing ? renderer.info : null
    if (info) {
      info.autoReset = false
      info.reset()
    }
    if (timing) perf.beginGpuFrame()
    renderer.autoClear = true
    renderer.setRenderTarget(scene)
    if (timing) perf.beginPass('scene')
    renderer.render(world, camera)
    if (timing) perf.endPass('scene')
    const sceneStats = info
      ? {
          calls: info.render.calls,
          triangles: info.render.triangles,
          points: info.render.points,
          lines: info.render.lines,
        }
      : null
    renderer.autoClear = false
    let source = scene
    let ranAir = false
    const shadow = ground.lights.far.shadow
    if (air && world === worldScene && !ground.overlayActive && shadow.map) {
      const u = air.uniforms
      u.depths.value = scene.depthTexture
      u.viewFromClip.value = camera.projectionMatrixInverse
      u.worldFromView.value = camera.matrixWorld
      u.pixel.value.set(1 / size.x, 1 / size.y)
      u.lightDepth.value = shadow.map.texture
      u.lightFromWorld.value = shadow.matrix
      u.sun.value = ground.lights.sun
      u.forest.value = ground.hasForest
      if (timing) perf.beginPass('atmosphere')
      draw(air, airTarget)
      if (timing) perf.endPass('atmosphere')
      ranAir = true
    }
    finish.uniforms.scene.value = scene.texture
    finish.uniforms.hasAir.value = ranAir
    // Downsample the overexposed light into a mip pyramid.
    if (timing) perf.beginPass('glare')
    pyramid.forEach((level, i) => {
      const mat = i === 0 ? downFirst : down
      mat.uniforms.source.value = source.texture
      mat.uniforms.texel.value.set(1 / source.width, 1 / source.height)
      draw(mat, level)
      source = level
    })
    // Accumulate wide to narrow so the halo keeps a bright core.
    for (let i = levels - 1; i > 0; i--) {
      const small = pyramid[i]
      up.uniforms.source.value = small.texture
      up.uniforms.texel.value.set(1 / small.width, 1 / small.height)
      draw(up, pyramid[i - 1])
    }
    if (timing) perf.endPass('glare')
    finish.uniforms.time.value = performance.now() / 1000
    if (timing) perf.beginPass('finish')
    draw(finish, null)
    if (timing) {
      perf.endPass('finish')
      perf.endGpuFrame()
    }
    if (info) {
      const postStats = {
        calls: info.render.calls - sceneStats.calls,
        triangles: info.render.triangles - sceneStats.triangles,
      }
      perf.recordRenderInfo(sceneStats, postStats)
    }
  }
  function dispose() {
    if (disposed) return
    disposed = true
    lens.enabled = false
    air?.dispose()
    airTarget?.dispose()
    scene.dispose()
    for (const level of pyramid) level.dispose()
    triangle.dispose()
    downFirst.dispose()
    down.dispose()
    up.dispose()
    finish.dispose()
  }
  return lens
}
