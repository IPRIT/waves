import { alignPartitions } from './swellTracks';
/**
 * WAVEORBIS — Live Marine & Weather API Client
 * Fetches real 14-day hourly data (past 7d + forecast 7d) from Open-Meteo Marine & Weather APIs
 * with regional batching, offshore sampling, in-memory + localStorage 20-minute TTL caching,
 * and a physically coherent Thailand seasonal monsoon fallback when offline.
 */

import type {
  BasinType,
  BeachProfile,
  HourlyRawSignal,
  LiveDataSource,
  LiveSignalBundle,
} from '../types/waves';

const MARINE_API_URL = 'https://marine-api.open-meteo.com/v1/marine';
const WEATHER_API_URL = 'https://api.open-meteo.com/v1/forecast';

const MARINE_HOURLY_VARS = [
  'wave_height',
  'wave_direction',
  'wave_period',
  'wind_wave_height',
  'wind_wave_direction',
  'wind_wave_period',
  'swell_wave_height',
  'swell_wave_direction',
  'swell_wave_period',
  'secondary_swell_wave_height',
  'secondary_swell_wave_direction',
  'secondary_swell_wave_period',
  'sea_surface_temperature',
  'sea_level_height_msl',
].join(',');

const WEATHER_HOURLY_VARS = [
  'wind_speed_10m',
  'wind_gusts_10m',
  'wind_direction_10m',
  'pressure_msl',
  'precipitation',
  'cloud_cover',
  'cloud_cover_low',
  'cloud_cover_mid',
  'cloud_cover_high',
  'weather_code',
  'visibility',
  'wind_speed_850hPa',
  'wind_direction_850hPa',
  'wind_speed_600hPa',
  'wind_direction_600hPa',
  'wind_speed_300hPa',
  'wind_direction_300hPa',
  'direct_normal_irradiance_instant',
  'diffuse_radiation_instant',
].join(',');

const CACHE_TTL_MS = 20 * 60 * 1000; // 20 minutes
const CACHE_KEY_PREFIX = 'waveorbis:live:v8:';
const FETCH_TIMEOUT_MS = 9500;
const MAX_BATCH_SIZE = 12;

interface CacheEnvelope {
  fetchedAtMs: number;
  bundle: LiveSignalBundle;
}

const memoryCache = new Map<string, CacheEnvelope>();
const inFlightRequests = new Map<string, Promise<LiveSignalBundle>>();

interface OpenMeteoMarineLocationResponse {
  hourly?: {
    time?: string[];
    wave_height?: Array<number | null>;
    wave_direction?: Array<number | null>;
    wave_period?: Array<number | null>;
    wind_wave_height?: Array<number | null>;
    wind_wave_direction?: Array<number | null>;
    wind_wave_period?: Array<number | null>;
    swell_wave_height?: Array<number | null>;
    swell_wave_direction?: Array<number | null>;
    swell_wave_period?: Array<number | null>;
    secondary_swell_wave_height?: Array<number | null>;
    secondary_swell_wave_direction?: Array<number | null>;
    secondary_swell_wave_period?: Array<number | null>;
    sea_surface_temperature?: Array<number | null>;
    sea_level_height_msl?: Array<number | null>;
  };
}

interface OpenMeteoWeatherLocationResponse {
  hourly?: {
    time?: string[];
    wind_speed_10m?: Array<number | null>;
    wind_gusts_10m?: Array<number | null>;
    wind_direction_10m?: Array<number | null>;
    pressure_msl?: Array<number | null>;
    precipitation?: Array<number | null>;
    cloud_cover?: Array<number | null>;
    cloud_cover_low?: Array<number | null>;
    cloud_cover_mid?: Array<number | null>;
    cloud_cover_high?: Array<number | null>;
    weather_code?: Array<number | null>;
    visibility?: Array<number | null>;
    wind_speed_850hPa?: Array<number | null>;
    wind_direction_850hPa?: Array<number | null>;
    wind_speed_600hPa?: Array<number | null>;
    wind_direction_600hPa?: Array<number | null>;
    wind_speed_300hPa?: Array<number | null>;
    wind_direction_300hPa?: Array<number | null>;
    direct_normal_irradiance_instant?: Array<number | null>;
    diffuse_radiation_instant?: Array<number | null>;
  };
}

export interface FetchLiveOptions {
  /** Force fresh network request bypassing memory & localStorage cache. */
  forceRefresh?: boolean;
  /** Skip network entirely and synthesize physical seasonal fallback. */
  offlineFallbackOnly?: boolean;
  /** Custom timeout in milliseconds. */
  timeoutMs?: number;
}

function safeLocalStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function normalizeDeg(deg: number): number {
  const m = deg % 360;
  return m < 0 ? m + 360 : m;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function finiteOr(val: number | null | undefined, fallback: number): number {
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
}

/**
 * Ensures Open-Meteo Asia/Bangkok timestamps ("YYYY-MM-DDTHH:MM") become exact
 * ISO-8601 strings with explicit +07:00 offset so Date parsing is timezone-invariant.
 */
export function normalizeBangkokIso(rawTime: string): string {
  if (!rawTime) return new Date().toISOString();
  if (rawTime.endsWith('Z') || /[+-]\d{2}:\d{2}$/.test(rawTime)) {
    return rawTime;
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(rawTime)) {
    return `${rawTime}:00+07:00`;
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(rawTime)) {
    return `${rawTime}+07:00`;
  }
  return rawTime;
}

/**
 * Projects a beach coordinate ~5.5 km offshore along its coastline normal (facingDeg)
 * so Open-Meteo's marine grid hits open sea rather than masked coastal land pixels.
 */
function computeOffshoreSamplePoint(beach: BeachProfile): { lat: number; lon: number } {
  const offsetDeg = 0.05; // ~5.5 km offshore
  const rad = (beach.facingDeg * Math.PI) / 180;
  const dLat = Math.cos(rad) * offsetDeg;
  const cosLat = Math.max(0.25, Math.cos((beach.lat * Math.PI) / 180));
  const dLon = (Math.sin(rad) * offsetDeg) / cosLat;
  return {
    lat: Math.round((beach.lat + dLat) * 10000) / 10000,
    lon: Math.round((beach.lon + dLon) * 10000) / 10000,
  };
}

function readFromCache(beachId: string): LiveSignalBundle | null {
  const now = Date.now();
  const mem = memoryCache.get(beachId);
  if (mem && Math.floor(mem.fetchedAtMs/3600000)===Math.floor(now/3600000) && now - mem.fetchedAtMs < CACHE_TTL_MS && mem.bundle.hourly.length > 0) {
    const dataSource: LiveDataSource =
      mem.bundle.dataSource === 'open_meteo_live' ? 'cached_live' : mem.bundle.dataSource;
    return { ...mem.bundle, dataSource };
  }

  const ls = safeLocalStorage();
  if (!ls) return null;

  try {
    const raw = ls.getItem(`${CACHE_KEY_PREFIX}${beachId}`);
    if (!raw) return null;
    const record = JSON.parse(raw) as {at:number; keys:(keyof HourlyRawSignal)[]; rows:unknown[][]};
    if (Math.floor(record.at/3600000)!==Math.floor(now/3600000))return null;
    if (!Array.isArray(record.keys) || !Array.isArray(record.rows) ||
        !record.rows.length || now-record.at>=CACHE_TTL_MS || record.at>now) return null;
    const parsed:CacheEnvelope = {
      fetchedAtMs:record.at,
      bundle:{
        beachId, fetchedAtIso:new Date(record.at).toISOString(), dataSource:'cached_live',
        hourly:record.rows.map(values=>Object.fromEntries(record.keys.map((key,i)=>[key,values[i]??undefined])) as unknown as HourlyRawSignal),
      },
    };
    if (!parsed.bundle.hourly.every(row=>Number.isFinite(row.waveHeightM)&&Number.isFinite(Date.parse(row.timeIso))))return null;
    if (
      parsed &&
      typeof parsed.fetchedAtMs === 'number' &&
      now - parsed.fetchedAtMs < CACHE_TTL_MS &&
      parsed.bundle &&
      Array.isArray(parsed.bundle.hourly) &&
      parsed.bundle.hourly.length > 0
    ) {
      memoryCache.set(beachId, parsed);
      const dataSource: LiveDataSource =
        parsed.bundle.dataSource === 'open_meteo_live' ? 'cached_live' : parsed.bundle.dataSource;
      return { ...parsed.bundle, dataSource };
    }
  } catch {
    // Ignore corrupted storage entries
  }

  return null;
}

function writeToCache(bundle: LiveSignalBundle): void {
  // A local scenario must never suppress a retry, even for one tab.
  if(bundle.dataSource==='physical_fallback'||!bundle.hourly.length)return;
  const envelope: CacheEnvelope = {
    fetchedAtMs: Date.now(),
    bundle,
  };
  memoryCache.set(bundle.beachId, envelope);

  // Store field names once per beach so a two-week cache still leaves
  // room in localStorage for the user's observations.
  const ls=safeLocalStorage();
  if(!ls)return;
  try {
    const keys=Object.keys(bundle.hourly[0]) as (keyof HourlyRawSignal)[];
    const rows=bundle.hourly.map(row=>keys.map(key=>row[key]));
    ls.setItem(CACHE_KEY_PREFIX+bundle.beachId,JSON.stringify({at:envelope.fetchedAtMs,keys,rows}));
  } catch {
    // A private browsing context may have no persistent storage.
  }
}

export function getCachedBeachSignals(beachId: string): LiveSignalBundle | null {
  return readFromCache(beachId);
}

export function clearLiveApiCache(): void {
  memoryCache.clear();
  const ls = safeLocalStorage();
  if (!ls) return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < ls.length; i += 1) {
      const key = ls.key(i);
      if (key && key.startsWith(CACHE_KEY_PREFIX)) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      ls.removeItem(key);
    }
  } catch {
    // ignore
  }
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs: number): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    for(let trial=0;trial<2;trial++){
      const response=await fetch(url,{signal:controller.signal,headers:{ Accept:'application/json' }});
      if(response.ok)return await response.json() as T;
      // Retry transient server failures once within the existing deadline.
      // Do not retry rate-limit responses or client errors.
      if(trial===0&&[502,503,504].includes(response.status)){
        await new Promise(resolve=>setTimeout(resolve,480+Math.random()*240));
        continue;
      }
      throw new Error(`HTTP ${response.status} from ${new URL(url).hostname}`);
    }
    throw new Error('Weather service unavailable');
  } finally {
    clearTimeout(timer);
  }
}

function computePressureTendency3h(pressures: number[], index: number): number {
  if (pressures.length === 0) return 0;
  const current = pressures[index] ?? 1011;
  if (index >= 3) {
    return round2(current - (pressures[index - 3] ?? current));
  }
  if (index > 0) {
    const ratePerHr = (current - (pressures[0] ?? current)) / index;
    return round2(ratePerHr * 3);
  }
  return 0;
}

function fillSeriesGaps(series: Array<number | null> | undefined, defaultValue: number): number[] {
  if (!series || series.length === 0) return [];
  const out = new Array<number>(series.length);
  let lastValid: number | null = null;
  for (let i = 0; i < series.length; i += 1) {
    const v = series[i];
    if (typeof v === 'number' && Number.isFinite(v)) {
      out[i] = v;
      lastValid = v;
    } else if (lastValid !== null) {
      out[i] = lastValid;
    } else {
      out[i] = Number.NaN;
    }
  }
  let nextValid = defaultValue;
  for (let i = out.length - 1; i >= 0; i -= 1) {
    if (Number.isFinite(out[i])) {
      nextValid = out[i];
    } else {
      out[i] = nextValid;
    }
  }
  return out;
}

function mergeOpenMeteoSeries(
  beach: BeachProfile,
  marine: OpenMeteoMarineLocationResponse | undefined,
  weather: OpenMeteoWeatherLocationResponse | undefined,
): HourlyRawSignal[] | null {
  const marineHourly = marine?.hourly;
  const weatherHourly = weather?.hourly;
  const times = marineHourly?.time ?? weatherHourly?.time;
  if (!times || times.length < 24) return null;

  // Verify marine data actually has valid wave_height points (not all-null land pixel)
  const rawWaveHeights = marineHourly?.wave_height ?? [];
  const validMarineCount = rawWaveHeights.filter(
    (v): v is number => typeof v === 'number' && Number.isFinite(v),
  ).length;
  if (validMarineCount < Math.max(12, Math.floor(times.length * 0.25))) {
    return null;
  }

  const waveHeight = fillSeriesGaps(marineHourly?.wave_height, 0.35);
  const wavePeriod = fillSeriesGaps(marineHourly?.wave_period, 6.5);
  const waveDir = fillSeriesGaps(marineHourly?.wave_direction, beach.facingDeg);

  const swellHeight = marineHourly?.swell_wave_height??[];
  const swellPeriod = fillSeriesGaps(marineHourly?.swell_wave_period, 8.0);
  const swellDir = fillSeriesGaps(marineHourly?.swell_wave_direction, beach.facingDeg);

  const secSwellHeight = marineHourly?.secondary_swell_wave_height ?? [];
  const secSwellPeriod = fillSeriesGaps(marineHourly?.secondary_swell_wave_period, 7.0);
  const secSwellDir = fillSeriesGaps(marineHourly?.secondary_swell_wave_direction, beach.facingDeg);

  const windWaveHeight = marineHourly?.wind_wave_height??[];
  const windWavePeriod = fillSeriesGaps(marineHourly?.wind_wave_period, 4.2);
  const windWaveDir = fillSeriesGaps(marineHourly?.wind_wave_direction, beach.facingDeg);

  const sst = fillSeriesGaps(marineHourly?.sea_surface_temperature, 29.2);
  const seaLevel = fillSeriesGaps(marineHourly?.sea_level_height_msl, 0);

  // Align weather arrays by timestamp in case weather & marine arrays differ slightly
  const weatherIndexByTime = new Map<string, number>();
  const weatherTimes = weatherHourly?.time ?? [];
  for (let i = 0; i < weatherTimes.length; i += 1) {
    weatherIndexByTime.set(weatherTimes[i], i);
  }

  const pressuresAligned: number[] = times.map((t) => {
    const wIdx = weatherIndexByTime.get(t) ?? -1;
    return finiteOr(weatherHourly?.pressure_msl?.[wIdx], 1011.5);
  });

  const hourly: HourlyRawSignal[] = new Array(times.length);
  for (let i = 0; i < times.length; i += 1) {
    const t = times[i];
    const wIdx = weatherIndexByTime.get(t) ?? -1;

    const totalH = Math.max(0, waveHeight[i] ?? 0);
    const totalP = Math.max(2.0, wavePeriod[i] ?? 6.0);
    const totalD = normalizeDeg(waveDir[i] ?? beach.facingDeg);

    const sH = Math.max(0, swellHeight[i] ?? 0);
    const sP = Math.max(3.0, swellPeriod[i] ?? totalP);
    const sD = normalizeDeg(swellDir[i] ?? totalD);

    const secH = Math.max(0, secSwellHeight[i] ?? 0);
    const secP = Math.max(3.0, secSwellPeriod[i] ?? sP);
    const secD = normalizeDeg(secSwellDir[i] ?? sD);

    const wwH = Math.max(0, windWaveHeight[i] ?? 0);
    const wwP = Math.max(2.0, windWavePeriod[i] ?? 4.0);
    const wwD = normalizeDeg(windWaveDir[i] ?? totalD);

    const windSpd = Math.max(0, finiteOr(weatherHourly?.wind_speed_10m?.[wIdx], 10));
    const windGst = Math.max(windSpd, finiteOr(weatherHourly?.wind_gusts_10m?.[wIdx], windSpd * 1.3));
    const windDir = normalizeDeg(finiteOr(weatherHourly?.wind_direction_10m?.[wIdx], 55));
    const press = pressuresAligned[i];
    const precip = Math.max(0, finiteOr(weatherHourly?.precipitation?.[wIdx], 0));
    const clouds = Math.min(100, Math.max(0, finiteOr(weatherHourly?.cloud_cover?.[wIdx], 35)));

    hourly[i] = {
      timeIso: beach.region==='bali'?localBaliIso(Date.parse(normalizeBangkokIso(t))):normalizeBangkokIso(t),
      incomplete: !Number.isFinite(rawWaveHeights[i]) ||
        !Number.isFinite(marineHourly?.wave_period?.[i]) ||
        !Number.isFinite(marineHourly?.wave_direction?.[i]) ||
        !Number.isFinite(weatherHourly?.wind_speed_10m?.[wIdx]) ||
        !Number.isFinite(weatherHourly?.wind_direction_10m?.[wIdx]) || undefined,
      trackedSwell:undefined,
      missingComponents:[marineHourly?.swell_wave_direction?.[i],marineHourly?.swell_wave_period?.[i],
        marineHourly?.secondary_swell_wave_direction?.[i],marineHourly?.secondary_swell_wave_period?.[i]]
        .some(v=>!Number.isFinite(v))||undefined,
      missingSst: !Number.isFinite(marineHourly?.sea_surface_temperature?.[i]) || undefined,
      missingSecondary: !Number.isFinite(marineHourly?.secondary_swell_wave_height?.[i]) || undefined,
      waveHeightM: round2(totalH),
      wavePeriodS: round1(totalP),
      waveDirectionDeg: Math.round(totalD),
      swellHeightM: round2(sH),
      swellPeriodS: round1(sP),
      swellDirectionDeg: Math.round(sD),
      secondarySwellHeightM: round2(secH),
      secondarySwellPeriodS: round1(secP),
      secondarySwellDirectionDeg: Math.round(secD),
      windWaveHeightM: round2(wwH),
      windWavePeriodS: round1(wwP),
      windWaveDirectionDeg: Math.round(wwD),
      seaSurfaceTempC: round1(sst[i] ?? 29.2),
      seaLevelM: round2(seaLevel[i] ?? 0),
      windSpeedKmh: round1(windSpd),
      windGustsKmh: round1(windGst),
      windDirectionDeg: Math.round(windDir),
      pressureHpa: round1(press),
      pressureTendencyHpa3h: computePressureTendency3h(pressuresAligned, i),
      precipitationMm: round2(precip),
      cloudCoverPct: Math.round(clouds),
      missingWeather: !Number.isFinite(weatherHourly?.wind_speed_10m?.[wIdx])||!Number.isFinite(weatherHourly?.wind_direction_10m?.[wIdx])||undefined,
      missingGust: !Number.isFinite(weatherHourly?.wind_gusts_10m?.[wIdx])||undefined,
      missingClouds:!Number.isFinite(weatherHourly?.cloud_cover?.[wIdx])||undefined,
      cloudMidSpeedKmh:weatherHourly?.wind_speed_600hPa?.[wIdx]??undefined,
      cloudMidDirectionDeg:weatherHourly?.wind_direction_600hPa?.[wIdx]??undefined,
      cloudHighSpeedKmh:weatherHourly?.wind_speed_300hPa?.[wIdx]??undefined,
      cloudHighDirectionDeg:weatherHourly?.wind_direction_300hPa?.[wIdx]??undefined,
      cloudLowPct: weatherHourly?.cloud_cover_low?.[wIdx] ?? undefined,
      cloudMidPct: weatherHourly?.cloud_cover_mid?.[wIdx] ?? undefined,
      cloudHighPct: weatherHourly?.cloud_cover_high?.[wIdx] ?? undefined,
      weatherCode: weatherHourly?.weather_code?.[wIdx] ?? undefined,
      visibilityM: weatherHourly?.visibility?.[wIdx] ?? undefined,
      cloudSpeedKmh: weatherHourly?.wind_speed_850hPa?.[wIdx] ?? undefined,
      cloudDirectionDeg: weatherHourly?.wind_direction_850hPa?.[wIdx] ?? undefined,
      beamWm2: weatherHourly?.direct_normal_irradiance_instant?.[wIdx] ?? undefined,
      diffuseWm2: weatherHourly?.diffuse_radiation_instant?.[wIdx] ?? undefined,
    };
  }

  return alignPartitions(hourly);
}

/**
 * Deterministic string hash -> seed in [0, 1) for coherent spatial variation in offline fallback.
 */
function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

function localBaliIso(ms:number){
  return new Date(ms+8*3600000).toISOString().slice(0,19)+'+08:00';
}
function formatBangkokHourIso(utcMs: number): string {
  const bkkMs = utcMs + 7 * 3600 * 1000;
  const d = new Date(bkkMs);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}T${hh}:00:00+07:00`;
}

interface MonsoonClimatology {
  primarySwellBaseM: number;
  primarySwellPeriodS: number;
  primarySwellDirDeg: number;
  secondarySwellBaseM: number;
  secondarySwellPeriodS: number;
  secondarySwellDirDeg: number;
  windBaseKmh: number;
  windDirDeg: number;
  sstC: number;
  pressureBaseHpa: number;
  cloudBasePct: number;
  rainProb: number;
}

function getSeasonalClimatology(basin: BasinType, month1to12: number): MonsoonClimatology {
  const isNeMonsoon = month1to12 === 11 || month1to12 === 12 || month1to12 === 1 || month1to12 === 2;
  const isSwMonsoon = month1to12 >= 5 && month1to12 <= 10;

  if(basin==='indian'||basin==='bali_sea'){
    const north=basin==='bali_sea';
    return {primarySwellBaseM:north?.38:isSwMonsoon?1.64:1.04, primarySwellPeriodS:north?5.8:12.9,
      primarySwellDirDeg:north?340:214,secondarySwellBaseM:north?.09:.27,secondarySwellPeriodS:8.2,
      secondarySwellDirDeg:north?15:189,windBaseKmh:13,windDirDeg:isSwMonsoon?115:279,sstC:28,pressureBaseHpa:1010,cloudBasePct:isSwMonsoon?40:76,rainProb:isSwMonsoon?.08:.36};
  }
  if (isNeMonsoon) {
    // Dec-Feb: NE monsoon active in Gulf of Thailand; clean offshore & light Indian Ocean swell on Andaman
    if (basin === 'andaman') {
      return {
        primarySwellBaseM: 0.62,
        primarySwellPeriodS: 12.2,
        primarySwellDirDeg: 232,
        secondarySwellBaseM: 0.24,
        secondarySwellPeriodS: 8.6,
        secondarySwellDirDeg: 268,
        windBaseKmh: 10.5,
        windDirDeg: 58, // Clean NE offshore on west-facing Andaman beaches
        sstC: 29.1,
        pressureBaseHpa: 1012.8,
        cloudBasePct: 26,
        rainProb: 0.08,
      };
    }
    if (basin === 'gulf_south') {
      return {
        primarySwellBaseM: 1.38,
        primarySwellPeriodS: 8.4,
        primarySwellDirDeg: 52,
        secondarySwellBaseM: 0.42,
        secondarySwellPeriodS: 6.2,
        secondarySwellDirDeg: 78,
        windBaseKmh: 21.5,
        windDirDeg: 54,
        sstC: 28.4,
        pressureBaseHpa: 1013.4,
        cloudBasePct: 58,
        rainProb: 0.3,
      };
    }
    if (basin === 'gulf_west') {
      return {
        primarySwellBaseM: 1.15,
        primarySwellPeriodS: 7.8,
        primarySwellDirDeg: 58,
        secondarySwellBaseM: 0.34,
        secondarySwellPeriodS: 5.8,
        secondarySwellDirDeg: 85,
        windBaseKmh: 18.5,
        windDirDeg: 56,
        sstC: 28.6,
        pressureBaseHpa: 1013.2,
        cloudBasePct: 48,
        rainProb: 0.22,
      };
    }
    // gulf_east (Koh Chang, Samet, Rayong, Jomtien): sheltered from NE fetch
    return {
      primarySwellBaseM: 0.44,
      primarySwellPeriodS: 6.0,
      primarySwellDirDeg: 185,
      secondarySwellBaseM: 0.18,
      secondarySwellPeriodS: 4.8,
      secondarySwellDirDeg: 215,
      windBaseKmh: 12.0,
      windDirDeg: 48,
      sstC: 28.8,
      pressureBaseHpa: 1013.6,
      cloudBasePct: 24,
      rainProb: 0.06,
    };
  }

  if (isSwMonsoon) {
    // May-Oct: SW Monsoon drives strong Andaman swells & East Gulf chop; Samui/Hua Hin sheltered
    if (basin === 'andaman') {
      return {
        primarySwellBaseM: 1.52,
        primarySwellPeriodS: 10.8,
        primarySwellDirDeg: 248,
        secondarySwellBaseM: 0.56,
        secondarySwellPeriodS: 13.4,
        secondarySwellDirDeg: 218,
        windBaseKmh: 19.5,
        windDirDeg: 245,
        sstC: 29.4,
        pressureBaseHpa: 1009.2,
        cloudBasePct: 64,
        rainProb: 0.36,
      };
    }
    if (basin === 'gulf_east') {
      return {
        primarySwellBaseM: 1.05,
        primarySwellPeriodS: 7.2,
        primarySwellDirDeg: 228,
        secondarySwellBaseM: 0.32,
        secondarySwellPeriodS: 5.6,
        secondarySwellDirDeg: 205,
        windBaseKmh: 17.0,
        windDirDeg: 232,
        sstC: 29.6,
        pressureBaseHpa: 1009.6,
        cloudBasePct: 58,
        rainProb: 0.32,
      };
    }
    // gulf_west & gulf_south sheltered by Malay Peninsula
    return {
      primarySwellBaseM: 0.38,
      primarySwellPeriodS: 5.5,
      primarySwellDirDeg: 155,
      secondarySwellBaseM: 0.16,
      secondarySwellPeriodS: 4.6,
      secondarySwellDirDeg: 118,
      windBaseKmh: 12.5,
      windDirDeg: 238,
      sstC: 29.9,
      pressureBaseHpa: 1009.8,
      cloudBasePct: 40,
      rainProb: 0.16,
    };
  }

  // Mar-Apr: Inter-monsoon transition (clean mornings, occasional SSW groundswell, thermal breeze)
  if (basin === 'andaman') {
    return {
      primarySwellBaseM: 0.72,
      primarySwellPeriodS: 13.0,
      primarySwellDirDeg: 215,
      secondarySwellBaseM: 0.25,
      secondarySwellPeriodS: 8.5,
      secondarySwellDirDeg: 258,
      windBaseKmh: 11.0,
      windDirDeg: 280,
      sstC: 30.2,
      pressureBaseHpa: 1010.8,
      cloudBasePct: 30,
      rainProb: 0.12,
    };
  }
  return {
    primarySwellBaseM: 0.48,
    primarySwellPeriodS: 6.4,
    primarySwellDirDeg: 145,
    secondarySwellBaseM: 0.18,
    secondarySwellPeriodS: 5.0,
    secondarySwellDirDeg: 105,
    windBaseKmh: 13.0,
    windDirDeg: 150,
    sstC: 30.4,
    pressureBaseHpa: 1010.6,
    cloudBasePct: 28,
    rainProb: 0.1,
  };
}

/**
 * Generates a physically coherent 14-day (337 hourly points from -7d through +7d) seasonal monsoon signal
 * anchored to Thailand's actual basin climatology. Used ONLY when Open-Meteo is unreachable.
 */
export function generatePhysicalFallback(
  beach: BeachProfile,
  referenceDate: Date = new Date(),
): LiveSignalBundle {
  // Inclusive endpoints: the same hour 7 days ago through 7 days ahead.
  const bkkRefMs = referenceDate.getTime() + (beach.region==='bali'?8:7)*3600000;
  const bkkDate = new Date(bkkRefMs);
  const startUtcMs = (Math.floor(referenceDate.getTime()/3600000)-168)*3600000;
  const firstHour = bkkDate.getUTCHours();

  const month = bkkDate.getUTCMonth() + 1;
  const climate = getSeasonalClimatology(beach.basin, month);

  // Coherent spatial phase offset by latitude/longitude (nearby beaches share the same synoptic pulse!)
  const spatialPhase = (beach.lat * 0.42 + beach.lon * 0.31) % (Math.PI * 2);
  const microSeed = hashSeed(beach.id);
  const basinSeed = hashSeed(beach.basin);

  const totalHours = 14 * 24+1;
  const pressures = new Array<number>(totalHours);

  // First pass: synoptic pressure field
  for (let i = 0; i < totalHours; i += 1) {
    const tDays = (startUtcMs / 3600000 + i) / 24;
    const hourOfDay = (firstHour+i) % 24;
    const synopticP =
      2.6 * Math.sin(tDays * 0.92 + basinSeed * 6.28) +
      1.4 * Math.cos(tDays * 1.65 + spatialPhase * 0.3);
    // Tropical semi-diurnal atmospheric tide (peaks 10:00 and 22:00 local)
    const diurnalP = 1.15 * Math.cos(((hourOfDay - 10) * 2 * Math.PI) / 12);
    pressures[i] = round1(climate.pressureBaseHpa + synopticP + diurnalP);
  }

  const hourly: HourlyRawSignal[] = new Array(totalHours);
  for (let i = 0; i < totalHours; i += 1) {
    const utcMs = startUtcMs + i * 3600 * 1000;
    const tDays = (startUtcMs / 3600000 + i) / 24;
    const hourOfDay = (firstHour+i) % 24;

    // Multi-day swell packets (realistic 3.5-day & 6.2-day synoptic trains)
    const pulse1 =
      0.5 + 0.5 * Math.sin(tDays * ((2 * Math.PI) / 4.4) + basinSeed * 5.0 + spatialPhase * 0.15);
    const pulse2 =
      0.5 + 0.5 * Math.cos(tDays * ((2 * Math.PI) / 7.2) + spatialPhase * 0.25 + 1.1);
    const swellEnvelope = 0.62 + 0.52 * pulse1 + 0.28 * pulse2;

    const swellH = Math.max(
      0.08,
      climate.primarySwellBaseM * swellEnvelope * (0.94 + 0.12 * microSeed),
    );
    const swellP = Math.max(
      4.5,
      climate.primarySwellPeriodS + 1.8 * (pulse2 - 0.5) + 0.9 * (pulse1 - 0.5),
    );
    const swellD = normalizeDeg(
      climate.primarySwellDirDeg + 12 * Math.sin(tDays * 0.85 + basinSeed * 4),
    );

    const secH = Math.max(
      0.04,
      climate.secondarySwellBaseM * (0.65 + 0.65 * Math.sin(tDays * 1.15 + 2.3 + basinSeed) ** 2),
    );
    const secP = Math.max(4.0, climate.secondarySwellPeriodS + 1.2 * Math.cos(tDays * 0.7));
    const secD = normalizeDeg(climate.secondarySwellDirDeg + 16 * Math.cos(tDays * 0.65));

    // Diurnal thermal sea breeze peaking ~15:00 local, glassy dawn ~06:00 local
    const seaBreeze = Math.max(0, Math.sin(((hourOfDay - 9) * Math.PI) / 12));
    const pressureTendency = computePressureTendency3h(pressures, i);
    const squallBoost = pressureTendency < -1.5 ? Math.abs(pressureTendency + 1.5) * 4.5 : 0;

    const windSpd = Math.max(
      2.5,
      climate.windBaseKmh * (0.72 + 0.42 * pulse1) + seaBreeze * 5.8 + squallBoost,
    );
    const windGst = windSpd * (1.24 + 0.14 * seaBreeze + (squallBoost > 0 ? 0.18 : 0));
    const windD = normalizeDeg(
      climate.windDirDeg + 18 * Math.sin(tDays * 0.9 + basinSeed) + seaBreeze * 14,
    );

    // Local fetch-driven wind sea
    const windWaveH = Math.max(0.05, Math.min(1.4, 0.011 * Math.pow(windSpd, 1.48)));
    const windWaveP = Math.max(2.6, Math.min(6.8, 2.2 + 0.14 * windSpd));
    const windWaveD = windD;

    // Combined significant wave height via spectral energy superposition
    const totalH = Math.sqrt(swellH * swellH + secH * secH + windWaveH * windWaveH);
    const dominantP =
      swellH >= windWaveH
        ? (swellH * swellH * swellP + secH * secH * secP + windWaveH * windWaveH * windWaveP) /
          Math.max(0.001, swellH * swellH + secH * secH + windWaveH * windWaveH)
        : windWaveP;
    const dominantD = swellH >= windWaveH ? swellD : windWaveD;

    const clouds = Math.min(
      100,
      Math.max(
        5,
        climate.cloudBasePct +
          20 * Math.sin(tDays * 1.4 + basinSeed) +
          (pressureTendency < -1.2 ? 25 : 0),
      ),
    );
    const rainTrigger = Math.sin((startUtcMs/3600000+i) * 0.47 + basinSeed * 9) * 0.5 + 0.5;
    const precip =
      rainTrigger > 1 - climate.rainProb || pressureTendency < -1.8
        ? round2(Math.max(0.1, (rainTrigger - 0.55) * 5.2 + (pressureTendency < -1.8 ? 2.4 : 0)))
        : 0;

    const sst = climate.sstC + 0.35 * Math.sin(((hourOfDay - 10) * Math.PI) / 12);
    const seaLevelM = round2(
      0.55 * Math.sin((i * 2 * Math.PI) / 12.42 + spatialPhase) +
        0.35 * Math.sin((i * 2 * Math.PI) / 23.93),
    );

    hourly[i] = {
      timeIso: beach.region==='bali'?localBaliIso(utcMs):formatBangkokHourIso(utcMs),
      incomplete: true,
      missingSst: true,
      missingSecondary: true,
      waveHeightM: round2(totalH),
      wavePeriodS: round1(dominantP),
      waveDirectionDeg: Math.round(dominantD),
      swellHeightM: round2(swellH),
      swellPeriodS: round1(swellP),
      swellDirectionDeg: Math.round(swellD),
      secondarySwellHeightM: round2(secH),
      secondarySwellPeriodS: round1(secP),
      secondarySwellDirectionDeg: Math.round(secD),
      windWaveHeightM: round2(windWaveH),
      windWavePeriodS: round1(windWaveP),
      windWaveDirectionDeg: Math.round(windWaveD),
      seaSurfaceTempC: round1(sst),
      seaLevelM,
      windSpeedKmh: round1(windSpd),
      windGustsKmh: round1(windGst),
      windDirectionDeg: Math.round(windD),
      pressureHpa: pressures[i],
      pressureTendencyHpa3h: pressureTendency,
      precipitationMm: precip,
      cloudCoverPct: Math.round(clouds),
    };
  }

  return {
    beachId: beach.id,
    fetchedAtIso: referenceDate.toISOString(),
    dataSource: 'physical_fallback',
    hourly,
  };
}

/**
 * Fetches a batch of up to 12 beaches from Open-Meteo Marine + Weather APIs in parallel (2 HTTP calls total).
 */
async function fetchBatchFromOpenMeteo(
  beaches: BeachProfile[],
  timeoutMs: number,
): Promise<Map<string, LiveSignalBundle>> {
  const results = new Map<string, LiveSignalBundle>();
  if (beaches.length === 0) return results;

  const offshoreCoords = beaches.map(computeOffshoreSamplePoint);
  const marineLats = offshoreCoords.map((p) => p.lat).join(',');
  const marineLons = offshoreCoords.map((p) => p.lon).join(',');

  const weatherLats = beaches.map((b) => b.lat.toFixed(4)).join(',');
  const weatherLons = beaches.map((b) => b.lon.toFixed(4)).join(',');

  const marineParams = new URLSearchParams({
    latitude: marineLats,
    longitude: marineLons,
    hourly: MARINE_HOURLY_VARS,
    timezone: 'Asia/Bangkok',
    past_hours: '168',
    forecast_hours: '169',
    cell_selection: 'sea',
  });

  const weatherParams = new URLSearchParams({
    latitude: weatherLats,
    longitude: weatherLons,
    hourly: WEATHER_HOURLY_VARS,
    wind_speed_unit: 'kmh',
    timezone: 'Asia/Bangkok',
    past_hours: '168',
    forecast_hours: '169',
  });

  const [marineRaw, weatherRaw] = await Promise.all([
    fetchJsonWithTimeout<OpenMeteoMarineLocationResponse | OpenMeteoMarineLocationResponse[]>(
      `${MARINE_API_URL}?${marineParams.toString()}`,
      timeoutMs,
    ),
    fetchJsonWithTimeout<OpenMeteoWeatherLocationResponse | OpenMeteoWeatherLocationResponse[]>(
      `${WEATHER_API_URL}?${weatherParams.toString()}`,
      timeoutMs,
    ).catch(() => null),
  ]);

  const marineList = Array.isArray(marineRaw) ? marineRaw : [marineRaw];
  const weatherList = weatherRaw
    ? Array.isArray(weatherRaw)
      ? weatherRaw
      : [weatherRaw]
    : [];

  const fetchedAtIso = new Date().toISOString();

  // A missing sea cell is never replaced with a different beach's entire
  // forecast. Preserve a valid cache entry, or explicitly mark a local estimate.
  for (let i=0;i<beaches.length;i++) {
    const beach=beaches[i];
    const hourly=mergeOpenMeteoSeries(beach,marineList[i],weatherList[i]);
    if (hourly) {
      const bundle:LiveSignalBundle={beachId:beach.id,fetchedAtIso,dataSource:'open_meteo_live',hourly};
      // Retain a complete current-hour record during a weather service outage.
      const current=hourly[findCurrentHourIndex(hourly)];
      if(current?.missingWeather){
        const cached=readFromCache(beach.id);
        results.set(beach.id,cached??bundle);
      }else{
        writeToCache(bundle);
        results.set(beach.id,bundle);
      }
    } else {
      results.set(beach.id,readFromCache(beach.id) ?? generatePhysicalFallback(beach));
    }
  }

  return results;
}

/**
 * Fetches 14-day hourly live marine + weather signal bundle for a single beach.
 * Instant (<2 ms) when cached in memory/localStorage; falls back cleanly offline.
 */
export async function fetchBeachSignals(
  beach: BeachProfile,
  options: FetchLiveOptions = {},
): Promise<LiveSignalBundle> {
  if (options.offlineFallbackOnly) {
    const fallback = generatePhysicalFallback(beach);
    writeToCache(fallback);
    return fallback;
  }

  if (!options.forceRefresh) {
    const cached = readFromCache(beach.id);
    if (cached) return cached;
  }

  const inflight = inFlightRequests.get(beach.id);
  if (inflight && !options.forceRefresh) {
    return inflight;
  }

  const promise = (async () => {
    try {
      const batch = await fetchBatchFromOpenMeteo([beach], options.timeoutMs ?? FETCH_TIMEOUT_MS);
      return batch.get(beach.id) ?? generatePhysicalFallback(beach);
    } catch {
      const fallback = generatePhysicalFallback(beach);
      writeToCache(fallback);
      return fallback;
    } finally {
      inFlightRequests.delete(beach.id);
    }
  })();

  inFlightRequests.set(beach.id, promise);
  return promise;
}

/**
 * Fetches live signals for all provided beaches using regional batching (at most 12 beaches per HTTP batch)
 * with bounded concurrency so all supported beaches load fast without hitting API rate limits.
 */
export async function fetchAllBeachesSignals(
  beaches: BeachProfile[],
  options: FetchLiveOptions = {},
): Promise<Record<string, LiveSignalBundle>> {
  const output: Record<string, LiveSignalBundle> = {};

  if (options.offlineFallbackOnly) {
    for (const beach of beaches) {
      const fb = generatePhysicalFallback(beach);
      writeToCache(fb);
      output[beach.id] = fb;
    }
    return output;
  }

  const toFetch: BeachProfile[] = [];
  for (const beach of beaches) {
    if (!options.forceRefresh) {
      const cached = readFromCache(beach.id);
      if (cached) {
        output[beach.id] = cached;
        continue;
      }
    }
    toFetch.push(beach);
  }

  if (toFetch.length === 0) return output;

  // No cross-location borrowing, so use full batches to minimize HTTP requests.
  const batches:BeachProfile[][]=[];
  for(let i=0;i<toFetch.length;i+=MAX_BATCH_SIZE)batches.push(toFetch.slice(i,i+MAX_BATCH_SIZE));

  const timeoutMs = options.timeoutMs ?? FETCH_TIMEOUT_MS;
  const concurrency = 3;
  let cursor = 0;

  const runWorker = async () => {
    while (cursor < batches.length) {
      const batchIndex = cursor;
      cursor += 1;
      const batch = batches[batchIndex];
      try {
        const res = await fetchBatchFromOpenMeteo(batch, timeoutMs);
        for (const [id, bundle] of res.entries()) {
          output[id] = bundle;
        }
      } catch {
        for (const beach of batch) {
          const fb = readFromCache(beach.id) ?? generatePhysicalFallback(beach);
          output[beach.id] = fb;
        }
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, batches.length) }, runWorker));
  return output;
}

/**
 * Finds the index for the current full hour (defaults to current time).
 */
export function findCurrentHourIndex(hourly: HourlyRawSignal[], now: Date = new Date()): number {
  if (hourly.length === 0) return 0;
  const targetMs = Math.floor(now.getTime()/3600000)*3600000;
  let bestIndex = 0;
  let bestDiff = Number.POSITIVE_INFINITY;
  for (let i = 0; i < hourly.length; i += 1) {
    const diff = Math.abs(Date.parse(hourly[i].timeIso) - targetMs);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestIndex = i;
    }
  }
  return bestIndex;
}
