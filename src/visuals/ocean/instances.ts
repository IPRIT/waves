import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export function join(parts:THREE.BufferGeometry[]) {
  const geo=mergeGeometries(parts,false);
  for(const part of parts)part.dispose();
  return geo;
}

export class Instances {
  matrices:THREE.Matrix4[]=[];
  colors:THREE.Color[]=[];
  add(x:number,y:number,z:number,angle:number,sx:number,sy:number,sz:number,
      tint:THREE.Color=new THREE.Color(1,1,1)) {
    const m=new THREE.Matrix4().makeRotationY(angle);
    m.scale(new THREE.Vector3(sx,sy,sz));
    m.setPosition(x,y,z);
    this.matrices.push(m);
    this.colors.push(tint);
  }
  make(geometry:THREE.BufferGeometry,material:THREE.Material,cell=0) {
    // InstancedMesh culls a whole draw, not each instance. Split spatially
    // so distant forest, and objects behind the eye, do not swamp a low camera.
    if(cell>0&&this.matrices.length>10){
      const buckets=new Map<number,Instances>();
      for(let i=0;i<this.matrices.length;i++){
        const m=this.matrices[i], e=m.elements;
        const key=Math.floor(e[12]/cell)*65536+Math.floor(e[14]/cell);
        let batch=buckets.get(key);
        if(!batch){batch=new Instances();buckets.set(key,batch);}
        batch.matrices.push(m);
        batch.colors.push(this.colors[i]);
      }
      const result=new THREE.Group();
      for(const batch of buckets.values())result.add(batch.draw(geometry,material));
      return result;
    }
    return this.draw(geometry,material);
  }
  private draw(geometry:THREE.BufferGeometry,material:THREE.Material) {
    const mesh=new THREE.InstancedMesh(geometry,material,this.matrices.length);
    if(!mesh.count)mesh.visible=false;
    mesh.instanceColor=new THREE.InstancedBufferAttribute(new Float32Array(Math.max(3,3*mesh.count)),3);
    for(let i=0;i<mesh.count;i++){
      mesh.setMatrixAt(i,this.matrices[i]);
      mesh.setColorAt(i,this.colors[i]);
    }
    mesh.computeBoundingSphere();
    if(mesh.boundingSphere)mesh.boundingSphere.radius+=2;
    return mesh;
  }
}

export function radialBranch(a:THREE.Vector3,b:THREE.Vector3,r1:number,r2:number,sides=5) {
  const diff=b.clone().sub(a);
  const geo=new THREE.CylinderGeometry(r2,r1,diff.length(),sides,1,true);
  const q=new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),diff.normalize());
  geo.applyQuaternion(q);
  geo.translate((a.x+b.x)*.5,(a.y+b.y)*.5,(a.z+b.z)*.5);
  return geo;
}

// Identical across every sector. Do not regenerate buffers or invalidate their
// GPU bindings when a flight crosses the boundary of the current coastline.
const library=new Map<string,THREE.BufferGeometry>();
export function geometryAsset(key:string,build:()=>THREE.BufferGeometry) {
  let asset=library.get(key);
  if(!asset){
    asset=build();asset.userData.shared=true;
    library.set(key,asset);
  }
  return asset;
}

export function freeAssets(){
  for(const geo of library.values())geo.dispose();
  library.clear();
}
