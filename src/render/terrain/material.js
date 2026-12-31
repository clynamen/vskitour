// @ts-check
import * as T from 'three'
import { ridgeLight } from '../horizon.js'
import { lakeSurface } from '../resort.js'
import { likelihoodShader } from '../../sim/likelihood.js'
import { snowSurface } from '../snow-surface.js'

export const angleShader =
  likelihoodShader +
  `
    uniform int overlay;
    uniform bool practice;
    uniform float patchRadius;
    uniform vec2 patchCenter;
    uniform vec3 colors[6];
    vec3 paint(vec3 base,vec3 terrainNormal,vec2 pointXZ,float elev){
      if(overlay==0)return base;
      float angle=degrees(acos(clamp(terrainNormal.y,0.,1.)));
      float level=min(5.,angle*.1);
      float opacity=.89;
      if(overlay==2){
        // Practice scrolls snow under the skier but leaves the peaks fixed.
        // Blend outputs, since interpolating coordinates would stretch
        // the weak-layer pattern more and more as travel accumulates.
        float fixedWeight=practice?smoothstep(12.,22.,length(pointXZ)):0.;
        vec2 sampleOut=vec2(0.);
        if(fixedWeight<1.)sampleOut=evalRiskSample(angle,terrainNormal.xz,pointXZ-travel,elev);
        if(fixedWeight>0.)sampleOut=mix(sampleOut,evalRiskSample(angle,terrainNormal.xz,pointXZ,elev),fixedWeight);
        level=sampleOut.x;
        opacity=sampleOut.y;
      }
      if(opacity<=.001)return base;
      int i=min(4,int(level));
      vec3 tint=mix(colors[i],colors[i+1],level-float(i));
      float relief=.43+.65*dot(base,vec3(.2126,.7152,.0722));
      return mix(base,pow(tint,vec3(2.2))*relief,opacity);
    }
  `

// The backdrop, base surface and patch share live uniform wrappers.
export function terrainMaterial({
  snowMaps,
  rocks,
  rock,
  sun,
  contact,
  mapUniforms,
  trackUniforms,
  forest,
  world,
  avalanche,
}) {
  const surface = new T.MeshStandardMaterial({
    color: snowSurface.color,
    roughness: snowSurface.roughness,
  })
  surface.onBeforeCompile = (s) => {
    s.uniforms.rockShade = { value: rocks.shadow }
    s.uniforms.rockCenter = { value: rocks.center }
    Object.assign(s.uniforms, snowMaps)
    s.uniforms.rockMap = { value: rock }
    Object.assign(s.uniforms, {
      contact: { value: contact },
      sunDir: { value: sun },
      ...forest,
      ...mapUniforms,
      ...world,
      ...avalanche,
      ...trackUniforms,
    })
    s.vertexShader =
      `
      #ifdef SNOW_PATCH
        attribute float snowDelta, snowBase;
        varying float vDelta, vPack;
      #endif
    ` +
      'varying vec3 local; varying vec3 terrainN;\n' +
      s.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nlocal=(modelMatrix*vec4(position,1.)).xyz;terrainN=normal;\n#ifdef SNOW_PATCH\nvDelta=snowDelta;vPack=snowBase;\n#endif\n',
      )
    s.fragmentShader = s.fragmentShader.replace(
      '#include <fog_fragment>',
      `
      if(!realMap){
        #include <fog_fragment>
      }`,
    )
    s.fragmentShader =
      '#define VSKITOUR_GROUND\n' +
      angleShader +
      ridgeLight +
      lakeSurface.shader +
      `
      uniform float snowLevel;
      uniform bool snowHDR;
      #ifdef SNOW_PATCH
        varying float vDelta, vPack;
      #endif
    ` +
      'varying vec3 local; varying vec3 terrainN; uniform vec2 rockCenter; uniform sampler2D rockShade; uniform sampler2D crust,snow,rockMap,grainMap,cover,forestShade; uniform vec2 forestOrigin; uniform vec3 sunDir; uniform vec4 contact[2]; uniform float mapAltitude; uniform bool realMap,hasResort; uniform sampler2D resortMap; uniform vec3 bounds; uniform vec2 flowAxis; uniform vec2 flowPath[41]; uniform vec4 fracture; uniform sampler2D prints; uniform vec2 printOrigin; uniform float printSpan; uniform vec4 scar; uniform float front;\n' +
      snowSurface.grain +
      s.fragmentShader
        .replace(
          '#include <normal_fragment_maps>',
          `
      float edgeDist=max(abs(local.x-patchCenter.x),abs(local.z-patchCenter.y));
      // Perturb the patch boundary with low-frequency noise so the seam between
      // the high-res patch and base terrain is an irregular natural line instead
      // of a perfect square. Both shaders sample the same texture at the same
      // world position, so the perturbation is identical on both sides.
      // When patchRadius is 0 the patch is hidden and the base terrain must not
      // discard anything — otherwise boundaryNoise alone punches holes showing
      // the sky through the snow.
      float boundaryNoise=(texture2D(snow,local.xz*.037).r-.5)*6.0
                        +(texture2D(snow,local.xz*.11+vec2(.37,.59)).r-.5)*2.0;
      float patchEdge=patchRadius+boundaryNoise;
      #ifdef SNOW_PATCH
        if(patchRadius>0.&&edgeDist>=patchEdge)discard;
      #else
        if(patchRadius>0.&&edgeDist<patchEdge)discard;
      #endif
      vec2 p=local.xz-travel;
      float range=length(vViewPosition);
      float forestSun=1.;
      if(realMap){
        vec2 shadowUV=(p-forestOrigin)/256.+.5;
        float edge=max(abs(shadowUV.x-.5),abs(shadowUV.y-.5));
        if(edge<.495)forestSun-=texture2D(forestShade,shadowUV).a*(1.-smoothstep(.36,.495,edge));
      }
${snowSurface.sample}
      vec2 uvTrack=(p-printOrigin)/printSpan;
      float track=0.,rim=0.,wall=0.;
      vec2 bank=vec2(0.);
      if(all(lessThan(abs(uvTrack-.5),vec2(.495)))){
        vec2 tap=1./vec2(textureSize(prints,0));
        vec2 uv=uvTrack+tap*(1.38*(chunk.rg-.5)+.46*(flake.ar-.5));
        float mouth=texture2D(prints,uv).r;
        if(snowLevel<1.||range>28.){
          track=mouth;
        }else{
          float depth=0.;
          if(mouth>.001){
            // Look into the ski rut at a grazing angle. The ray stops at
            // the first wall or at the compacted floor, about 4 cm deep.
            vec3 ray=normalize(local-cameraPosition);
            vec2 strideUV=ray.xz*.043/(max(.34,-dot(ray,normalize(terrainN)))*printSpan);
            float layers=snowLevel>2.?10.:(snowLevel>1.?6.:3.);
            if(snowLevel<2.)strideUV*=.55;
            for(int i=0;i<10;i++){
              if(float(i)>=layers)break;
              float layer=(float(i)+.5)/layers;
              float mask=texture2D(prints,uv+strideUV*layer).r;
              depth+=smoothstep(layer-.12,layer+.12,mask)/layers;
              if(mask<layer-.12)break;
            }
            depth=min(depth,mouth);
            uv+=strideUV*depth;
          }
          vec2 reach=tap*(2.85+2.35*(chunk.b-.5)+1.2*(flake.a-.5));
          float oR=texture2D(prints,uv+vec2(reach.x,0.)).r;
          float oL=texture2D(prints,uv-vec2(reach.x,0.)).r;
          float oU=texture2D(prints,uv+vec2(0.,reach.y)).r;
          float oD=texture2D(prints,uv-vec2(0.,reach.y)).r;
          if(mouth>.001||oR+oL+oU+oD>.001){
            track=mix(mouth,depth,.58);
            wall=mouth-depth;
            vec4 sides=vec4(texture2D(prints,uv+vec2(tap.x,0.)).r,
                            texture2D(prints,uv-vec2(tap.x,0.)).r,
                            texture2D(prints,uv+vec2(0.,tap.y)).r,
                            texture2D(prints,uv-vec2(0.,tap.y)).r);
            vec2 inner=sides.xz-sides.yw;
            vec2 outer=vec2(oR-oL,oU-oD);
            rim=clamp(.65*length(inner)+.85*length(outer),0.,1.)*(1.-mouth);
            bank=(.66*inner-.26*outer*(1.-mouth))*(snowLevel>2.?1.18:1.);
            ripple=ripple*(1.-track*.79)+bank+rim*((chunk.rg-.5)*4.3+fine*3.1+.36*(flake.ar-.5));
          }
        }
      }
      #ifdef SNOW_PATCH
        float pileN=smoothstep(.015,.16,vDelta);
        float scourN=smoothstep(.012,.09,-vDelta);
        vec2 lump=(chunk.rg-.5)*3.4+(flake.rg-.5)*2.1+fine*1.8;
        ripple=mix(ripple,lump,pileN*.85);
        ripple=mix(ripple,ripple*.35+fine*.6,scourN*.65);
      #endif
      float bare=0.,glideWall=0.;
      #ifdef SNOW_PATCH
        float snowDepth=vPack+vDelta;
        float edgeBreak=texture2D(rockMap,p*.36).r-.5;
        float bareNoise=(chunk.b-.5)*.11+(flake.b-.5)*.055+edgeBreak*.09;
        bare=1.-smoothstep(.04,.17,snowDepth+bareNoise);
      #endif
      if(scar.w>0. && fracture.w>.001){
        vec2 gOff=local.xz-scar.xy;
        vec2 gq=vec2(dot(gOff,vec2(flowAxis.y,-flowAxis.x)),dot(gOff,flowAxis));
        float gSide=(gq.x-flowPath[0].x)/max(.001,flowPath[0].y);
        if(abs(gSide)<1.08){
          float gBack=.8-.53*gSide*gSide+.025*sin(6.*gSide+fracture.y)+.012*sin(19.*gSide);
          float gCrack=gq.y+fracture.x*gBack+.06*sin(gq.x*8.)+.04*sin(gq.x*24.)+.09*n.x;
          // Pinch both ends and bow the lower lip downhill as the slab creeps.
          float arch=max(0.,1.-gSide*gSide);
          float gapW=fracture.w*arch*(2.85-1.25*gSide+.2*chunk.b);
          float scarVis=smoothstep(0.,.25,scar.w);
          float band=smoothstep(-.03,.04,gCrack)*(1.-smoothstep(gapW-.03,gapW+.06,gCrack))*smoothstep(0.,.05,gapW)*scarVis;
          bare=max(bare,band);
          float crownShadow=1.-smoothstep(.03,max(.16,gapW*.85),gCrack);
          float lowerLip=smoothstep(.72,1.,gCrack/max(.01,gapW))*.65;
          glideWall=max(crownShadow,lowerLip)*band;
        }
      }
      if(bare>.001){
        vec3 tn=normalize(terrainN);
        float slopeLen=length(tn.xz);
        // Comb matted alpine grass down the local fall line.
        vec2 fallDir=slopeLen>.001?tn.xz/slopeLen:flowAxis;
        vec2 crossDir=vec2(fallDir.y,-fallDir.x);
        vec2 grassUV=vec2(dot(p,crossDir),dot(p,fallDir));
        vec3 rMacro=texture2D(rockMap,p*.085).rgb;
        vec3 rDetail=texture2D(rockMap,p*.46+vec2(.19,.63)).rgb;
        float rFine=texture2D(rockMap,p*1.9).r;
        float strands=texture2D(snow,vec2(grassUV.x*2.4,grassUV.y*.38)).r;
        float blades=texture2D(rockMap,vec2(grassUV.x*1.15,grassUV.y*.22)).g;
        float patchNoise=smoothstep(.26,.72,swell.b*.55+rMacro.g*.45);
        // Matted straw-brown grass, dark wet alpine soil and exposed grey-brown rock slabs.
        vec3 straw=mix(vec3(.145,.095,.04),vec3(.245,.17,.074),clamp(strands*.65+blades*.45,0.,1.));
        vec3 soil=mix(vec3(.042,.028,.017),vec3(.088,.06,.036),rDetail.r);
        float seam=1.-smoothstep(.0,.075,abs(rDetail.r-.52));
        vec3 slab=mix(vec3(.135,.15,.17),vec3(.28,.265,.24),rDetail.g)*(.58+.74*rFine)*(1.-.42*seam);
        float soilMask=smoothstep(.34,.68,1.-patchNoise+(flake.b-.5)*.35);
        float steepBed=smoothstep(.11,.28,1.-tn.y);
        float rockMask=smoothstep(.34,.64,rMacro.r*.56+rMacro.g*.44+steepBed*.28+(swell.b-.5)*.45);
        vec3 groundCol=mix(straw,soil,soilMask*.78);
        groundCol=mix(groundCol,slab,rockMask);
        float wetRim=smoothstep(0.,.18,bare)*(1.-smoothstep(.35,.95,bare));
        groundCol*=1.-.26*wetRim;
        diffuseColor.rgb=mix(diffuseColor.rgb,groundCol,bare);
        roughnessFactor=mix(roughnessFactor,mix(.58,.44,rockMask)+.12*(1.-rDetail.r),bare);
        vec2 gGrad=crossDir*((strands-.5)*1.8+(rDetail.r-.5)*1.4)+fallDir*((rDetail.g-.5)*1.5+(rFine-.5)*.9);
        vec2 rockGrad=(rDetail.rg-.5)*3.4+(rMacro.rg-.5)*1.6;
        ripple=mix(ripple,mix(gGrad,rockGrad,rockMask),bare);
      }
      if(dot(ripple,ripple)>0.)normal=normalize(normal+mat3(viewMatrix)*vec3(ripple.x,0.,ripple.y));

    `,
        )
        .replace(
          '#include <opaque_fragment>',
          `
      vec3 groundLight=outgoingLight;
      float illumination=dot(normal,mat3(viewMatrix)*sunDir);
${snowSurface.light}
      if(practice){
        vec3 farSnow=vec3(.314,.416,.554)+vec3(.96,.91,.79)*max(0.,dot(normalize(terrainN),sunDir));
        outgoingLight=mix(outgoingLight,farSnow,smoothstep(9.,19.,range));
      }
${snowSurface.sparkle}
      if(bare>.001){
        if(!snowHDR){
          vec3 gh=max(groundLight-.72,vec3(0.));
          groundLight=min(groundLight,vec3(.72))+.27*(1.-exp(-gh/.27));
        }
        outgoingLight=mix(outgoingLight,groundLight,bare);
      }
      if(dot(local.xz,local.xz)<9.){
        for(int k=0;k<2;k++){
          vec2 d=local.xz-contact[k].xy;
          vec2 dir=contact[k].zw;
          float side=dot(d,vec2(dir.y,-dir.x));
          float foot=dot(d,dir);
          float ao=exp(-side*side*118.-foot*foot*7.)*.29;
          ao+=exp(-side*side*230.)*(1.-smoothstep(.47,.89,abs(foot)))*.24;
          outgoingLight*=1.-ao*dot(dir,dir);
        }
      }
      float grain=-1.;
      if(1.-terrainN.y>.07 && (!practice || range<19.) && bare<.999){
        grain=bedrockGrain(p);
        float exposed=smoothstep(.22,.42,1.-terrainN.y+.35*(.42-grain));
        if(practice)exposed*=1.-smoothstep(10.,19.,range);
        #ifdef SNOW_PATCH
          // Broken snow faces can be steep without being exposed bedrock.
          exposed*=1.-smoothstep(.0,.045,abs(vDelta));
        #endif
        exposed*=1.-bare;
        outgoingLight=mix(outgoingLight,vec3(.18,.21,.25)*(.4+grain)*(.85+.5*illumination),exposed);
      }
      if(!realMap)outgoingLight=mix(outgoingLight,vec3(.63,.775,.945),1.-exp(-.000002*dot(local,local)));
      if(realMap){
        vec2 uv=(p+bounds.xy)/bounds.z;
        vec3 data=texture2D(cover,vec2(uv.x,1.-uv.y)).rgb;
        float dist=length(local);
        vec4 zones=hasResort?texture2D(resortMap,uv):vec4(0.);
        float icePixel=length(fwidth(p));
        float piste=smoothstep(.12,.9,zones.r)*(1.-bare);
        float lake=${lakeSurface.mask};
        float canopy=(1.-max(piste,lake))*data.r*smoothstep(220.,500.,dist)*(1.-bare);
        outgoingLight*=.79+.15*data.g+.21*data.b;
        outgoingLight=mix(outgoingLight,vec3(.069,.145,.16)+.14*data.g,canopy*.92);
        outgoingLight=mix(outgoingLight,outgoingLight*vec3(1.035,1.05,1.06)+.017,piste);
        if(lake>0. && grain<0.)grain=bedrockGrain(p);
        ${lakeSurface.light}
        float air=1.-exp(-.000038*dist-.22*(1.-exp(-dist*.00038)));
        outgoingLight=mix(outgoingLight,vec3(.59,.746,.93),air);
        vec2 edgeMeters=abs(uv-.5)*bounds.z;
        float blendRidge=smoothstep(bounds.z*.5-250.,bounds.z*.5,max(edgeMeters.x,edgeMeters.y));
        if(blendRidge>0.){
          vec3 land=vec3(p.x,local.y+mapAltitude,p.y);
          outgoingLight=mix(outgoingLight,ridgeLight(land,terrainN,local-cameraPosition,sunDir,rockMap),blendRidge);
        }
      }
      vec2 stoneUV=((practice?local.xz:p)-rockCenter)/256.+.5;
      if(all(lessThan(abs(stoneUV-.5),vec2(.5)))){
        float shade=texture2D(rockShade,stoneUV).a;
        outgoingLight*=mix(vec3(1.),vec3(.36,.5,.72),shade);
      }
      outgoingLight=paint(outgoingLight,normalize(terrainN),local.xz,local.y+mapAltitude);
      if(track>0.||rim>0.||wall>0.){
        float edgeFade=(1.-smoothstep(.34,.495,max(abs(uvTrack.x-.5),abs(uvTrack.y-.5))))*(1.-bare);
        vec3 packedSnow=vec3(.59,.695,.79)+.23*(chunk.b-.5)+.095*(flake.a-.5);
        outgoingLight*=mix(vec3(1.),packedSnow,edgeFade*track);
        outgoingLight*=1.+edgeFade*(rim*(.065+.21*(flake.a-.5))-.19*wall);
      }
      #ifdef SNOW_PATCH
        // Keep scoured beds and granular debris fans legible after the cloud clears.
        float scour=smoothstep(.01,.085,-vDelta)*(1.-bare);
        float pile=smoothstep(.015,.16,vDelta)*(1.-bare);
        if(scour>0.){
          vec2 alongBed=vec2(dot(p,vec2(flowAxis.y,-flowAxis.x)),dot(p,flowAxis));
          float groove=texture2D(snow,vec2(alongBed.x*.75,alongBed.y*.12)).r-.5;
          outgoingLight*=1.-scour*(.11+.08*chunk.b+.06*groove);
        }
        // Subtle snowpack strata on steep full-depth fracture walls.
        float wallFace=smoothstep(.04,.18,-vDelta)*smoothstep(.04,.16,snowDepth)*(1.-bare)*smoothstep(.18,.48,1.-normalize(terrainN).y);
        if(wallFace>0.){
          float strata=sin(snowDepth*38.+n.x*2.4)*.5+.5;
          outgoingLight*=mix(vec3(1.),vec3(.84,.89,.95)*(.9+.12*strata),wallFace*.72);
        }
        if(pile>0.){
          vec3 debrisN=normalize(terrainN+vec3((chunk.r-.5)*1.4+(flake.r-.5)*.9,0.,(chunk.g-.5)*1.4+(flake.g-.5)*.9));
          float dLit=dot(debrisN,sunDir)-dot(normalize(terrainN),sunDir);
          float clods=.5*(chunk.a-.5)+.5*(flake.b-.5);
          outgoingLight*=1.+pile*(dLit*.58+.11*clods-.045);
        }
      #endif
      if(scar.w>0. && scar.z>.001){
        // A broken crown and exposed bed stay on the original release patch.
        vec2 offset=local.xz-scar.xy;
        vec2 q=vec2(dot(offset,vec2(flowAxis.y,-flowAxis.x)),dot(offset,flowAxis));
        float station=clamp(q.y*.5,0.,40.);
        int ix=min(39,int(station));
        vec2 section=mix(flowPath[ix],flowPath[ix+1],station-float(ix));
        float side=(q.x-section.x)/max(.001,section.y);
        float back=.8-.25*side*side+.13*sin(6.*side+fracture.y)+.055*sin(19.*side);
        float crack=q.y+fracture.x*back+.06*sin(q.x*8.)+.04*sin(q.x*24.)+.09*n.x;
        float looseMask=1.-fracture.z;
        float edge=max(abs(q.x-section.x)-section.y,(abs(side)*flowPath[0].y-scar.z));
        edge+=(.14+.22*looseMask)*n.x+(.13+.15*looseMask)*fine.x+.12*looseMask*(chunk.r-.5);
        float lobe=looseMask*(.08*sin(side*7.5+fracture.y*1.7)+.045*cos(side*13.-fracture.y))*front;
        float nose=front*(1.-.24*side*side)+lobe;
        float feather=mix(.08,.36,looseMask);
        float bed=(1.-smoothstep(-feather*.6,feather,edge))*smoothstep(-.025,.05*looseMask+.01,crack)
          *(1.-smoothstep(nose-.15*looseMask,nose+.22+.35*looseMask,q.y));
        float lip=1.-smoothstep(.0,.22,abs(crack));
        float fault=1.-smoothstep(.0,.05,abs(crack-.4-.26*sin(q.x*.62+fracture.y)-.12*n.x));
        float streaks=texture2D(snow,vec2(q.x*.65,q.y*.11)).r-.5;
        float tone=mix(.12+.14*streaks+.08*chunk.b,.18+.55*lip+.28*fault+.1*n.x,fracture.z);
        outgoingLight*=1.-bed*scar.w*tone*(1.-bare);
      }
      if(glideWall>0.)outgoingLight*=1.-glideWall*.68;
      #include <opaque_fragment>
    `,
        )
  }
  const patchMaterial = surface.clone()
  patchMaterial.onBeforeCompile = surface.onBeforeCompile
  patchMaterial.defines = { ...surface.defines, SNOW_PATCH: 1 }
  return { surface, patchMaterial }
}
