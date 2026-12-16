import { BEACH_BY_ID as B, haversineKm } from '../../src/engine/beaches';
import { makeGlobe, sphere, flyTitles } from './orbit';
import { pairTitles } from './pair';
import { dayTitles } from './day';
import { profileTitles } from './profile';
import { factorTitles } from './factors';
import { smooth } from '../../src/visuals/ocean/waveTrain';
import { getWaveHeightColor } from '../../src/visuals/mapWaveOverlay';
import { configure,g,W,H,days,dec,time,ink,logo,gate,mix,opacity,icon,shade,text,font,rect,mist,
         number,dot,line,timeline,location,labelIcon,segmented } from './graphics';

const nai='nai-harn',yanui='ya-nui';
let images,film;
export async function bitmap(path){
  const pic=new Image();pic.src=path;await pic.decode();return pic;
}
export async function prepareGraphics(opts){
  configure({...opts,width:opts.W,height:opts.H});
  film=opts.film;
  if(film==='orbit')return makeGlobe(bitmap);
  if(film!=='intro'&&film!=='post')return;
  const keys=['kata-noi-region',nai];
  images=Object.fromEntries(await Promise.all(keys.map(async key=>[key,await bitmap('/atlas/'+key+'.webp')])));
}
export function mapFrame(t){
  if(film==='orbit')return sphere(t);
  const move=smooth(5.2,8.35,t);
  const dive=smooth(7.88,8.85,t);
  const tilt=smooth(8.36,11.28,t);
  const span=mix(.151,.131,move)*Math.pow(.0172/.131,dive)*Math.pow(17/1800,tilt);
  const pan=smooth(7.88,8.65,t);
  const centerY=mix(mix(7.811,7.812,move),B[nai].lat,pan);
  const centerX=mix(mix(98.303,98.304,move),B[nai].lon,pan);
  const dy=H/span,dx=dy*Math.cos(centerY*Math.PI/180);
  const point=b=>[W/2+(b.lon-centerX)*dx,H/2-(b.lat-centerY)*dy];
  function tile(id,b,side){
    const [x,y]=point(B[b]);g.drawImage(images[id],x-dx*side/2,y-dy*side/2,dx*side,dy*side);
  }
  g.fillStyle='#123e50';g.fillRect(0,0,W,H);
  tile('kata-noi-region','kata-noi',.182);
  opacity(smooth(.48,.65,dive),()=>tile(nai,nai,.07));
  opacity(1-smooth(7.59,7.92,t),()=>{
    for(const [i,id] of ['karon','kata','kata-noi',nai,yanui].entries()){
      const [x,y]=point(B[id]);
      const active=id===nai;
      const a=smooth(5.26+.101*i,5.63+.101*i,t);
      opacity(a,()=>{
        const value=days[id][9].p50M;
        const label=B[id].nameRu+' · '+dec(value)+' м';
        const l=active||i===1;
        font(40,560,-.025);
        const w=g.measureText(label).width+67;
        const selected=active&&t>7.23;
        const color=getWaveHeightColor(value);
        const px=l?x-36-w:x+36;
        if(selected){
          const pulse=smooth(7.23,7.94,t);
          dot(x,y,18+pulse*76,null,'rgba(255,255,255,'+(1-pulse)+')',4.8);
        }
        dot(x,y,31,color.glow);
        dot(x,y,17,color.main,selected?'#fff':'#102032',4);
        dot(x-4,y-5,5,'#fffe');
        rect(px,y-41,w,82,41,selected?'#fffffffa':'#0a1c24c9','#ffffff63',1.8);
        text(label,px+w/2,y+14,40,selected?650:560,selected?ink:'#fff','center',-.025);
      },0,18*(1-a));
    }
  });
}
function introTitles(t,seq){
  const post=film==='post';
  if(t<5.2){
    shade(H,840,.74);
    shade(0,550,.36);
    opacity(1-smooth(4.5,4.91,t),()=>{
      logo(237,215,51);
      text('3D-модель',986,231,39,500,'#fff','right',-.024);
    });
    const first=1-smooth(1.94,2.28,t);
    opacity(first,()=>{
      labelIcon('waves','В прогнозе',85,1159,54);
      number(73,1388,days[nai][13].raw.waveHeightM,247);
      if(!post)text('Это много?',84,1519,88,555);
    },0,17*(1-smooth(0,.7,t))-54*(1-first));
    const q=gate(t,2.26,5.19,.33);
    opacity(q,()=>{
      if(post){
        text('А у берега?',78,1375,116,555,'white','left',-.055);
        return;
      }
      text('Можно поплавать?',78,1333,96,545,'white','left',-.048);
      opacity(smooth(3.21,3.58,t),()=>text('А посёрфить?',78,1451,96,545,'white','left',-.048));
    },0,(1-q)*39);
    return;
  }
  if(t<9.3){
    opacity(1-smooth(7.69,8.02,t),()=>{
      shade(0,522,.75);shade(H,1480,.55);
      labelIcon('map','Пхукет, Таиланд  ·  09:00',80,240,44);
      text(post?'Выберите пляж':'Просто посмотрите',75,372,91,570,'#fff','left',-.049);
    });
    return;
  }
  if(t<16.8){
    const s=seq.layers[0],f=s.f;
    const a=gate(t,9.42,16.75,.5);
    opacity(a,()=>{
      shade(0,655,.64);
      location('Най Харн');
      segmented(['3D','Карта','Сплит'],0,500,174,496,89,35);
      text(post?'Выберите время':'Выберите пляж и час',80,393,78,560);
    },0,-16*(1-a));
    const k=gate(t,10.38,16.71,.56);
    opacity(k,()=>{
      shade(H,682,.89);
      labelIcon('waves','Волны у берега',85,971,44);
      number(76,1141,f.p50M,187);
      const up=f.tide.rateMPerHr>0;
      const metrics=[['clock','Период',dec(f.effectivePeriodS)+' с'],['wind','Ветер с ЮЗ',Math.round(f.raw.windSpeedKmh)+' км/ч'],
        [up?'tideUp':'tideDown',up?'Прилив':'Отлив',dec(f.tide.heightM)+' м']];
      metrics.forEach(([i,l,v],idx)=>{
        const x=86+idx*295;
        labelIcon(i,l,x,1230,35);
        text(v,x,1293,55,505);
      });
      mist(68,1340,919,281,68,.59);
      labelIcon('sun','Прогноз по часам',114,1418,43);
      text(time(s.hour),933,1420,53,580,'#fff','right');
      timeline(days[nai],s.cursor,163,1453,724,81);
    },0,(1-k)*50);
    return;
  }
  if(t<21.5){
    const a=gate(t,17.1,21.5,.4);
    opacity(a,()=>{
      const y=seq.cut;
      shade(0,635,.73);shade(y,y-430,.73);shade(H,1137,.86);
      line(0,y,W,y,'#ffffffed',4);
      const b=B[nai],c=B[yanui];
      const metres=10*Math.round(100*haversineKm(b.lat,b.lon,c.lat,c.lon));
      labelIcon('clock','13:00  ·  В море '+dec(days[nai][13].raw.waveHeightM)+' м',80,226,46);
      text(metres+' м между пляжами',79,318,64,560);
      for(const [id,b] of [[nai,y-96],[yanui,1548]]){
        text(B[id].nameRu,81,b,77,580);
        text(dec(days[id][13].p50M)+' м',943,b,96,370,'white','right',-.046);
      }
    });
    return;
  }
  if(post&&t<26){
    const a=gate(t,21.5,26,.42);
    opacity(a,()=>{
      shade(0,546,.60);
      shade(H,941,.79);
      location('Най Харн');
      labelIcon('box','3D-модель',704,238,41);
      text('Вид с берега',74,1354,102,590,'white','left',-.054);
      segmented(['Дрон','Берег','Полёт','Разрез'],smooth(21.54,22.26,t),76,1427,881,105,41);
    },0,16*(1-a));
    return;
  }
  const a=smooth(26,26.64,t);
  opacity(a,()=>{
    shade(H,760,.79);
    logo(W/2,1245,116);
    if(post){
      text('Прогноз волн на пляжах',W/2,1386,53,480,'white','center');
      text('Таиланда и Бали',W/2,1450,53,480,'white','center');
      text('iprit.github.io/waves',W/2,1550,45,560,'#c7fff2','center');
      return;
    }
    text('Посмотрите на волны',W/2,1391,63,505,'white','center');
    text('до поездки на пляж',W/2,1469,63,505,'white','center');
  },0,32*(1-a));
}
export function captions(t,seq){
  if(film==='post')return introTitles(t,seq);
  if(factorTitles(t,seq,film))return;
  if(film==='orbit')return flyTitles(t,seq);
  if(film==='pair')return pairTitles(t,seq);
  if(film==='day')return dayTitles(t,seq);
  if(film==='profile')return profileTitles(t,seq);
  if(film==='intro')introTitles(t,seq);
}
