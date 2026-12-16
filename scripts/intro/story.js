import { RAD, smooth } from '../../src/visuals/ocean/waveTrain';
import { fly } from './orbit';
import { pair } from './pair';
import { day } from './day';
import { profile } from './profile';

const nai='nai-harn',yanui='ya-nui';
const mix=(a,b,t)=>a+(b-a)*t;
const camera=(x,y,z,azimuth,tilt,fov)=>({x,y,z,yaw:azimuth*RAD,pitch:tilt*RAD,fov});
const single=s=>({layers:[s]});
const view=(id,key,f,elapsed,pose,mode='aerial')=>({key,id,f,elapsed,pose,view:mode});
function arrive(t){
  const a=smooth(8.36,11.28,t),d=smooth(10.5,17.2,t);
  const off=Math.max(0,t-16.8),into=smooth(0,.66,off);
  const y=1800*Math.pow(17/1800,a)-6*d;
  const tilt=mix(87,31,a)-8*d,az=mix(118,101,a)-7*d;
  const r=y/Math.tan(tilt*RAD);
  return camera((52-87*d)*a-r*Math.sin(az*RAD)+6*off,y-.67*off,-13+r*Math.cos(az*RAD),az+10*into,tilt-9*into,56);
}

export function story(t,opts){
  const {film,manual,curves,W,H}=opts;
  if(film==='orbit')return fly(t,opts);
  if(film==='pair')return pair(t,opts);
  if(film==='day')return day(t,opts);
  if(film==='profile')return profile(t,opts);
  if(film!=='intro'&&film!=='post')throw Error('Unknown film: '+film);
  if(t<5.2){
    const c=t/5.2;
    return single({...view(nai,'crest',curves[nai][13],5.58+.734*t,scene=>{
      const w=scene.train;
      const z=scene.coast.shoreAt(10,w.line+Math.max(.5,w.breaker*.82));
      return camera(17.5+c,w.tide+1.04-.08*c,z+Math.min(3,w.breaker*.24),-54+4*c,3.8-2.8*c,53-7*c);
    },'face'),speed:.734});
  }
  if(t<8.5)return {map:true};
  if(t<16.8){
    const cursor=9+4*smooth(11.9,15.48,t);
    const hour=Math.round(cursor),f=curves[nai][hour];
    const s=view(nai,'arrive',f,1+t-8.5,()=>arrive(t));
    s.hour=hour;s.cursor=cursor;s.opacity=smooth(8.69,9.12,t);
    return {map:t<9.24,layers:[s]};
  }
  if(t<21.5){
    const into=smooth(16.8,17.46,t);
    const cut=H*(1-.5*into);
    const a=view(nai,'arrive',curves[nai][13],1+t-8.5,()=>arrive(t));
    a.hour=13;
    const b=view(yanui,'second',curves[yanui][13],2.7+t-16.8,
      ()=>camera(-27+3*(t-16.8),8,-18,104,17,60));
    a.clip=[0,0,W,cut];a.shift=(cut-H)*.5;
    b.clip=[0,cut,W,H-cut];b.shift=cut*.5;
    return {layers:[a,b],cut};
  }
  if(t<26.0){
    const c=smooth(21.3,26.8,t);
    return single({...view(nai,'shore',curves[nai][13],3.72+(t-21.5)*.81,scene=>{
      const {tide,line}=scene.train;
      return camera(31-2*c,tide+1.79-.38*c,scene.coast.shoreAt(30,line)+2.1,-74+10*c,13-5*c,58);
    },'shore'),hour:13,speed:.81,detail:true});
  }
  const c=t-26;
  return single(view(nai,'dusk',manual(nai,18.05,.47,1.9,15),4+c,scene=>{
    const {tide,line}=scene.train;
    const sun=scene.u.uSun.value;
    return camera(30-.4*c,tide+1.85,scene.coast.shoreAt(30,line)+2.4,Math.atan2(sun.x,-sun.z)/RAD-6+.3*c,7.3,58-c*.84);
  },'shore'));
}
