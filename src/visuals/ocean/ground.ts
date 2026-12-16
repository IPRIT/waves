import * as THREE from 'three';
import type {Coast,PackedGround} from './field';

// Include the shelf that may be exposed by the manual withdrawal scenario.
// Its triangles follow the normal coast in the same index buffer.
export const shelfLimit=192;

export function packGround(coast:Coast):PackedGround {
  const SIDE=coast.axis.length,CELLS=SIDE*SIDE;
  const pos=new Float32Array(CELLS*3);
  const biome=new Float32Array(CELLS*3);
  const shore:number[]=[],shelf:number[]=[];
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
      const nw=n-SIDE-1,ne=n-SIDE,sw=n-1;
      const nearest=Math.min(data[a],data[4*sw],data[4*ne],data[4*nw]);
      if(nearest>shelfLimit)continue;
      const indices=nearest>95?shelf:shore;
      if(Math.abs(data[4*nw+1]-data[a+1])<Math.abs(data[4*ne+1]-data[4*sw+1]))
        indices.push(nw,sw,n,nw,n,ne);
      else indices.push(nw,sw,ne,sw,n,ne);
    }
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.BufferAttribute(pos,3));
  geo.setAttribute('aBiome',new THREE.BufferAttribute(biome,3));
  const index=new Uint32Array(shore.length+shelf.length);
  index.set(shore);
  index.set(shelf,shore.length);
  geo.setIndex(new THREE.BufferAttribute(index,1));
  geo.computeVertexNormals();
  const texels=new Uint16Array(data.length);
  for(let i=0;i<texels.length;i++)texels[i]=THREE.DataUtils.toHalfFloat(data[i]);
  return {position:pos,normal:geo.attributes.normal.array as Float32Array,biome,
    field:data,index,shoreCount:shore.length,texels};
}
