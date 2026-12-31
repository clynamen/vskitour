import * as T from 'three'

// Ultra shares one resolved depth buffer. Reconstruct in view space first:
// the two tours use very different clipping planes and a moving origin.
// Renders at half resolution, outputting (ao, shaft) for compositing in finish.
export function atmosphere() {
  return new T.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    uniforms: {
      depths: { value: null },
      lightDepth: { value: null },
      viewFromClip: { value: null },
      worldFromView: { value: null },
      lightFromWorld: { value: null },
      pixel: { value: new T.Vector2() },
      sun: { value: null },
      forest: { value: false },
    },
    vertexShader: `
      varying vec2 uv0;
      void main(){uv0=uv;gl_Position=vec4(position.xy,0.,1.);}`,
    fragmentShader: `
      #include <packing>
      varying vec2 uv0;
      uniform sampler2D depths,lightDepth;
      uniform mat4 viewFromClip,worldFromView,lightFromWorld;
      uniform vec2 pixel;
      uniform vec3 sun;
      uniform bool forest;

      float ign(vec2 xy){
        return fract(52.9829189*fract(dot(xy,vec2(.06711056,.00583715))));
      }
      vec3 viewPoint(vec2 uv){
        float depth=texture2D(depths,uv).r;
        vec4 p=viewFromClip*vec4(uv*2.-1.,depth*2.-1.,1.);
        return p.xyz/max(p.w,.000001);
      }
      vec3 tangentAt(vec3 p,vec2 stepUV){
        vec3 a=viewPoint(uv0+stepUV)-p,b=p-viewPoint(uv0-stepUV);
        return abs(a.z)<abs(b.z)?a:b;
      }
      // Measure the solid angle occupied by nearby surfaces. Pick the
      // closer derivative at a silhouette and reject distant silhouettes.
      float occlusion(vec3 p,float jitter){
        if(p.z < -32.)return 0.;
        vec3 n=cross(tangentAt(p,vec2(pixel.x,0.)),tangentAt(p,vec2(0.,pixel.y)));
        n*=inversesqrt(max(dot(n,n),1e-16));
        float radius=min(.48,.16-.025*p.z);
        vec2 span=.5*radius/(-p.z*vec2(viewFromClip[0][0],viewFromClip[1][1]));
        float phi=jitter*6.2831853;
        vec2 dir=vec2(cos(phi),sin(phi));
        float sum=0.;
        for(int i=0;i<12;i++){
          dir=mat2(-.73737,.67549,-.67549,-.73737)*dir;
          vec2 uv=uv0+dir*span*(float(i)+.4+.6*jitter)/12.;
          vec3 delta=viewPoint(uv)-p;
          float d2=max(dot(delta,delta),.000001);
          float angle=max(0.,(dot(n,delta)-.004)*inversesqrt(d2)-.075);
          sum+=angle*max(0.,1.-d2/(radius*radius));
        }
        return min(.32,sum*.10667)*(1.-smoothstep(20.,32.,-p.z));
      }

      // March only the foreground air. Nearby blocked rays estimate the
      // extent of the canopy, so an open slope adds no veil of light.
      float shafts(vec3 ray,float distanceToSurface,float jitter){
        float cosine=dot(ray,sun);
        if(!forest||cosine<=.05)return 0.;
        float reach=min(distanceToSurface,37.);
        vec3 start=(lightFromWorld*worldFromView[3]).xyz;
        vec3 stride=mat3(lightFromWorld)*ray*reach/24.;
        float lit=0.,canopy=0.;
        for(int i=0;i<24;i++){
          vec3 q=start+stride*(float(i)+jitter);
          vec3 edge=abs(q-.5);
          float inside=1.-smoothstep(.41,.5,max(max(edge.x,edge.y),edge.z));
          float d=unpackRGBAToDepth(texture2D(lightDepth,q.xy));
          lit+=inside*smoothstep(-.0001,.0003,d-q.z);
          if(i%4==0){
            vec2 shift=vec2(.037,.017);
            float a=unpackRGBAToDepth(texture2D(lightDepth,q.xy+shift));
            float b=unpackRGBAToDepth(texture2D(lightDepth,q.xy-shift));
            canopy+=inside*(step(a,q.z)+step(b,q.z));
          }
        }
        float phase=smoothstep(.05,.98,cosine)*(.28+.72*pow(cosine,5.));
        return phase*(lit/24.)*smoothstep(0.,4.2,canopy)*reach*.009;
      }
      void main(){
        float depth=texture2D(depths,uv0).r;
        vec4 vp=viewFromClip*vec4(uv0*2.-1.,depth*2.-1.,1.);
        vec3 p=vp.xyz/max(vp.w,.000001);
        vec3 ray=mat3(worldFromView)*normalize(p);
        float jitter=ign(gl_FragCoord.xy);
        float ao=depth>=.99999?0.:occlusion(p,jitter);
        float shaft=shafts(ray,depth>=.99999?37.:length(p),jitter);
        gl_FragColor=vec4(ao,shaft,0.,1.);
      }`,
  })
}
