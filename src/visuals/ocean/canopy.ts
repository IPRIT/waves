import * as THREE from 'three';
import { createRng } from '../proceduralTextures';
import { TAU } from './waveTrain';
import type { Instances } from './instances';

const V=THREE.Vector3;
type Pt=THREE.Vector3;

// Indexed rings along cubic branch centrelines. The transported frame keeps
// the bark grain continuous through a fork, including nearly vertical trunks.
class Geometry {
  p:number[]=[];
  n:number[]=[];
  uv:number[]=[];
  idx:number[]=[];
  vertex(p:Pt,n:Pt,s:number,t:number){
    this.p.push(p.x,p.y,p.z);this.n.push(n.x,n.y,n.z);this.uv.push(s,t);
    return this.p.length/3-1;
  }
  quad(a:number,b:number,c:number,d:number){this.idx.push(a,b,d,b,c,d);}
  mesh(){
    const geo=new THREE.BufferGeometry();
    geo.setIndex(this.idx);
    geo.setAttribute('position',new THREE.Float32BufferAttribute(this.p,3));
    geo.setAttribute('normal',new THREE.Float32BufferAttribute(this.n,3));
    geo.setAttribute('uv',new THREE.Float32BufferAttribute(this.uv,2));
    return geo;
  }
  branch(curve:THREE.CubicBezierCurve3,base:number,end:number,sides:number,rings:number){
    let axis=new V(.7,0,-.7);
    const length=curve.getLength();
    for(let i=0;i<=rings;i++){
      const t=i/rings, centre=curve.getPoint(t),tangent=curve.getTangent(t);
      const side=new V().crossVectors(tangent,axis).normalize();
      axis=new V().crossVectors(side,tangent).normalize();
      const width=(base+(end-base)*t)*(1+.22*Math.exp(-t*11));
      for(let j=0;j<=sides;j++){
        const a=TAU*j/sides;
        const normal=axis.clone().multiplyScalar(Math.sin(a)).addScaledVector(side,Math.cos(a));
        const radius=width*(1+.085*Math.cos(a*4+t*2)+.052*Math.sin(3*a-t*4.6));
        const pos=centre.clone().addScaledVector(normal,radius);
        const k=this.vertex(pos,normal,j/sides,t*length*.17);
        if(i&&j)this.quad(k-2-sides,k-1-sides,k,k-1);
      }
    }
  }

  // Six-sided folded lamina, central vein, curved tip. Roots on one twig
  // have independent headings, sun exposure and motion at the tip.
  blade(pos:Pt,theta:number,rise:number,length:number,width:number,arch:number){
    const dir=new V(Math.cos(theta),rise,Math.sin(theta)).normalize();
    const side=new V(-Math.sin(theta),.14*rise,Math.cos(theta)).normalize();
    const base=pos.clone();
    const mid=pos.clone().addScaledVector(dir,length*.47);
    mid.y+=arch;
    const top=pos.clone().addScaledVector(dir,length);
    top.y-=length*.17;
    const left=mid.clone().addScaledVector(side,-width);
    const right=mid.clone().addScaledVector(side,width);
    left.y-=.36*width;right.y-=.52*width;
    const tip=top.clone().lerp(mid,.47);
    const n=new V().crossVectors(side,dir).normalize();
    const index=this.vertex(base,n,.5,0);
    this.vertex(left,n.clone().addScaledVector(side,-.45).normalize(),0,.47);
    this.vertex(mid,n,.5,.5);
    this.vertex(right,n.clone().addScaledVector(side,.55).normalize(),1,.47);
    this.vertex(tip.clone().addScaledVector(side,-.71*width),n,.12,.79);
    this.vertex(tip.clone().addScaledVector(side,.71*width),n,.88,.79);
    this.vertex(top,n.clone().addScaledVector(dir,.41).normalize(),.5,1);
    const k=index;
    this.idx.push(k,k+1,k+2,k,k+2,k+3,k+1,k+4,k+2,k+2,k+5,k+3,k+4,k+6,k+2,k+2,k+6,k+5);
  }
}

function cylinderPoint(theta:number,r:number,y:number){
  return new V(r*Math.cos(theta),y,r*Math.sin(theta));
}

/** Three families share their branch endpoints with the close-range mesh.
 * At a distance each crown is composed of small arched sprays. When the
 * camera reaches a tree, individual folded leaves replace the outer sprays. */
export function canopy(seed:number,species:number) {
  const rand=createRng(seed);
  const wood=new Geometry(),leaves=new Geometry(),sprigs=new Geometry(),twigs=new Geometry();
  const slender=species===1, open=species===2;
  const trunk=new THREE.CubicBezierCurve3(new V(0,-2.36,0),new V(.78*rand(),.5,-.31),
    new V(-.54,4.23,1.3*rand()),new V(.32+rand()*.9,slender?11.8:8.7,.74));
  wood.branch(trunk,slender?.22:.34,.046,9,10);
  // Exposed buttress roots taper through the uneven soil.
  for(let i=0;i<5;i++){
    const a=TAU*rand();
    wood.branch(new THREE.CubicBezierCurve3(trunk.getPoint(.32),cylinderPoint(a,.36,.19),
      cylinderPoint(a,1.22,.13),cylinderPoint(a,1.57,-.72)),.125,.032,5,3);
  }
  const arms=slender?11:13;
  for(let j=0;j<arms;j++){
    const a=2.39996*j+.63*rand();
    const tier=(j+.36*rand())/arms;
    const root=trunk.getPoint(.37+tier*.57);
    const radius=(slender?2.54:4.08)*(1-.46*tier)*(.77+.47*rand());
    const height=2.65+rand()*1.66-(open?1.06:0);
    const outer=root.clone().add(cylinderPoint(a,radius,height));
    const curve=new THREE.CubicBezierCurve3(root,
      root.clone().add(cylinderPoint(a,.54,height*.39)),
      outer.clone().add(cylinderPoint(a+3.46,radius*.34,-.67-rand())),outer);
    wood.branch(curve,.126-.062*tier,.019,5,4);
    for(let j=0;j<5;j++){
      const shoot=curve.getPoint(.47+.124*j);
      const b=a+(j%2?1:-1)*(.64+rand()*.93);
      const tip=shoot.clone().add(cylinderPoint(b,1.02+rand()*.98,.57+rand()*1.45));
      const twig=new THREE.CubicBezierCurve3(shoot,
        shoot.clone().add(cylinderPoint(b+.51,.42,.49)),
        tip.clone().add(cylinderPoint(b+3.14,.33,-.61)),tip);
      twigs.branch(twig,.039,.008,4,3);
      // A drooping spray has a convex cross-section on both axes. Transfer
      // normals from the tree centre and the local crown to avoid a flat rim.
      for(let l=0;l<2;l++){
        const heading=b+l*1.94+rand()*.91;
        const reach=(slender?1.23:1.55)+.59*rand();
        const depth=.81+rand()*.91;
        const angle=(open?-.22:.06)+.61*rand();
        const axis=cylinderPoint(heading,1,0),side=cylinderPoint(heading+Math.PI*.5,1,0);
        const rows=3,cols=3;
        for(let v=0;v<=rows;v++)for(let u=0;u<=cols;u++){
          const x=u/cols*2-1,t=v/rows;
          const p=tip.clone().addScaledVector(axis,(t-.48)*reach)
            .addScaledVector(side,x*depth*(.83+.17*Math.sin(Math.PI*t)));
          p.y+=reach*(angle*(t-.5)-.43*(t-.51)**2)-x*x*.35+l*.28;
          const n=p.clone().sub(tip);
          n.y+=.59;
          n.normalize().addScaledVector(p.clone().sub(new V(0,6.6,0)).normalize(),.89).normalize();
          const k=sprigs.vertex(p,n,u/cols,t);
          if(v&&u)sprigs.quad(k-cols-2,k-cols-1,k,k-1);
        }
      }
      for(let k=0;k<6;k++){
        const az=b+k*2.4+.82*rand();
        const branchRoot=twig.getPoint(.61+.38*rand());
        const length=.64+rand()*.56;
        const dir=cylinderPoint(az,length,.3+rand()*.44);
        const cluster=branchRoot.clone().add(dir);
        twigs.branch(new THREE.CubicBezierCurve3(branchRoot,branchRoot.clone().lerp(cluster,.3),
          cluster.clone().lerp(branchRoot,.33).add(new V(0,.15,0)),cluster),.014,.003,3,2);
        for(let i=0;i<10;i++){
          const t=.14+.095*i;
          const point=branchRoot.clone().lerp(cluster,t);
          point.y+=.07*Math.sin(Math.PI*t);
          const angle=az+(i%2?1:-1)*(.53+rand()*.94);
          const len=(slender?.22:open?.49:.38)*(.68+.65*rand());
          leaves.blade(point,angle,rand()*1.12-.38,len,len*(slender?.132:.23),len*(.08+rand()*.14));
        }
      }
    }
  }
  return {wood:wood.mesh(),sprigs:sprigs.mesh(),twigs:twigs.mesh(),leaves:leaves.mesh()};
}

/** Pool a bounded number of detailed crowns. Geometry stays shared between
 * instances, no scene graph allocations in the render loop. */
export function closeCrowns(target:THREE.Group,batch:Instances,tree:ReturnType<typeof canopy>,
  leaves:THREE.ShaderMaterial,wood:THREE.ShaderMaterial,mobile:boolean){
  const limit=Math.min(mobile?6:14,batch.matrices.length);
  const twigMesh=new THREE.InstancedMesh(tree.twigs,wood,Math.max(1,limit));
  const leafMesh=new THREE.InstancedMesh(tree.leaves,leaves,Math.max(1,limit));
  const pool=[twigMesh,leafMesh];
  const positions=new Float32Array(limit),order=new Int32Array(limit);
  for(const mesh of pool){
    mesh.frustumCulled=false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.instanceColor=new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1,limit)*3),3);
    mesh.count=0;
    target.add(mesh);
  }
  let lastX=Infinity,lastZ=Infinity,lastY=Infinity;
  return (eye:THREE.Vector3)=>{
    if(Math.abs(eye.x-lastX)+Math.abs(eye.y-lastY)+Math.abs(eye.z-lastZ)<1.9)return;
    lastX=eye.x;lastY=eye.y;lastZ=eye.z;
    positions.fill(Infinity);
    let used=0;
    for(let i=0;i<batch.matrices.length&&limit;i++){
      const m=batch.matrices[i].elements;
      const d=(m[12]-eye.x)**2+(m[13]+8*m[5]-eye.y)**2+(m[14]-eye.z)**2;
      if(d>(mobile?21:34)**2||d>=positions[limit-1])continue;
      let j=limit-1;
      while(j>0&&positions[j-1]>d){positions[j]=positions[j-1];order[j]=order[j-1];j--;}
      positions[j]=d;order[j]=i;used=Math.min(used+1,limit);
    }
    for(const mesh of pool){
      for(let k=0;k<used;k++){
        const i=order[k];mesh.setMatrixAt(k,batch.matrices[i]);mesh.setColorAt(k,batch.colors[i]);
      }
      mesh.count=used;
      mesh.visible=used!==0;
      mesh.instanceMatrix.needsUpdate=true;
      mesh.instanceColor!.needsUpdate=true;
    }
  };
}
