import * as THREE from 'three';
import type { Coast } from './field';
import { smooth, TAU, type WaveTrain } from './waveTrain';

// This is a compressed illustration for one manual preset, never a forecast.
// A cell needs a sea-connected path over the highest intervening ground.
// Additional cost slows inland travel, including on a flat plain. The two
// slopes are artistic controls in the scene's metre frame.
const resistance=.063;
const loss=.026;
const blocked=32;

export function inlandThresholds({data,axis}:Pick<Coast,'data'|'axis'>) {
  const n=axis.length,head=new Float32Array(n*n);
  for(let i=0;i<head.length;i++)head[i]=data[i*4]>=0?0:blocked;
  // Bounded fast sweeping, with the actual changing spacing of the DEM.
  // An unexplored pocket stays dry. The open sea is the only seed.
  for(let pass=0;pass<8;pass++){
    const sx=pass&1?-1:1,sz=pass&2?-1:1;
    const startX=sx===1?0:n-1,startZ=sz===1?0:n-1;
    for(let j=startZ;j>=0&&j<n;j+=sz){
      const dz=j===startZ?blocked:Math.abs(axis[j]-axis[j-sz])*resistance;
      for(let i=startX;i>=0&&i<n;i+=sx){
        const k=j*n+i;
        const inland=-data[k*4];
        if(inland<=0||inland>blocked/resistance)continue;
        const sill=data[4*k+1]+loss*inland;
        if(sill>=head[k])continue;
        const dx=i===startX?blocked:Math.abs(axis[i]-axis[i-sx])*resistance;
        const lateral=i===startX?blocked:head[k-sx];
        const across=j===startZ?blocked:head[k-n*sz];
        let required=Math.min(lateral+dx,across+dz);
        if(i!==startX&&j!==startZ){
          // Don't leak diagonally through two touching high cells.
          const diagonal=head[k-n*sz-sx]+Math.sqrt(dx*dx+dz*dz);
          required=Math.min(required,Math.max(Math.min(lateral,across),diagonal));
        }
        head[k]=Math.min(head[k],Math.max(sill,required));
      }
    }
  }
  return head;
}

export function floodTexture(coast:Coast){
  const n=coast.axis.length;
  const field=inlandThresholds(coast);
  const values=Uint16Array.from(field,v=>THREE.DataUtils.toHalfFloat(v));
  const map=new THREE.DataTexture(values,n,n,THREE.RedFormat,THREE.HalfFloatType);
  map.minFilter=map.magFilter=THREE.LinearFilter;
  map.needsUpdate=true;
  return map;
}

// Start the bore just before crest arrival. Let it keep filling the beach
// after the offshore crest has passed, then drain without a phase-wrap jump.
export function surgeHead(train:WaveTrain,clock:number) {
  if(!train.tsunami)return 0;
  const p=clock/TAU+.048;
  const phase=p-Math.floor(p);
  const up=smooth(0,.48,phase);
  const down=1-smooth(.56,.975,phase);
  return Math.max(0,train.height*.94+train.tide)*up*down;
}

export function surgeRise(train:WaveTrain,head:number,threshold:number,inland:number){
  const rise=Math.max(0,.63*(head-train.tide)+.37*.94*train.height-loss*Math.max(0,inland));
  return rise*smooth(0,2.4,head-threshold)*(1-smooth(0,110,-inland));
}

// Shared by the vertex/depth passes and the wet-sand history. Only the
// moving rim is roughened. A dry cell cannot become wet from noise alone.
export const inundation=/* glsl */ `
uniform sampler2D uFloodPath;
uniform float uSurgeHead;
vec3 inlandBore(vec2 p,float d,vec2 uv){
  if(uSurgeHead<=0.||d>=110.)return vec3(0.);
  float threshold=texture2D(uFloodPath,uv).r;
  float excess=uSurgeHead-threshold;
  float rough=noise(p*.093+vec2(.12,-.33)*uTime)-.5;
  float gain=smoothstep(.0,2.4,excess*(1.+rough*.58));
  float rim=gain*(1.-smoothstep(1.7,4.6,excess));
  float head=max(0.,.63*(uSurgeHead-uTide)+.37*.94*uH-${loss}*max(0.,-d));
  float fade=1.-smoothstep(.0,110.,d);
  return vec3(head*gain+rim*(.25+.46*rough),rim,gain)*fade;
}
`;
