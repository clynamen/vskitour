// @ts-check
import * as T from 'three'
import { ImprovedNoise } from 'three/addons/math/ImprovedNoise.js'
import { cloudNoiseTexture } from './textures.js'
import { angleShader } from './material.js'
const noise = new ImprovedNoise()
const n = (x, z) => noise.noise(x, z, 11.67)

export function addSky(scene, sun) {
  scene.fog = new T.FogExp2(0xb7d2ef, 0.00067)
  const sky = new T.Mesh(
    new T.SphereGeometry(1600, 48, 32),
    new T.ShaderMaterial({
      side: T.BackSide,
      depthWrite: false,
      depthFunc: T.LessEqualDepth,
      uniforms: {
        sun: { value: sun },
        cloudNoise: { value: cloudNoiseTexture() },
        drift: { value: new T.Vector2() },
      },
      vertexShader: `varying vec3 dir;
    void main(){dir=position;gl_Position=(projectionMatrix*vec4(mat3(viewMatrix)*position,1.)).xyww;}`,
      fragmentShader: `varying vec3 dir;uniform vec3 sun;uniform vec2 drift;
    uniform highp sampler3D cloudNoise;
    float noise3(vec3 p){
      vec3 f=fract(p);
      return texture(cloudNoise,(floor(p)+f*f*(3.-2.*f)+.5)/64.).r;
    }
    // Broad lobes share a wind offset. Smaller billows vary through
    // the depth of the cloud and evolve a little faster.
    float cloudDensity(vec3 p){
      float height=p.y;
      p.y*=.82;
      p+=vec3(3.7,7.2,1.9);
      float body=.53*noise3(p)+.27*noise3(p*2.08);
      p.xz+=drift*.045;
      body+=.12*noise3(p*4.3)+.055*noise3(p*9.)+.025*noise3(p*18.);
      float cap=height-.38;
      return smoothstep(.50,.625,body-.65*cap*cap)*smoothstep(0.,.16,height);
    }
    void main(){
      vec3 d=normalize(dir);float h=max(.001,d.y);
      float a=max(0.,dot(d,sun));
      float toward=pow(a,5.);
      vec3 horizon=mix(vec3(.69,.825,.98),vec3(1.,.79,.61),toward);
      vec3 col=mix(horizon,vec3(.095,.21,.365),1.-exp(-h*4.35));
      // March from the shaded base toward the sunlit crowns.
      if(d.y>.035){
        // Curve the layer down toward the horizon to reduce foreshortening.
        vec2 ray=d.xz/(d.y+.13);
        float thickness=min(.66,1.25*(d.y+.13));
        float T=1.;
        vec3 acc=vec3(0.);
        for(int i=0;i<12;i++){
          float height=(float(i)+.5)/12.;
          vec2 uv=ray*(1.65+thickness*(height-.5))-drift;
          vec3 p=vec3(uv.x,height,uv.y);
          float den=cloudDensity(p);
          if(den<.002) continue;
          float alpha=1.-exp(-den*.32/max(.25,d.y));
          // Probe toward the sun for self-shadowing on each billow.
          float shade=cloudDensity(p+sun*vec3(.23,.35,.23));
          float lit=clamp(.04+.56*height+.5*(den-shade)+.24*(1.-shade),0.,1.);
          vec3 cc=mix(vec3(.24,.32,.46),vec3(1.09,1.065,1.03),lit)+vec3(1.,.73,.43)*toward*.35*lit;
          acc+=T*alpha*cc;
          T*=1.-alpha;
          if(T<.01) break;
        }
        col=mix(col,col*T+acc,smoothstep(.035,.21,d.y));
      }
      col+=vec3(1.,.73,.43)*(.26*toward+.82*pow(a,72.)+4.*pow(a,1300.)+10.*smoothstep(.99991,.99995,a));
      gl_FragColor=vec4(col,1.);
      #include <colorspace_fragment>
    }`,
    }),
  )
  sky.renderOrder = 1
  scene.add(sky)
  return sky
}

function createMountain() {
  // Dense radial sampling near the track, coarser at the skyline.
  const peaks = [
    [-185, -355, 210, 1.03],
    [65, -580, 335, 1.12],
    [205, -505, 253, 1.35],
    [324, -401, 241, 1.25],
    [-400, -480, 282, 1.14],
    [245, -88, 116, 1.08],
    [-230, -62, 102, 1.1],
  ]
  for (let i = 0; i < 38; i++) {
    const t = i * 2.399,
      r = 520 + 310 * Math.sin(i * 31.16) ** 2
    peaks.push([
      r * Math.cos(t),
      r * Math.sin(t),
      r * (0.18 + 0.26 * Math.cos(i * 13.4) ** 2),
      0.76 + 0.59 * Math.sin(i) ** 2,
    ])
  }
  function mountain(x, z, r) {
    const u = x + 27 * n(x * 0.009, z * 0.007),
      v = z + 27 * n(z * 0.008, x * 0.008)
    let h = -65
    for (const [a, b, y, k] of peaks) {
      const dx = u - a,
        dz = v - b
      h = Math.max(h, y - k * Math.sqrt(dx * dx + dz * dz))
    }
    let a = 67,
      f = 0.008,
      detail = 0
    for (let i = 0; i < 8; i++) {
      detail += a * (0.21 - Math.abs(n((u + 0.32 * v) * f, v * f * 0.74)))
      f *= 2.13
      a *= 0.53
    }
    const slope =
      -0.212 * z +
      T.MathUtils.smoothstep(r, 4, 13) *
        Math.min(1, Math.abs(x) / 8) *
        (2.6 * n(x * 0.036, z * 0.034) +
          0.42 * n(x * 0.116, z * 0.105) +
          0.08 * n(x * 0.33, z * 0.43))
    const b = T.MathUtils.smoothstep(r, 33, 178)
    return slope * (1 - b) + b * Math.max(-0.063 * r + detail * 0.29, h + detail * 1.58) * 0.72
  }
  return mountain
}
export const mountain = createMountain()

export function addBackdrop(scene, rock, sun, mapUniforms) {
  const geo = new T.BufferGeometry(),
    pts = [],
    idx = [],
    N = 800,
    R = 298
  for (let j = 0; j <= R; j++) {
    const r = 1 + 1110 * (j / R) ** 2.32
    for (let i = 0; i < N; i++) {
      const t = (i * 2 * Math.PI) / N,
        x = r * Math.sin(t),
        z = -r * Math.cos(t)
      pts.push(x, mountain(x, z, r) - 0.025, z)
      let k = j * N + i,
        l = j * N + ((i + 1) % N)
      if (j) idx.push(k - N, l - N, k, k, l - N, l)
    }
  }
  geo.setAttribute('position', new T.Float32BufferAttribute(pts, 3))
  geo.setIndex(idx)
  geo.computeVertexNormals()
  // Bake a light-space horizon once. Each row runs away from the sun.
  // This keeps kilometre-scale ridge shadows off the close shadow map.
  const size = 512,
    span = 1920,
    step = span / size
  const shade = new Uint8Array(size * size)
  const horizontal = Math.hypot(sun.x, sun.z)
  const lx = -sun.x / horizontal,
    lz = -sun.z / horizontal
  for (let j = 0; j < size; j++) {
    const v = (j + 0.5 - size * 0.5) * step
    let horizon = -Infinity
    for (let i = 0; i < size; i++) {
      const u = (i + 0.5 - size * 0.5) * step
      const x = u * lx - v * lz,
        z = u * lz + v * lx
      const y = mountain(x, z, Math.hypot(x, z))
      horizon -= (step * sun.y) / horizontal
      shade[j * size + i] = Math.round(255 * T.MathUtils.smoothstep(horizon - y, 0, 8))
      horizon = Math.max(horizon, y)
    }
  }
  const ridgeShadow = new T.DataTexture(shade, size, size, T.RedFormat)
  ridgeShadow.magFilter = ridgeShadow.minFilter = T.LinearFilter
  ridgeShadow.needsUpdate = true
  const distant = new T.ShaderMaterial({
    uniforms: {
      ridgeShadow: { value: ridgeShadow },
      lightAxis: { value: new T.Vector2(lx, lz) },
      rock: { value: rock },
      sun: { value: sun },
      ...mapUniforms,
    },
    vertexShader: `varying float modelElevation;varying vec3 P,N;void main(){modelElevation=modelMatrix[3].y;P=(modelMatrix*vec4(position,1.)).xyz;N=normal;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:
      angleShader +
      `varying float modelElevation;uniform sampler2D ridgeShadow;uniform vec2 lightAxis;varying vec3 P,N;uniform sampler2D rock;uniform vec3 sun;
    void main(){
      if(max(abs(P.x-patchCenter.x),abs(P.z-patchCenter.y))<patchRadius)discard;
      vec3 v=normalize(N);float dist=length(P);
      vec2 world=practice?P.xz:P.xz-travel;
      vec2 axis=vec2(dot(world,lightAxis),dot(world,vec2(-lightAxis.y,lightAxis.x)));
      vec2 uv=axis/${span.toFixed(1)}+.5;
      float shadow=texture2D(ridgeShadow,uv).r*(1.-smoothstep(.46,.5,max(abs(uv.x-.5),abs(uv.y-.5))));
      // Project rock on both cliff axes to keep strata on steep walls.
      float h=P.y-modelElevation+.13*world.x-.085*world.y;
      vec2 p=vec2(world.x,h);
      vec2 q=vec2(world.y,h);
      float blend=smoothstep(.16,.85,abs(v.x));
      vec3 stone=mix(texture2D(rock,p*.022).rgb,texture2D(rock,q*.022).rgb,blend);
      float detail=texture2D(rock,vec2(world.x+.42*world.y,h*1.65)*.081).r;
      float strata=texture2D(rock,vec2(world.y-.71*world.x,h*2.8)*.009).g;
      float grain=dot(stone,vec3(.35,.5,.15))-.46;
      float ledges=grain*.59+(detail-.48)*.31+(strata-.47)*.34;
      float cover=smoothstep(.43,.69,v.y+ledges*1.2);
      float direct=max(0.,dot(v,sun)+ledges*.38)*(1.-shadow);
      float skyLight=.55+.45*v.y;
      vec3 ice=vec3(.262,.355,.49)*skyLight+vec3(1.09,.935,.75)*direct;
      vec3 cliff=vec3(.032,.054,.093)*skyLight+vec3(.26,.185,.126)*direct;
      cliff*=clamp(.65+stone*stone*1.9+ledges*1.55,.18,2.);
      vec3 col=mix(cliff,ice*(.95+ledges*.19),cover);
      vec3 haze=mix(vec3(.524,.647,.78),vec3(.98,.77,.58),pow(max(0.,dot(normalize(P),sun)),5.));
      col=mix(vec3(.314,.416,.554)+vec3(.96,.91,.79)*max(0.,dot(v,sun)),col,smoothstep(22.,65.,dist));
      col=mix(col,haze,1.-exp(-.00000094*dist*dist-.00012*dist));
      gl_FragColor=vec4(paint(col,v,P.xz,P.y-modelElevation),1.);
      #include <colorspace_fragment>
    }`,
  })
  const backdrop = new T.Mesh(geo, distant)
  scene.add(backdrop)
  return { geo, backdrop, pts, N, R }
}
// Pitch changes affect both meshes equally. Fade the change into the foothills.
export function deform(mesh) {
  const attr = mesh.attributes.position
  const base = attr.array.slice(),
    weights = new Float32Array(attr.count)
  for (let i = 0; i < attr.count; i++) {
    const x = attr.getX(i),
      z = attr.getZ(i)
    weights[i] = -z * (1 - T.MathUtils.smoothstep(Math.hypot(x, z), 8, 78))
  }
  return (grade) => {
    for (let i = 0; i < attr.count; i++)
      attr.setY(i, base[3 * i + 1] + weights[i] * (grade - 0.212))
    attr.needsUpdate = true
    mesh.computeVertexNormals()
    mesh.computeBoundingSphere()
  }
}
