import * as THREE from 'three';
import type { BeachHourForecast, CloudKind } from '../../types/waves';
import { clamp } from './waveTrain';
import { coastUV } from './field';
import type { Uniforms } from './sky';

export const cloudKinds:Record<CloudKind,string>={
  auto:'По прогнозу',cirrus:'Перистые',cirrocumulus:'Перисто-кучевые',cirrostratus:'Перисто-слоистые',
  altocumulus:'Высококучевые',altostratus:'Высокослоистые',nimbostratus:'Слоисто-дождевые',
  stratocumulus:'Слоисто-кучевые',stratus:'Слоистые',cumulus:'Кучевые',cumulonimbus:'Кучево-дождевые',
};

// Low, middle and high cloud fraction, fractional convective development,
// streaks vs sheets in the upper layer. These are rendering parameters, not
// a cloud identification made by the weather service.
export function atmosphere(forecast:BeachHourForecast,sunElevation:number) {
  const r=forecast.raw;
  const c=clamp(r.cloudCoverPct*.01,0,1);
  const rain=clamp(r.precipitationMm/11,0,1);
  let low=clamp((r.cloudLowPct??c*61)*.01,0,1);
  let mid=clamp((r.cloudMidPct??c*49)*.01,0,1);
  let high=clamp((r.cloudHighPct??c*73)*.01,0,1);
  let vertical=(r.weatherCode??0)>=95?.97:clamp(.24+rain*.49+.2*(1-c),.2,.9);
  let cirrus=.63;
  if(r.cloudKind&&r.cloudKind!=='auto') {
    const distribution:Record<Exclude<CloudKind,'auto'>,number[]>={
      cirrus:[0,0,c,.1,1],cirrocumulus:[0,0,c,.2,.08],cirrostratus:[0,0,c,.1,.45],
      altocumulus:[0,c,0,.61,.1],altostratus:[0,c,0,.05,.35],
      nimbostratus:[c*.92,c,c*.21,.19,.45],
      stratocumulus:[c,.18*c,0,.28,.5],stratus:[c,0,0,.02,.4],
      cumulus:[c,.045*c,0,.57,.53],cumulonimbus:[c,.74*c,c*.36,1,.6],
    };
    [low,mid,high,vertical,cirrus]=distribution[r.cloudKind];
  }
  const sinSun=Math.sin(Math.max(-.1,sunElevation));
  const beam=r.beamWm2!==undefined ? clamp(r.beamWm2/845,0,1.15)
    : clamp(Math.sqrt(Math.max(0,sinSun)*2.1)*(1-c*c*.88),0,1);
  const diffuse=r.diffuseWm2!==undefined?clamp(r.diffuseWm2/285,.04,1.2):.28+c*.58;
  return {
    uLayers:new THREE.Vector3(low,mid,high),
    uConvection:vertical,uFibres:cirrus,
    uAir:clamp(3.912/Math.max(800,r.visibilityM??(24000-rain*18500)),.000073,.0038),
    uBeam:beam,uSoft:diffuse,
  };
}

let volume:Promise<THREE.Data3DTexture> | undefined;
export function getVolume(){
  return volume??=fetch(`${import.meta.env.BASE_URL}surface/humidity.bin`).then(async r=>{
    const texture=new THREE.Data3DTexture(new Uint8Array(await r.arrayBuffer()),64,64,64);
    texture.format=THREE.RGFormat;
    texture.magFilter=texture.minFilter=THREE.LinearFilter;
    texture.wrapS=texture.wrapT=texture.wrapR=THREE.RepeatWrapping;
    texture.needsUpdate=true;
    return texture;
  }).catch(e=>{volume=undefined;throw e;});
}

export const atmosphericField=/* glsl */ `
uniform highp sampler3D uVolume;
uniform float uAir,uConvection,uFibres,uBeam,uSoft;
uniform vec3 uLayers,uCloudWind,uMidWind,uHighWind;
float cloudFloor(){
  return mix(385.,1050.,uConvection);
}
float cloudSpan(){
  return 490.+uConvection*1140.+5200.*smoothstep(.65,1.,uConvection);
}
vec3 skyFlow(){
  return uCloudWind*(uTime*.97);
}
float loft(vec3 p,float height){
  vec3 local=(p-skyFlow())*vec3(.00017,.00024,.00017);
  float weather=texture(uVolume,local*.374).r;
  vec2 core=texture(uVolume,local+vec3(0.,-.00063*uTime,0.)).rg;
  float side=texture(uVolume,local*2.7+core.g*.087).g;
  float mid=mix(.48,.27,uConvection);
  float shape=1.-pow(abs(height-mid)/mix(mid,1.-mid,step(mid,height)),2.);
  float humidity=mix(core.r,weather,.36)+.18*(side-.5)+.19*(core.g-.5);
  float edge=.824-.55*uLayers.x;
  float scale=mix(2.7,1.,uConvection);
  return smoothstep(edge-.128,edge+.106,humidity-(1.-shape)*.19*scale)*max(.0,shape);
}
float cloudTransmission(vec3 world){
  if(max(uLayers.x,uLayers.y)<.025||uSun.y<.012)return 1.;
  // Follow the same advected density field and wind as the visible clouds.
  float height=cloudFloor()+cloudSpan()*mix(.48,.27,uConvection);
  vec3 probe=world+uSun*max(.0,(height-world.y)/max(.067,uSun.y));
  vec3 local=(probe-skyFlow())*vec3(.00017,.00024,.00017);
  vec2 core=texture(uVolume,local-vec3(0.,.00063*uTime,0.)).rg;
  float weather=texture(uVolume,local*.374).r;
  float humidity=mix(core.r,weather,.36)+.19*(core.g-.5);
  float penumbra=smoothstep(.70,.94,humidity+.55*uLayers.x)*smoothstep(.025,.25,uLayers.x);
  if(uLayers.y>.10){
    vec2 high=world.xz+uSun.xz*(4370.-world.y)*inversesqrt(.043+sq(uSun.y))-uMidWind.xz*uTime;
    float deck=texture(uVolume,vec3(high*.000038,.77)).r;
    penumbra=max(penumbra,.61*smoothstep(.74,.97,deck+.59*uLayers.y));
  }
  return 1.-penumbra*smoothstep(.012,.13,uSun.y)*(.105+.26*uBeam);
}
`;

// Wide, camera-independent terrain shadows. Encode sun visibility, sky
// access and the smoothed slope of the forest floor in one RGBA8 field.
// The fine, nearby sun map handles buildings and individual branches.
const span=3456;
export function terrainSunlight(u:Uniforms,mobile:boolean){
  const size=mobile?512:1024;
  const target=new THREE.WebGLRenderTarget(size,size,{depthBuffer:false});
  const lastSun=new THREE.Vector3(2,2,2);
  const camera=new THREE.Camera();
  const pass=new THREE.Scene();
  const material=new THREE.ShaderMaterial({
    uniforms:u,depthWrite:false,depthTest:false,
    vertexShader:`
      varying vec2 vMap;
      void main(){
        vMap=position.xy*${span/2}.;
        gl_Position=vec4(position.xy,0.,1.);
      }`,
    fragmentShader:`
      varying vec2 vMap;
      uniform vec3 uSun;
      uniform sampler2D uTerrain,uShade;
      ${coastUV}
      float atHeight(vec2 p){return texture2D(uTerrain,coastUV(p)).g;}
      void main(){
        float base=atHeight(vMap);
        vec2 delta=vec2(21.,0.);
        vec4 neighbours=vec4(atHeight(vMap-delta.xy),atHeight(vMap+delta.xy),
          atHeight(vMap-delta.yx),atHeight(vMap+delta.yx));
        vec2 grad=(neighbours.xz-neighbours.yw)/42.;
        vec3 n=normalize(vec3(grad.x,1.,grad.y));
        vec4 horizon=max(vec4(0.),neighbours-base)/21.;
        float sky=1.-.35*min(1.,dot(horizon,vec4(.44)));
        float shade=texture2D(uShade,vMap/1024.+.5).r;
        sky*=1.-.39*shade*(1.-smoothstep(455.,512.,max(abs(vMap.x),abs(vMap.y))));
        float horizonSlope=-1.;
        float distanceM=16.;
        if(uSun.y>.0&&uSun.y<.95){
          vec2 dir=normalize(uSun.xz);
          for(int i=0;i<11;i++){
            float obstacle=atHeight(vMap+dir*distanceM)-base;
            horizonSlope=max(horizonSlope,(obstacle-1.6)/distanceM);
            distanceM*=1.61;
          }
        }
        float openSun=smoothstep(-.046,.058,uSun.y/max(.015,length(uSun.xz))-horizonSlope);
        gl_FragColor=vec4(openSun,sky,.5+.5*n.xz);
      }`,
  });
  const quad=new THREE.Mesh(new THREE.PlaneGeometry(2,2),material);
  quad.frustumCulled=false;
  pass.add(quad);
  u.uLightField={value:target.texture};
  return {
    update(renderer:THREE.WebGLRenderer){
      const direction=u.uSun.value;
      if(lastSun.distanceToSquared(direction)<.000012)return;
      lastSun.copy(direction);
      const previous=renderer.getRenderTarget();
      renderer.setRenderTarget(target);
      renderer.render(pass,camera);
      renderer.setRenderTarget(previous);
    },
    dispose(){target.dispose();quad.geometry.dispose();material.dispose();},
  };
}

export const landLight=/* glsl */ `
uniform sampler2D uLightField;
vec4 localLight(vec3 world){
  vec2 p=world.xz/${span}.;
  vec4 field=texture2D(uLightField,p+.5);
  return mix(field,vec4(1.,1.,.5,.5),smoothstep(.44,.5,max(abs(p.x),abs(p.y))));
}
// Shade in relative linear irradiance, then return to the display-referred
// material pipeline. Occluders block direct sunlight but leave sky and
// ground bounce visible. The sky term grows under a dense cloud deck.
vec3 daylight(vec3 world,vec3 n,vec4 field,float visibilitySun){
  float skyView=.5+.5*n.y;
  float clear=smoothstep(.0,.13,uSun.y)*clamp(.18+.80*uBeam+.21*uGold,.0,1.);
  float direct=max(.0,dot(n,uSun))*visibilitySun*field.r;
  float altitude=smoothstep(.12,.77,uSun.y);
  vec3 beam=mix(vec3(1.34,.66,.29),mix(vec3(1.22,1.,.74),vec3(1.05,1.,.947),altitude),1.-uGold);
  vec3 indirect=mix(vec3(.35,.326,.219),vec3(.56,.73,1.),skyView);
  indirect*=mix(.45,.24,clear)+.13*uSoft;
  indirect*=mix(.39,1.,field.g);
  float transmission=cloudTransmission(world);
  vec3 sun=beam*direct*clear*(1.94-.84*altitude)*pow(transmission,3.);
  vec3 lit=sqrt(max(indirect+sun,vec3(.0)))*(1.-.24*uRain);
  vec3 dark=lightColor()*(.65+.21*skyView+.13*field.g);
  return mix(dark,lit,smoothstep(-.103,.053,uSun.y));
}
`;

export const skyVolume=/* glsl */ `
float cloudAt(vec3 p){
  float t=(p.y-cloudFloor())/cloudSpan();
  if(t<=0.||t>=1.)return .0;
  return loft(p,t);
}
vec3 cloudRadiance(vec3 dir,vec3 initial,float scatter) {
  if(dir.y<.002)return initial;
  float airmass=1./sqrt(.043+dir.y*dir.y);
  float sunFacing=pow(scatter,6.);
  vec3 highLight=mix(vec3(.992,.997,1.),vec3(1.,.693,.465),uGold);
  vec3 shade=mix(vec3(.363,.46,.575),vec3(.46,.312,.345),uGold);
  vec3 sky=initial;
  if(uLayers.z>.018) {
    vec2 p=cameraPosition.xz+dir.xz*airmass*(10400.-cameraPosition.y)-uHighWind.xz*uTime;
    p+=1470.*texture(uVolume,vec3(p*.000020,.11)).rg;
    vec2 q=mat2(.76,.65,-.65,.76)*p;
    vec3 uvw=vec3(q*vec2(.000012,.000038),.43);
    float base=texture(uVolume,uvw*.42).r;
    float strands=texture(uVolume,uvw+base*.113).g;
    float cloudlets=texture(uVolume,vec3(p*.000046,.35)).g;
    float fibrous=mix(cloudlets,strands,uFibres);
    float amount=smoothstep(.74-uLayers.z*.47,.88-uLayers.z*.41,
      base*.71+fibrous*.29)*uLayers.z;
    sky=mix(sky,highLight,amount*(.52+.22*sunFacing));
  }
  if(uLayers.y>.06){
    vec2 p=cameraPosition.xz+dir.xz*airmass*(4370.-cameraPosition.y)-uMidWind.xz*uTime;
    vec2 a=texture(uVolume,vec3(p*.000038,.77)).rg;
    float b=texture(uVolume,vec3(p*.000123+a.g*.038,.22)).g;
    float cells=mix(a.x,b,.08+uConvection*.66);
    float amount=smoothstep(.77-.64*uLayers.y,.993-.52*uLayers.y,cells);
    vec3 plate=mix(shade,highLight,.69+.26*cells-uRain*.3);
    sky=mix(sky,plate,amount*(.82+.13*sunFacing));
  }
  if(uLayers.x>.015 && uQuality<.5){
    vec2 p=cameraPosition.xz+dir.xz*airmass*(cloudFloor()+.43*cloudSpan()-cameraPosition.y)-skyFlow().xz;
    vec2 n=texture(uVolume,vec3(p*.000154,.61)).rg;
    float amount=smoothstep(.82-.65*uLayers.x,1.02-.57*uLayers.x,dot(n,vec2(.73,.27)));
    sky=mix(sky,mix(shade,highLight,n.x*.74+.26)*(1.-.41*uRain),amount);
  }
  if(uLayers.x>.015 && uQuality>.5){
    float bottom=cloudFloor(),span=cloudSpan();
    float start=max(0.,(bottom-cameraPosition.y)/dir.y);
    float finish=min(start+12200.,(bottom+span-cameraPosition.y)/dir.y);
    float distance=max(0.,finish-start);
    float ds=distance/14.;
    vec3 radiance=vec3(0.);
    float trans=1.;
    if(ds>.01)for(int i=0;i<14;i++){
      float t=start+ds*(float(i)+.5);
      vec3 point=cameraPosition+dir*t;
      float rho=cloudAt(point);
      if(rho>.007){
        float lightOptical=cloudAt(point+uSun*138.)+.5*cloudAt(point+uSun*427.);
        float direct=exp(-lightOptical*1.96);
        float h=(point.y-bottom)/span;
        float ambient=.12+.52*h+.11*uSoft;
        float source=clamp(ambient+.63*direct+.21*sunFacing,.0,1.);
        vec3 light=mix(shade,highLight,source)*(1.-.41*uRain);
        light+=highLight*direct*(pow(scatter,18.)*.47+pow(scatter,90.)*.43);
        float attenuation=exp(-ds*rho*.0054);
        radiance+=trans*(1.-attenuation)*light;
        trans*=attenuation;
      }
      if(trans<.018)break;
    }
    sky=mix(sky,sky*trans+radiance,exp(-start*uAir*.142));
  }
  return mix(initial,sky,smoothstep(.02,.21,dir.y));
}
`;
