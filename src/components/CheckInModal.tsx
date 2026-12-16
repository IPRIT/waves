import { useState } from 'react';
import { ArrowRight, Flag, MapPin, X } from 'lucide-react';
import type { BeachHourForecast, BeachProfile, CheckInInput, LearningUpdateResult, ObservedRegime,
  ObservedWind, WaveHeightClass } from '../types/waves';
import { heightMetersToClass } from '../engine/learning';

interface Props{
  isOpen:boolean;
  onClose:()=>void;
  beaches:BeachProfile[];
  initialBeachId:string;
  forecastsByBeachId:Record<string,BeachHourForecast>;
  onSubmitCheckIn:(input:CheckInInput)=>LearningUpdateResult|null;
  onApplyAndFocusBeach:(beachId:string)=>void;
}

const heights: [WaveHeightClass,string,string][]=[
  ['flat','Почти нет','до 0,25 м'],['small','По колено','0,25–0,6 м'],['moderate','По пояс','0,6–1,2 м'],
  ['large','По грудь и выше','1,2–2 м'],['heavy','Выше головы','от 2 м'],
];
const surface:[ObservedRegime,string][]=[['glassy','Гладь'],['clean_swell','Ровные волны'],
  ['choppy','Рябь и пена'],['shorebreak','Резкий прибой']];
const winds:[ObservedWind,string][]=[['calm','Тихо'],['breeze','Умеренный'],['strong','Сильный']];
const flags=['Красные флаги','Обратное течение','Мутная вода','Риф на отливе','Отличный сёрф'];
const decimal=(x:number,n=2)=>x.toFixed(n).replace('.',',');

function Report(p:Props){
  const [id,select]=useState(p.initialBeachId);
  const [height,setHeight]=useState<WaveHeightClass>();
  const [exact,setExact]=useState('');
  const [regime,setRegime]=useState<ObservedRegime>();
  const [wind,setWind]=useState<ObservedWind>();
  const [tags,setTags]=useState<string[]>([]);
  const [comment,setComment]=useState('');
  const [result,setResult]=useState<LearningUpdateResult|null>(null);
  const [failed,setFailed]=useState(false);
  const metres=exact.trim()===''?undefined:Number(exact.replace(',','.'));
  const valid=metres===undefined||(Number.isFinite(metres)&&metres>=0&&metres<=6);
  const ready=height&&regime&&wind&&valid;
  const provisional=p.forecastsByBeachId[id]?.raw.incomplete;
  const send=()=>{
    if(!height||!regime||!wind||!valid)return;
    const update=p.onSubmitCheckIn({
      beachId:id,heightClass:height,observedHeightM:metres,regime,wind,tags,
      source:'user_checkin',rawMessage:comment.trim()||undefined,
    });
    setFailed(!update);
    setResult(update);
  };
  return <div className="report-back" onClick={p.onClose}>
    <div role="dialog" aria-modal="true" aria-label="Я на пляже" className="report-panel mist glass-enter apple-scroll"
      onClick={e=>e.stopPropagation()}>
      <button className="dismiss" onClick={p.onClose} aria-label="Закрыть окно"><X/></button>
      {result?<div className="report-results" role="status">
        <h2>Наблюдение записано</h2>
        <p>{p.beaches.find(b=>b.id===id)?.nameRu} · Ваша оценка {decimal(result.observation.observedHeightM)} м</p>
        <div className="change-row">
          <div>До отметки<b>{decimal(result.beforeForecast.p50M)} м</b></div>
          <ArrowRight/>
          <div>После отметки<b>{decimal(result.afterForecast.p50M)} м</b></div>
        </div>
        <p>Неопределённость модели σ &nbsp;{decimal(result.beforeSigma,3)} → {decimal(result.afterSigma,3)}</p>
        {provisional&&<p>Актуальные данные неполные. Вес этой отметки уменьшен, соседние пляжи не затронуты.</p>}
        {result.outlierGated&&<p>Ваша оценка сильно отличается от прогноза. У этой отметки меньше вес.</p>}
        {result.transferredBeaches.length>0&&<p>Модель также скорректировала прогноз для соседних пляжей</p>}
        {result.transferredBeaches.map(b=><div className="transfer" key={b.beachId}><span>{b.beachNameRu}</span><b>{b.deltaM>0?'+':''}{decimal(b.deltaM)} м</b></div>)}
        <button className="primary" onClick={()=>{p.onApplyAndFocusBeach(id);p.onClose();}}>Посмотреть прогноз</button>
      </div>:<>
        <h2>Я на пляже</h2>
        <p>Отметьте условия сейчас. Ответы останутся в этом браузере.</p>
        <label className="report-beach"><MapPin/><select aria-label="Пляж наблюдения" value={id} onChange={e=>select(e.target.value)}>
          {p.beaches.map(b=><option value={b.id} key={b.id}>{b.nameRu} · {b.regionNameRu}</option>)}
        </select></label>
        <fieldset><legend>Какой высоты волны?</legend>
          <div className="report-choices heights">
            {heights.map(([k,name,range])=><button key={k} aria-pressed={height===k&&!exact}
              onClick={()=>{setHeight(k);setExact('');}}>{name}<small>{range}</small></button>)}
            <input aria-label="Своя высота в метрах" inputMode="decimal" value={exact} placeholder="Своя, м"
              onChange={e=>{
                const text=e.target.value;
                setExact(text);
                setHeight(text.trim()?heightMetersToClass(Number(text.replace(',','.'))):undefined);
              }}/>
          </div>
          {!valid&&<p role="alert">Укажите высоту от 0 до 6 м.</p>}
        </fieldset>
        <fieldset><legend>Что видно у берега?</legend>
          <div className="report-choices surface">{surface.map(([k,name])=><button key={k} aria-pressed={regime===k} onClick={()=>setRegime(k)}>{name}</button>)}</div>
        </fieldset>
        <fieldset><legend>Какой ветер?</legend>
          <div className="report-choices">{winds.map(([k,name])=><button key={k} aria-pressed={wind===k} onClick={()=>setWind(k)}>{name}</button>)}</div>
        </fieldset>
        <div className="report-tags">
          {flags.map(k=><button key={k} aria-pressed={tags.includes(k)} onClick={()=>{
            setTags(tags.includes(k)?tags.filter(t=>t!==k):tags.concat(k));
          }}>{k===flags[0]&&<Flag/>}{k}</button>)}
        </div>
        <input className="comment" aria-label="Заметка" value={comment} onChange={e=>setComment(e.target.value)} placeholder="Заметка, если нужно" maxLength={500}/>
        {failed&&<p role="alert">Нет данных за этот час. Попробуйте обновить прогноз.</p>}
        <button className="primary" disabled={!ready} onClick={send}>Сохранить наблюдение</button>
      </>}
    </div>
  </div>;
}

export default function CheckInModal(p:Props){
  return p.isOpen?<Report {...p}/>:null;
}
