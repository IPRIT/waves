/** Offline periodic 3D density and erosion noise, two unsigned bytes per voxel.
 * The local meteorological profile and radiance are evaluated at runtime. */
import {writeFileSync} from 'node:fs';
const side=64;
const array=Buffer.alloc(side**3*2);
let state=255191;
function sample(){
  state=(Math.imul(state,1664525)+1013904223)>>>0;
  return state/4294967296;
}

function source(f) {
  const values=Float32Array.from({length:f**3},sample);
  const a=f-1;
  const get=(x,y,z)=>values[(x&a)+f*((y&a)+f*(z&a))];
  const hermite=t=>t*t*(3-2*t);
  return (x,y,z)=>{
    const u=x*f,v=y*f,w=z*f;
    const i=Math.floor(u),j=Math.floor(v),k=Math.floor(w);
    const s=hermite(u-i),t=hermite(v-j),r=hermite(w-k);
    const row=(y,z)=>get(i,y,z)*(1-s)+get(i+1,y,z)*s;
    const plane=z=>row(j,z)*(1-t)+row(j+1,z)*t;
    return plane(k)*(1-r)+plane(k+1)*r;
  };
}

const f=[4,8,16,32,64].map(source);
for(let z=0;z<side;z++)for(let y=0;y<side;y++)for(let x=0;x<side;x++){
  const i=x+y*side+z*side*side;
  const s=f.map(field=>field((x+.48)/side,(y+.25)/side,(z+.5)/side));
  array[2*i]=Math.round(255*(.5*s[0]+.261*s[1]+.137*s[2]+.072*s[3]+.03*s[4]));
  array[2*i+1]=Math.round(255*(.48*s[2]+.32*s[3]+.2*s[4]));
}
writeFileSync(new URL('../public/surface/humidity.bin',import.meta.url),array);
