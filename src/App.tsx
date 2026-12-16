import { isViewpoint } from './visuals/ocean/flight';
import { describeConditions } from './engine/conditions';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  BeachHourForecast,
  BeachPosterior,
  BeachProfile,
  CameraMode,
  CheckInInput,
  LearningUpdateResult,
  LiveDataSource,
  LiveSignalBundle,
  ParsedCommunitySignal,
  PerformanceTelemetry,
  QualityTier,
  RegionId,
  SimulationOverrides,
  WaveRegime,
  WindQuality,
} from './types/waves';
import {
  BEACHES,
  TIDE_STATIONS,
  applyBayesianObservation,
  computeBeachTimeline,
  computeCalibrationMetrics,
  computeSolarPosition,
  computeDayComparisons,
  exportPosteriorsJson,
  findNearestBeach,
  forecastBeachHour,
  getCalibratedBeachIds,
  getNeighborTransferLinks,
  haversineKm,
  importPosteriorsJson,
  loadPosteriors,
  normalCdf,
  resetAllPosteriors,
  resetBeachPosterior,
} from './engine';
import {
  fetchAllBeachesSignals,
  findCurrentHourIndex,
  generatePhysicalFallback,
  getCachedBeachSignals,
} from './data/liveApi';
import './stage.css';
import HeaderBar, { type NearestGpsState } from './components/HeaderBar';
import BeachSidebar, { type BeachSortMode } from './components/BeachSidebar';
import HeroWaveStage, { type HeroStageMode } from './components/HeroWaveStage';
import type {
  AnalyticsTabId,
  SpatialNeighborInfo,
} from './components/AnalyticsDeck';
const AnalyticsDeck=React.lazy(()=>import('./components/AnalyticsDeck'));
import CheckInModal from './components/CheckInModal';
import MorningBriefModal from './components/MorningBriefModal';
import SimulationSettingsPopover from './components/SimulationSettingsPopover';

function clampVal(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function angularDiff(a: number, b: number): number {
  const diff = Math.abs((((a - b) % 360) + 540) % 360 - 180);
  return diff;
}

function buildBangkokIsoWithHour(baseIso: string, hourOfDay: number): string {
  const baseDate = new Date(baseIso);
  const safeDate = Number.isNaN(baseDate.getTime()) ? new Date() : baseDate;
  const dayStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: baseIso.endsWith('+08:00')?'Asia/Makassar':'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(safeDate);
  const wrapped = ((hourOfDay % 24) + 24) % 24;
  const totalMinutes = Math.round(wrapped * 60);
  const hh = Math.floor(totalMinutes / 60) % 24;
  const mm = totalMinutes % 60;
  return `${dayStr}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00${baseIso.endsWith('+08:00')?'+08:00':'+07:00'}`;
}

function synthesizeSimulatedForecast(
  beach: BeachProfile,
  base: BeachHourForecast,
  overrides: SimulationOverrides,
): BeachHourForecast {
  if (!overrides.enabled) return base;

  const waveH = clampVal(overrides.waveHeightM ?? base.p50M, 0, 18);
  const periodS = clampVal(overrides.periodS ?? base.effectivePeriodS, 3, 24);
  const swellDir = ((overrides.swellDirectionDeg ?? base.effectiveDirectionDeg) % 360 + 360) % 360;
  const windKmh = clampVal(overrides.windSpeedKmh ?? base.raw.windSpeedKmh, 0, 110);
  const windDir = ((overrides.windDirectionDeg ?? base.raw.windDirectionDeg) % 360 + 360) % 360;
  const station=TIDE_STATIONS[beach.tideStationId];
  const tideM = clampVal(overrides.tideHeightM ?? base.tide.heightM, 0, Math.max(station.refMaxM,base.tide.heightM,3.2));
  const cloudPct = clampVal(overrides.cloudCoverPct ?? base.raw.cloudCoverPct, 0, 100);
  const rainMm = clampVal(overrides.precipitationMm ?? base.raw.precipitationMm, 0, 40);
  const changedSky=overrides.cloudKind!==undefined || overrides.cloudCoverPct!==undefined ||
    overrides.hourOfDay!==undefined || overrides.precipitationMm!==undefined;
  const timeIso =
    overrides.hourOfDay !== undefined
      ? buildBangkokIsoWithHour(base.timeIso, overrides.hourOfDay)
      : base.timeIso;

  // Deep-water wavelength & surf similarity (Iribarren number)
  const L0 = 1.5613 * periodS * periodS;
  const iribarren = beach.tanBeta / Math.sqrt(Math.max(0.02, waveH) / Math.max(1, L0));
  const wavePowerKwM = Math.round(0.4906 * waveH * waveH * periodS * 10) / 10;

  // Wind direction relative to beach outward normal
  const windRel = angularDiff(windDir, beach.facingDeg);
  let windQuality: WindQuality = 'cross';
  if (windKmh < 6) windQuality = 'calm';
  else if (windRel >= 135) windQuality = 'offshore';
  else if (windRel >= 100) windQuality = 'cross_off';
  else if (windRel <= 55) windQuality = 'onshore';

  // Physical wave regime classification
  let regime: WaveRegime = 'spilling';
  if (waveH < 0.18 && windKmh < 14) regime = 'glassy';
  else if (waveH < 0.35 && windKmh < 22) regime = 'ripple';
  else if (waveH >= 6.0) regime = 'plunging';
  else if (windKmh >= 34 && periodS < 9.5 && windQuality === 'onshore') regime = 'chop';
  else if (iribarren >= 2.2) regime = 'surging';
  else if (iribarren >= 0.48 || waveH >= 1.4) regime = 'plunging';
  else regime = 'spilling';

  const surfaceScore01 = clampVal(
    windQuality === 'offshore' || windQuality === 'calm'
      ? 0.92 - windKmh * 0.004
      : 0.72 - windKmh * 0.011,
    0.08,
    0.98,
  );
  const ripRisk01 = clampVal(beach.ripCurrentBase * 0.5 + waveH * 0.28 + windKmh * 0.004, 0.04, 1.0);
  const swimSafety01 = clampVal(1.0 - waveH * 0.34 - ripRisk01 * 0.35 - windKmh * 0.005, 0.0, 0.99);
  const surfScore01 =
    waveH >= 5.0
      ? 0.12
      : clampVal(
          Math.exp(-Math.pow((waveH - 1.55) / 1.25, 2)) * (0.45 + 0.55 * surfaceScore01),
          0.02,
          0.99,
        );

  const spreadFrac = waveH < 0.3 ? 0.18 : 0.12;
  const p10M = Math.max(0, Math.round(waveH * (1 - spreadFrac) * 100) / 100);
  const p25M = Math.max(0, Math.round(waveH * (1 - spreadFrac * 0.5) * 100) / 100);
  const p50M = Math.round(waveH * 100) / 100;
  const p75M = Math.round(waveH * (1 + spreadFrac * 0.5) * 100) / 100;
  const p90M = Math.round(waveH * (1 + spreadFrac) * 100) / 100;

  // Exact log-normal class probabilities using engine's normalCdf (strictly summing to 100%)
  const simSigma = 0.08;
  const mu = Math.log(waveH + 0.05);
  const cdfAt = (h: number) => normalCdf((Math.log(h + 0.05) - mu) / simSigma);
  const pFlat = waveH <= 0.01 ? 100 : Math.round(cdfAt(0.25) * 100);
  const pSmall = Math.round(Math.max(0, cdfAt(0.6) - cdfAt(0.25)) * 100);
  const pMod = Math.round(Math.max(0, cdfAt(1.2) - cdfAt(0.6)) * 100);
  const pLarge = Math.round(Math.max(0, cdfAt(2.0) - cdfAt(1.2)) * 100);
  const flatPct = clampVal(pFlat, 0, 100);
  const smallPct = clampVal(pSmall, 0, 100 - flatPct);
  const moderatePct = clampVal(pMod, 0, 100 - flatPct - smallPct);
  const largePct = clampVal(pLarge, 0, 100 - flatPct - smallPct - moderatePct);
  const heavyPct = Math.max(0, 100 - flatPct - smallPct - moderatePct - largePct);
  const wavePresentPct = clampVal(100 - flatPct, 0, 100);

  const { verdictTitleRu, verdictSummaryRu } = describeConditions(
    p50M, periodS, regime, windQuality, windKmh, ripRisk01,
  );

  return {
    ...base,
    tsunami: overrides.tsunami === true,
    solarElevationDeg:computeSolarPosition(beach.lat,beach.lon,timeIso).elevationDeg,
    timeIso,
    raw: {
      ...base.raw,
      timeIso,
      missingWeather:false,missingGust:false,trackedSwell:undefined,
      waveHeightM: p50M,
      wavePeriodS: periodS,
      waveDirectionDeg: swellDir,
      swellHeightM: p50M,
      swellPeriodS: periodS,
      swellDirectionDeg: swellDir,
      windWaveHeightM: Math.round(Math.min(p50M * 0.45, (windKmh / 60) * 1.4) * 100) / 100,
      windSpeedKmh: windKmh,
      windGustsKmh: Math.round(windKmh * 1.28),
      windDirectionDeg: windDir,
      cloudCoverPct: cloudPct,
      ...(changedSky?{cloudKind:overrides.cloudKind,missingClouds:false,cloudLowPct:undefined,cloudMidPct:undefined,cloudHighPct:undefined,
        visibilityM:undefined,beamWm2:undefined,diffuseWm2:undefined,weatherCode:undefined}:{}),
      ...(overrides.windSpeedKmh!==undefined||overrides.windDirectionDeg!==undefined
        ?{cloudDirectionDeg:windDir,cloudSpeedKmh:windKmh,
          cloudMidSpeedKmh:undefined,cloudMidDirectionDeg:undefined,
          cloudHighSpeedKmh:undefined,cloudHighDirectionDeg:undefined}:{}),
      precipitationMm: rainMm,
    },
    tide: {
      ...base.tide,
      timeIso,
      heightM: tideM,
      normalized01: clampVal((tideM-station.refMinM)/(station.refMaxM-station.refMinM), 0, 1),
    },
    rawPhysicsHeightM: p50M,
    calibratedHeightM: p50M,
    p10M,
    p25M,
    p50M,
    p75M,
    p90M,
    sigmaLog: 0.08,
    effectivePeriodS: periodS,
    effectiveDirectionDeg: swellDir,
    iribarrenNumber: Math.round(iribarren * 100) / 100,
    regime,
    wavePowerKwM,
    windQuality,
    surfaceScore01,
    surfScore01,
    swimSafety01,
    ripRisk01,
    probabilities: {
      wavePresentPct,
      flatPct,
      smallPct,
      moderatePct,
      largePct,
      heavyPct,
      cleanSurfacePct: Math.round(surfaceScore01 * 100),
      surfablePct: Math.round(surfScore01 * 100),
      swimSafePct: Math.round(swimSafety01 * 100),
    },
    verdictTitleRu,
    verdictSummaryRu,
    confidence01: 0.99,
  };
}

function buildInitialSignalBundles(): Record<string, LiveSignalBundle> {
  const bundles: Record<string, LiveSignalBundle> = {};
  const refDate = new Date();
  for (const beach of BEACHES) {
    const cached = getCachedBeachSignals(beach.id);
    bundles[beach.id] = cached ?? generatePhysicalFallback(beach, refDate);
  }
  return bundles;
}

const params=new URLSearchParams(location.search);
const DEFAULT_BEACH_ID=BEACHES.find(b=>b.id===params.get('beach'))?.id??'nai-harn';
const initialView=params.get('view');
const hourPreset=params.get('hour');

// A shared scenario is always marked as a manual simulation. Invalid or
// omitted inputs must never replace a forecast by zero.
function scenarioFromLink():SimulationOverrides {
  const values:SimulationOverrides={enabled:false};
  for(const [param,field,min,max] of [
    ['height','waveHeightM',0,18],['period','periodS',3,24],['tide','tideHeightM',0,6],
    ['wind','windSpeedKmh',0,110],['clouds','cloudCoverPct',0,100],['rain','precipitationMm',0,40],
  ] as const){
    const value=params.get(param)?.trim();
    if(value&&/^\d+(?:[.,]\d+)?$/.test(value)){
      const n=Number(value.replace(',','.'));
      if(n>=min && n<=max){values.enabled=true;values[field]=n;}
    }
  }
  return values;
}

export const App: React.FC = () => {
  // Core signal & Bayesian state (0ms instant boot from cache/fallback, then live Open-Meteo hydration)
  const [bundlesByBeachId, setBundlesByBeachId] = useState<Record<string, LiveSignalBundle>>(
    buildInitialSignalBundles,
  );
  const [posteriorsByBeachId, setPosteriorsByBeachId] = useState<Record<string, BeachPosterior>>(() =>
    loadPosteriors(BEACHES),
  );
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Navigation & UI state
  const [selectedBeachId, setSelectedBeachId] = useState<string>(DEFAULT_BEACH_ID);
  const [activeRegion, setActiveRegion] = useState<RegionId | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortMode, setSortMode] = useState<BeachSortMode>('calm_swim');
  const [beachDrawerOpen, setBeachDrawerOpen] = useState(false);

  // Full-screen ocean, camera and adaptive render budget.
  const [space,setSpace]=useState(false);
  const [hidden,setHidden]=useState(false);
  const [stageMode, setStageMode] = useState<HeroStageMode>('3d');
  const [cameraMode, setCameraMode] = useState<CameraMode>(initialView==='shore'||initialView==='cross_section'||initialView==='bay'||initialView==='fly'?initialView:isViewpoint(initialView)?'fly':'aerial');
  const [qualityTier, setQualityTier] = useState<QualityTier>('auto');
  const [perfTelemetry, setPerfTelemetry] = useState<PerformanceTelemetry | null>(null);
  const [arrivalTrigger, setArrivalTrigger] = useState(0);
  const [activeTab, setActiveTab] = useState<AnalyticsTabId>('forecast');

  // Time scrubber state expressed as offset in hours from current hour ("СЕЙЧАС")
  const [hourOffsetFromNow, setHourOffsetFromNow] = useState<number>(()=>hourPreset&&/^([01]?\d|2[0-3])$/.test(hourPreset)?Number(hourPreset)-(new Date().getUTCHours()+(DEFAULT_BEACH_ID.startsWith('bali-')?8:7))%24:0);

  // Modals, Simulation Sandbox & GPS state
  const [checkInModalOpen, setCheckInModalOpen] = useState(false);
  const [checkInInitialBeachId, setCheckInInitialBeachId] = useState<string>(DEFAULT_BEACH_ID);
  const [morningBriefOpen, setMorningBriefOpen] = useState(false);
  const [simSettingsOpen, setSimSettingsOpen] = useState(false);
  const [simulationOverrides, setSimulationOverrides] = useState<SimulationOverrides>(scenarioFromLink);
  const [userCoords, setUserCoords] = useState<{ lat: number; lon: number } | null>(null);
  const [pickingLocation,setPickingLocation]=useState(false);
  const [gpsState, setGpsState] = useState<NearestGpsState>({
    status: 'idle',
    beach: null,
    distanceKm: null,
  });

  useEffect(()=>{
    const key=(e:KeyboardEvent)=>{
      if(e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey ||
        (e.target instanceof HTMLElement && (e.target.isContentEditable||/INPUT|TEXTAREA|SELECT/.test(e.target.tagName))))return;
      if(e.key==='Escape'){
        setPickingLocation(false);
        setHidden(false);setSimSettingsOpen(false);setBeachDrawerOpen(false);
        setCheckInModalOpen(false);setMorningBriefOpen(false);openDetails(false);
        return;
      }
      if(e.code==='KeyH' && stageMode!=='satellite'&&!document.querySelector('[role=dialog]'))setHidden(v=>!v);
    };
    window.addEventListener('keydown',key);
    return ()=>window.removeEventListener('keydown',key);
  },[stageMode]);
  const [detailsOpen,openDetails]=useState(false);

  // Refresh both feeds and advance the selected local hour across timezones.
  const pending=useRef(false);
  const loadLiveSignals = useCallback(async (forceRefresh = false) => {
    if(pending.current)return;
    pending.current=true;
    setIsRefreshing(true);
    try {
      const liveBundles = await fetchAllBeachesSignals(BEACHES, { forceRefresh });
      setBundlesByBeachId((prev) => ({ ...prev, ...liveBundles }));
    } catch {
      // Fallback already populated
    } finally {
      pending.current=false;
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const refresh=()=>{
      if(!document.hidden)void loadLiveSignals(false);
    };
    refresh();
    const timer=setInterval(refresh,20*60*1000);
    // Keep an open tab current across the hour even if it is never focused.
    let boundary=0;
    const schedule=()=>{
      boundary=window.setTimeout(()=>{refresh();schedule();},3600000-Date.now()%3600000+1300);
    };
    schedule();
    window.addEventListener('online',refresh);
    document.addEventListener('visibilitychange',refresh);
    return ()=>{
      clearInterval(timer);clearTimeout(boundary);
      window.removeEventListener('online',refresh);
      document.removeEventListener('visibilitychange',refresh);
    };
  }, [loadLiveSignals]);

  const selectedBeach = useMemo(
    () => BEACHES.find((b) => b.id === selectedBeachId) ?? BEACHES[0],
    [selectedBeachId],
  );

  const selectedBundle = bundlesByBeachId[selectedBeach.id];
  const selectedPosterior = posteriorsByBeachId[selectedBeach.id];

  // Full 14-day hourly forecast timeline for the currently selected beach
  const selectedTimeline = useMemo(() => {
    if (!selectedBundle) return [];
    return computeBeachTimeline(selectedBeach, selectedBundle.hourly, selectedPosterior);
  }, [selectedBeach, selectedBundle, selectedPosterior]);

  const nowHourIndex = useMemo(() => {
    if (!selectedBundle) return 0;
    return findCurrentHourIndex(selectedBundle.hourly);
  }, [selectedBundle]);

  const selectedHourIndex = useMemo(() => {
    const maxIdx = Math.max(0, selectedTimeline.length - 1);
    return Math.max(0, Math.min(maxIdx, nowHourIndex + hourOffsetFromNow));
  }, [selectedTimeline.length, nowHourIndex, hourOffsetFromNow]);

  const liveActiveForecast = selectedTimeline[selectedHourIndex] ?? selectedTimeline[nowHourIndex];

  const activeForecast = useMemo(() => {
    if (!liveActiveForecast) return liveActiveForecast;
    if (!simulationOverrides.enabled) return liveActiveForecast;
    return synthesizeSimulatedForecast(selectedBeach, liveActiveForecast, simulationOverrides);
  }, [liveActiveForecast, selectedBeach, simulationOverrides]);

  // Keep the same instant when comparing beaches in different local time zones.
  const forecastsByBeachId = useMemo(() => {
    const map: Record<string, BeachHourForecast> = {};
    for (const beach of BEACHES) {
      if (beach.id === selectedBeach.id && activeForecast) {
        map[beach.id] = activeForecast;
        continue;
      }
      const bundle = bundlesByBeachId[beach.id];
      if (!bundle || bundle.hourly.length === 0) continue;
      const baseNowIdx = findCurrentHourIndex(bundle.hourly);
      const targetIdx = Math.max(
        0,
        Math.min(bundle.hourly.length - 1, baseNowIdx + hourOffsetFromNow),
      );
      const raw = bundle.hourly[targetIdx];
      map[beach.id] = forecastBeachHour(beach, raw, posteriorsByBeachId[beach.id]);
    }
    return map;
  }, [bundlesByBeachId, posteriorsByBeachId, hourOffsetFromNow, selectedBeach.id, activeForecast]);

  const { activeDataSource, latestFetchedAtIso } = useMemo<{
    activeDataSource: LiveDataSource;
    latestFetchedAtIso: string | null;
  }>(() => {
    const sb = bundlesByBeachId[selectedBeach.id];
    if (sb) {
      return { activeDataSource: sb.dataSource, latestFetchedAtIso: sb.fetchedAtIso };
    }
    return { activeDataSource: 'physical_fallback', latestFetchedAtIso: null };
  }, [bundlesByBeachId, selectedBeach.id]);

  const observedForecasts=useMemo(()=>{
    if(!morningBriefOpen&&!checkInModalOpen)return {};
    const forecasts:Record<string,BeachHourForecast>={};
    for(const beach of BEACHES){
      const hourly=bundlesByBeachId[beach.id].hourly;
      const signal=hourly[findCurrentHourIndex(hourly)];
      if(signal)forecasts[beach.id]=forecastBeachHour(beach,signal,posteriorsByBeachId[beach.id]);
    }
    return forecasts;
  },[morningBriefOpen,checkInModalOpen,bundlesByBeachId,posteriorsByBeachId]);

  const dayComparisons = useMemo(() => {
    const refIso = selectedTimeline[nowHourIndex]?.timeIso;
    return computeDayComparisons(selectedTimeline, selectedPosterior, refIso);
  }, [selectedTimeline, selectedPosterior, nowHourIndex]);

  const calibrationMetrics = useMemo(
    () => computeCalibrationMetrics(posteriorsByBeachId),
    [posteriorsByBeachId],
  );

  const calibratedBeachIds = useMemo(
    () => getCalibratedBeachIds(posteriorsByBeachId),
    [posteriorsByBeachId],
  );

  const spatialNeighbors = useMemo<SpatialNeighborInfo[]>(() => {
    const links = getNeighborTransferLinks(selectedBeach.id, BEACHES);
    const byId = new Map(BEACHES.map((b) => [b.id, b]));
    return links.slice(0, 6).map((link) => {
      const targetBeach = byId.get(link.beachId);
      const p = posteriorsByBeachId[link.beachId];
      return {
        beachId: link.beachId,
        beachNameRu: link.beachNameRu,
        regionNameRu: targetBeach?.regionNameRu ?? '',
        distanceKm: link.distanceKm,
        kernelWeight: link.kernelWeight,
        observationCount: p?.observationCount ?? 0,
        indirectTransferCount: p?.indirectTransferCount ?? 0,
      };
    });
  }, [selectedBeach.id, posteriorsByBeachId]);

  const regionCounts = useMemo(() => {
    const counts: Record<RegionId | 'all', number> = {
      all: BEACHES.length,
      phuket: 0,
      khaolak_krabi: 0,
      andaman_islands: 0,
      samui_gulf: 0,
      huahin_west: 0,
      east_gulf: 0,
      bali:0,
    };
    for (const b of BEACHES) {
      counts[b.region] += 1;
    }
    return counts;
  }, []);

  const filteredBeaches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return BEACHES.filter((b) => {
      if (activeRegion !== 'all' && b.region !== activeRegion) return false;
      if (!q) return true;
      return (
        b.nameRu.toLowerCase().includes(q) ||
        b.nameEn.toLowerCase().includes(q) ||
        b.regionNameRu.toLowerCase().includes(q) ||
        b.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [activeRegion, searchQuery]);

  const distancesByBeachId = useMemo(() => {
    const coords=userCoords;
    if (!coords) return {};
    const dists: Record<string, number> = {};
    for (const b of BEACHES) {
      dists[b.id] = haversineKm(coords.lat, coords.lon, b.lat, b.lon);
    }
    return dists;
  }, [userCoords]);

  const locate = useCallback((lat:number,lon:number,manual=false) => {
    const nearest = findNearestBeach(lat,lon,BEACHES);
    setUserCoords({lat,lon});
    setGpsState({status:'ready',beach:nearest.beach,distanceKm:nearest.distanceKm,manual});
    setSortMode('nearest');
    setActiveRegion('all');
    setSearchQuery('');
    if(manual)setBeachDrawerOpen(true);
  }, []);

  const handleDetectGps = useCallback(() => {
    if(gpsState.status==='locating')return;
    const failed=(status:'blocked'|'denied'|'unavailable'|'timeout')=>{
      setGpsState({status,beach:null,distanceKm:null});
      setUserCoords(null);
    };
    const policy=(document as Document & {permissionsPolicy?: {allowsFeature:(key:string)=>boolean};
      featurePolicy?: {allowsFeature:(key:string)=>boolean}});
    if((policy.permissionsPolicy??policy.featurePolicy)?.allowsFeature('geolocation')===false){
      failed('blocked');
      return;
    }
    if (!window.isSecureContext || !navigator.geolocation) {
      failed('unavailable');
      return;
    }
    setGpsState({status:'locating',beach:null,distanceKm:null});
    try{
      navigator.geolocation.getCurrentPosition(
        ({coords})=>locate(coords.latitude,coords.longitude),
        err=>failed(err.code===1?'denied':err.code===3?'timeout':'unavailable'),
        {enableHighAccuracy:false,timeout:12000,maximumAge:120000},
      );
    }catch{
      failed('unavailable');
    }
  },[gpsState.status,locate]);

  const handleSelectBeach = useCallback((beachId: string) => {
    setSelectedBeachId(beachId);
    setSearchQuery('');
    setBeachDrawerOpen(false);
    setCameraMode('aerial');
  }, []);

  const handleEnter3DBeach = useCallback((beachId: string) => {
    openDetails(false);
    setSelectedBeachId(beachId);
    setStageMode('3d');
    setCameraMode('aerial');
    setSpace(false);
    setArrivalTrigger((n) => n + 1);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleSelectHourIndex = useCallback(
    (idx: number) => {
      setHourOffsetFromNow(idx - nowHourIndex);
      setSimulationOverrides((prev) =>
        prev.enabled && prev.hourOfDay !== undefined ? { ...prev, hourOfDay: undefined } : prev,
      );
    },
    [nowHourIndex],
  );

  const handleOpenCheckIn = useCallback(
    (beachId?: string) => {
      setCheckInInitialBeachId(beachId ?? selectedBeachId);
      setCheckInModalOpen(true);
    },
    [selectedBeachId],
  );

  const handleSubmitCheckIn = useCallback(
    (input: CheckInInput): LearningUpdateResult | null => {
      const bundle = bundlesByBeachId[input.beachId];
      if (!bundle || bundle.hourly.length === 0) return null;
      // A report describes the time of observation, even if the viewer
      // is scrubbing tomorrow or running the manual storm scenario.
      const observedAt=input.timestampIso?new Date(input.timestampIso):new Date();
      const rawSignal = bundle.hourly[findCurrentHourIndex(bundle.hourly,observedAt)];

      const { nextStore, result } = applyBayesianObservation(
        posteriorsByBeachId,
        {
          ...input,
          timestampIso: observedAt.toISOString(),
        },
        rawSignal,
        {
          beaches: BEACHES,
          nowIso: observedAt.toISOString(),
          persist: true,
        },
      );

      setPosteriorsByBeachId(nextStore);
      return result;
    },
    [bundlesByBeachId, posteriorsByBeachId],
  );

  const handleApplyCommunitySignal = useCallback(
    (parsed: ParsedCommunitySignal): LearningUpdateResult | null => {
      if (!parsed.checkInPayload) return null;
      return handleSubmitCheckIn({
        ...parsed.checkInPayload,
        source: 'community_signal',
      });
    },
    [handleSubmitCheckIn],
  );

  const handleExportModelJson = useCallback(
    () => exportPosteriorsJson(posteriorsByBeachId),
    [posteriorsByBeachId],
  );

  const handleImportModelJson = useCallback((jsonText: string): boolean => {
    try {
      const imported = importPosteriorsJson(jsonText, BEACHES, true);
      setPosteriorsByBeachId(imported);
      return true;
    } catch {
      return false;
    }
  }, []);

  const handleResetBeachPosterior = useCallback((beachId: string) => {
    setPosteriorsByBeachId((prev) => resetBeachPosterior(prev, beachId, true));
  }, []);

  const handleResetAllPosteriors = useCallback(() => {
    setPosteriorsByBeachId(resetAllPosteriors(BEACHES, true));
  }, []);

  const handleOverrides=useCallback((next:SimulationOverrides)=>{
    if(next.presetId==='mega_tsunami'||((next.waveHeightM??0)>=4&&(simulationOverrides.waveHeightM??0)<4))setCameraMode('aerial');
    setSimulationOverrides(next);
  },[simulationOverrides.waveHeightM]);

  const handleResetSimulation = useCallback(() => {
    setCameraMode('aerial');
    setSimulationOverrides({ enabled: false });
    setHourOffsetFromNow(0);
    const url=new URL(location.href);
    for(const key of ['height','period','tide','wind','rain','clouds','view','hour'])url.searchParams.delete(key);
    url.searchParams.set('beach',selectedBeachId);
    window.history.replaceState(window.history.state,'',url);
  }, [selectedBeachId]);

  const handleScrollToAnalytics = useCallback(() => {
    setActiveTab('forecast');
    openDetails(true);
  }, []);

  return (
    <div className="relative min-h-dvh w-full overflow-x-clip bg-[#090c10] text-white selection:bg-white/25 selection:text-white">
      {/* Minimal Spatial Floating Top HUD over Fullscreen Ocean / Satellite Map */}
      {!hidden&&<HeaderBar
        selectedBeach={selectedBeach}
        dataSource={activeDataSource}
        fetchedAtIso={latestFetchedAtIso}
        isRefreshing={isRefreshing}
        onRefresh={() => void loadLiveSignals(true)}
        stageMode={stageMode}
        onStageModeChange={next=>{setPickingLocation(false);setSpace(false);setStageMode(next);if(next==='3d'&&stageMode!=='3d')setCameraMode('aerial');}}
        beachDrawerOpen={beachDrawerOpen}
        onToggleBeachDrawer={() => setBeachDrawerOpen((o) => !o)}
        gpsState={gpsState}
        onDetectGps={handleDetectGps}
        onPickLocation={()=>{setSpace(false);setPickingLocation(true);setStageMode('satellite');}}
        onOpenNearest={handleEnter3DBeach}
        onOpenCheckIn={handleOpenCheckIn}
        onOpenMorningBrief={() => setMorningBriefOpen(true)}
        qualityTier={qualityTier}
        onQualityTierChange={setQualityTier}
        perfTelemetry={perfTelemetry}
        totalObservations={calibrationMetrics.observationCount}
        simulationActive={simulationOverrides.enabled}
        simulationWaveHeightM={activeForecast?.p50M}
        simSettingsOpen={simSettingsOpen}
        onToggleSimSettings={() => setSimSettingsOpen((o) => !o)}
        onResetSimulation={handleResetSimulation}
      />}

      {/* Discreet Borderless Apple Simulation Settings Popover (supports 0m glassy .. 18m mega-tsunami!) */}
      {liveActiveForecast && (
        <SimulationSettingsPopover
          isOpen={simSettingsOpen}
          onClose={() => setSimSettingsOpen(false)}
          beach={selectedBeach}
          liveForecast={liveActiveForecast}
          overrides={simulationOverrides}
          onChangeOverrides={handleOverrides}
          onResetToLive={handleResetSimulation}
        />
      )}

      {/* Borderless Frosted Liquid Glass Beach Popover/Drawer (opens from top-left beach pill) */}
      <BeachSidebar
        isOpen={beachDrawerOpen}
        onClose={() => setBeachDrawerOpen(false)}
        beaches={filteredBeaches}
        forecastsByBeachId={forecastsByBeachId}
        posteriorsByBeachId={posteriorsByBeachId}
        selectedBeachId={selectedBeach.id}
        onSelectBeach={handleSelectBeach}
        searchQuery={searchQuery}
        onSearchChange={query=>{setSearchQuery(query);if(query.trim())setActiveRegion('all');}}
        activeRegion={activeRegion}
        onRegionChange={setActiveRegion}
        regionCounts={regionCounts}
        sortMode={sortMode}
        onSortModeChange={setSortMode}
        distancesByBeachId={distancesByBeachId}
        dataSource={activeDataSource}
        fetchedAtIso={latestFetchedAtIso}
        isRefreshing={isRefreshing}
        onRefresh={() => void loadLiveSignals(true)}
      />

      {/* Full-Bleed 100vw × 100dvh Edge-to-Edge 3D Ocean / Satellite Map Stage */}
      {activeForecast && (
        <main>
          <HeroWaveStage
            onPositionPick={pickingLocation && stageMode==='satellite'? point=>{
              setPickingLocation(false);
              if(point)locate(point.lat,point.lng,true);
            }:undefined}
            onFlightBeach={setSelectedBeachId}
            beach={selectedBeach}
            beaches={BEACHES}
            forecast={activeForecast}
            forecastsByBeachId={forecastsByBeachId}
            calibratedBeachIds={calibratedBeachIds}
            activeRegion={activeRegion}
            posterior={selectedPosterior}
            timeline={selectedTimeline}
            selectedHourIndex={selectedHourIndex}
            nowHourIndex={nowHourIndex}
            onSelectHourIndex={handleSelectHourIndex}
            onSelectBeach={handleSelectBeach}
            onEnter3DBeach={handleEnter3DBeach}
            stageMode={stageMode}
            cameraMode={cameraMode}
            onCameraModeChange={setCameraMode}
            qualityTier={qualityTier}
            onPerformanceUpdate={setPerfTelemetry}
            arrivalTrigger={arrivalTrigger}
            simulationActive={simulationOverrides.enabled}
            onScrollToAnalytics={handleScrollToAnalytics}
            source={activeDataSource} refreshing={isRefreshing} fetchedAt={latestFetchedAtIso}
            onExit={toSpace=>{setSpace(toSpace);setStageMode('satellite');setHidden(false);}}
            paused={detailsOpen||checkInModalOpen||morningBriefOpen||beachDrawerOpen||simSettingsOpen}
            space={space} hidden={hidden} onToggleHud={()=>setHidden(v=>!v)}
          />

          {detailsOpen&&<div className="forecast-back" onClick={()=>openDetails(false)}>
            <section role="dialog" aria-modal="true" aria-label="Подробный прогноз" className="forecast-sheet mist glass-enter" onClick={e=>e.stopPropagation()}>
            <React.Suspense fallback={<span className="p-6">Загружаем прогноз…</span>}><AnalyticsDeck
              activeTab={activeTab} onClose={()=>openDetails(false)}
              onTabChange={setActiveTab}
              beach={selectedBeach}
              beaches={BEACHES}
              forecast={liveActiveForecast}
              forecastsByBeachId={{...forecastsByBeachId,[selectedBeach.id]:liveActiveForecast}}
              timeline={selectedTimeline}
              nowHourIndex={nowHourIndex}
              selectedHourIndex={selectedHourIndex}
              onSelectHourIndex={handleSelectHourIndex}
              dayComparisons={dayComparisons}
              posterior={selectedPosterior}
              posteriorsByBeachId={posteriorsByBeachId}
              calibrationMetrics={calibrationMetrics}
              spatialNeighbors={spatialNeighbors}
              activeRegion={activeRegion}
              onSelectBeach={handleSelectBeach}
              onEnter3DBeach={handleEnter3DBeach}
              onApplyCommunitySignal={handleApplyCommunitySignal}
              onExportModelJson={handleExportModelJson}
              onImportModelJson={handleImportModelJson}
              onResetBeachPosterior={handleResetBeachPosterior}
              onResetAllPosteriors={handleResetAllPosteriors}
              onOpenCheckIn={() => {openDetails(false);handleOpenCheckIn(selectedBeach.id);}}
            /></React.Suspense>

            </section>
          </div>}
        </main>
      )}

      {/* 3-Question On-Beach Self-Learning Modal */}
      <CheckInModal
        isOpen={checkInModalOpen}
        onClose={() => setCheckInModalOpen(false)}
        beaches={BEACHES}
        initialBeachId={checkInInitialBeachId}
        forecastsByBeachId={observedForecasts}
        onSubmitCheckIn={handleSubmitCheckIn}
        onApplyAndFocusBeach={(id) => {
          handleResetSimulation();
          setSelectedBeachId(id);
          setStageMode('3d');
          setArrivalTrigger((n) => n + 1);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
      />

      {/* Morning Digest Modal */}
      <MorningBriefModal
        isOpen={morningBriefOpen}
        onClose={() => setMorningBriefOpen(false)}
        beaches={BEACHES}
        forecastsByBeachId={observedForecasts}
        onSelectBeach={id=>{handleResetSimulation();handleSelectBeach(id);}}
      />
    </div>
  );
};

export default App;
