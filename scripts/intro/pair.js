import { BEACH_BY_ID as B,haversineKm } from '../../src/engine/beaches';
import { RAD,smooth } from '../../src/visuals/ocean/waveTrain';
import { storm } from './storm';
import { W,H,g,ink,logo,gate,mix,opacity,text,icon,shade,rect,dec,time,mono,number,line,days } from './graphics';

const upper='nai-harn',lower='ya-nui';
const a=B[upper],b=B[lower];
const gap=Math.round(haversineKm(a.lat,a.lon,b.lat,b.lon)*100)*10;
const paper='#f4f4ed';
const angle=(x,y,z,az,pitch,fov)=>({x,y,z,yaw:az*RAD,pitch:pitch*RAD,fov});
export function pair(t,{curves,manual}){
  if(t>=17.24&&t<21.66)return {layers:[storm(2,t-17.24,manual,4.42)]};
  const toLand=smooth(3.43,5.25,t);
  const close=smooth(16.08,17.42,t);
  const swap=smooth(20.52,21.66,t);
  const settle=smooth(25.58,26.76,t);
  const band=94+(1-toLand)*32+settle*127;
  const pad=mix(2,band,1-smooth(15.98,16.95,t)+smooth(25.95,26.72,t));
  const cut=mix(mix(H/2,H+band,close),-band,swap);
  const center=mix(cut,H/2,settle);
  const h=8+3*smooth(4.79,6.6,t)+2*smooth(7.5,9.55,t);
  const hour=h<9.5?8:h<12?11:13;
  const layers=[];
  for(const [idx,id] of [upper,lower].entries()){
    const top=idx?Math.max(0,center+pad):0,bottom=idx?H:Math.min(H,center-pad);
    if(bottom-top<.01)continue;
    const c=idx?smooth(10.3,15.2,t):smooth(10.0,15,t);
    const f=curves[id][hour];
    const end=t>=25.58;
    const shore=t>=(idx?11.27:10.85);
    let elapsed=t+(idx?2.45:.85),pose;
    if(end){
      const dt=t-25.58;
      elapsed=(idx?6:3)+dt;
      pose=()=>idx?angle(-18+dt,12,-32,102,19,53):angle(53-4*dt,16,-22,-108,16,63);
    }else if(!shore){
      const d=smooth(-3,12.25,t);
      pose=()=>idx
        ?angle(-26+19*d,67-36*d,-13-15*d,115,85-41*d,64)
        :angle(42-41*d,79-52*d,-5-4*d,65,84-47*d,64);
    }else{
      const dt=t-11;
      elapsed=(idx?3.5:5.7)+dt;
      pose=scene=>{
        const w=scene.train;
        if(!idx){
          const x=27-.78*dt;
          return angle(x,w.tide+2.55-1.42*c,scene.coast.shoreAt(x,w.line)+2.25-2.85*close,-75+11*c,11-7*c,57);
        }
        const x=5+.76*dt;
        return angle(x,w.tide+1.93-.54*c,scene.coast.shoreAt(x,w.line)+2.5,66-dt*1.6,9,65);
      };
    }
    const key=(end?'end':shore?'shore':'above')+idx;
    layers.push({id,key,f,hour,cursor:h,elapsed,view:shore?'shore':'aerial',pose,
      clip:[0,top,W,bottom-top],shift:(top+bottom-H)/2});
  }
  return {layers,center,pad,settle,h,hour};
}
export function pairTitles(t,s){
  const {center,pad,h,hour,settle}=s;
  const strip=gate(t,3.76,10.87,.36);
  const shown=gate(t,3.29,16.18,.52);
  const label=1-smooth(15.91,16.33,t);
  opacity(label,()=>{
    shade(0,600,.62);shade(center+pad,center+pad+495,.56);
    for(const i of [0,1]){
      const x=83,y=i?center+pad+135:262;
      const id=i?lower:upper;
      text(B[id].nameRu,x,y,83,540);
      opacity(shown,()=>{
        text(dec(s.layers[i].f.p50M)+' м',955,y,95,360,'#fff','right',-.045);
      });
    }
  });
  const active=gate(t,21.66,25.59,.48);
  opacity(active,()=>{
    const row=s.layers.find(x=>x.id===lower)??s.layers[0];
    shade(H,900,.76);shade(0,495,.52);
    text('13:00',85,245,65,475);
    icon('box',718,222,47);text('3D-модель',762,238,42,520);
    text(B[row.id].nameRu+' с берега',79,1309,81,550);
    number(72,1506,row.f.p50M,207);
  });
  // The gutter is also the time control, kept shared by both beaches.
  const half=pad+1;
  rect(0,center-half,W,2*half,0,paper);
  opacity(1-smooth(3.32,3.72,t),()=>{
    text('ПХУКЕТ   /   '+gap+' М МЕЖДУ ПЛЯЖАМИ',W/2,center-35,32,540,ink,'center',.072,mono);
    text('Где плавать, где сёрфить?',W/2,center+61,67,595,ink,'center',-.056);
  });
  opacity(strip,()=>{
    icon('waves',97,center,55,ink,2.1);
    text('Прогноз',142,center+18,51,580,ink);
    const x=i=>466+(i<11?(i-8)/3:1+(i-11)/2)*197;
    const labels=color=>{
      for(const hr of [8,11,13])text(time(hr),x(hr),center+16,44,540,color,'center');
    };
    labels(ink);
    g.save();
    rect(x(h)-80,center-55,160,110,57,ink);g.clip();labels('white');g.restore();
  });
  opacity(gate(t,10.88,13.7,.32),()=>{
    text(time(hour),77,center+25,68,580,ink);
    line(292,center-37,292,center+37,'#173e3e55',2);
    text('В море '+dec(days[upper][hour].raw.waveHeightM)+' м',340,center+20,63,520,ink);
    icon('waves',942,center,66,ink);
  });
  opacity(gate(t,13.68,16.1,.3),()=>{
    text('В бухте может быть тише',W/2,center+22,64,565,ink,'center');
  });
  opacity(smooth(.73,1,settle),()=>{
    logo(540,center-43,113,ink);
    text('Сравните прибой в 3D',540,center+94,58,495,ink,'center');
    shade(0,435,.45);shade(H,1411,.5);
    text('Най Харн',84,237,53,600);
    text('Януй',84,center+pad+117,53,600);
  });
}
