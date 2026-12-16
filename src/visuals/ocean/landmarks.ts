import * as THREE from 'three';
import {Instances,geometryAsset,join} from './instances';
import type {Coast} from './coast';
import type {Sites} from './textures';
import {shared,type Uniforms} from './sky';
import {createRng} from '../proceduralTextures';

const V=THREE.Vector2;
function perimeter(entry:number[],start:number){
  const ring:THREE.Vector2[]=[];
  for(let i=start;i<entry.length-1;i+=2)ring.push(new V(entry[i]*.1,entry[i+1]*.1));
  const axis=new V(1,0);
  let length=0;
  for(let j=0;j<ring.length;j++){
    const edge=ring[(j+1)%ring.length].clone().sub(ring[j]);
    if(edge.lengthSq()>length){length=edge.lengthSq();axis.copy(edge).normalize();}
  }
  const normal=new V(-axis.y,axis.x);
  const x=ring.map(p=>p.dot(axis)),y=ring.map(p=>p.dot(normal));
  const lo=Math.min(...x),hi=Math.max(...x),left=Math.min(...y),right=Math.max(...y);
  const cx=(lo+hi)*.5,cz=(left+right)*.5;
  return {ring,w:hi-lo,d:right-left,at:(x:number,z:number)=>axis.clone().multiplyScalar(cx+x).addScaledVector(normal,cz+z),
    angle:-Math.atan2(axis.y,axis.x)};
}

const pigment=(s:string)=>new THREE.Color(s).convertLinearToSRGB();
const sand=pigment('#ddc9a5'),chalk=pigment('#efe4cf'),tile=pigment('#a43e2b'),gold=pigment('#f8c15d'),
  red=pigment('#692e25'),wood=pigment('#633623'),shade=pigment('#283335'),glass=pigment('#273a44');

function trimGeometry(){
  const parts:THREE.BufferGeometry[]=[];
  for(const z of [-1.03,1.03])for(const x of [-.79,.79]){
    parts.push(new THREE.CylinderGeometry(.301,.301,.175,11).rotateZ(Math.PI/2).translate(x,.297,z));
  }
  for(const x of [-.63,.63])parts.push(new THREE.BoxGeometry(.061,.55,.09).translate(x,1.09,0));
  return join(parts);
}
function shell(){
  const body=new THREE.BoxGeometry(1.71,.69,3.98,5,4,10);
  const p=body.attributes.position;
  for(let i=0;i<p.count;i++){
    const x=p.getX(i),z=p.getZ(i),y=p.getY(i);
    const q=Math.max(0,Math.abs(z)-1.21);
    p.setXYZ(i,x*(1-.16*q*q),y+.598-.18*q*q*(y+.35),z);
  }
  body.computeVertexNormals();
  return join([body,new THREE.BoxGeometry(1.34,.12,1.95).translate(0,1.409,-.11)]);
}
function panes(){
  const geo=new THREE.BoxGeometry(1.546,.52,2.7);
  const p=geo.attributes.position;
  for(let i=0;i<p.count;i++){
    const y=p.getY(i),f=y+.26;
    p.setXYZ(i,p.getX(i)*(1-.235*f),y+1.153,p.getZ(i)*(1-.511*f)-.11);
  }
  geo.computeVertexNormals();return geo;
}
function inside(ring:THREE.Vector2[],p:THREE.Vector2){
  let odd=false;
  for(let j=0,k=ring.length-1;j<ring.length;k=j++){
    const a=ring[j],b=ring[k];
    if((a.y>p.y)!==(b.y>p.y)&&p.x<(b.x-a.x)*(p.y-a.y)/(b.y-a.y)+a.x)odd=!odd;
  }
  return odd;
}

export function landmarks(coast:Coast,sites:Sites,u:Uniforms){
  const group=new THREE.Group();
  const cars=new Instances(),windows=new Instances(),wheels=new Instances();
  const colours=['#ece4d4','#eeece9','#283b59','#b6c1c2','#8a3131','#393938','#404a48','#cec5a9'].map(pigment);
  const rng=createRng(213937);
  for(const lot of sites[3]??[]){
    if(lot[0]!==0||lot.length<7)continue;
    const {w,d,ring,angle,at}=perimeter(lot,1);
    const combined=at(0,0);
    if(combined.length()>655||d<5||w<6)continue;
    for(let i=-w*.5+2.35;i<w*.5-1.6;i+=2.79){
      for(const row of d>14?[-1,1]:[1]){
        if(rng()<.41||cars.matrices.length>78)continue;
        const z=(d*.5-3.1)*row;
        if(!inside(ring,at(i,z-2.1))||!inside(ring,at(i,z+2.1)))continue;
        const p=at(i,z);
        const h=coast.sample(p.x,p.y,1);
        if(h<1.38||coast.sample(p.x,p.y,3)>.02)continue;
        const front=at(i,z+1.66),back=at(i,z-1.66);
        const diff=coast.sample(front.x,front.y,1)-coast.sample(back.x,back.y,1);
        if(Math.abs(diff)>.29)continue;
        const key=[p.x,h-.025,p.y,angle+(row<0?Math.PI:0)+.075*(rng()-.5),
          .97+.072*rng(),.94+.224*rng(),.92+.19*rng()] as const;
        cars.add(...key,colours[Math.floor(rng()*colours.length)]);
        windows.add(...key,glass);wheels.add(...key,shade);
      }
    }
  }
  const pieces=new Instances(),columns=new Instances(),spires=new Instances();
  for(const house of sites[0]){
    if(house[1]!==3&&house[1]!==4)continue;
    const base=perimeter(house,2);
    const deck=Math.max(...base.ring.map(v=>coast.sample(v.x,v.y,1)))+1.09;
    const w=base.w*.47,d=base.d*.424;
    const height=house[1]===3?6.6:5.3;
    const box=(x:number,y:number,z:number,width:number,h:number,depth:number,colour:THREE.Color,tilt=0)=>{
      const centre=base.at(x,z);
      const q=new THREE.Quaternion().setFromEuler(new THREE.Euler(tilt,base.angle,0,'YXZ'));
      const m=new THREE.Matrix4().compose(new THREE.Vector3(centre.x,deck+y,centre.y),q,new THREE.Vector3(width,h,depth));
      pieces.matrices.push(m);pieces.colors.push(colour);
    };
    box(0,-2.36,0,w*2+2,4.42,2*d+2,sand);
    box(0,-.17,0,w*2+2.7,.34,2*d+2.7,chalk);
    box(0,height*.5,0,w*1.63,height,d*1.44,chalk);
    for(const side of [-1,1]){
      const n=Math.max(4,Math.round(w*.57));
      for(let j=0;j<=n;j++){
        const x=w*(2*j/n-1)*.92;
        const p=base.at(x,side*d*.97);
        columns.add(p.x,deck+height*.5,p.y,base.angle,.243,height,.243,chalk);
        box(x,.41,side*d*.97,.67,.82,.67,sand);
        box(x,height-.39,side*d*.97,.72,.68,.72,gold);
        if(j<n){
          const windowX=x+w*.92/n;
          const frameWidth=Math.min(1.46,1.2*w/n);
          box(windowX,height*.51,side*d*.72,frameWidth+.25,height*.64,.22,gold);
          box(windowX,height*.51,side*(d*.72+.14),frameWidth,height*.59,.12,red);
        }
      }
      for(let j=0;j<5;j++)box(side*(w+1.42+.32*j),-.17-.226*j,0,.43,.27,Math.min(4.2,d),chalk);
      box(0,height,side*d,w*2+.36,.28,.59,wood);
    }
    // Broad lower roof over the gallery and steep receding gables. Positions
    // are tied to the two OSM halls. Roof pitches and ornament are estimated.
    const tiers=house[1]===3?3:2;
    let eave=height;
    for(let k=0;k<tiers;k++){
      const eaves=d*(1.17-.237*k);
      const extent=w*(1.09-.092*k);
      const slope=k===tiers-1?.69:.369;
      const rise=Math.tan(slope)*eaves;
      const length=Math.hypot(eaves,rise);
      for(const side of [-1,1]){
        const theta=side*slope;
        box(0,eave+rise*.5,side*eaves*.5,extent*2,.24,length,k===0?red:tile,theta);
        box(0,eave,side*eaves,extent*2+.26,.225,.21,gold);
        for(const end of [-1,1]){
          box(end*extent,eave+rise*.5+.108,side*eaves*.5,.204,.28,length+.17,gold,theta);
          const tip=base.at(end*extent,side*eaves);
          spires.add(tip.x,deck+eave+.536,tip.y,base.angle,.152,1.12,.152,gold);
        }
      }
      for(const end of [-1,1]){
        for(let l=0;l<12;l++)box(end*(extent-.12),eave+rise*(l+.5)/12,0,.19,rise/12+.02,eaves*1.98*(1-l/12),l%3===0?gold:red);
        const tip=base.at(end*extent,0);
        spires.add(tip.x,deck+eave+rise+1.,tip.y,base.angle,.25,2.1,.25,gold);
      }
      box(0,eave+rise,0,extent*2+.4,.26,.23,gold);
      eave+=rise*.47;
    }
  }
  const mat=new THREE.ShaderMaterial({uniforms:u,side:THREE.DoubleSide,
    vertexShader:`varying vec3 vWorld,vTint;
      void main(){
        vWorld=(instanceMatrix*vec4(position,1.)).xyz;
        vTint=instanceColor;gl_Position=projectionMatrix*viewMatrix*vec4(vWorld,1.);
      }`,
    fragmentShader:`${shared}
      varying vec3 vWorld,vTint;
      uniform float uCut;
      void main(){
        if(uCut>.5&&vWorld.x>0.)discard;
        vec3 n=normalize(cross(dFdx(vWorld),dFdy(vWorld)));
        vec3 view=normalize(cameraPosition-vWorld);
        float glint=pow(sat(dot(normalize(view+uSun),n)),35.);
        vec3 albedo=vTint*(.94+.11*noise(vWorld.xz*1.57));
        vec3 c=albedo*(.62+.42*sat(dot(n,uSun))+.14*n.y)+glint*.21*uBeam;
        c*=lightColor()*cloudTransmission(vWorld);
        c+=vec3(.17,.089,.037)*(1.-uDay)*smoothstep(.59,.87,vTint.r);
        gl_FragColor=vec4(skyPass(atmosphere(c,length(vWorld-cameraPosition)),vWorld),1.);
      }`,
  });
  const put=(batch:Instances,kind:string,build:()=>THREE.BufferGeometry)=>{
    if(batch.matrices.length)group.add(batch.make(geometryAsset(kind,build),mat,160));
  };
  put(cars,'coachwork',shell);put(wheels,'wheels',trimGeometry);put(windows,'cabins',panes);
  put(pieces,'stone',()=>new THREE.BoxGeometry(1,1,1));
  put(columns,'pilasters',()=>new THREE.CylinderGeometry(.9,1,1,8));
  put(spires,'ornament',()=>new THREE.ConeGeometry(1,1,7));
  return group;
}
