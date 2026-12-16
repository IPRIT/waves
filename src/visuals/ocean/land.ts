import {packGround} from './ground';
import {roadPath} from './roadProfile';
import { flow } from './shallows';
import * as THREE from 'three';
import { type Coast } from './coast';
import { shadows } from './shadow';
import { landLight } from './atmosphere';
import { shared, type Uniforms } from './sky';
import type { Sites } from './textures';

export function coastTexture(coast:Coast) {
  const SIDE=coast.axis.length;
  coast.geometry??=packGround(coast);
  const values=coast.geometry.texels;
  const texture=new THREE.DataTexture(values,SIDE,SIDE,THREE.RGBAFormat,THREE.HalfFloatType);
  texture.magFilter=texture.minFilter=THREE.LinearFilter;
  texture.needsUpdate=true;
  return texture;
}

export function roadMask(sites: Sites) {
  const img=document.createElement('canvas');
  img.width=img.height=2048;
  const g=img.getContext('2d',{alpha:false,willReadFrequently:true})!;
  g.translate(1024,1024);g.scale(.1,.1);
  g.lineJoin='round';g.lineCap='round';
  function path(line:number[],start:number,closed=false){
    g.beginPath();
    for(let i=start;i<line.length;i+=2)g.lineTo(line[i],line[i+1]);
    if(closed)g.closePath();
  }
  // Red is paved road and parking, blue distinguishes footpaths, playing
  // fields and pools. Green reserves the building footprint and its eaves.
  for(const hall of sites[0]){
    if(hall[1]<3)continue;
    path(hall,2,true);
    g.strokeStyle='#000041';g.lineWidth=185;g.stroke();
  }
  for(const area of sites[3]??[]){
    path(area,1,true);
    g.fillStyle=['#bd0000','#000096','#0000ff'][area[0]];g.fill();
  }
  for(const line of sites[1]){
    const wide=line[0]>=6;
    if(line[0]===2){
      path(line,1);
      // Trails are centre lines. A wide concrete apron is inappropriate
      // over sand or bare rock. Keep a narrow, antialiased path mask.
      g.lineWidth=12;g.strokeStyle='#000068';g.stroke();
      continue;
    }
    g.beginPath();
    for(const p of roadPath(line))g.lineTo(p.x*10,p.z*10);
    g.lineWidth=(line[0]+(wide?2.45:.73))*10;g.strokeStyle='#000048';g.stroke();
    g.lineWidth=line[0]*10;g.strokeStyle=wide?'#ff0000':'#d80000';
    g.stroke();
  }
  g.fillStyle=g.strokeStyle='#00ff00';
  g.lineWidth=28;
  for(const outline of sites[0]){
    path(outline,2,true);g.fill();g.stroke();
  }
  for(const [x,z]of sites[2]){
    g.fillStyle='#be0000';g.beginPath();g.arc(x,z,87,0,Math.PI*2);g.fill();
  }
  const pixels=g.getImageData(0,0,img.width,img.height).data;
  const texture=new THREE.CanvasTexture(img);
  texture.flipY=false;texture.anisotropy=4;
  function vacant(x:number,z:number){
    const ix=Math.floor(1024+x),iz=Math.floor(1024+z);
    if(ix<0||ix>2047||iz<0||iz>2047)return true;
    const i=4*(iz*2048+ix);
    return pixels[i]+pixels[i+1]+pixels[i+2]<24;
  }
  return {
    texture,
    clear(x:number,z:number,radius=2){
      if(!vacant(x,z))return false;
      for(let d=Math.min(radius,2.4);d<=radius+.1;d+=2.4){
        for(let i=0;i<8;i++){
          const a=i*Math.PI*.25;
          if(!vacant(x+d*Math.cos(a),z+d*Math.sin(a)))return false;
        }
      }
      return true;
    },
  };
}

function relief(coast:Coast){
  const packed=coast.geometry??packGround(coast);
  const geo=new THREE.BufferGeometry();
  geo.setIndex(new THREE.BufferAttribute(packed.index,1));
  geo.setAttribute('position',new THREE.BufferAttribute(packed.position,3));
  geo.setAttribute('normal',new THREE.BufferAttribute(packed.normal,3));
  geo.setAttribute('aBiome',new THREE.BufferAttribute(packed.biome,3));
  return geo;
}

const landVertex = /* glsl */ `
attribute vec3 aBiome;
varying vec3 vWorld,vN,vBiome;
void main(){
  vWorld=position;
  vN=normal;
  vBiome=aBiome;
  gl_Position=projectionMatrix*viewMatrix*vec4(vWorld,1.);
}
`;
const landFragment = /* glsl */ `${shared}
${flow}
${shadows}
${landLight}
varying vec3 vWorld,vN,vBiome;
uniform sampler2D uFine,uSandNormal,uRock,uDrain,uMirror;
uniform mat4 uReflectedVP;
uniform float uReflect,uImmersionPass;
uniform float uCut,uHighWater,uHighAge;
// Paired, alternating impressions in beach coordinates. Tracks have separate
// strides and headings. Filter at the projected pixel size before they alias.
float footprint(vec2 q,float seed,float footprintPx){
  float stride=.58+.16*hash(vec2(seed,14.));
  float stepId=floor(q.x/stride+.5);
  vec2 id=vec2(stepId,seed);
  float parity=mod(stepId,2.)*2.-1.;
  float keep=hash(id);
  vec2 p=q-vec2(stepId*stride+.084*(keep-.5),parity*.087+.04*(hash(id+12.)-.5));
  p.y*=parity;
  p.y+=p.x*(.082+.24*hash(id+17.));
  p*=.875+.27*hash(id-5.);
  float heel=length((p-vec2(-.076,0.))*vec2(.73,1.))-.033;
  float pad=length((p-vec2(.046,.002))*vec2(.84,1.))-.046;
  float arch=length((p-vec2(-.018,.021))*vec2(.40,1.))-.018;
  float toes=length((p-vec2(.106,-.011))*vec2(1.7,.67))-.022;
  float dist=min(min(heel,pad),min(arch,toes));
  float width=.012+footprintPx;
  float imprint=1.-smoothstep(-width,width,dist);
  float ridge=exp(-sq((dist-.011)/width))*(p.y<.0?-.46:.24);
  return (imprint+ridge)*smoothstep(.08,.58,keep);
}
void main(){
  if(uCut>.5 && vWorld.x>0.)discard;
  if(uImmersionPass<-.5 && vWorld.y<uTide-.03)discard;
  vec2 p=vWorld.xz;
  float d=vBiome.x;
  vec3 N=normalize(vN);
  float dist=length(cameraPosition-vWorld);
  float slope=sat(1.-N.y);
  vec2 atlas=atlasUV(p);
  vec3 photo=texture2D(uAtlas,atlas).rgb;
  float mapped=atlasWeight(atlas);
  vec2 chart=localUV(p);
  vec3 local=texture2D(uLocal,chart).rgb;
  float imagery=smoothstep(.02,.15,min(min(chart.x,1.-chart.x),min(chart.y,1.-chart.y)));
  photo=mix(local,photo,mapped);
  mapped=max(mapped,imagery*.82);
  vec2 roadUV=p/2048.+.5;
  vec3 road=texture2D(uRoad,roadUV).rgb*(1.-smoothstep(935.,1023.,max(abs(p.x),abs(p.y))));
  vec4 field=localLight(vWorld);
  float grain=texture2D(uFoam,p*.0132).r;
  float ridges=texture2D(uFoam,p*.0014).r;
  float speck=texture2D(uFoam,p*.0655).b;
  float nearEdge=1.-smoothstep(0.,8.,abs(d));
  float beach=smoothstep(.03,.61,vBiome.y+.09*(grain-.5));
  // Every exposed marine cell is mineral, even between polygon vertices.
  // Never show a forest or satellite grass colour as the tide retreats.
  float intertidal=max(smoothstep(-3.,-.3,d),1.-smoothstep(.22,1.24,vWorld.y));
  beach=max(beach,smoothstep(-6.,1.,d)*(1.-smoothstep(.005,.15,slope))*.83
        *(1.-smoothstep(.0,.56,d)) * smoothstep(.01,.21,vBiome.y));
  vec3 stone=texture2D(uRock,p*.065+vWorld.y*vec2(.01,.064)).rgb;
  vec3 rockN=texture2D(uSandNormal,p*.095+vWorld.y*vec2(.01,.091)).rgb-.5;
  float cliff=smoothstep(.09,.47,slope+(grain-.5)*.24);
  cliff=max(cliff,nearEdge*(1.-beach));
  vec3 shrub=mix(vec3(.052,.186,.077),vec3(.316,.513,.179),grain*.64+ridges*.36);
  vec3 canopy=shrub*(.67+.55*speck);
  float greenery=smoothstep(-.035,.10,photo.g-photo.r);
  vec3 forest=mix(canopy,mix(photo,canopy,greenery*.32),mapped*mix(.49,.98,smoothstep(34.,420.,dist)));
  forest=mix(forest,mix(vec3(.307,.306,.28),vec3(.51,.516,.48),speck),road.r*.85);
  forest*=1.-road.g*.52;
  vec3 cliffColor=mix(stone*vec3(1.34,1.33,1.3),vec3(.53,.504,.45),.23)*(.76+.4*grain);
  cliffColor*=.52+.48*smoothstep(-.6,.8,vWorld.y-uTide-.22*uH*grain);
  forest=mix(forest,cliffColor,cliff*.9);
  vec3 light=normalize(mix(uMoon,uSun,max(.001,uDay)));
  vec3 face=normalize(N+.27*rockN.xzy*cliff);
  vec3 color=forest*(.77+.22*sat(N.y));
  // Satellite colour becomes dominant at the same scale as the map.
  color=mix(color,photo,mapped*smoothstep(220.,920.,cameraPosition.y)*.87);
  vec2 sandUV=p/25.+(ridges-.5)*.032;
  float fine=texture2D(uFine,p*.42).r;
  vec3 sandDisturbance=texture2D(uSandNormal,sandUV).rgb-.5;
  float flecks=.33+(.5*texture2D(uSurface,sandUV).r-.33)*.45;
  vec3 sand=uSand*(.69+.38*flecks+.16*fine+.10*grain);
  sand+=sandDisturbance.g*.19+(.5-fine)*.09;
  float moved=flowAmount(p,max(.0,uTide-vWorld.y));
  vec4 flowData=texture2D(uFlow,flowUV(p));
  float washed=max(runup(p,d)+(uTide-vWorld.y)/max(.037,uFace),
    (flowData.r-.019)/max(.04,uFace)-9.*(1.-moved));
  float highMark=pow(min(uH,3.),.76)*4.5;
  float wet=smoothstep(-highMark-2.8,-highMark+.72,d-uLine+(grain-.5)*1.8);
  vec2 drainUV=p/drainSpan()+.5;
  float memMix=1.-smoothstep(.41,.5,max(abs(drainUV.x-.5),abs(drainUV.y-.5)));
  vec3 memory=texture2D(uDrain,drainUV).rgb*memMix;
  wet=max(memory.g,wet*(.86-.43*moved));
  float channels=texture2D(uFoam,p*vec2(.63,.104)-vec2(.0,.08)*uTime).r;
  float rivulets=smoothstep(.35,.76,channels)*memory.b;
  float recent=max(memory.b,wet*(1.-smoothstep(.1,1.48,-washed))*(1.-moved));
  float sheen=sat(.19*wet+.82*pow(recent,.58)+.23*rivulets);
  vec3 view=normalize(cameraPosition-vWorld);
  vec3 sn=normalize(mix(N,vec3(0.,1.,0.),.72)+
    vec3(.12*sandDisturbance.r+.018*(channels-.5),0.,.11*sandDisturbance.g+.031*(fine-.5))*(1.-.94*wet));
  float fres=pow(1.-sat(dot(sn,view)),3.);
  // The maximum is a spatial record, not another travelling whitecap.
  // Feather the previous tide estimate into the observed wet pixels. New
  // run-up erases the older trace where it reaches higher on the beach.
  float windrow=.017*sin(p.x*.113)+.012*sin(p.x*.39+1.6)+.032*(grain-.5)+.026*(speck-.5);
  float limitHeight=uHighWater+windrow;
  float above=vWorld.y-limitHeight;
  float width=max(.013,.18*uFace+.6*fwidth(above));
  vec2 stepLine=vec2(0.,(.29+.16*channels)/drainSpan().y);
  float past=texture2D(uDrain,drainUV).a*memMix;
  float outer=texture2D(uDrain,drainUV+stepLine).a*memMix;
  float inner=texture2D(uDrain,drainUV-stepLine).a*memMix;
  float age=exp(-uHighAge*.043);
  float reach=max(past,(1.-smoothstep(-width,width,above))*age);
  float deposit=exp(-sq(above/width))*(1.-past)*age;
  float newEdge=max(0.,inner-outer)*smoothstep(-width,width,above);
  float smoothSand=max(wet,smoothstep(.25,.95,reach)*.91);
  float mark=sat(deposit+newEdge)*(1.-memory.b*.84)*(1.-wet);
  float pixel=min(.11,max(length(dFdx(p)),length(dFdy(p))));
  if(dist<48.&&beach>.01&&smoothSand<.99&&pixel<.072){
    float band=floor(p.y/6.);
    float rand=hash(vec2(9.,band));
    float trail=p.y-band*6.-3.-.96*sin(.055*p.x+band)-.42*cos(.16*p.x+rand*29.);
    float track=footprint(vec2(p.x+band*14.,trail),band+27.,pixel);
    vec2 diag=mat2(.654,-.756,.756,.654)*p;
    float other=floor(diag.y/12.);
    float drift=diag.y-12.*other-6.+.57*cos(.13*diag.x+other);
    float crossing=footprint(vec2(diag.x,drift),other+731.,pixel);
    sand*=1.-.132*(track+crossing)*(1.-smoothstep(.018,.072,pixel))*(1.-smoothSand);
  }
  sand=mix(sand,uSand*(.932+.042*(grain-.5)+.024*(fine-.5)),smoothSand);
  sand*=1.-.214*wet;
  sand*=1.-.082*reach*(1.-.65*wet);
  sand*=1.-mark*vec3(.037,.045,.057)*(.36+.92*channels);
  sand+=mark*smoothstep(.72,.96,speck)*.17;
  // A freshly drained film is specular at grazing angles. Let the
  // reflection disappear first, leaving the darker diffuse sand underneath.
  vec3 reflected=reflect(-view,sn);
  vec3 aboveSky=mix(skyColor(),sunset(reflected),uGold*(1.-.89*uRain));
  vec4 projected=uReflectedVP*vec4(vWorld.x,uTide,vWorld.z,1.);
  vec2 mirrorUV=projected.xy/max(.001,projected.w)*.5+.5;
  mirrorUV+=sn.xz*vec2(.07,.16)+.006*(vec2(grain,fine)-.5);
  vec2 margin=min(mirrorUV,1.-mirrorUV);
  vec4 image=textureLod(uMirror,mirrorUV,1.73);
  float reflection=image.a*smoothstep(.0,.069,min(margin.x,margin.y))*uReflect;
  vec3 scene=mix(aboveSky,image.rgb/max(vec3(.18),lightColor()),reflection*.31);
  float waterFilm=sat((.096+.58*fres)*sheen+.06*wet*fres);
  sand=mix(sand,scene,waterFilm);
  float glimmer=pow(sat(dot(light,reflected)),264.);
  float wide=pow(sat(dot(light,reflected)),26.);
  sand+=mix(vec3(1.,.98,.94),vec3(1.,.743,.422),uGold)
    *(glimmer*.72+wide*.19)*sheen*uDay*clearSun();
  sand+=step(.998,hash(floor(p*600.)))*.38*(1.-smoothstep(2.,11.,dist))*uDay;
  float drained=texture2D(uLace,p*vec2(.42,.25)+vec2(0.,-.061)*uTime+.09*vec2(grain,fine)).r;
  sand=mix(sand,vec3(.934,.96,.945),memory.r*min(1.,.08*channels+.82*drained));
  color=mix(color,cliffColor,intertidal);
  color=mix(color,sand,beach*(1.-smoothstep(.049,.22,slope)));
  vec3 sidewalk=mix(vec3(.61,.569,.498),vec3(.793,.748,.658),fine);
  vec3 paved=mix(sidewalk,vec3(.365,.389,.39)*(.87+.25*speck),road.r);
  paved=mix(paved,vec3(.331,.5,.291),smoothstep(.45,.61,road.b));
  paved=mix(paved,vec3(.199,.673,.758),smoothstep(.8,.96,road.b));
  float path=max(smoothstep(.05,.46,road.r),smoothstep(.057,.379,road.b));
  float trail=(1.-smoothstep(.025,.31,road.r))*(1.-smoothstep(.417,.55,road.b));
  // Only scuff the loose grains on dry sand. Rain and the next swash
  // erase the tracks. Preserve the underlying rock relief between coves.
  float wear=sat(.49+1.01*(fine-.49)+.72*(speck-.5));
  vec3 scuff=sand*(.938+.103*wear)-vec3(.008,.015,.022)*wear;
  float onSand=smoothstep(.09,.68,beach);
  paved=mix(paved,mix(sidewalk*(.74+.27*wear),scuff,onSand),trail);
  float trailMix=mix(.66*(1.-.67*cliff),.93,onSand)*(1.-wet)*(.61+.39*wear);
  color=mix(color,paved,path*mix(.97,trailMix,trail));
  float lit=visibility(vWorld+vec3(0.,.04,0.));
  if(vBiome.z>.38 && uNai<.5){
    vec3 n=texture2D(uRipples,p*.043+uTime*.004).rgb-.5;
    float fr=pow(1.-sat(dot(normalize(vec3(n.x*.13,1.,n.y*.18)),view)),3.);
    vec3 lake=mix(vec3(.09,.25,.225),skyColor(),.08+fr*.66+n.x*.1);
    color=mix(color,lake,smoothstep(.38,.57,vBiome.z));
  }
  color=atmosphere(color*daylight(vWorld,face,field,lit),dist);
  gl_FragColor=vec4(skyPass(color,vWorld),1.);
}
`;

export function landscape(coast:Coast, uniforms:Uniforms) {
  const mat = new THREE.ShaderMaterial({uniforms,vertexShader:landVertex,fragmentShader:landFragment});
  return new THREE.Mesh(relief(coast),mat);
}
