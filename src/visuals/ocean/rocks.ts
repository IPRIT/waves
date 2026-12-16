import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { createRng } from '../proceduralTextures';
import { geometryAsset, Instances } from './instances';
import type { Coast } from './coast';
import { type Uniforms, shared } from './sky';
import { landLight } from './atmosphere';
import { shadows } from './shadow';
import { TAU, clamp, RAD } from './waveTrain';
import { relativePoint, PHUKET } from './sectors';

export interface Boulder {x:number; y:number; z:number; radius:number}

function boulder(seed:number, detail:number){
  const unit=new THREE.IcosahedronGeometry(1,detail);
  unit.deleteAttribute('normal');unit.deleteAttribute('uv');
  const geo=mergeVertices(unit,.0001);unit.dispose();
  const p=geo.attributes.position;
  const power=(x:number)=>Math.sign(x)*Math.abs(x)**(.77+.079*Math.cos(seed));
  for(let i=0;i<p.count;i++){
    const [x,y,z]=[p.getX(i),p.getY(i),p.getZ(i)];
    const fault=Math.abs(Math.sin(2.45*x-2*y+z+seed));
    const fissure=Math.abs(Math.sin(x*5.7+y*2.7+z*2.3+seed*.75));
    const r=1-.117*Math.exp(-fault*9)-.052*Math.exp(-fissure*11)
      +.049*Math.sin(6*x+z*2+seed)*Math.cos(5*y+seed)
      +.112*Math.sin(x*2+z*3+y*3+seed);
    const cap=1.-Math.exp(-Math.max(0,power(y)*r-.65)*1.9);
    p.setXYZ(i,power(x)*r+.085*y,Math.min(.96+x*.18,power(y)*r-.094*cap),power(z)*r+.068*y);
  }
  geo.computeVertexNormals();
  for(let i=0;i<p.count;i++){
    const n=geo.attributes.normal;
    const v=new THREE.Vector3().fromBufferAttribute(n,i);
    v.addScaledVector(new THREE.Vector3().fromBufferAttribute(p,i),.88).normalize();
    n.setXYZ(i,v.x,v.y,v.z);
  }
  return geo;
}

const rocksVert = /* glsl */ `
  varying vec3 vWorld,vN,vTint;
  void main(){
    vWorld=(instanceMatrix*vec4(position,1.)).xyz;
    mat3 m=mat3(instanceMatrix);
    vN=normalize(m*(normal/vec3(dot(m[0],m[0]),dot(m[1],m[1]),dot(m[2],m[2]))));
    vTint=instanceColor;
    gl_Position=projectionMatrix*viewMatrix*vec4(vWorld,1.);
  }`;
const rocksFrag = /* glsl */ `${shared}
  ${landLight}
  ${shadows}
  varying vec3 vWorld,vN,vTint;
  uniform sampler2D uRock,uRockNormal;
  uniform float uCut,uImmersionPass;
  void main(){
    if(uCut>.5 && vWorld.x>0.)discard;
    if(uImmersionPass>.5 && vWorld.y>uTide+.02)discard;
    if(uImmersionPass<-.5 && vWorld.y<uTide-.02)discard;
    vec3 n=normalize(vN);
    vec3 w=pow(abs(n),vec3(3.));
    w/=dot(w,vec3(1.));
    vec3 p=vWorld*.135;
    vec3 albedo=texture2D(uRock,p.yz).rgb*w.x + texture2D(uRock,p.xz).rgb*w.y + texture2D(uRock,p.xy).rgb*w.z;
    vec3 bump=texture2D(uRockNormal,p.yz).rgb.zyx*w.x+texture2D(uRockNormal,p.xz).rgb.xzy*w.y+
      texture2D(uRockNormal,p.xy).rgb*w.z;
    vec3 granules=texture2D(uRock,p.xy*6.37+p.z*.72).rgb;
    float mineral=dot(granules,vec3(.23,.71,.06));
    n=normalize(n+(bump-.5)*.35+.14*(granules-.42));
    float strata=abs(sin(vWorld.y*1.35+vWorld.x*.39+vWorld.z*.46+albedo.g*1.36));
    float crack=1.-.49*exp(-strata*19.);
    float tide=uTide+.092*sin(vWorld.x*2.3+vWorld.z*.41)+.37*(albedo.x-.31);
    float wet=1.-smoothstep(-.17,.23+min(1.7,uH)*.43,vWorld.y-tide);
    float luma=dot(albedo,vec3(.26,.64,.1));
    float speck=texture2D(uFoam,vWorld.xy*.79+vWorld.z*.21).r;
    vec3 c=mix(albedo,vec3(luma*.964,luma,luma*1.027),.76);
    c=(c*1.14+vec3(.168,.157,.128)+.29*(mineral-.3)+.18*(speck-.5))*crack;
    float moss=smoothstep(.15,.43,albedo.g-albedo.r+.27*n.y)*(1.-wet);
    c=mix(c,vec3(.136,.205,.091),moss);
    vec3 V=normalize(cameraPosition-vWorld);
    float spec=pow(sat(dot(normalize(V+uSun),n)),61.);
    float lit=visibility(vWorld+vN*.083);
    vec4 field=localLight(vWorld);
    c*=vTint*(1.-.48*wet)*daylight(vWorld,n,field,lit);
    c+=wet*spec*.71*(1.-overcast())*lit*field.r*uDay;
    c+=skyColor()*.23*wet*pow(1.-sat(dot(V,n)),4.);
    gl_FragColor=vec4(skyPass(atmosphere(c,length(vWorld-cameraPosition)),vWorld),1.);
  }`;

/** A small granite outcrop mapped on Ya Nui's narrow spit. The silhouette
 * is reconstructed in a single geographic frame. Heights, fissures and
 * the placement of individual blocks are illustrative. */
export function yaNuiBlocks(coast:Coast){
  const [lon,lat,heading]=PHUKET['ya-nui'];
  const [ox,oz]=relativePoint(coast.beach,lon,lat);
  const a=(heading-coast.beach.facingDeg)*RAD,c=Math.cos(a),d=Math.sin(a);
  if(Math.hypot(ox,oz)>1580)return [];
  // Local centre, absolute height, three radii and long-axis heading.
  return [
    [48,-29,3.8,7.3,4.7,6.1,-.38],[45,-21,3.8,6.4,4.1,5.1,.62],
    [53,-27,4.3,4.1,4.6,4.9,-.59],[42,-31,3.1,5.1,3.95,6.1,-.11],
    [39,-23,2.1,3.1,3.8,5.9,.61],[56,-21,2.35,5.3,3.3,3.9,.41],
    [50,-36,2.1,5.05,3.8,5.3,.47],[53,-42,1.05,3.95,3.35,6.1,-.38],
    [49,-47,.52,3.8,2.81,3.4,.51],[39,-36,1.31,5.4,3.6,3.31,-.42],
    [57,-32,1.52,4.75,3.38,4.61,.14],[61,-14,1.25,4.67,2.9,3.2,.46],
    [46,-14,1.7,5.65,2.64,4.45,.64],[51,-18,2.42,3.46,3.2,3.11,-.31],
  ].map(([x,z,y,rx,ry,rz,theta])=>({x:ox+x*c-z*d,z:oz+x*d+z*c,y,rx,ry,rz,yaw:theta-a}));
}

export function rocks(coast:Coast,u:Uniforms,shore?:number[][]){
  const group=new THREE.Group();
  const mat=new THREE.ShaderMaterial({uniforms:u,vertexShader:rocksVert,fragmentShader:rocksFrag});
  const variants=[new Instances(),new Instances(),new Instances(),new Instances()];
  const rand=createRng(620433);
  const anchors:Boulder[]=[];
  // Large blocks remain at identical geographic positions as the camera
  // crosses a streaming boundary. Detail can change without resampling
  // the shoreline or changing the dimensions of the blocks.
  const granite=yaNuiBlocks(coast);
  for(const [i,b]of granite.entries()){
    const shade=.77+.071*(i%4);
    variants[i%2].add(b.x,b.y,b.z,b.yaw,b.rx,b.ry,b.rz,new THREE.Color(shade*1.07,shade,shade*.87));
    if(b.y<2.1)anchors.push({x:b.x,y:b.y+.71*b.ry,z:b.z,radius:Math.min(b.rx,b.rz)});
  }
  if(shore){
    for(const [east,south,azimuth,exposure,key] of shore){
      const x=east*.1,z=south*.1;
      const dist=Math.hypot(x,z);
      const rng=createRng(Math.imul(key+91,0x9e3779b1));
      const alpha=azimuth*.001,nx=Math.sin(alpha),nz=Math.cos(alpha);
      const strength=exposure*.01;
      const scale=(1.03+2.54*strength)*(.83+.29*Math.sin(.133*key)+.17*rng());
      const hue=.68+.41*rng();
      const tint=new THREE.Color(1.056*hue,hue,.898*hue);
      const count=dist>920?2:dist>640?3:6;
      for(let j=0;j<count;j++){
        const toe=j===0?-.95+rng()*1.7:j===1?2.45+rng()*2.9:(rng()-.6)*6.92;
        const along=(rng()-.5)*(j<2?2.85:5.76);
        const px=x+toe*nx+along*nz,pz=z+toe*nz-along*nx;
        const radius=scale*(.78+.68*rng())*(j<2?1/(1+.24*j):.12+.48*rng());
        const h=radius*(.54+.62*rng());
        const yaw=alpha+(rng()-.5)*1.34+.36*Math.sin(key*.33);
        const variant=(key+j)%2+(dist>310?2:0);
        const base=coast.groundAt(px,pz);
        const ground=clamp(base,-.39-Math.max(0,-toe)*.35,.61+Math.max(0,toe)*.75);
        const py=ground-.21*h;
        variants[variant].add(px,py,pz,yaw,radius*(1.04+.48*rng()),h,radius*(.61+.54*rng()),tint);
        if(dist<260&&radius>.91&&ground<1.6&&py+h>.47)anchors.push({x:px,y:py+h*.77,z:pz,radius});
      }
    }
  }else{
  // Regional fallback where no georeferenced anchor stream is available.
  const field=coast.data,axis=coast.axis,n=axis.length;
  for(let j=2;j<n-2;j++){
    const z=axis[j];
    if(Math.abs(z)>1430)continue;
    for(let i=2;i<n-2;i++){
      const x=axis[i];
      if(Math.abs(x)>1430)continue;
      const k=(j*n+i)*4;
      if(field[k+2]>.14||field[k+3]>.08||field[k]<-5||field[k]>2)continue;
      if(coast.axis.length<400&&Math.abs(x)<105&&Math.abs(z)<60)continue;
      const gradient=coast.sample(x,z+7,2)+coast.sample(x+7,z,2)+coast.sample(x-7,z,2)+coast.sample(x,z-7,2);
      if(gradient>.21)continue;
      const scale=clamp(Math.max(axis[i+1]-x,axis[j+1]-z),2,8);
      const near=Math.hypot(x,z)<310;
      if(rand()<(near?.63:.31))continue;
      const strength=1.55+1.1*Math.sin(x*.061+z*.089);
      for(let m=0;m<(near?6:3);m++){
        const a=rand()*TAU,r=(.1+rand())*scale;
        const px=x+r*Math.sin(a),pz=z+r*Math.cos(a);
        if(coast.sample(px,pz,2)>.15)continue;
        const py=coast.groundAt(px,pz);
        const size=clamp((.36+rand()*1.27)*strength*(scale*.26)/(1+.42*m),.32,5.6);
        const h=size*(.55+rand()*.83);
        const c=.7+rand()*.62;
        const index=Math.min(3,Math.floor(rand()*2)+(near?0:2));
        variants[index].add(px,py-.16*h,pz,a,size*1.17,h,size,new THREE.Color(c,c*.99,c*.983));
        if(size>.82&&py<2.2&&py+h>.6)anchors.push({x:px,y:py+h*.8,z:pz,radius:size});
      }
    }
  }
  }
  // Rubble lies around actual rock clusters only. Never scatter an artificial
  // reef across a sandy swimming area. The refraction pass sees these meshes.
  for(const rock of anchors){
    if(Math.hypot(rock.x,rock.z)>625)continue;
    for(let i=0;i<4;i++){
      const angle=TAU*rand(),r=rock.radius*(1.12+rand()*.95);
      const x=rock.x+Math.cos(angle)*r,z=rock.z+Math.sin(angle)*r;
      if(coast.sample(x,z,2)>.28||coast.sample(x,z)<.06)continue;
      const bed=coast.groundAt(x,z),size=rock.radius*(.06+.21*rand());
      const shade=.68+.41*rand();
      variants[2].add(x,bed-.12*size,z,angle,size*1.35,size*.65,size,new THREE.Color(shade,shade,shade));
    }
  }
  for(const [i,instances] of variants.entries())group.add(instances.make(geometryAsset('rock-'+i,()=>boulder(i*1.31,i<2?7:3)),mat,280));
  anchors.sort((a,b)=>Math.hypot(a.x,a.z)-Math.hypot(b.x,b.z));
  const collision:Boulder[]=[];
  for(const rock of anchors){
    if(collision.length>=12)break;
    if(collision.every(b=>Math.hypot(rock.x-b.x,rock.z-b.z)>5))collision.push(rock);
  }
  return {group,collision};
}
