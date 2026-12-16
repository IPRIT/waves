import * as THREE from 'three';
import { createRng } from '../proceduralTextures';
import type { Coast } from './coast';
import { geometryAsset, Instances, join } from './instances';
import { type Uniforms, shared } from './sky';
import { shadows } from './shadow';
import {ContactPatches, loungerLayout} from './loungers';
import { TAU, type WaveTrain } from './waveTrain';
import {Yachts} from './yachts';

const propVert=/* glsl */ `${shared}
  varying vec2 vUV;
  varying vec3 vWorld,vN,vTint;
  varying float vLocal;
  void main(){
    vN=normalize(mat3(instanceMatrix)*normal);
    vTint=instanceColor;
    vUV=uv;
    vLocal=position.y;
    vWorld=(instanceMatrix*vec4(position,1.)).xyz;
    vWorld=(modelMatrix*vec4(vWorld,1.)).xyz;
    gl_Position=projectionMatrix*viewMatrix*vec4(vWorld,1.);
  }`;
const propFrag=/* glsl */ `${shared}
  ${shadows}
  varying vec2 vUV;
  varying vec3 vWorld,vN,vTint;
  varying float vLocal;
  uniform float uCut;
  void main(){
    if(uCut>.5 && vWorld.x>0.)discard;
    vec3 col=vTint;
    #if defined(CANOPY)
      float panel=fract(vUV.x*12.);
      col=mix(col,vec3(.95,.91,.822),step(.5,fract(vUV.x*6.))*.65);
      col*=.92+.08*sin(panel*PI);
      if(vLocal<1.997)col=vec3(.513,.379,.244);
    #elif defined(BED)
      if(vLocal<.31)col=vec3(.53,.364,.24);
      else col=mix(col,vec3(.969,.938,.863),.41*step(.61,fract(vUV.x*9.)));
    #endif
    vec3 n=normalize(vN);
    float lighting=.56+.57*sat(dot(n,uSun));
    float ao=.63+.37*smoothstep(-.02,.72,vLocal);
    float shadow=visibility(vWorld+n*.095);
    col*=lightColor()*cloudTransmission(vWorld)*lighting*ao*mix(.66,1.,shadow);
    gl_FragColor=vec4(skyPass(atmosphere(col,length(cameraPosition-vWorld)),vWorld),1.);
  }`;

function parasol(){
  const parts:THREE.BufferGeometry[]=[
    new THREE.CylinderGeometry(.026,.032,2.38,8).translate(0,1.08,0),
    new THREE.SphereGeometry(.052,8,6).translate(0,2.555,0),
  ];
  const fabric=new THREE.PlaneGeometry(1,1,48,5);
  const a=fabric.attributes.position;
  for(let i=0;i<a.count;i++){
    const u=fabric.attributes.uv.getX(i);
    const v=fabric.attributes.uv.getY(i);
    const angle=u*TAU;
    const seam=.5+.5*Math.cos(angle*12);
    const r=v*(1.145+.035*seam);
    a.setXYZ(i,Math.sin(angle)*r,2.56-.49*Math.pow(v,1.48)+.043*v*seam,Math.cos(angle)*r);
  }
  fabric.computeVertexNormals();
  parts.push(fabric);
  for(let j=0;j<12;j++){
    const stick=new THREE.CylinderGeometry(.011,.013,1.26,4);
    stick.rotateX(Math.PI*.625);
    stick.translate(0,2.317,.58);
    stick.rotateY(j*TAU/12);
    parts.push(stick);
  }
  return join(parts);
}

function sunbed(){
  const parts:THREE.BufferGeometry[]=[];
  for(const x of [-.30,.30]){
    parts.push(new THREE.BoxGeometry(.045,.091,1.94).translate(x,.24,0));
    for(const z of [-.78,.74]){
      parts.push(new THREE.BoxGeometry(.058,.43,.068).translate(x,.085,z));
    }
  }
  parts.push(new THREE.BoxGeometry(.653,.088,1.22).translate(0,.35,-.35));
  parts.push(new THREE.BoxGeometry(.653,.09,.72).rotateX(-.52).translate(0,.53,.553));
  parts.push(new THREE.BoxGeometry(.49,.12,.204).rotateX(-.52).translate(0,.718,.71));
  return join(parts);
}

function furnitureMaterial(u:Uniforms,define:'CANOPY'|'BED'){
  return new THREE.ShaderMaterial({uniforms:u,
    defines:{[define]:1},side:THREE.DoubleSide,vertexShader:propVert,fragmentShader:propFrag});
}

const cloth=[0xc3b28e,0x356984,0x497986,0xe9ddd2,0xd99763,0xe9ded2];
function pigment(c:number){
  return new THREE.Color(c).convertLinearToSRGB();
}

export class BeachLife {
  readonly group=new THREE.Group();
  private boats:Yachts;
  private furniture=new THREE.Group();
  constructor(coast:Coast,u:Uniforms,clear:(x:number,z:number,radius:number)=>boolean) {
    const patches=new ContactPatches(coast);
    const seats=loungerLayout(coast,clear);
    const rand=createRng(622356+coast.beach.id.length*13);
    const umbrellas=new Instances(),beds=new Instances();
    this.boats=new Yachts(coast,u);
    for(const seat of seats){
      const color=pigment(cloth[Math.abs(seat.section)%cloth.length]);
      const size=.92+rand()*.16;
      umbrellas.add(seat.x,seat.y-.032,seat.z,seat.yaw,size,size,size,color);
      patches.add(new THREE.Matrix4().makeTranslation(seat.x,seat.y,seat.z),.14,.14);
      for(const bed of seat.beds){
        beds.matrices.push(bed);beds.colors.push(rand()<.43?pigment(0xe4ddca):color);
        patches.add(bed,.61,1.36);
      }
    }
    this.furniture.add(patches.make(u));
    this.furniture.add(umbrellas.make(geometryAsset('parasol',parasol),furnitureMaterial(u,'CANOPY'),100),beds.make(geometryAsset('sunbed',sunbed),furnitureMaterial(u,'BED'),100));
    this.group.add(this.boats.group,this.furniture);
  }
  update(train:WaveTrain,day:number,time:number) {
    this.furniture.visible=train.height<3.2&&day>.24;
    this.boats.update(train,time);
  }
}
