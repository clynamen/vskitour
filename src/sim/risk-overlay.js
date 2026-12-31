// @ts-check
import {
  ELEV_CLAMP,
  GATE_INNER,
  GATE_OUTER,
  NORM_FLOOR,
  RESIDUAL,
  WIND_CLAMP,
  WIND_LEE,
  WIND_SHELTER,
  glslFloat as f,
} from './likelihood-constants.js'

export const likelihoodRamp = ['#365684', '#30b9bb', '#ffdf77', '#ff8848', '#ed3852', '#901854']
export const impactRamp = ['#0d6e7a', '#2cb3a9', '#d8e8f2', '#f2e6dc', '#f07144', '#9e1545']
export const rawRamps = {
  wind: ['#1b7ea1', '#56b4d3', '#dceaf4', '#f8d289', '#ec7038', '#a31b4c'],
  aspect: ['#d97a26', '#f2be6b', '#e6edf4', '#8eb4db', '#3f6eb3', '#1c3b7a'],
  shape: ['#0f766e', '#3ab5a5', '#dceaf2', '#f5cb6e', '#e8683a', '#9c1b44'],
  forest: ['#dceaf4', '#b8dfd0', '#7bc4a4', '#3ba07a', '#1d785b', '#0d5446'],
  elev: ['#386890', '#4d96a8', '#8dc4b2', '#dfd89b', '#e8995a', '#b8424b'],
  runout: ['#d8e8f2', '#fde396', '#fbb454', '#f27838', '#dc3a3a', '#8c103b'],
}

export const riskLayers = {
  combined: {
    index: 0,
    labelKey: 'aside.combined',
    dual: false,
    ramp: likelihoodRamp,
    ticks: ['0%', '5%', '10%', '15%', '20%', '25%+'],
  },
  wind: {
    index: 1,
    labelKey: 'aside.wind',
    dual: true,
    rawRamp: rawRamps.wind,
    rawTickKeys: ['tick.scoured', '', 'tick.neutral', '', 'tick.leePocket'],
  },
  aspect: {
    index: 2,
    labelKey: 'aside.aspect',
    dual: true,
    rawRamp: rawRamps.aspect,
    rawTickKeys: ['tick.sunnyS', '', 'tick.ew', '', 'tick.shadyN'],
  },
  shape: {
    index: 3,
    labelKey: 'aside.shape',
    dual: true,
    rawRamp: rawRamps.shape,
    rawTickKeys: ['tick.ridgeRib', '', 'tick.planar', '', 'tick.bowlRoll'],
  },
  forest: {
    index: 4,
    labelKey: 'aside.forest',
    dual: true,
    rawRamp: rawRamps.forest,
    rawTickKeys: ['tick.open', '', 'tick.sparse', '', 'tick.densePiste'],
  },
  elev: {
    index: 5,
    labelKey: 'aside.elev',
    dual: true,
    rawRamp: rawRamps.elev,
    rawTickKeys: ['tick.low', '', 'tick.mid', '', 'tick.alpine'],
  },
  runout: {
    index: 6,
    labelKey: 'aside.runout',
    dual: false,
    ramp: rawRamps.runout,
    tickKeys: ['tick.sheltered', '', 'tick.overhead', '', 'tick.startZone'],
  },
}
export const impactTicks = ['-15%', '-8%', '0%', '+8%', '+15%']

// GLSL overlay shader for the likelihood model. Structural constants are
// templated from likelihood-constants.js — the same module the CPU sampler
// (evaluateLikelihood in likelihood.js) reads — so the two evaluators cannot
// drift on values. Expression structure is still mirrored by hand between
// the two sites; the CPU-only load term (loadLogOdds) is intentional and
// pinned by test/likelihood.test.js. Scenario weights arrive as uniforms.
export const likelihoodShader = `
  uniform vec4 riskWeights, riskBounds, factorMask;
  uniform vec3 riskMeta;
  uniform vec2 windDir, elevRange, travel;
  uniform sampler2D riskMap;
  uniform int riskLayer, riskView;
  float riskSigmoid(float x){return 1./(1.+exp(-x));}
  vec2 evalRiskSample(float angle,vec2 aspectXZ,vec2 p,float elev){
    float normLen=max(${f(NORM_FLOOR)},length(aspectXZ));
    float lee=dot(aspectXZ,windDir)/normLen;
    float north=-aspectXZ.y/normLen;
    vec2 ruv=(p+riskBounds.xy)/max(vec2(1.),riskBounds.zw);
    bool hasMap=riskBounds.z>0.&&all(greaterThanEqual(ruv,vec2(0.)))&&all(lessThanEqual(ruv,vec2(1.)));
    vec4 tm=hasMap?texture2D(riskMap,ruv):vec4(.5,.5,0.,0.);
    float shelter=tm.r*2.-1.;
    float shapeVal=hasMap?tm.g*2.-1.:0.;
    float forestVal=hasMap?tm.b:0.;
    float runoutVal=hasMap?tm.a:0.;
    float windVal=hasMap?clamp(${f(WIND_LEE)}*lee+${f(WIND_SHELTER)}*shelter,-${f(WIND_CLAMP)},${f(WIND_CLAMP)}):lee;
    float elevVal=hasMap&&elevRange.y>0.?clamp((elev-elevRange.x)*elevRange.y,-${f(ELEV_CLAMP)},${f(ELEV_CLAMP)}):0.;
    float residual=${f(RESIDUAL.a1)}*sin(p.x*${f(RESIDUAL.x1)}+p.y*${f(RESIDUAL.z1)})+${f(RESIDUAL.a2)}*cos(p.y*${f(RESIDUAL.z2)}-p.x*${f(RESIDUAL.x2)})+${f(RESIDUAL.a3)}*sin(p.x*${f(RESIDUAL.x3)}-p.y*${f(RESIDUAL.z3)});

    float fw=riskWeights.x*windVal;
    float fa=riskWeights.y*north;
    float fs=riskWeights.z*shapeVal;
    float ff=-riskMeta.y*forestVal;
    float fe=riskWeights.w*elevVal;

    float aw=factorMask.x*fw;
    float aa=factorMask.y*fa;
    float as_=factorMask.z*fs;
    float af=factorMask.w*ff;
    float ae=riskMeta.z*fe;

    float gate=smoothstep(${f(GATE_INNER[0])},${f(GATE_INNER[1])},angle)*(1.-smoothstep(${f(GATE_OUTER[0])},${f(GATE_OUTER[1])},angle));
    float eta=riskMeta.x+aw+aa+as_+af+ae+residual;
    float prob=gate*riskSigmoid(eta);

    if(riskLayer==0)return vec2(min(5.,prob*20.),.89);
    if(riskLayer==6)return vec2(min(5.,runoutVal*5.),.85*smoothstep(.04,.2,runoutVal));

    if(riskView==1){
      float raw=0.;
      if(riskLayer==1)raw=clamp((windVal/${f(WIND_CLAMP)})*.5+.5,0.,1.);
      else if(riskLayer==2)raw=clamp(north*.5+.5,0.,1.);
      else if(riskLayer==3)raw=clamp(shapeVal*.5+.5,0.,1.);
      else if(riskLayer==4)raw=clamp(forestVal,0.,1.);
      else raw=clamp(elevVal*.5+.5,0.,1.);
      return vec2(raw*5.,.84);
    }

    float fullF=0.,actF=0.;
    if(riskLayer==1){fullF=fw;actF=aw;}
    else if(riskLayer==2){fullF=fa;actF=aa;}
    else if(riskLayer==3){fullF=fs;actF=as_;}
    else if(riskLayer==4){fullF=ff;actF=af;}
    else{fullF=fe;actF=ae;}
    float etaWithout=eta-actF;
    float delta=gate*(riskSigmoid(etaWithout+fullF)-riskSigmoid(etaWithout));
    float norm=clamp(delta/.15,-1.,1.);
    float alpha=.9*smoothstep(.002,.02,abs(delta));
    return vec2((norm*.5+.5)*5.,alpha);
  }
`
