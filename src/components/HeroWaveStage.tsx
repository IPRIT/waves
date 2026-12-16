import { lazy, Suspense, useState, useEffect } from 'react';
import { ArrowDownToLine, ArrowUpFromLine, ChevronRight, CircleAlert, CircleHelp, Clock3, Eye, EyeOff, Flag, Globe2, Info, Scan, Thermometer, Waves, Wind, X } from 'lucide-react';
import type { BeachHourForecast, BeachPosterior, BeachProfile, CameraMode, PerformanceTelemetry,
  QualityTier, RegionId, LiveDataSource } from '../types/waves';
import { strandHistory } from '../visuals/ocean/strand';
import { depthAt, gridStep } from '../visuals/ocean/section';
import { WaveTrain,forecastSetup,surfHeight } from '../visuals/ocean/waveTrain';
import { currentHazard, quieterHours, swimming } from '../engine/conditions';
import { TIDE_STATIONS } from '../engine/tides';
import OceanCanvas3D from '../visuals/OceanCanvas3D';
import { formatBangkokDateTime, formatBangkokTime, formatTideStateRu,formatWindQualityRu } from './formatters';
import { useDescent } from './useDescent';
import TimeDock from './TimeDock';
import { WaveMeasure } from './WaveMeasure';
import { FlightPad } from './FlightPad';
const ThailandSatelliteMap = lazy(()=>import('../visuals/ThailandSatelliteMap'));

export type HeroStageMode='3d'|'satellite'|'split';

export interface HeroWaveStageProps {
  beach:BeachProfile;
  beaches:BeachProfile[];
  forecast:BeachHourForecast;
  forecastsByBeachId:Record<string,BeachHourForecast>;
  calibratedBeachIds:Set<string>;
  activeRegion:RegionId|'all';
  posterior?:BeachPosterior;
  timeline:BeachHourForecast[];
  selectedHourIndex:number;
  nowHourIndex:number;
  onSelectHourIndex:(idx:number)=>void;
  onSelectBeach:(beachId:string)=>void;
  onFlightBeach:(beachId:string)=>void;
  onPositionPick?:(point:{lng:number;lat:number}|null)=>void;
  onEnter3DBeach:(beachId:string)=>void;
  stageMode:HeroStageMode;
  cameraMode:CameraMode;
  onCameraModeChange:(mode:CameraMode)=>void;
  qualityTier:QualityTier;
  onPerformanceUpdate:(stats:PerformanceTelemetry)=>void;
  arrivalTrigger?:number;
  simulationActive?:boolean;
  onScrollToAnalytics:()=>void;
  source:LiveDataSource;
  fetchedAt:string|null;
  refreshing:boolean;
  onExit:(space:boolean)=>void;
  space:boolean;
  hidden:boolean;
  paused:boolean;
  onToggleHud:()=>void;
}

const cameras=[
  ['aerial','Дрон'],['shore','Берег'],['fly','Полёт'],['cross_section','Разрез'],
] as const;
const decimal=(n:number,digits=1)=>n.toFixed(digits).replace('.',',');

function DepthReadout({p}:{p:HeroWaveStageProps}){
  const train=new WaveTrain(forecastSetup(p.beach,p.forecast));
  return <div className="depth-readout mist hud">
    <strong>Глубина от кромки воды</strong>
    <div>{[3,10,25].map(d=><span key={d}>Через {d} м<b>≈ {decimal(depthAt(train,d))} м</b></span>)}</div>
    <small>Глубины оценочные. Сетка по высоте {gridStep(train)} м.</small>
  </div>;
}

function guidance(p:HeroWaveStageProps){
  const f=p.forecast;
  if(!p.simulationActive&&p.selectedHourIndex===p.nowHourIndex){
    const danger=currentHazard(p.posterior);
    if(danger)return danger;
  }
  return swimming(f,p.source,p.simulationActive);
}
function SwimInfo({p,close}:{p:HeroWaveStageProps;close:()=>void}){
  const f=p.forecast;
  const guide=guidance(p);
  const localHeight=surfHeight(forecastSetup(p.beach,f));
  const slot=!p.simulationActive?quieterHours(p.timeline,p.nowHourIndex):-1;
  const calmer=slot>=0?p.timeline[slot]:undefined;
  const station=TIDE_STATIONS[p.beach.tideStationId];
  useEffect(()=>{
    const key=(e:KeyboardEvent)=>{if(e.key==='Escape')close();};
    window.addEventListener('keydown',key);
    return ()=>window.removeEventListener('keydown',key);
  },[close]);
  return <div className="swim-back" onClick={close}>
    <aside className="mist swim-info glass-enter" role="dialog" aria-label="Условия для купания" onClick={e=>e.stopPropagation()}>
      <button className="dismiss" aria-label="Закрыть условия" onClick={close}><X/></button>
      <h2>{guide.title}</h2>
      <p>{guide.note}. {p.simulationActive?'Это пример волн при заданных параметрах.':guide.tone==='unknown'?'Не хватает морских или погодных данных.':f.verdictSummaryRu}</p>
      {!p.simulationActive&&guide.tone!=='unknown'&&<>
        <p>Ожидаемая высота у берега — {decimal(f.p50M,2)} м. Центральные 80% расчётных значений лежат в пределах {decimal(f.p10M,2)}–{decimal(f.p90M,2)} м. Отдельные гребни могут быть выше.</p>
        <p>{f.tide.state==='rising'||f.tide.state==='low_slack'?'Следующий максимум в '+formatBangkokTime(f.tide.nextHighIso):'Следующий минимум в '+formatBangkokTime(f.tide.nextLowIso)}. {p.beach.region==='bali'?'Уровень воды дан относительно условного нуля модели для района '+station.nameRu+'.':'Уровень воды дан относительно нуля станции '+station.nameRu+'.'} Глубина у берега зависит от рельефа дна.</p>
      </>}
      <p>Волна измеряется от ложбины до вершины. Число на экране показывает ожидаемую среднюю высоту самой высокой трети волн. Между сериями бывают паузы.</p>
      {localHeight-f.p50M>.05&&<p>На Пхукете в 3D усилены гребни у берега. Для этой сцены ориентир при обрушении — {decimal(localHeight)} м. Точная высота на пляже неизвестна.</p>}
      <div className="flag-info"><Flag/><p><b>При красном флаге не входите в воду.</b> Купайтесь только в разрешённой зоне под наблюдением спасателей. Приложение не видит флаги и локальные течения.</p></div>
      {calmer&&<button className="calm-link" onClick={()=>{p.onSelectHourIndex(slot);close();}}>
        <span>Когда волны слабее</span>
        <b>{formatBangkokDateTime(calmer.timeIso,p.timeline[p.nowHourIndex].timeIso)}–{formatBangkokTime(p.timeline[slot+2].timeIso)} · до {decimal(Math.max(...p.timeline.slice(slot,slot+3).map(row=>row.p50M)))} м</b>
        <ChevronRight/>
      </button>}
      <small>3D показывает пример прибоя. Положение гребней и профиль дна смоделированы. Прямой трансляции нет.</small>
      <div className="info-sources">
        <a href="https://www.tmd.go.th/en/warning-and-events/warning-storm">Метеослужба</a>
        <a href="https://thailand.go.th/public/visit-thailand-detail/001_04_060" target="_blank" rel="noreferrer">Правила на пляже</a>
        <a href="https://open-meteo.com/en/docs/marine-weather-api" target="_blank" rel="noreferrer">Open-Meteo</a>
        <a href="https://hydro.navy.mi.th/waterlaveltable" target="_blank" rel="noreferrer">Приливы</a>
      </div>
    </aside>
  </div>;
}

export default function HeroWaveStage(p:HeroWaveStageProps){
  const {beach,forecast:f,stageMode:mode,cameraMode:camera,simulationActive}=p;
  const {map,scene,view,opened,onInit}=useDescent(mode,beach,camera,p.space);
  const [detail,setDetail]=useState(false);
  const [ready,setReady]=useState(false);
  const fly=camera==='fly'&&mode!=='satellite';
  const cut=camera==='cross_section';
  const forecastVisible=!p.hidden&&!view.moving&&mode!=='satellite';
  const select=(next:CameraMode)=>{
    if(next===p.cameraMode)scene.current?.select(next);
    else p.onCameraModeChange(next);
  };
  const tide=formatTideStateRu(f.tide.state);
  const TideIcon=f.tide.rateMPerHr<0 ? ArrowDownToLine : ArrowUpFromLine;
  const guide=guidance(p);
  const StateIcon=guide.tone==='unknown'?CircleHelp:guide.tone==='low'?Info:CircleAlert;
  const refreshing=!simulationActive&&p.refreshing&&guide.tone==='unknown';
  const phaseLabel=simulationActive?'Уровень воды':tide.label;
  const mainTime=p.selectedHourIndex===p.nowHourIndex;
  return <section className={'stage '+(view.moving?'in-flight ':'')+(view.split?'split ':'')+(fly?'flying ':'')+
    (mode==='satellite'?'mapping ':'')+(cut?'section-camera ':'')+(p.hidden?'clean':'')} aria-label="Прогноз волн у берега">
    <div className="scene-layer" style={{visibility:view.water?'visible':'hidden'}}>
      <OceanCanvas3D forecasts={p.forecastsByBeachId} onFlightBeach={p.onFlightBeach} simulated={simulationActive}
        navigating={view.moving||view.split} history={strandHistory(beach,p.timeline,p.selectedHourIndex,f,!!simulationActive)} beach={beach} forecast={f} cameraMode={camera}
        qualityTier={p.qualityTier} onCameraModeChange={p.onCameraModeChange}
        onPerformanceUpdate={p.onPerformanceUpdate} sceneRef={scene} active={view.water}
        arrivalTrigger={p.arrivalTrigger} onExit={()=>p.onExit(false)} onReady={()=>setReady(true)}
        className="h-full w-full"/>
      {cut&&!p.hidden&&!view.moving&&view.water&&<WaveMeasure scene={scene}/>}
    </div>
    {opened&&<div className={'map-layer '+(view.map?'revealed':'')} inert={!view.map||view.moving}>
      <Suspense fallback={null}><ThailandSatelliteMap beaches={p.beaches} forecastsByBeachId={p.forecastsByBeachId}
        selectedBeachId={beach.id} calibratedBeachIds={p.calibratedBeachIds} activeRegion={p.activeRegion}
        onSelectBeach={p.onSelectBeach} onEnter3DBeach={p.onEnter3DBeach} onPositionPick={p.onPositionPick} controller={map}
        active={view.map} transferring={view.moving} split={view.split} onInit={onInit}
        clock={()=>scene.current?.clock} isInteractiveHero className="h-full w-full"/></Suspense>
    </div>}
    {!ready&&!view.map&&<div className="loading-view"><Waves/>{beach.nameRu}</div>}
    <div className="lightshield hud"/>
    {forecastVisible&&<div className="reading hud">
      <div className="wave-figure">
        <div>
          <div className="overview-label"><Waves/>{simulationActive?'Высота волны':f.raw.incomplete?'Оценка волн':'Волны у берега'}</div>
          <div className="height-value">{decimal(f.p50M,f.p50M>0&&f.p50M<.15?2:1)}<span>м</span></div>
        </div>
        <button className="swim" onClick={()=>setDetail(true)} aria-label="Условия для купания">
          <strong><StateIcon className={guide.tone}/>{refreshing?'Обновляем прогноз':guide.title}<ChevronRight/></strong>
          <span>{refreshing?'Пока видна сезонная оценка':guide.note}</span>
        </button>
      </div>
      <div className="metrics">
        <div><small><Clock3/>Период</small><span>{decimal(f.effectivePeriodS)} <b>с</b></span></div>
        <div title={'Ветер '+formatWindQualityRu(f.windQuality).short}>
          <small><Wind/>Ветер <i>{f.raw.missingWeather||f.windQuality==='calm'?'':formatWindQualityRu(f.windQuality).short}</i></small>
          <span>{f.raw.missingWeather?'—':<>{Math.round(f.raw.windSpeedKmh)} <b>км/ч</b></>}</span>
        </div>
        <div><small><TideIcon/>{phaseLabel}</small><span>{decimal(f.tide.heightM)} <b>м</b></span></div>
        {!f.raw.missingSst&&<div><small><Thermometer/>Вода</small><span>{Math.round(f.raw.seaSurfaceTempC)}<b> °C</b></span></div>}
      </div>
    </div>}
    {!view.moving&&mode!=='satellite'&&<>
      {cut&&<DepthReadout p={p}/>}
      {fly&&<FlightPad scene={scene} onHome={()=>select('aerial')}/>}
      <div className="camera-hud hud">
        <div className="segmented mist camera-switch" role="group" aria-label="Ракурс 3D-камеры">
          {cameras.map(([key,title])=><button type="button" aria-pressed={camera===key} key={key}
            onClick={()=>select(key)}>{title}</button>)}
        </div>
        <div className="view-buttons">
          <button className="mist round" aria-pressed={camera==='bay'} aria-label="Вся бухта сверху" title="Вся бухта сверху" onClick={()=>select(camera==='bay'?'aerial':'bay')}><Scan/></button>
          <button className="mist round" aria-label="Отлететь в космос" title="Отлететь в космос" onClick={()=>p.onExit(true)}><Globe2/></button>
          <button className="mist round" aria-label="Скрыть интерфейс" title="Скрыть интерфейс · H" onClick={p.onToggleHud}><EyeOff/></button>
        </div>
      </div>
      <div className="data-caption hud">
        {simulationActive?'Ручные параметры':p.refreshing?'Обновляем данные':p.source==='physical_fallback'?'Сезонная оценка':f.raw.incomplete?'Неполные данные':(mainTime?'Open-Meteo':'Модель Open-Meteo')+(p.fetchedAt?' · '+formatBangkokTime(p.fetchedAt,beach.region==='bali'):'')}
      </div>
    </>}
    {p.hidden&&<button className="reveal mist round" onClick={p.onToggleHud} aria-label="Показать интерфейс"><Eye/></button>}
    <TimeDock {...p} paused={p.paused||p.hidden||detail||view.moving}/>
    {detail&&<SwimInfo p={p} close={()=>setDetail(false)}/>}
  </section>;
}
