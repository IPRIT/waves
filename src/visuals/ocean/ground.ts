import * as THREE from 'three';
import type {Coast,PackedGround} from './field';

export function packGround(coast:Coast):PackedGround {
  const SIDE=coast.axis.length,CELLS=SIDE*SIDE;
  const pos=new Float32Array(CELLS*3);
  const biome=new Float32Array(CELLS*3);
  const indices=[];
  const data=coast.data;
  for (let j=0;j<SIDE;j++) {
    for(let i=0;i<SIDE;i++){
      const n=j*SIDE+i, a=4*n;
      pos[3*n]=coast.axis[i];
      pos[3*n+1]=data[a+1];
      pos[3*n+2]=coast.axis[j];
      biome[3*n]=data[a];
      biome[3*n+1]=data[a+2];
      biome[3*n+2]=data[a+3];
      if(!j||!i)continue;
      // Do not process the submerged DEM outside the intertidal zone.
      const nw=n-SIDE-1,ne=n-SIDE,sw=n-1;
      if(Math.min(data[a],data[4*sw],data[4*ne],data[4*nw])>95)continue;
      if(Math.abs(data[4*nw+1]-data[a+1])<Math.abs(data[4*ne+1]-data[4*sw+1]))
        indices.push(nw,sw,n,nw,n,ne);
      else indices.push(nw,sw,ne,sw,n,ne);
    }
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.BufferAttribute(pos,3));
  geo.setAttribute('aBiome',new THREE.BufferAttribute(biome,3));
  geo.setIndex(new THREE.BufferAttribute(new Uint32Array(indices),1));
  geo.computeVertexNormals();
  const texels=new Uint16Array(data.length);
  for(let i=0;i<texels.length;i++)texels[i]=THREE.DataUtils.toHalfFloat(data[i]);
  return {position:pos,normal:geo.attributes.normal.array as Float32Array,biome,
    field:data,index:geo.index!.array as Uint32Array,texels};
}
