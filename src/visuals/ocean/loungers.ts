import * as THREE from 'three';
import { createRng } from '../proceduralTextures';
import type {Coast} from './field';
import type {Uniforms} from './sky';

// Approximate blocks of umbrellas visible on Esri World Imagery. X is
// positive to the right looking out to sea. Setback is measured along +Z
// from the mapped shore at that X. See docs/loungers.md for limitations.
type Zone = [start: number, end: number, setback: number, rows: number];
const zones: Record<string, Zone[]> = {
  'nai-harn': [[-82,-34,29,2],[146,196,26,2]],
  'bang-tao': [[-215,-196,44,1],[170,188,25,1],[257,276,32,1]],
  kata: [[-248,-191,27,2],[-169,-126,36,1],[-96,-54,32,1],[-45,14,29,1],[20,75,30,1],
    [81,118,29,1],[126,188,28,1],[217,247,32,1]],
  'kata-noi': [[-246,-160,27,1],[-138,-100,27,2],[-93,-55,27,2],[-42,12,30,1],
    [51,86,30,1],[99,123,31,1]],
  karon: [[-256,-217,26,1],[-212,-156,25,1],[-132,-101,26,2],[-91,-51,30,2],
    [24,75,24,1],[81,143,23,1],[164,205,26,1],[214,252,25,1]],
  patong: [[-263,-234,25,2],[-230,-191,25,2],[-185,-156,25,2],[-110,-74,31,1],[222,267,36,1]],
  kamala: [[231,276,25,1]],
  'samui-chaweng': [[-76,-26,25,1],[-9,4,26,1]],
  'samui-lamai': [[-176,-164,24,1],[-133,-104,22,1],[-75,-51,22,1],[139,153,22,1],[164,181,21,1]],
  'jomtien-pattaya': [[-249,-191,76,1],[-183,-143,77,1],[-124,-98,78,1],[-57,-10,79,1],[3,69,79,1]],
  'cha-am': [[117,136,24,1],[171,207,24,1]],
  'bali-kuta': [[-257,-240,26,1],[-179,-158,26,1],[-31,-8,26,1]],
  'bali-nusa-dua': [[-142,-116,44,1],[-103,-45,46,1],[-9,6,26,2]],
  'bali-sanur': [[-36,-10,24,1],[40,62,24,1],[76,104,19,1]],
};

const V=THREE.Vector3;
export const feet=[[-.30,-.78],[.30,-.78],[-.30,.74],[.30,.74]] as const;

/** Fit the rigid frame to the four actual contact points. The wooden feet
 * extend 13 cm below the origin. Reject placements with a step or steep bank. */
export function bedTransform(coast:Coast,x:number,z:number,yaw:number){
  const c=Math.cos(yaw),s=Math.sin(yaw);
  const corners=feet.map(([a,b])=>{
    const px=x+c*a+s*b,pz=z-s*a+c*b;
    return coast.groundAt(px,pz);
  });
  const [a,b,d,e]=corners;
  const dx=(b+e-a-d)/1.2,dz=(d+e-a-b)/3.04;
  if(Math.abs(dx)>.17||Math.abs(dz)>.28||Math.min(...corners)<1.56)return;
  const xx=new V(c,dx,-s).normalize(),zz=new V(s,dz,c).normalize();
  const yy=new V().crossVectors(zz,xx).normalize();
  zz.crossVectors(xx,yy);
  const m=new THREE.Matrix4().makeBasis(xx,yy,zz);
  m.setPosition(x,(a+b+d+e)*.25+.02*dz,z);
  for(const [u,w]of feet){
    const p=new V(u,-.13,w).applyMatrix4(m);
    const gap=p.y-coast.groundAt(p.x,p.z);
    if(gap>-.012||gap<-.223||coast.sample(p.x,p.z,2)<.65||coast.sample(p.x,p.z,3)>.02)return;
  }
  return m;
}

export function loungerLayout(coast:Coast,clear:(x:number,z:number,radius:number)=>boolean){
  const {id}=coast.beach;
  const random=createRng(4932+id.length*179);
  const result=[];
  for(const [start,end,setback,rows] of zones[id]??[]){
    // Sample busy beaches more sparsely instead of filling the animation
    // pool from one end and leaving the other half of the beach empty.
    const spacing=id==='karon'?6.5:id==='kata'||id==='kata-noi'?5:4;
    const count=Math.floor((end-start)/spacing);
    for(let i=0;i<count;i++){
      const x=start+(i+.5)*(end-start)/count+(random()-.5)*.24;
      const shore=coast.shoreAt(x);
      const yaw=Math.atan2(coast.shoreAt(x-3)-coast.shoreAt(x+3),6)+(random()-.5)*.072;
      for(let row=0;row<rows;row++){
        const distance=setback+4.4*row;
        const z=shore+distance+.3*random();
        if(Math.abs(coast.sample(x,z)+distance)>4||coast.sample(x,z,2)<.84||
          coast.sample(x,z,3)>.02||!clear(x,z,1.9))continue;
        const beds=[];
        for(const offset of [-.79,.79]){
          const bx=x+offset*Math.cos(yaw)-.65*Math.sin(yaw);
          const bz=z-offset*Math.sin(yaw)-.65*Math.cos(yaw);
          if(coast.sample(bx,bz,2)<.75||coast.sample(bx,bz,3)>.02||!clear(bx,bz,1.05))continue;
          const frame=bedTransform(coast,bx,bz,yaw+(random()-.5)*.06);
          if(frame)beds.push(frame);
        }
        if(beds.length===2)result.push({x,y:coast.groundAt(x,z),z,yaw,beds,section:start});
      }
    }
  }
  return result;
}

/** Short-range diffuse occlusion. Project a soft footprint onto the very
 * same triangles as the prop. Directional shadows can extend far beyond it. */
export class ContactPatches{
  private positions:number[]=[];
  private uv:number[]=[];
  private indices:number[]=[];
  constructor(private coast:Coast){}
  add(matrix:THREE.Matrix4,w:number,h:number){
    const point=new V();
    for(let i=0;i<=6;i++)for(let j=0;j<=4;j++){
      const x=j*.5-1,z=i/3-1;
      point.set(w*x,0,h*z).applyMatrix4(matrix);
      const k=this.positions.length/3;
      this.positions.push(point.x,this.coast.groundAt(point.x,point.z)+.012,point.z);
      this.uv.push(x,z);
      if(i&&j)this.indices.push(k-6,k-1,k,k-6,k,k-5);
    }
  }
  make(u:Uniforms){
    const geo=new THREE.BufferGeometry();
    geo.setIndex(this.indices);
    geo.setAttribute('position',new THREE.Float32BufferAttribute(this.positions,3));
    geo.setAttribute('uv',new THREE.Float32BufferAttribute(this.uv,2));
    const mat=new THREE.ShaderMaterial({uniforms:u,transparent:true,side:THREE.DoubleSide,
      polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1,depthWrite:false,forceSinglePass:true,
      vertexShader:`varying vec2 vUV;varying float vDist;
        void main(){vUV=uv;vDist=distance(position,cameraPosition);gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);}`,
      fragmentShader:`varying vec2 vUV;varying float vDist;
        void main(){
          float f=1.-smoothstep(.19,.97,length(vUV));
          gl_FragColor=vec4(.092,.066,.052,.48*f*(1.-smoothstep(83.,180.,vDist)));
        }`,
    });
    const overlay=new THREE.Mesh(geo,mat);
    overlay.layers.set(4);return overlay;
  }
}
