import { useEffect, useRef, useState } from 'react';
import {
  Box, Check, ChevronDown, Columns2, Compass, Ellipsis, Map as MapIcon,
  MapPin, MapPinPlus, RefreshCw, SlidersHorizontal, Sunrise, Waves,
} from 'lucide-react';
import type { BeachProfile, LiveDataSource, PerformanceTelemetry, QualityTier } from '../types/waves';
import { formatBangkokTime, formatDataSourceMeta, formatQualityTierRu } from './formatters';
import type { HeroStageMode } from './HeroWaveStage';

export interface NearestGpsState {
  status:'idle'|'locating'|'ready'|'denied'|'blocked'|'timeout'|'unavailable';
  beach:BeachProfile|null;
  distanceKm:number|null;
  manual?:boolean;
}

const locationErrors = {
  blocked:'В этом окне геолокация отключена. Откройте сайт в отдельной вкладке или укажите точку на карте.',
  denied:'Доступ к геопозиции закрыт. Разрешите его в браузере или укажите точку на карте.',
  timeout:'Не удалось определить место за 12 секунд. Повторите поиск или укажите точку на карте.',
  unavailable:'Устройство не передало координаты. Можно указать точку на карте.',
};

export interface HeaderBarProps {
  selectedBeach:BeachProfile;
  dataSource:LiveDataSource;
  fetchedAtIso:string|null;
  isRefreshing:boolean;
  onRefresh:()=>void;
  stageMode:HeroStageMode;
  onStageModeChange:(mode:HeroStageMode)=>void;
  beachDrawerOpen:boolean;
  onToggleBeachDrawer:()=>void;
  gpsState:NearestGpsState;
  onDetectGps:()=>void;
  onPickLocation:()=>void;
  onOpenNearest:(id:string)=>void;
  onOpenCheckIn:(beachId?:string)=>void;
  onOpenMorningBrief:()=>void;
  qualityTier:QualityTier;
  onQualityTierChange:(tier:QualityTier)=>void;
  perfTelemetry:PerformanceTelemetry|null;
  totalObservations:number;
  simulationActive:boolean;
  simulationWaveHeightM?:number;
  simSettingsOpen:boolean;
  onToggleSimSettings:()=>void;
  onResetSimulation:()=>void;
}

const modes = [
  {id:'3d',label:'3D',icon:Box},
  {id:'satellite',label:'Карта',icon:MapIcon},
  {id:'split',label:'Сплит',icon:Columns2},
] as const;
const quality:QualityTier[]=['auto','ultra','high','balanced','eco'];

export default function HeaderBar(p:HeaderBarProps){
  const [extra,setExtra]=useState(false);
  const options=useRef<HTMLDivElement>(null);
  const selected=p.selectedBeach;
  const source=formatDataSourceMeta(p.dataSource);
  const gps=p.gpsState;
  const near=!gps.manual && gps.beach && gps.distanceKm!==null && gps.distanceKm<=2;
  useEffect(()=>{
    if(!extra)return;
    const dismiss=(e:PointerEvent)=>{if(!options.current?.contains(e.target as Node))setExtra(false);};
    const esc=(e:KeyboardEvent)=>{if(e.key==='Escape')setExtra(false);};
    document.addEventListener('pointerdown',dismiss);
    document.addEventListener('keydown',esc);
    return ()=>{
      document.removeEventListener('pointerdown',dismiss);
      document.removeEventListener('keydown',esc);
    };
  },[extra]);
  return <header className="topline hud">
    <div className="location-tools">
      <span className="brand"><Waves strokeWidth={2.15}/>Waveorbis</span>
      <button className="place mist" onClick={p.onToggleBeachDrawer} aria-expanded={p.beachDrawerOpen}
        aria-label="Выбрать пляж" title={selected.nameRu+' · '+selected.regionNameRu}>
        <MapPin/><strong>{selected.nameRu}</strong><span>{selected.regionNameRu}</span><ChevronDown/>
      </button>
    </div>
    <div className="segmented modes mist" role="group" aria-label="Режим просмотра">
      {modes.map(({id,icon:Icon,label})=><button key={id} aria-label={label} aria-pressed={p.stageMode===id}
        onClick={()=>p.onStageModeChange(id)}><Icon/><span>{label}</span></button>)}
    </div>
    <div className="actions">
      <button className="mist check-in" onClick={()=>p.onOpenCheckIn(near?gps.beach!.id:selected.id)}>
        <MapPinPlus/>{near?'Отметить волны':'Я на пляже'}
      </button>
      <button className="mist round settings" onClick={p.onToggleSimSettings} aria-label="Настройки симуляции"
        aria-expanded={p.simSettingsOpen} title="Симуляция волн"><SlidersHorizontal/></button>
      <div className="options" ref={options}>
        <button className="mist round" onClick={()=>setExtra(!extra)} aria-expanded={extra}
          aria-label="Другие действия" title="Сводка, геолокация и качество"><Ellipsis/></button>
        {extra && <div className="mist extra glass-enter">
          <button onClick={()=>{setExtra(false);p.onOpenCheckIn(near?gps.beach!.id:selected.id);}}><MapPinPlus/>Я на пляже</button>
          <button onClick={p.onDetectGps} disabled={gps.status==='locating'}><Compass/>{gps.status==='locating'?'Ищем ближайший пляж':'Найти ближайший пляж'}</button>
          {gps.status!=='idle'&&gps.status!=='locating'&&gps.status!=='ready'&&<>
            <p role="status">{locationErrors[gps.status]}</p>
            <button onClick={()=>{setExtra(false);p.onPickLocation();}}><MapIcon/>Указать точку на карте</button>
            <button onClick={()=>{setExtra(false);p.onToggleBeachDrawer();}}><MapPin/>Выбрать из списка</button>
          </>}
          {gps.beach&&gps.distanceKm!==null&&<button onClick={()=>{setExtra(false);p.onOpenNearest(gps.beach!.id);}}>
            <MapPin/>{gps.beach.nameRu} · {gps.distanceKm.toFixed(1).replace('.',',')} км{gps.manual?' от точки':''}
          </button>}
          <button onClick={()=>{setExtra(false);p.onOpenMorningBrief();}}><Sunrise/>Утренняя сводка</button>
          <button onClick={p.onRefresh} disabled={p.isRefreshing}><RefreshCw className={p.isRefreshing?'animate-spin':''}/>Обновить прогноз</button>
          <p>{source.labelRu}{p.fetchedAtIso&&p.dataSource!=='physical_fallback'&&' · '+formatBangkokTime(p.fetchedAtIso,selected.region==='bali')}</p>
          <div className="quality-label">Качество 3D
            {p.perfTelemetry&&p.stageMode!=='satellite'&&<span>{p.perfTelemetry.fps} кадр/с · {formatQualityTierRu(p.perfTelemetry.activeTier)}</span>}
          </div>
          {quality.map(q=><button key={q} aria-pressed={p.qualityTier===q}
            onClick={()=>p.onQualityTierChange(q)}>{formatQualityTierRu(q)}{p.qualityTier===q&&<Check/>}</button>)}
        </div>}
      </div>
    </div>
    {p.simulationActive&&<button className="simulation-status mist" onClick={p.onResetSimulation}>
      Симуляция · {p.simulationWaveHeightM?.toFixed(1).replace('.',',')} м <span>Сбросить</span>
    </button>}
  </header>;
}
