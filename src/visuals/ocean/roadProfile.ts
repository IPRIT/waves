import type {Coast} from './field';
import {clamp,smooth} from './waveTrain';

interface Point { x:number; z:number }
export interface RoadPoint extends Point{
  // Unit right vector and distance along the road, in metres.
  ux:number;uz:number;station:number;
}
const distance=(a:Point,b:Point)=>Math.hypot(a.x-b.x,a.z-b.z);
const mix=(a:Point,b:Point,t:number)=>({x:a.x+(b.x-a.x)*t,z:a.z+(b.z-a.z)*t});

/** Round mapped bends in metres, keeping intersections at the original ends.
 * One cross-section belongs to both sides of a bend. Independent rectangular
 * strips left gaps along the outside edge of each turn. */
export function roadPath(line:number[]):RoadPoint[]{
  const source:Point[]=[],points:Point[]=[];
  for(let i=1;i<line.length-1;i+=2){
    const p={x:line[i]*.1,z:line[i+1]*.1};
    if(!source.length||distance(p,source[source.length-1])>.08)source.push(p);
  }
  if(source.length<2)return [];
  points.push(source[0]);
  const to=(b:Point)=>{
    const a=points[points.length-1];
    const len=distance(a,b);
    if(len<.02)return;
    const steps=Math.ceil(len/1.82);
    for(let i=1;i<=steps;i++)points.push(mix(a,b,i/steps));
  };
  for(let i=1;i<source.length-1;i++){
    const a=source[i-1],p=source[i],b=source[i+1];
    const u=distance(a,p),v=distance(p,b);
    const bend=Math.min(line[0]*1.18,.43*u,.43*v);
    const start=mix(p,a,bend/u),end=mix(p,b,bend/v);
    to(start);
    const count=Math.max(2,Math.ceil(bend*1.12));
    for(let j=1;j<=count;j++){
      const t=j/count;
      to(mix(mix(start,p,t),mix(p,end,t),t));
    }
  }
  to(source[source.length-1]);
  let station=0;
  return points.map((p,i)=>{
    const a=points[Math.max(0,i-1)],b=points[Math.min(points.length-1,i+1)];
    const len=Math.max(.001,distance(a,b));
    if(i)station+=distance(a,p);
    return {...p,ux:(b.z-a.z)/len,uz:(a.x-b.x)/len,station};
  });
}

function grades(path:RoadPoint[],coast:Coast,width:number){
  const n=path.length;
  const levels=path.map(({x,z})=>coast.groundAt(x,z));
  // Suppress DEM steps, then project the trace onto a bounded gradient
  // envelope in both directions. Allow steeper grades for minor drives.
  const limit=width>=8?.155:width>=6?.188:.23;
  const lower=levels.slice(),upper=levels.slice();
  for(let pass=0;pass<2;pass++){
    const d=pass?-1:1;
    for(let k=1;k<n;k++){
      const i=pass?n-1-k:k;
      const rise=limit*distance(path[i],path[i-d]);
      lower[i]=Math.min(lower[i],lower[i-d]+rise);
      upper[i]=Math.max(upper[i],upper[i-d]-rise);
    }
  }
  return levels.map((y,i)=>{
    let sum=0,weight=0;
    for(let j=Math.max(0,i-10);j<=Math.min(i+10,n-1);j++){
      const s=(path[i].station-path[j].station)/9;
      const w=1/(1+s*s*2.7);
      sum+=.5*(upper[j]+lower[j])*w;
      weight+=w;
    }
    return Math.max(.64,clamp(sum/weight,y-12,y+12));
  });
}

/** Cut the graded roadway, embankments and cut slopes into the terrain before
 * meshing it. Overlapping road beds at junctions share one weighted height. */
export function gradeRoads(coast:Coast,roads:number[][]){
  if(!roads.length)return;
  const axis=coast.axis,n=axis.length,data=coast.data;
  const weights=new Float32Array(n*n),level=new Float32Array(n*n),mixIn=new Float32Array(n*n);
  for(const line of roads){
    const width=line[0];
    if(width<4)continue;
    const path=roadPath(line),grade=grades(path,coast,width);
    for(let i=0;i<path.length;i++){
      const {x,z,ux,uz}=path[i];
      if(Math.max(Math.abs(x),Math.abs(z))>1000)continue;
      const h=grade[i];
      const half=width*.5+1.6;
      const radius=half+Math.min(15,4+Math.abs(h-coast.groundAt(x,z))*.75+width*.62);
      const x0=coast.cellIndex(x-radius),x1=coast.cellIndex(x+radius)+1;
      const z0=coast.cellIndex(z-radius),z1=coast.cellIndex(z+radius)+1;
      const blend=1-smooth(862,1010,Math.max(Math.abs(x),Math.abs(z)));
      for(let j=z0;j<=z1;j++){
        const dz=axis[j]-z;
        for(let l=x0;l<=x1;l++){
          const dx=axis[l]-x,k=j*n+l;
          const sq=dx*dx+dz*dz;
          if(sq>=radius*radius||data[4*k]>-1.6||data[4*k+3]>.03)continue;
          const r=Math.sqrt(sq);
          const along=dz*ux-dx*uz;
          const w=width*width/(1+sq*.15+along*along*.38);
          const influence=blend*(1-smooth(half,radius,r))*smooth(1.6,5,-data[4*k]);
          level[k]+=w*h;
          weights[k]+=w;
          mixIn[k]=Math.max(mixIn[k],influence);
        }
      }
    }
  }
  for(let k=0;k<weights.length;k++){
    if(weights[k]>0)data[4*k+1]+=mixIn[k]*(level[k]/weights[k]-data[4*k+1]);
  }
}
