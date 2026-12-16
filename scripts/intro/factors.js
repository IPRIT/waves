import { BEACH_BY_ID as B } from '../../src/engine/beaches';
import { RAD, smooth } from '../../src/visuals/ocean/waveTrain';
import { g,W,H,ink,gate,opacity,shade,text,rect,dot,line,time,mono } from './graphics';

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

// A single cluster of factors belongs to the same shot. Avoid extra cuts
// or a separate lesson for each term. The shore remains visible above it.
const ranges={intro:[21.5,26],orbit:[22.5,27.02],pair:[16.87,21.27],day:[15.46,21.21],profile:[21,26.2]};
const factors=[
  'Ветер, глубина, рельеф дна,',
  'приливы и отливы, рифы,',
  'форма берега, направление',
  'и период волн…',
];
export function factorTitles(t,seq,film){
  const [start,end]=ranges[film];
  if(t<start||t>=end)return false;
  const s=seq.layers[0],{id,hour,f}=s;
  const pair=film==='pair',day=film==='day',technical=film==='profile';
  const fg=day?'#fff9ec':'#fff',accent=day?'#ffda91':'#acfae5';
  const name=B[id].nameRu;
  const k=gate(t,start,end,.27);
  opacity(k,()=>{
    shade(0,633,.8);
    if(!pair)shade(H,636,.95,day?'18,23,26':'2,21,30');
    const speed=Math.round(f.raw.windSpeedKmh);
    const bearing='Ветер '+breeze(f);
    if(technical){
      text(name.toUpperCase()+'   /   '+time(hour),78,229,37,500,accent,'left',.076,mono);
    }else if(day){
      text(name.toUpperCase(),80,206,36,535,fg,'left',.085,mono);
      text(time(hour),75,302,90,375,fg);
    }else{
      text(name,80,240,73,560);
      text(time(hour)+'  ·  3D-модель',83,307,40,465,'#fffe');
    }
    needle(594,247,56,f,fg,accent);
    text(bearing,685,223,34,495,fg);
    text(speed+' км/ч',683,294,57,515,fg);
    const x=day?W/2:81,align=day?'center':'left';
    const color=pair?ink:fg;
    if(pair)rect(0,1122,W,558,0,'#f4f4ed');
    const y=pair?1230:1208;
    if(!pair){g.shadowColor='#00252c99';g.shadowBlur=15*g.canvas.width/W;}
    text('Одной цифры мало',x,y,87,565,color,align,-.051);
    if(technical)line(83,y+47,265,y+47,accent,4);
    for(const [i,row] of factors.entries()){
      const a=smooth(start+.10+i*.10,start+.39+i*.10,t);
      opacity(a,()=>text(row,x,y+121+i*79,59,450,technical?accent:color,align,-.02),0,(1-a)*17);
    }
  },0,14*(1-k));
  return true;
}
