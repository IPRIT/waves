import { BEACH_BY_ID as B } from '../../src/engine/beaches';
import { RAD,residualPhase } from '../../src/visuals/ocean/waveTrain';

const takes={
  0:['nai-harn',4.5,16,58,14,86,12,-65,7,3.54,.8,53],
  1:['kata',6,16.5,47,15,37,0,45,6.1,2.1,.42,51],
  2:['nai-harn',4.5,16,58,14,86,12,65,10,3.14,.86,54],
  4:['karon',8,18,64,13,39,0,-41,5,1.98,.43,52],
  9:['kata-noi',4.5,16,58,14,86,12,58,6,2.1,.52,48],
};
export function storm(n,t,manual,duration=5){
  const [id,h,period,wind,hr,clouds,rain,azimuth,pitch,lead,lift,fov]=takes[n];
  const f=manual(id,hr,h,2.3,clouds);
  f.effectivePeriodS=period;
  f.raw.windSpeedKmh=wind;f.raw.windDirectionDeg=B[id].facingDeg;
  f.raw.precipitationMm=rain;f.raw.windWaveHeightM=Math.min(h*.45,wind*1.4/60);
  const c=t/duration;
  const speed=n===4?.46:n===0?.52:n===1?.59:.56;
  const elapsed=t*speed+2;
  const peak=2+(n===4?.17:n===1?.27:n===9?.39:.49)*duration*speed;
  const pose=scene=>{
    const w=scene.train;
    const relative=w.at(w.breaker)+w.omega*(peak-elapsed)+residualPhase(peak)-residualPhase(elapsed);
    const crest=w.distanceAt(relative);
    const x=(azimuth<0?1:-1)*h*(4.8-c*2);
    const yaw=azimuth+(azimuth<0?-1:1)*3*(c-.5);
    const z=-w.line-crest+lead*h*(1.16-.37*c)+.00018*x*x;
    return {x,y:w.tide+lift*h+.2+.36*(1-c),z,yaw:yaw*RAD,pitch:pitch*RAD,fov:fov-4*c};
  };
  return {id,f,key:'storm'+n,view:'aerial',elapsed,pose,peak,speed,storm:true};
}
export function lineUp(s,scene){
  if(!s.peak)return;
  const w=scene.train;
  scene.clock.radians=-w.at(w.breaker)+w.omega*(scene.clock.seconds-s.peak)-residualPhase(s.peak);
}

// Angles in the forecast describe the wind source. The needle runs from
// that bearing in the direction of travel, on a north-up compass.
import { W,H,g,ink,gate,opacity,icon,shade,text,rect,mist,number,dot,line,mono,location,dec } from './graphics';
const sources=['с севера','с северо-востока','с востока','с юго-востока','с юга','с юго-запада','с запада','с северо-запада'];
export function breeze(f){
  return sources[Math.round(f.raw.windDirectionDeg/45)%8];
}
export function needle(cx,cy,r,f,color='#fff',accent='#aff8ee'){
  const ang=(f.raw.windDirectionDeg+180)*RAD;
  const dx=Math.sin(ang),dy=-Math.cos(ang);
  g.save();
  dot(cx,cy,r,null,color,2.4);
  for(let i=1;i<32;i++){
    const a=2*Math.PI*i/32;
    const inner=r*(i%8?.947:.86);
    line(cx+inner*Math.sin(a),cy-inner*Math.cos(a),cx+r*Math.sin(a),cy-r*Math.cos(a),color,i%8?1.5:2.6);
  }
  text('С',cx,cy-r-12,.39*r,560,color,'center');
  const length=r*.61,x=cx+length*dx,y=cy+length*dy;
  g.lineCap='round';g.lineJoin='round';
  line(cx-length*dx,cy-length*dy,x,y,accent,r*.093);
  line(x,y,x-r*.38*(dx+.85*dy),y-r*.38*(dy-.85*dx),accent,.093*r);
  line(x,y,x-r*.38*(dx-.85*dy),y-r*.38*(dy+.85*dx),accent,.093*r);
  g.restore();
}
export function windRow(x,y,f,color='#fff',accent='#c6f8ef',r=65){
  needle(x+r,y,r,f,color,accent);
  text('Ветер '+breeze(f),x+2*r+40,y-19,47,520,color);
  text(Math.round(f.raw.windSpeedKmh)+' км/ч',x+2*r+37,y+64,75,455,color);
}
const shots={intro:[21.5,26],orbit:[22.5,27.02],pair:[17.24,21.66],day:[15.46,21.21],profile:[21,26.2]};
export function stormTitles(t,s,film){
  const [start,end]=shots[film];
  const a=gate(t,start-.08,end+.015,.39);
  const {f,id}=s;
  const name=B[id].nameRu;
  const speed=f.raw.windSpeedKmh+' км/ч';
  const blue='#b3ffea';
  opacity(a,()=>{
    shade(0,648,.55);
    shade(H,907,.85);
    if(film==='pair'){
      text(name,81,245,73,550);
      text('Симуляция',955,239,45,530,'white','right');
      rect(0,1230,W,303,0,'#f4f4ed');
      text('Шторм',85,1338,49,600,ink);
      number(77,1465,f.p50M,135,ink);
      line(385,1289,385,1465,'#15322d54',2);
      windRow(440,1398,f,ink,'#026e7c',55);
    }else if(film==='day'){
      text('СИМУЛЯЦИЯ',540,208,34,535,'#fff8e9','center',.18,mono);
      text('Шторм',540,407,168,370,'#fff8e9','center',-.05);
      text(name,540,508,62,555,'#fff8e9','center');
      number(114,1320,f.p50M,175);
      windRow(120,1495,f,'#fff8e9','#ffda91');
    }else if(film==='profile'){
      text(name.toUpperCase()+'   /   СИМУЛЯЦИЯ',82,223,36,480,blue,'left',.076,mono);
      text('Волна '+dec(f.p50M,0)+' м',79,394,128,510);
      line(82,1346,959,1346,'#ffffff90',2.5);
      windRow(92,1490,f,'#fff',blue,71);
      text('Период',774,1475,43,525,blue);
      text(f.effectivePeriodS+' с',770,1555,71,440);
    }else if(film==='orbit'){
      icon('pin',112,209,59);
      text(name,161,238,82,570);
      text('Симуляция',88,307,45,470,'#ffffffeb');
      text('Высота волны',80,1225,47,520);
      number(75,1395,f.p50M,180);
      mist(75,1451,915,160,79,.44);
      needle(173,1546,44,f);
      text('Ветер '+breeze(f),248,1546,45,500);
      text(speed,937,1549,52,565,'#fff','right');
    }else{
      location(name);
      icon('box',700,219,46);text('Симуляция',739,235,41,510);
      text('Шторм',85,1254,58,555);
      number(74,1424,f.p50M,179);
      windRow(88,1553,f);
    }
  },0,14*(1-a));
}
