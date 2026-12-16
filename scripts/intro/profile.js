import { Vector3 } from 'three';
import { smooth,RAD } from '../../src/visuals/ocean/waveTrain';
import { depthAt } from '../../src/visuals/ocean/section';
import { BEACH_BY_ID as B } from '../../src/engine/beaches';
import { g,W,H,days,dec,time,shade,opacity,icon,text,logo,line,dot,mix,gate,mono,number,mist,segmented,timeline,labelIcon } from './graphics';

const mint='#99ffea', blue='0,21,30',station=25;
const eye=(x,y,z,az,pitch,fov)=>({x,y,z,yaw:az*RAD,pitch:pitch*RAD,fov});
export function profile(t,{curves}){
  let key,id,elapsed,pose,view='aerial',cursor=9;
  if(t<4.2){
    key='above';id='kata';
    elapsed=t+1.25;
    pose=()=>eye(17-4.1*t,31-2.3*t,-23.5+1.8*t,10-8*t,87-6*t,57);
  }else if(t<14.6){
    id=t<9.43?'kata':'karon';
    key='section'+id;
    const c=t<9.43?(t-4.2)/5.23:(t-9.43)/5.17;
    elapsed=3.76+c*5.2;
    view='cross_section';
    const glide=smooth(-.3,1.3,c);
    pose=scene=>{
      const w=scene.train;
      const x=36-10*glide;
      return eye(x,w.tide+1.42,-w.line-station+2-3*glide,-90,3.8,53);
    };
  }else if(t<21){
    id='karon';key='hours';elapsed=t-12.65;
    cursor=9+5*smooth(15.7,19.5,t);
    const c=smooth(14,22,t);
    pose=()=>eye(-18+6*c,26-19*c,-18+7*c,94-13*c,56-37*c,60);
  }else if(t<26.2){
    id='karon';view='shore';key='edge';elapsed=t-18.92;
    cursor=14;
    const c=smooth(20,27,t);
    pose=scene=>{
      const w=scene.train;
      return eye(9+2.6*c,w.tide+1.57-.39*c,scene.coast.shoreAt(10,w.line)+.8,62+10*c,10-5*c,55);
    };
  }else{
    id='karon';key='out';elapsed=t-22;cursor=14;
    pose=()=>eye(40-(t-26)*6,37+(t-26)*3,-13,110+(t-26)*4,84,59);
  }
  const hour=Math.round(cursor),f=curves[id][hour];
  return {layers:[{id,key,elapsed,view,pose,f,hour,cursor}],cursor};
}
function tag(str,x,y){
  text(str,x,y,36,480,mint,'left',.076,mono);
}
function measure(scene,k){
  const w=scene.train;
  const depth=depthAt(w,station);
  function project(y){
    const p=new Vector3(0,w.tide-y,-w.line-station).project(scene.camera);
    return [W*(1+p.x)/2,H*(1-p.y)/2];
  }
  const [x,y]=project(0),[x2,y2]=project(depth);
  g.save();
  g.setLineDash([12,11]);
  line(0,y,W,y,'#ffffffb0',2.2);g.restore();
  line(x-27,y,x+27,y,'white',5);
  line(x,y,x2,mix(y,y2,k),'#fff',5);
  line(x2-27,y2,x2+27,y2,'white',5);
  dot(x2,y2,8,mint);
  g.save();g.setLineDash([6,12]);line(x2,y2+14,x2,y2+68,'#dcfff6df',2.5);g.restore();
  mist(x2-167,y2+68,334,109,54,.78);
  text('≈ '+dec(depth)+' м',x2,y2+142,66,535,mint,'center');
}
export function profileTitles(t,{layers,cursor}){
  const s=layers[0];
  const {world,f,id}=s;
  if(t<4.2){
    shade(H,520,.86,blue);shade(0,578,.48,blue);
    opacity(1-smooth(3.76,4.2,t),()=>{
      logo(224,213,50);
      tag('ПХУКЕТ',808,225);
      const k=smooth(-.12,.84,t);
      labelIcon('waves','В прогнозе '+dec(f.p50M)+' м',83,1088,53);
      text('Поплавать или',74,1247,111,570,'#fff','left',-.056);
      text('посёрфить?',74,1374,111,570,'#fff','left',-.056);
      line(82,1494,82+k*261,1494,mint,4);
    });
    return;
  }
  if(t<14.6){
    const a=gate(t,4.18,14.61,.37);
    const k=gate(t,id==='kata'?4.2:9.43,id==='kata'?9.44:14.58,.38);
    opacity(a,()=>{
      shade(0,753,.77,blue);
      shade(H,1006,.89,blue);
      tag('09:00   /   ВОЛНЫ '+dec(f.p50M)+' М',82,223);
      segmented(['Ката','Карон'],smooth(9.14,9.73,t),80,281,577,100,43);
      labelIcon('box','Глубина в 25 м от берега',85,1398,46);
      opacity(k,()=>text(id==='kata'?'Ката в разрезе':'А вот Карон',80,1536,80,540));
    });
    opacity(k,()=>measure(world,k));
    return;
  }
  if(t<21){
    const a=gate(t,14.57,21.03,.42);
    opacity(a,()=>{
      shade(0,529,.66,blue);shade(H,764,.9,blue);
      tag('КАРОН   /   '+time(s.hour),83,224);
      text('Прогноз по часам',80,360,87,580);
      const up=f.tide.rateMPerHr>=0;
      labelIcon('waves','Волны',83,1154,41);
      number(77,1314,f.p50M,176);
      labelIcon(up?'tideUp':'tideDown',up?'Прилив':'Отлив',557,1154,41);
      number(549,1314,f.tide.heightM,176);
      timeline(days[id],cursor,137,1418,810,110);
    });
    return;
  }
  const k=smooth(26.19,27.23,t);
  opacity(k,()=>{
    g.fillStyle='rgba(0,25,33,.52)';g.fillRect(0,0,W,H);
    logo(540,913,117);
    text('Посмотрите в 3D,',540,1065,59,490,mint,'center');
    text('где ломается волна',540,1140,59,490,mint,'center');
  });
}
