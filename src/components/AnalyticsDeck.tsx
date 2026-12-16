import comparisons from '../../docs/checks/comparison.json';
import gauge from '../../docs/checks/tide-gauge.json';
import benoa from '../../docs/checks/benoa-gauge.json';
import koLak from '../../docs/checks/ko-lak.json';
import React, { useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, MapPinPlus, RotateCcw, Upload, X } from 'lucide-react';
import { TIDE_STATIONS } from '../engine/tides';
import { swimming } from '../engine/conditions';
import type {
  BeachHourForecast,
  BeachPosterior,
  BeachProfile,
  CalibrationMetrics,
  DayComparisonItem,
  LearningUpdateResult,
  ParsedCommunitySignal,
  RegionId,
} from '../types/waves';
import {
  parseCommunitySignal,
} from '../data/signalParser';
import {
  DayComparisonChart,
  PhysicsWaterfallChart,
  ProbabilitySpectrum,
  TimelineFanChart,
} from '../visuals/ProbabilityCharts';
import ThailandSatelliteMap from '../visuals/ThailandSatelliteMap';
import {
  formatBangkokShortDate,formatBangkokDateTime,formatBangkokTime,formatWindQualityRu,
  formatBottomTypeRu,formatDegToCompassRu,formatObservedRegimeRu,POSTERIOR_WEIGHT_LABELS_RU,
} from './formatters';

export type AnalyticsTabId = 'forecast' | 'compare' | 'model' | 'map';

export interface SpatialNeighborInfo {
  beachId: string;
  beachNameRu: string;
  regionNameRu: string;
  distanceKm: number;
  kernelWeight: number;
  observationCount: number;
  indirectTransferCount: number;
}

export interface AnalyticsDeckProps {
  activeTab: AnalyticsTabId;
  onClose:()=>void;
  onTabChange: (tab: AnalyticsTabId) => void;
  beach: BeachProfile;
  beaches: BeachProfile[];
  forecast: BeachHourForecast;
  forecastsByBeachId: Record<string, BeachHourForecast>;
  timeline: BeachHourForecast[];
  nowHourIndex: number;
  selectedHourIndex: number;
  onSelectHourIndex: (idx: number) => void;
  dayComparisons: DayComparisonItem[];
  posterior: BeachPosterior;
  posteriorsByBeachId: Record<string, BeachPosterior>;
  calibrationMetrics: CalibrationMetrics;
  spatialNeighbors: SpatialNeighborInfo[];
  activeRegion: RegionId | 'all';
  onSelectBeach: (beachId: string) => void;
  onEnter3DBeach: (beachId: string) => void;
  onApplyCommunitySignal: (parsed: ParsedCommunitySignal) => LearningUpdateResult | null;
  onExportModelJson: () => string;
  onImportModelJson: (jsonText: string) => boolean;
  onResetBeachPosterior: (beachId: string) => void;
  onResetAllPosteriors: () => void;
  onOpenCheckIn: () => void;
}

const tabs:[AnalyticsTabId,string][]=[['forecast','Прогноз'],['compare','История'],['model','Расчёт'],['map','Пляжи']];
const num=(x:number,n=1)=>x.toFixed(n).replace('.',',');
const metres=(x:number)=>num(x,2)+' м';

function Conditions(p:AnalyticsDeckProps) {
  const {forecast:f,beach,timeline,selectedHourIndex:i,nowHourIndex:now}=p;
  const station=TIDE_STATIONS[beach.tideStationId];
  const r=f.raw;
  const offset=Math.max(0,Math.min(timeline.length-9,Math.max(0,i-3)));
  const select=(index:number)=>p.onSelectHourIndex(Math.max(0,Math.min(index,timeline.length-1)));
  const hours=timeline.slice(offset,offset+9);
  return <>
    <div className="selected-date">
      <button onClick={()=>select(i-24)} disabled={i<24} aria-label="На день назад"><ChevronLeft/></button>
      <b>{formatBangkokDateTime(f.timeIso,timeline[now].timeIso)}</b>
      <button onClick={()=>select(i+24)} disabled={i+24>=timeline.length} aria-label="На день вперёд"><ChevronRight/></button>
      <button className="sheet-action" onClick={()=>select(now)}>Сейчас</button>
    </div>
    <div className="hour-list no-scrollbar">
      {hours.map((h,n)=><button key={h.timeIso} aria-pressed={i===offset+n}
        onClick={()=>select(offset+n)} title={formatBangkokShortDate(h.timeIso)}>
        <span>{formatBangkokTime(h.timeIso)}</span>
        <b>{num(h.p50M)} м</b>
        <span>{h.tide.rateMPerHr>0?'↑':'↓'} {num(h.tide.heightM)} м</span>
      </button>)}
    </div>
    <p>{r.incomplete?'Часть данных недоступна. Сейчас видна приблизительная оценка.':f.verdictSummaryRu}</p>
    <div className="two-sections">
      <div>
        <h3>Волны у берега</h3>
        <p>Диапазон P10–P90 &nbsp; {num(f.p10M,2)}–{metres(f.p90M)}.</p>
        <ProbabilitySpectrum probabilities={f.probabilities}/>
      </div>
      <div>
        <h3>Прилив и отлив</h3>
        <dl>
          <dt>Уровень воды</dt><dd>{metres(f.tide.heightM)}</dd>
          <dt>Следующий прилив</dt><dd>{formatBangkokShortDate(f.tide.nextHighIso)} · {num(f.tide.nextHighM)} м</dd>
          <dt>Следующий отлив</dt><dd>{formatBangkokShortDate(f.tide.nextLowIso)} · {num(f.tide.nextLowM)} м</dd>
        </dl>
        <p>{p.beach.region==='bali'?'Район':'Станция'} {station.nameRu}. {p.beach.region==='bali'?'Ноль условный.':'Высота относительно нуля таблицы приливов.'} Глубина у берега зависит от дна.</p>
        {p.beach.region!=='bali'?<p>Среднее абсолютное расхождение с таблицей на 2027 год — {num((station.validationMaeM??0)*100,1)} см. Для пляжа точность может отличаться.</p>:station.id==='bali_south'?<p>Для юга Бали взяли восемь гармоник и сезонный ход уровня воды по наблюдениям в Беноа за 2015–2024 годы. Ошибка на самой станции за 2025 год в среднем составила {num(100*benoa.adjusted.mae)} см по модулю.</p>:<p>Для этого района восемь гармоник рассчитаны по ряду уровня моря Open-Meteo за 92 дня. Независимой проверки для этой точки нет.</p>}
      </div>
    </div>
    <h3>Волны и приливы за две недели</h3>
    <TimelineFanChart timeline={timeline} nowIndex={now} selectedHourIndex={i}
      onSelectHourIndex={select} observations={p.posterior.history}/>
    <div className="two-sections">
      <div>
        <h3>Море и ветер</h3>
        <dl>
          <dt>Высота в открытом море</dt><dd>{metres(r.waveHeightM)}</dd>
          <dt>Основные волны</dt><dd>{metres(r.swellHeightM)} · {num(r.swellPeriodS)} с · {formatDegToCompassRu(r.swellDirectionDeg)}</dd>
          <dt>Дополнительные волны</dt><dd>{r.missingSecondary?'Нет данных':metres(r.secondarySwellHeightM)+' · '+num(r.secondarySwellPeriodS)+' с · '+formatDegToCompassRu(r.secondarySwellDirectionDeg)}</dd>
          <dt>Ветровые волны</dt><dd>{metres(r.windWaveHeightM)} · {num(r.windWavePeriodS)} с</dd>
          <dt>Ветер {r.missingWeather?'':formatWindQualityRu(f.windQuality).short}</dt><dd>{r.missingWeather?'Нет данных':Math.round(r.windSpeedKmh)+' км/ч · '+formatDegToCompassRu(r.windDirectionDeg)}</dd>
          <dt>Порывы</dt><dd>{r.missingGust?'Нет данных':'до '+Math.round(r.windGustsKmh)+' км/ч'}</dd>
          <dt>Мощность волн</dt><dd>{num(f.wavePowerKwM)} кВт/м</dd>
        </dl>
        {r.trackedSwell&&<p>В исходных данных две системы волн поменялись местами. При расчёте для промежуточного часа мы сопоставили их по направлению и периоду. Оценка менее точная.</p>}
      </div>
      <div>
        <h3>Погода</h3>
        <dl>
          <dt>Вода</dt><dd>{r.missingSst?'Нет данных':num(r.seaSurfaceTempC)+' °C'}</dd>
          {!r.missingWeather&&<><dt>Осадки</dt><dd>{num(r.precipitationMm)} мм/ч</dd>
          <dt>Давление</dt><dd>{Math.round(r.pressureHpa)} гПа</dd>
          <dt>За 3 часа</dt><dd>{num(r.pressureTendencyHpa3h)} гПа</dd></>}
          {r.visibilityM!==undefined&&<><dt>Видимость</dt><dd>{num(r.visibilityM/1000)} км</dd></>}
          <dt>Облачность</dt><dd>{r.missingClouds?'Нет данных':r.cloudCoverPct+'%'}</dd>
          {r.cloudLowPct!==undefined&&<><dt>До 3 · 3–8 · выше 8 км</dt>
            <dd>{[r.cloudLowPct,r.cloudMidPct,r.cloudHighPct].map(n=>n===undefined?'—':n+'%').join(' · ')}</dd></>}
        </dl>
        <p>Положение облаков в 3D смоделировано. Прогноз задаёт облачность и ветер по высотам.</p>
      </div>
    </div>
    <h3>Условия на пляже</h3>
    <p>При красном флаге не входите в воду. Уточните у спасателей, где разрешено купаться. Уровень прибоя и течение могут меняться в течение нескольких минут.</p>
    <dl>
      <dt>Условия для купания</dt><dd>{swimming(f,'open_meteo_live').title}</dd>
      <dt>Риск обратного течения</dt><dd>{r.incomplete?'Нет данных':f.ripRisk01>=.55?'Повышенный':'Уточните на месте'}</dd>
      <dt>Шанс ровных волн</dt><dd>{f.probabilities.cleanSurfacePct}%</dd>
      <dt>Оценка для сёрфинга</dt><dd>{f.probabilities.surfablePct} из 100</dd>
    </dl>
  </>;
}

function History(p:AnalyticsDeckProps){
  const [all,setAll]=useState(false);
  const [text,setText]=useState('');
  const [result,setResult]=useState<LearningUpdateResult|null>(null);
  const parsed=text.trim()?parseCommunitySignal(text,p.beaches):null;
  const report=()=>{
    if(!parsed?.checkInPayload)return;
    const res=p.onApplyCommunitySignal(parsed);
    if(res){setResult(res);setText('');}
  };
  const observations=useMemo(()=>p.beaches.filter(b=>all||b.id===p.beach.id)
    .flatMap(b=>p.posteriorsByBeachId[b.id].history.map(o=>({name:b.nameRu,...o})))
    .sort((a,b)=>Date.parse(b.timestampIso)-Date.parse(a.timestampIso)),[p.beaches,p.beach.id,all,p.posteriorsByBeachId]);
  return <>
    <h3>Сравнение с прошлыми днями</h3>
    <p>Высота волн по модели и отметки с пляжа. Для дней на границе периода учитываются только доступные часы.</p>
    <DayComparisonChart items={p.dayComparisons}/>
    <div className="row-tools"><h3>Наблюдения</h3>
      <button className="sheet-action" onClick={p.onOpenCheckIn}><MapPinPlus/>Я на пляже</button>
      <button className="sheet-action" aria-pressed={all} onClick={()=>setAll(!all)}>{all?'Только этот пляж':'Все пляжи'}</button>
    </div>
    {!observations.length&&<p>Пока нет отметок. Запишите, как выглядит море сейчас, чтобы уточнить расчёт.</p>}
    <div className="history-list apple-scroll">
      {observations.map(o=><div key={o.id} className="history-line">
        <span>{o.name}<small>{formatBangkokShortDate(o.timestampIso)} · {o.source==='user_checkin'?'Моя отметка':'Из чата'}</small></span>
        <span>{metres(o.observedHeightM)}<small>{formatObservedRegimeRu(o.observedRegime)}</small></span>
        <span>{num(o.predictedBeforeM,2)} → {metres(o.predictedAfterM)}<small>До и после</small></span>
      </div>)}
    </div>
    <h3>Свежий отчёт из чата</h3>
    <p>Вставьте сообщение за текущий час на русском или английском. Проверьте пляж и высоту перед сохранением.</p>
    <textarea aria-label="Сообщение из чата" rows={3} maxLength={1400} value={text}
      onChange={e=>{setText(e.target.value);setResult(null);}} placeholder="Например, на Най Харне волны по пояс, ветер слабый"/>
    {parsed&&<div className="row-tools">
      <p>{parsed.checkInPayload?parsed.summaryRu:'Укажите название пляжа и высоту волн.'}</p>
      <button className="sheet-action" disabled={!parsed.checkInPayload} onClick={report}>Учесть в прогнозе</button>
    </div>}
    {result&&<p role="status">Прогноз изменился с {num(result.beforeForecast.p50M,2)} до {metres(result.afterForecast.p50M)}.</p>}
  </>;
}

function GaugeCheck({beach}:{beach:BeachProfile}){
  const check={
    phuket_west:{report:gauge,place:'Ко Тапхао Ной',id:446},
    kolak:{report:koLak,place:'Ко Лак',id:174},
    bali_south:{report:benoa,place:'Беноа',id:2200},
  }[beach.tideStationId];
  if(!check)return null;
  const {report,place,id}=check;
  return <section className="verification">
    <h3>Уровень воды на станции {place}</h3>
    <p>За 2025 год доступно {report.adjusted.hours} почасовых наблюдений ({Math.round(100*report.coverage)}% года). После согласования нулей по 2024 году средняя абсолютная ошибка составила {num(report.adjusted.mae*100)} см. В 90% случаев расхождение было в пределах {num(report.adjusted.p90*100)} см.</p>
    {report===benoa&&<p>С января по октябрь 2026 года ошибка на {benoa.followup.adjusted.hours} наблюдениях составила {num(100*benoa.followup.adjusted.mae)} см. На соседних пляжах она может отличаться.</p>}
    <div className="check-sources"><a href={'https://psmsl.org/data/obtaining/stations/'+id+'.php'} target="_blank" rel="noreferrer">Станция {report.station}</a>
    <a target="_blank" rel="noreferrer" href={report.source}>Замеры UHSLC · CSV</a></div>
  </section>;
}

function Verification({beach}:{beach:BeachProfile}){
  const key=beach.region==='phuket'?'phuket':beach.region==='bali'&&beach.basin==='indian'?'bali':
    beach.id.startsWith('samui-')?'samui':null;
  if(!key)return <GaugeCheck beach={beach}/>;
  const water={phuket:'к западу от Пхукета',bali:'к югу от Бали',samui:'к востоку от Самуи'}[key];
  const {n,meanAbsoluteErrorM:scores}=comparisons[key].full;
  const models=[['Météo-France',scores.meteofrance_wave],['ECMWF',scores.ecmwf_wam025],['GFS',scores.ncep_gfswave025]] as const;
  const centimetres=(metres:number)=>num(100*metres,1)+' см';
  return <><section className="verification">
    <h3>Проверка в открытом море</h3>
    <p>Проверили архивные прогнозы Open-Meteo {water} по данным Sentinel-3A и 3B. С декабря 2025 по ноябрь 2026 года в выборку попали {n} пролётов. Для каждого взяли медиану замеров в пределах 55 км от контрольной точки.</p>
    <p>В таблице показана средняя абсолютная ошибка по высоте волн. У самого пляжа результат зависит от местного дна и попадания волн в бухту.</p>
    <table><thead><tr><th>Источник</th><th>На сутки</th><th>На трое суток</th></tr></thead>
      <tbody>{models.map(([name,values])=><tr key={name}><td>{name}</td>{values.map((v,i)=><td key={i}>{centimetres(v)}</td>)}</tr>)}</tbody>
    </table>
    <p>Для стандартного источника Open-Meteo ошибка составила {centimetres(scores.default[0])} и {centimetres(scores.default[1])} соответственно. Точность у кромки воды можно проверить по своим отметкам.</p>
    <div className="check-sources"><a href="https://open-meteo.com/en/docs/previous-runs-api" target="_blank" rel="noreferrer">Open-Meteo</a>
      <a target="_blank" rel="noreferrer" href="https://coastwatch.noaa.gov/cwn/products/along-track-significant-wave-height-wind-speed-and-sea-level-anomaly-multiple-altimeters.html">NOAA CoastWatch</a>
    </div>
  </section><GaugeCheck beach={beach}/></>;
}

function Model(p:AnalyticsDeckProps){
  const {forecast:f,posterior:m,calibrationMetrics:metrics}=p;
  const file=useRef<HTMLInputElement>(null);
  const [confirm,setConfirm]=useState<'all'|'beach'|'import'>();
  const [status,setStatus]=useState('');
  const [data,setData]=useState('');
  const download=()=>{
    const blob=new Blob([p.onExportModelJson()],{type:'application/json'});
    const link=document.createElement('a');
    link.href=URL.createObjectURL(blob);
    link.download='waveorbis-observations.json';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),1000);
  };
  const apply=()=>{
    if(confirm==='beach')p.onResetBeachPosterior(p.beach.id);
    if(confirm==='all')p.onResetAllPosteriors();
    if(confirm==='import')setStatus(p.onImportModelJson(data)?'Данные загружены.':'Не удалось прочитать модель. Прежние данные сохранены.');
    else setStatus('Наблюдения удалены.');
    setData('');
    setConfirm(undefined);
  };
  return <>
    <h3>От открытого моря до берега</h3>
    <p>Ориентация берега {p.beach.facingDeg}° · {formatBottomTypeRu(p.beach.bottomType)} · уклон {num(p.beach.tanBeta*100)}% · число Ирибаррена {num(f.iribarrenNumber,2)}.</p>
    <p>Берег и дороги взяты из OpenStreetMap, рельеф — из DeltaDTM и Mapzen. Шаг исходных высот около 30–40 м. Мелкие формы берега, валуны, подводный профиль и влияние островов оценочные.</p>
    <PhysicsWaterfallChart attribution={f.attribution} calibratedHeightM={f.p50M} rawPhysicsHeightM={f.rawPhysicsHeightM}/>
    <div className="two-sections">
      <div>
        <h3>Точность по вашим данным</h3>
        <p>Сравниваем прогноз до добавления каждой отметки с самой отметкой. Для проверки доступны {metrics.evaluatedCount} из {metrics.observationCount} наблюдений.</p>
        {metrics.evaluatedCount>0&&<dl>
          <dt>Средняя ошибка без поправок</dt><dd>{metres(metrics.rawMaeM)}</dd>
          <dt>С поправками</dt><dd>{metres(metrics.calibratedMaeM)}</dd>
          <dt>Изменение точности</dt><dd>{num(metrics.improvementPct)}%</dd>
          <dt>Попадание в интервал 80%</dt><dd>{num(metrics.ci80CoveragePct)}%</dd>
          <dt>Оценка Брайера</dt><dd>{num(metrics.brierScore,3)}</dd>
          <dt>Смещение</dt><dd>{metres(metrics.meanBiasM)}</dd>
        </dl>}
        <details><summary>Коэффициенты модели</summary>
          <dl>{POSTERIOR_WEIGHT_LABELS_RU.map((v,i)=><React.Fragment key={v.key}>
            <dt title={v.hintRu}>{v.labelRu}</dt>
            <dd>{num(m.weights[i],3)} ± {num(Math.sqrt(m.covariance[i][i]),3)}</dd>
          </React.Fragment>)}</dl>
          <p>Ровная поверхность при {num(m.cleanAlpha,1)} положительных и {num(m.cleanBeta,1)} отрицательных весах с учётом исходной оценки.</p>
        </details>
      </div>
      <div>
        <h3>Связанные пляжи</h3>
        <p>Влияние одной отметки ослабевает с расстоянием и разницей в направлении берега.</p>
        <dl>{p.spatialNeighbors.map(b=><React.Fragment key={b.beachId}><dt>{b.beachNameRu}</dt>
          <dd>{num(b.distanceKm)} км · вес {num(b.kernelWeight,2)}</dd></React.Fragment>)}</dl>
      </div>
    </div>
    <Verification beach={p.beach}/>
    <h3>Мои данные</h3>
    <p>Файл содержит локальную модель, ваши отметки и тексты добавленных сообщений.</p>
    <div className="row-tools">
      <button className="sheet-action" onClick={download}><Download/>Сохранить JSON</button>
      <button className="sheet-action" onClick={()=>file.current?.click()}><Upload/>Загрузить JSON</button>
      <input type="file" ref={file} hidden accept="application/json,.json" onChange={async e=>{
        const chosen=e.target.files?.[0];e.target.value='';
        if(chosen)try{setData(await chosen.text());setConfirm('import');}catch{setStatus('Не удалось открыть файл.');}
      }}/>
      <button className="sheet-action" onClick={()=>setConfirm('beach')}><RotateCcw/>Сбросить пляж</button>
      <button className="sheet-action" onClick={()=>setConfirm('all')}>Сбросить всё</button>
    </div>
    {confirm&&<div className="row-tools">
      <p>{confirm==='import'?'Заменить текущую модель данными файла?':confirm==='beach'?'Удалить отметки и поправки для этого пляжа?':'Удалить все наблюдения и поправки?'}</p>
      <button className="sheet-action" onClick={()=>setConfirm(undefined)}>Отмена</button>
      <button className="sheet-action" onClick={apply}>{confirm==='import'?'Заменить':'Удалить'}</button>
    </div>}
    {status&&<p role="status">{status}</p>}
  </>;
}

function Beaches(p:AnalyticsDeckProps){
  const ids=new Set(Object.values(p.posteriorsByBeachId).filter(b=>b.observationCount>0).map(b=>b.beachId));
  const forecast=p.forecastsByBeachId;
  const candidates=p.beaches.filter(b=>forecast[b.id]&&!forecast[b.id].raw.incomplete);
  const top=(type:'calm'|'surf')=>candidates.slice().sort((a,b)=>type==='calm'?
    forecast[a.id].p90M-forecast[b.id].p90M:forecast[b.id].surfScore01-forecast[a.id].surfScore01).slice(0,5);
  return <>
    <div className="sheet-map">
      <ThailandSatelliteMap beaches={p.beaches} forecastsByBeachId={forecast} selectedBeachId={p.beach.id}
        calibratedBeachIds={ids} activeRegion={p.activeRegion} onSelectBeach={p.onSelectBeach} onEnter3DBeach={p.onEnter3DBeach}/>
    </div>
    {candidates.length?<div className="two-sections">{(['calm','surf'] as const).map(type=><div key={type}>
      <h3>{type==='calm'?'Где волны ниже':'Для сёрфинга'}</h3>
      {top(type).map(b=><button className="rank-row" key={b.id} onClick={()=>p.onEnter3DBeach(b.id)}><span>{b.nameRu}</span><b>{metres(forecast[b.id].p50M)}</b><ChevronRight/></button>)}
    </div>)}</div>:<p>Сравнение появится, когда загрузятся данные с моря.</p>}
  </>;
}

export default function AnalyticsDeck(p:AnalyticsDeckProps){
  const scroll=useRef<HTMLDivElement>(null);
  return <>
    <div className="forecast-title">
      <h2>{p.beach.nameRu}</h2>
      <div className="forecast-tabs" role="group" aria-label="Разделы прогноза">
        {tabs.map(([id,text])=><button key={id} aria-pressed={p.activeTab===id}
          onClick={()=>{p.onTabChange(id);scroll.current?.scrollTo(0,0);}}>{text}</button>)}
      </div>
      <button className="dismiss" onClick={p.onClose} aria-label="Закрыть прогноз"><X/></button>
    </div>
    <div ref={scroll} className="forecast-content apple-scroll">
      {p.activeTab==='forecast'?<Conditions {...p}/>:p.activeTab==='compare'?<History {...p}/>:p.activeTab==='model'?<Model {...p}/>:<Beaches {...p}/>}
      <footer>
        <a href="https://open-meteo.com/en/docs/marine-weather-api">Open-Meteo</a>
        <a href="https://hydro.navy.mi.th/waterlaveltable">Таблицы приливов</a>
        <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>
        <a href="https://registry.opendata.aws/terrain-tiles/">Mapzen · USGS</a>
        <a href="https://doi.org/10.4121/21997565.v4">Рельеф переработан по DeltaDTM v1.1 · Maarten Pronk, 2024</a>
        <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0 · Copernicus WorldDEM-30 © DLR e.V. 2010–2014, © Airbus Defence and Space GmbH 2014–2018, EU &amp; ESA</a>
        <a href="https://esa-worldcover.org/en/data-access">© ESA WorldCover project 2021 · Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium</a>
        <span>NASA Blue Marble · Esri, Maxar, Earthstar Geographics</span>
      </footer>
    </div>
  </>;
}
