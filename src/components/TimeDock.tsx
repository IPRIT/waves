import { useMemo, useState, useEffect, type CSSProperties } from 'react';
import { ChevronDown, Pause, Play, RotateCcw, Sun, Moon, Sunrise, Sunset } from 'lucide-react';
import type { BeachHourForecast, BeachPosterior, BeachProfile } from '../types/waves';
import { computeSolarPosition } from '../engine/physics';
import { formatBangkokDateTime, formatBangkokTime } from './formatters';

interface Props{
  beach:BeachProfile;
  forecast:BeachHourForecast;
  timeline:BeachHourForecast[];
  posterior?:BeachPosterior;
  nowHourIndex:number;
  paused:boolean;
  selectedHourIndex:number;
  onSelectHourIndex:(index:number)=>void;
  onScrollToAnalytics:()=>void;
}

const pct=(n:number)=>n*100+'%';
const xValue=(i:number,n:number)=>i/Math.max(1,n-1);

export default function TimeDock(p:Props){
  const bali=p.beach.region==='bali';
  const [day,weekday]=useMemo(()=>{
    const timeZone=bali?'Asia/Makassar':'Asia/Bangkok';
    return [new Intl.DateTimeFormat('ru-RU',{timeZone,day:'numeric',month:'short'}),new Intl.DateTimeFormat('ru-RU',{timeZone,weekday:'short'})];
  },[bali]);
  const [playing,setPlaying]=useState(false);
  const [step,setStep]=useState(1);
  const [probe,setProbe]=useState<number>();
  const {timeline,selectedHourIndex:index,nowHourIndex:now,onSelectHourIndex:select,posterior}=p;
  const max=timeline.length-1;
  useEffect(()=>{
    if(p.paused){setPlaying(false);return;}
    if(!playing)return;
    const id=window.setTimeout(()=>{
      if(index===max){setPlaying(false);return;}
      select(index+1);
    },870/step);
    return ()=>window.clearTimeout(id);
  },[playing,step,index,max,select,p.paused]);
  const {points,days,marks}=useMemo(()=>{
    const cap=Math.max(.31,...timeline.map(f=>f.p50M))*1.13;
    const points=timeline.map(f=>31-29*f.p50M/cap);
    const days=timeline.flatMap((f,i)=>{
      const date=new Date(f.timeIso);
      if(date.getUTCHours()!==(bali?4:5))return [];
      const nowDate=new Date(timeline[now].timeIso);
      return [{i,weekday:weekday.format(date),date:day.format(date).replace('.',''),
        present:day.format(nowDate)===day.format(date)}];
    });
    const first=Date.parse(timeline[0].timeIso);
    const marks=(posterior?.history??[]).map(h=>(Date.parse(h.timestampIso)-first)/3600000).filter(i=>i>=0 && i<timeline.length);
    return {points,days,marks};
  },[timeline,now,posterior,bali,day,weekday]);
  const positions=useMemo(()=>points.map((y,i)=>(xValue(i,points.length)*1000).toFixed(2)+','+y.toFixed(2)).join(' '),[points]);
  const solar=computeSolarPosition(p.beach.lat,p.beach.lon,p.forecast.timeIso);
  const Icon=solar.elevationDeg<-5 ? Moon:solar.elevationDeg>14 ? Sun:solar.azimuthDeg<180? Sunrise:Sunset;
  const change=(i:number)=>{setPlaying(false);select(Math.max(0,Math.min(max,i)));};
  const label=formatBangkokDateTime(p.forecast.timeIso,timeline[now].timeIso);
  const val=pct(xValue(index,timeline.length));
  return <div className="time-dock mist hud">
    <div className="time-buttons">
      <button className="play" aria-label={playing?'Пауза таймлапса':'Проиграть таймлайн'}
        onClick={()=>{if(index===max&&!playing)select(0);setPlaying(!playing);}}>
        {playing?<Pause fill="currentColor"/>:<Play fill="currentColor"/>}
      </button>
      <button className="current-time" title="Вернуться к текущему часу" onClick={()=>change(now)}>
        <span><Icon/>{label}</span>
        <small>{now===index?(bali?'Время Бали':'Время Таиланда'):<><RotateCcw/>Сейчас</>}</small>
      </button>
      {playing&&<button className="play-rate" onClick={()=>setStep(step===1?3:1)}>{step}×</button>}
    </div>
    <div className="forecast-profile" style={{'--value':val} as CSSProperties}>
      <div className="curve">
        <svg viewBox="0 0 1000 32" width="100%" height="100%" preserveAspectRatio="none" aria-hidden="true">
          <defs><linearGradient id="tidefill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="white" stopOpacity=".4"/>
            <stop offset="100%" stopColor="white" stopOpacity=".018"/>
          </linearGradient></defs>
          <polygon fill="url(#tidefill)" points={'0,32 '+positions+' 1000,32'}/>
          <polyline fill="none" stroke="white" strokeOpacity=".92" strokeWidth="1.7" strokeLinejoin="round"
            vectorEffect="non-scaling-stroke" points={positions}/>
        </svg>
        {days.map(({i})=><i key={i} style={{left:pct(xValue(i,timeline.length))}}/>)}
        {marks.map((i,n)=><span key={n} className="actual" style={{left:pct(xValue(i,timeline.length))}}/>)}
        <span className="scrub" style={{'--at':pct(points[index]/32)} as CSSProperties}/>
      </div>
      <div className="day-labels">{days.map(({i,weekday,date,present},n)=><button type="button" key={i}
        title={date} style={{left:pct(xValue(i,timeline.length))}}
        className={(present?'present ':'')+(n%2?'odd':'even')}
        onClick={()=>change(present?now:i)}>{present?'Сегодня':<><b>{weekday}</b> {date.split(' ')[0]}</>}</button>)}</div>
      <input type="range" min={0} step={1} max={max} value={index} aria-label="Временная шкала прогноза волн"
        aria-valuetext={label} onChange={e=>change(Number(e.target.value))}
        onPointerMove={e=>{
          const rect=e.currentTarget.getBoundingClientRect();
          setProbe(Math.min(max,Math.max(0,Math.round((e.clientX-rect.left)/rect.width*max))));
        }} onPointerLeave={()=>setProbe(undefined)} onPointerUp={()=>setProbe(undefined)}/>
      {probe!==undefined&&timeline[probe]&&<span className="probe mist" style={{left:pct(.07+.86*xValue(probe,timeline.length))}}>
        {day.format(new Date(timeline[probe].timeIso))} {formatBangkokTime(timeline[probe].timeIso)} · {timeline[probe].p50M.toFixed(1).replace('.',',')} м
      </span>}
    </div>
    <button className="details-toggle" onClick={p.onScrollToAnalytics}>Прогноз<ChevronDown/></button>
  </div>;
}
