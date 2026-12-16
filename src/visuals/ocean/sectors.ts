import sectors from '../phuketSectors.json';
import type {BeachProfile} from '../../types/waves';
import type {Pose} from './portal';
import { angle, RAD } from './waveTrain';

const degree=111319.49;
export const PHUKET=sectors as Record<string,number[]>;
export const terrainDirectory=(id:string)=>Object.hasOwn(PHUKET,id)?'phuket':'coasts';
const candidates=Object.entries(PHUKET);
const named=candidates.filter(([key])=>!key.startsWith('pk'));
export function relativePoint(frame:BeachProfile,lon:number,lat:number):[number,number]{
  const a=frame.facingDeg*RAD;
  const e=degree*(lon-frame.lon)*Math.cos(frame.lat*RAD),n=degree*(lat-frame.lat);
  return [e*Math.cos(a)-n*Math.sin(a),-e*Math.sin(a)-n*Math.cos(a)];
}
export function localToLngLat(beach:BeachProfile,x:number,z:number):[number,number]{
  const a=beach.facingDeg*RAD;
  const e=x*Math.cos(a)-z*Math.sin(a),n=-x*Math.sin(a)-z*Math.cos(a);
  return [beach.lon+e/(degree*Math.cos(beach.lat*RAD)),beach.lat+n/degree];
}
export function changeFrame(eye:Pose,from:BeachProfile,to:BeachProfile):Pose{
  const [x,z]=relativePoint(to,...localToLngLat(from,eye.x,eye.z));
  const yaw=angle(eye.yaw+(from.facingDeg-to.facingDeg)*RAD);
  return {...eye,x,z,yaw};
}

export function nearestSector(lon:number,lat:number,official=false){
  const k=degree*Math.cos(lat*RAD);
  let nearest='',distance=Infinity;
  for(const [id,p] of official?named:candidates){
    const dx=k*(lon-p[0]),dy=degree*(lat-p[1]);
    const d=dx*dx+dy*dy;
    if(d<distance){distance=d;nearest=id;}
  }
  return {id:nearest,metres:Math.sqrt(distance)};
}

/** Keep hysteresis across the overlap. In open water compare improvement in
 * distance, not just distance to shore. This avoids switching back and forth. */
export function flightSector(b:BeachProfile,pose:Pose){
  if(!Object.hasOwn(PHUKET,b.id)||pose.y>1130)return;
  const here=Math.hypot(pose.x,pose.z);
  if(here<348)return;
  const lonlat=localToLngLat(b,pose.x,pose.z);
  const next=nearestSector(...lonlat);
  const closest=nearestSector(...lonlat,true);
  const id=closest.metres<310?closest.id:next.id;
  const margin=id.startsWith('pk')?138:68;
  if(id===b.id||next.metres>1500||here<next.metres+margin)return;
  return {id,forecastId:closest.id,metres:closest.metres};
}

export function coastalProfile(id:string,source:BeachProfile):BeachProfile{
  if(id===source.id)return source;
  const [lon,lat,facingDeg]=PHUKET[id];
  return {...source,id,lon,lat,facingDeg};
}
