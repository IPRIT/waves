import { BEACH_BY_ID as B } from '../../src/engine/beaches';
import { smooth,RAD,clamp } from '../../src/visuals/ocean/waveTrain';
import { g,W,H,dec,time,shade,opacity,icon,text,logo,line,dot,mix,gate,mono } from './graphics';

const light='#fff8e9',gold='#ffda91';
const series=[
  // One coast at different hours. The last two shots face the west.
  [0,5.25,'karon',6.18,7.44,2.1],
  [5.25,10.45,'bang-tao',8,10.38,.8],
  [10.45,15.46,'ya-nui',10.87,13.54,1.3],
  [15.46,21.21,'kata-noi',14,16.91,2.66],
  [21.21,26.65,'nai-harn',17.14,18.22,1.25],
  [26.65,30,'nai-harn',18.22,18.58,6.69],
];
const angle=(x,y,z,az,pitch,fov)=>({x,y,z,yaw:az*RAD,pitch:pitch*RAD,fov});
export function day(t,{curves}){
  const n=series.findIndex(([,end])=>t<end);
  const [start,end,id,from,to,phase]=series[n];
  const k=(t-start)/(end-start);
  const h=mix(from,to,k*.34+.66*smooth(0,1,k));
  const hour=Math.round(h);
  const row=curves[id][hour];
  const moment=new Date(Date.parse(row.timeIso)+(h-hour)*3600000).toISOString();
  const f={...row,timeIso:moment,raw:{...row.raw,timeIso:moment,cloudCoverPct:17}};
  const pose=scene=>{
    const {line,tide}=scene.train;
    if(n===0)return angle(-80+29*k,14.4-5*k,-51+8*k,126+8*k,12,53);
    if(n===1)return angle(-20+12*k,tide+2.35-.41*k,scene.coast.shoreAt(-12,line)-1,70+6*k,14,60);
    if(n===2)return angle(-12+22*k,95-45*k,-41,120+56*k,76+11*k,57);
    if(n===3)return angle(68-39*k,24-14*k,-45+20*k,-118+17*k,21-5*k,61);
    const sun=scene.u.uSun.value;
    const c=(t-21.21)/8.79;
    return angle(12-2*c,tide+3.4-1.6*c,scene.coast.shoreAt(10,line)+1.4,Math.atan2(sun.x,-sun.z)/RAD+4.4-6.3*c,6.3,53);
  };
  return {h,hour,n,layers:[{id,f,hour,cursor:h,elapsed:phase+t-start,key:'day'+Math.min(4,n),pose,view:'aerial'}]};
}
function solarRuler(h){
  const p=clamp((h-6)/12,0,1);
  function point(u){
    const ang=(u-.5)*1.84;
    return [540+537*Math.sin(ang),1931-537*Math.cos(ang)];
  }
  g.save();
  g.lineCap='round';
  for(let i=0;i<2;i++){
    g.beginPath();
    g.arc(540,1931,537,-Math.PI/2-.92,-Math.PI/2-.92+1.84*(i?p:1));
    g.strokeStyle=i?gold:'#fff9';g.lineWidth=i?5.5:2.4;g.stroke();
  }
  for(let i=0;i<=48;i++){
    const [x,y]=point(i/48),r=i%12===0?28:i%4===0?16:8;
    line(x,y,x+(x-540)*r/537,y+(y-1931)*r/537,i/48<p?'#ffde9a':'#ffffffae',i%4?1.7:3.2);
  }
  for(const [u,label] of [[0,'06'],[.25,'09'],[.5,'12'],[.75,'15'],[1,'18']]){
    const [x,y]=point(u);
    text(label,x-(x-540)*.11,y-(y-1931)*.11+10,33,480,light,'center',0,mono);
  }
  const [x,y]=point(p);
  const halo=g.createRadialGradient(x,y,0,x,y,72);
  halo.addColorStop(0,'#ffd265d9');halo.addColorStop(1,'#ffb35a00');
  dot(x,y,72,halo);dot(x,y,17,gold,'#fffff7',3.3);
  g.restore();
}
export function dayTitles(t,{h,hour,n,layers}){
  const {id,f}=layers[0];
  const show=1-smooth(25.3,26.42,t);
  const sunrise=1-smooth(3.81,4.29,t);
  const lightFilm=g.createLinearGradient(0,0,0,H);
  lightFilm.addColorStop(0,'#f8bc6f0e');
  lightFilm.addColorStop(1,'#4e281419');
  g.fillStyle=lightFilm;g.fillRect(0,0,W,H);
  opacity(show,()=>{
    shade(0,799,n===4?.85:.78,'25,29,30');shade(H,692,.84,'19,25,26');
    text('ПХУКЕТ   /   ПРОГНОЗ ВОЛН',540,208,34,535,light,'center',.105,mono);
    const htext=time(hour);
    text(htext,540,415,212,290,light,'center',-.064);
    const start=series[n][0],end=series[n][1];
    const a=gate(t,start-(n?.08:.58),end+.07,.37);
    opacity(a,()=>{
      text(B[id].nameRu,540,508,62,555,light,'center');
    },0,14*(1-a));
    opacity(sunrise,()=>{
      text('Утром поплавать?',540,1148,91,535,light,'center');
      opacity(smooth(1.02,1.52,t),()=>text('А когда сёрфить?',540,1254,91,535,light,'center'));
    });
    opacity(smooth(4.29,4.83,t),()=>{
      const up=f.tide.rateMPerHr>=0;
      const thought=['','Посмотрите на прибой','А в другой бухте?','','А вечером?'][n];
      if(thought)opacity(a,()=>{
        g.shadowColor='#172a30ca';g.shadowBlur=14*g.canvas.width/W;
        text(thought,540,1033,69,555,light,'center');
      });
      icon('waves',143,1142,57,light);
      text('Волны',186,1157,43,505,light);
      icon(up?'tideUp':'tideDown',655,1142,51,light);
      text(up?'Прилив':'Отлив',694,1157,43,505,light);
      text(dec(f.p50M)+' м',114,1271,101,375,light);
      text(dec(f.tide.heightM)+' м',628,1271,101,375,light);
    });
    solarRuler(h);
  });
  const a=smooth(26.16,27.28,t);
  opacity(a,()=>{
    shade(H,749,.81,'10,19,29');
    logo(W/2,1250,112,light);
    text('Посмотрите в 3D,',W/2,1396,59,485,light,'center');
    text('как меняется море',W/2,1478,59,485,light,'center');
  },0,30*(1-a));
}
