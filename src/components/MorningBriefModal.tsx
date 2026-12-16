import { useState } from 'react';
import { Check, Copy, Download, X } from 'lucide-react';
import type { BeachHourForecast, BeachProfile } from '../types/waves';
import { makeBrief, printBrief } from '../engine/brief';

interface Props{
  isOpen:boolean;
  onClose:()=>void;
  beaches:BeachProfile[];
  forecastsByBeachId:Record<string,BeachHourForecast>;
  onSelectBeach:(id:string)=>void;
}

export default function MorningBriefModal(p:Props){
  const [copy,setCopy]=useState<'ready'|'copied'|'manual'>('ready');
  if(!p.isOpen)return null;
  const brief=makeBrief(p.beaches,p.forecastsByBeachId);
  const save=()=>{
    const blob=new Blob([printBrief(brief)],{type:'text/html;charset=utf-8'});
    const a=document.createElement('a');
    a.href=URL.createObjectURL(blob);
    a.download='waveorbis.html';
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  };
  const write=async()=>{
    try {
      await navigator.clipboard.writeText(brief.text);
      setCopy('copied');
      setTimeout(()=>setCopy('ready'),1800);
    }catch{setCopy('manual');}
  };
  return <div className="report-back" onClick={p.onClose}>
    <section className="report-panel mist glass-enter apple-scroll" role="dialog" aria-modal="true" aria-label="Сводка по пляжам" onClick={e=>e.stopPropagation()}>
      <button className="dismiss" onClick={p.onClose} aria-label="Закрыть сводку"><X/></button>
      <h2>Сводка по пляжам</h2>
      <p>{brief.stamp} по Бангкоку · на Бали на час позже</p>
      <p>{brief.coverage}</p>
      {([['Где волны ниже',brief.calm],['Для сёрфинга',brief.surf],['Лучше не купаться',brief.warnings.slice(0,4)]] as const).map(([label,rows])=>rows.length>0&&
        <div key={label} className="mt-5">
          <h3 className="font-semibold mb-2">{label}</h3>
          {rows.map(({beach,f})=><button className="rank-row" key={beach.id} onClick={()=>{p.onSelectBeach(beach.id);p.onClose();}}>
            <span>{beach.nameRu}</span><b>{f.p50M.toFixed(1).replace('.',',')} м</b><small>{f.effectivePeriodS.toFixed(1).replace('.',',')} с</small>
          </button>)}
        </div>)}
      <p className="my-4">Флаги и локальные течения уточняйте у спасателей. При красном флаге не входите в воду.</p>
      <div className="row-tools">
        <button className="sheet-action" onClick={write}>{copy==='copied'?<Check/>:<Copy/>}{copy==='copied'?'Скопировано':'Скопировать'}</button>
        <button className="sheet-action" onClick={save}><Download/>Сохранить HTML</button>
      </div>
      {copy==='manual'&&<textarea readOnly autoFocus onFocus={e=>e.target.select()} className="h-52 w-full" aria-label="Текст сводки" value={brief.text}/>}
    </section>
  </div>;
}
