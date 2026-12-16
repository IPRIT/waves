/**
 * WAVEORBIS — Synchronized Real-World Satellite Map Wave Overlay & Fallback Bathymetry Engine
 *
 * Pure high-FPS HTML5 Canvas overlay synchronized to MapLibre GL `map.project([lon, lat])`.
 * Zero React dependencies, zero per-frame object churn where hot, built for 120Hz desktop
 * and Retina mobile displays.
 */

import { type Coast, loadCoast, localToLngLat } from './ocean/coast';
import { arrivalOffset, forecastSetup, frontOffset, residualPhase, type WaveClock, WaveTrain } from './ocean/waveTrain';
import type { StyleSpecification } from 'maplibre-gl';
import type {
  BeachHourForecast,
  BeachProfile,
  RegionId,
} from '../types/waves';

export type SatelliteMapMode = 'hybrid' | 'satellite' | 'ocean';

export interface ProjectedPoint {
  x: number;
  y: number;
}

export type ProjectFn = (lonLat: [number, number]) => ProjectedPoint;

export interface OverlayRenderState {
  project: ProjectFn;
  width: number;
  height: number;
  dpr: number;
  zoom: number;
  pitch: number;
  bearing: number;
  centerLon: number;
  centerLat: number;
  beaches: BeachProfile[];
  forecastsByBeachId: Record<string, BeachHourForecast>;
  selectedBeachId: string;
  hoveredBeachId: string | null;
  calibratedBeachIds: Set<string>;
  activeRegion: RegionId | 'all';
  showWaveOverlay: boolean;
  showDepths?: boolean;
  isMobile: boolean;
  timeSec: number;
  clock?: WaveClock;
}

export interface BeachHitTarget {
  beachId: string;
  x: number;
  y: number;
  radius: number;
  box?: LabelRect;
}

export interface WaveColorSpec {
  main: string;
  glow: string;
  soft: string;
  text: string;
  rgb: [number, number, number];
  labelRu: string;
}

export interface RegionCameraPreset {
  bounds: [[number, number], [number, number]];
  center: [number, number];
  zoom: number;
  pitch: number;
  bearing: number;
  labelRu: string;
}

const DEG2RAD = Math.PI / 180;
const TWO_PI = Math.PI * 2;
const METERS_PER_DEG_LAT = 111_320;

/**
 * Curated camera bounds for ALL of Southern/Central Thailand and each coastal region.
 */
export const REGION_CAMERA_PRESETS: Record<RegionId | 'all', RegionCameraPreset> = {
  all: {
    bounds: [
      [97.45, 6.15],
      [102.65, 13.15],
    ],
    center: [100.05, 9.65],
    zoom: 5.55,
    pitch: 18,
    bearing: 0,
    labelRu: 'Весь Таиланд',
  },
  phuket: {
    bounds: [
      [98.18, 7.72],
      [98.44, 8.20],
    ],
    center: [98.295, 7.95],
    zoom: 10.35,
    pitch: 32,
    bearing: 8,
    labelRu: 'Пхукет',
  },
  khaolak_krabi: {
    bounds: [
      [98.12, 7.52],
      [99.18, 8.85],
    ],
    center: [98.62, 8.22],
    zoom: 8.65,
    pitch: 28,
    bearing: 6,
    labelRu: 'Као Лак и Краби',
  },
  andaman_islands: {
    bounds: [
      [98.42, 6.38],
      [99.45, 8.15],
    ],
    center: [98.92, 7.30],
    zoom: 8.15,
    pitch: 28,
    bearing: 0,
    labelRu: 'Острова Андамана',
  },
  samui_gulf: {
    bounds: [
      [99.72, 9.38],
      [100.18, 10.18],
    ],
    center: [99.98, 9.75],
    zoom: 9.45,
    pitch: 32,
    bearing: -8,
    labelRu: 'Самуи, Панган и Тао',
  },
  huahin_west: {
    bounds: [
      [99.65, 11.65],
      [100.20, 12.92],
    ],
    center: [99.92, 12.35],
    zoom: 8.65,
    pitch: 26,
    bearing: -10,
    labelRu: 'Хуахин и Прачуап',
  },
  bali:{bounds:[[114.38,-8.93],[115.8,-8.02]],center:[115.11,-8.52],zoom:9,pitch:32,bearing:0,labelRu:'Бали'},
  east_gulf: {
    bounds: [
      [100.35, 7.05],
      [102.45, 13.05],
    ],
    center: [101.40, 10.55],
    zoom: 6.45,
    pitch: 22,
    bearing: 0,
    labelRu: 'Восток и Юг залива',
  },
};

export function getWaveHeightColor(heightM: number): WaveColorSpec {
  if (heightM < 0.25) {
    return {
      main: '#68b5a6',
      glow: 'rgba(104, 181, 166, 0.45)',
      soft: 'rgba(104, 181, 166, 0.16)',
      text: '#f5f8fa',
      rgb: [104, 181, 166],
      labelRu: 'Штиль',
    };
  }
  if (heightM < 0.6) {
    return {
      main: '#58a6d8',
      glow: 'rgba(88, 166, 216, 0.48)',
      soft: 'rgba(88, 166, 216, 0.18)',
      text: '#f5f8fa',
      rgb: [88, 166, 216],
      labelRu: 'Рябь',
    };
  }
  if (heightM < 1.2) {
    return {
      main: '#34c78a',
      glow: 'rgba(52, 199, 138, 0.50)',
      soft: 'rgba(52, 199, 138, 0.20)',
      text: '#f5f8fa',
      rgb: [52, 199, 138],
      labelRu: 'Волны',
    };
  }
  if (heightM < 2.0) {
    return {
      main: '#f5b841',
      glow: 'rgba(245, 184, 65, 0.52)',
      soft: 'rgba(245, 184, 65, 0.20)',
      text: '#fef9eb',
      rgb: [245, 184, 65],
      labelRu: 'Большие',
    };
  }
  return {
    main: '#f26b7a',
    glow: 'rgba(242, 107, 122, 0.55)',
    soft: 'rgba(242, 107, 122, 0.22)',
    text: '#fff2f4',
    rgb: [242, 107, 122],
    labelRu: 'Шторм',
  };
}

export function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

export function wrapAngleDeg(deg: number): number {
  let d = ((deg + 180) % 360 + 360) % 360 - 180;
  if (d === -180) d = 180;
  return d;
}

/**
 * Converts local east/north meter offsets around (lon, lat) into geographic coordinates.
 */
export function offsetLonLat(
  lon: number,
  lat: number,
  eastM: number,
  northM: number,
): [number, number] {
  const cosLat = Math.max(0.15, Math.cos(lat * DEG2RAD));
  return [
    lon + eastM / (METERS_PER_DEG_LAT * cosLat),
    lat + northM / METERS_PER_DEG_LAT,
  ];
}

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = (lat2 - lat1) * DEG2RAD;
  const dLon = (lon2 - lon1) * DEG2RAD;
  const a =
    Math.sin(dLat * 0.5) ** 2 +
    Math.cos(lat1 * DEG2RAD) * Math.cos(lat2 * DEG2RAD) * Math.sin(dLon * 0.5) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function findNearestBeach(
  beaches: BeachProfile[],
  lon: number,
  lat: number,
): { beach: BeachProfile; distanceKm: number } | null {
  let best: BeachProfile | null = null;
  let bestDist = Infinity;
  for (let i = 0; i < beaches.length; i += 1) {
    const b = beaches[i];
    const d = haversineKm(lat, lon, b.lat, b.lon);
    if (d < bestDist) {
      bestDist = d;
      best = b;
    }
  }
  return best ? { beach: best, distanceKm: bestDist } : null;
}

/**
 * Computes a cinematic 3D pitched camera over the real satellite bay, looking obliquely
 * across the incoming surf zone, headlands, and shoreline.
 */
export function computeBeachFlightCamera(beach: BeachProfile): {
  center: [number, number];
  zoom: number;
  pitch: number;
  bearing: number;
} {
  const faceRad = beach.facingDeg * DEG2RAD;
  // Offset focus slightly seaward so the surf zone + shoreline sit centered at 55° pitch.
  const seawardOffsetM = 140;
  const center = offsetLonLat(
    beach.lon,
    beach.lat,
    Math.sin(faceRad) * seawardOffsetM,
    Math.cos(faceRad) * seawardOffsetM,
  );
  // Look obliquely into the bay from slightly offshore so foreground shows live waves
  // and midground shows the real satellite beach, headlands, and coral reef.
  const bearing = ((beach.facingDeg + 158) % 360 + 360) % 360;
  return {
    center,
    zoom: 15.2,
    pitch: 55,
    bearing,
  };
}

// ============================================================================
// REAL-WORLD VECTOR FALLBACK GEOJSON (SHOWN INSTANTLY WHILE TILES LOAD OR OFFLINE)
// ============================================================================

const THAILAND_MAINLAND_RING: Array<[number, number]> = [
  [97.95, 14.20],
  [98.60, 14.00],
  [99.10, 13.70],
  [100.05, 13.52],
  [100.55, 13.55],
  [100.90, 13.38],
  [100.88, 12.92],
  [100.96, 12.66],
  [101.42, 12.63],
  [101.85, 12.48],
  [102.32, 12.22],
  [102.88, 11.65],
  [103.50, 10.85],
  [104.50, 10.45],
  [104.95, 14.35],
  [97.95, 14.35],
  [97.95, 14.20],
];

const MALAY_PENINSULA_RING: Array<[number, number]> = [
  // Gulf of Thailand west shore (southward from Bangkok Bight to Malaysia)
  [100.05, 13.52],
  [99.98, 13.10],
  [100.00, 12.75],
  [99.96, 12.50],
  [99.83, 11.82],
  [99.64, 11.30],
  [99.45, 10.90],
  [99.22, 10.45],
  [99.16, 9.95],
  [99.28, 9.35],
  [99.68, 9.18],
  [99.92, 9.05],
  [100.12, 8.45],
  [100.38, 7.80],
  [100.58, 7.22],
  [101.08, 6.88],
  [101.85, 6.45],
  [102.35, 5.85],
  [102.95, 5.30],
  // Cut across peninsula south
  [100.35, 5.30],
  // Andaman coast (northward back up through Satun, Trang, Krabi, Phang Nga, Khao Lak, Ranong, Myanmar)
  [100.10, 6.35],
  [99.78, 6.75],
  [99.42, 7.25],
  [99.22, 7.68],
  [98.85, 8.03],
  [98.58, 8.28],
  [98.36, 8.25],
  [98.24, 8.66],
  [98.26, 8.95],
  [98.38, 9.45],
  [98.58, 9.95],
  [98.66, 10.65],
  [98.58, 11.45],
  [98.48, 12.40],
  [98.25, 13.40],
  [97.95, 14.20],
  [100.05, 13.52],
];

const MAJOR_ISLANDS_RINGS: Array<Array<[number, number]>> = [
  // Phuket
  [
    [98.29, 8.17],
    [98.41, 8.15],
    [98.43, 7.94],
    [98.39, 7.79],
    [98.30, 7.76],
    [98.27, 7.97],
    [98.29, 8.17],
  ],
  // Koh Samui
  [
    [99.94, 9.57],
    [100.07, 9.56],
    [100.07, 9.44],
    [99.96, 9.42],
    [99.92, 9.50],
    [99.94, 9.57],
  ],
  // Koh Phangan
  [
    [99.97, 9.80],
    [100.07, 9.79],
    [100.08, 9.67],
    [99.99, 9.69],
    [99.96, 9.75],
    [99.97, 9.80],
  ],
  // Koh Tao
  [
    [99.82, 10.12],
    [99.86, 10.12],
    [99.85, 10.06],
    [99.82, 10.07],
    [99.82, 10.12],
  ],
  // Koh Lanta
  [
    [99.02, 7.66],
    [99.09, 7.65],
    [99.11, 7.47],
    [99.06, 7.47],
    [99.02, 7.66],
  ],
  // Koh Yao Yai
  [
    [98.57, 8.08],
    [98.62, 8.07],
    [98.61, 7.93],
    [98.56, 7.94],
    [98.57, 8.08],
  ],
  // Koh Chang
  [
    [102.27, 12.14],
    [102.38, 12.10],
    [102.44, 11.96],
    [102.35, 11.94],
    [102.26, 12.04],
    [102.27, 12.14],
  ],
  // Koh Phi Phi
  [
    [98.75, 7.77],
    [98.80, 7.76],
    [98.79, 7.72],
    [98.75, 7.73],
    [98.75, 7.77],
  ],
  // Koh Samet
  [
    [101.44, 12.58],
    [101.47, 12.58],
    [101.46, 12.53],
    [101.44, 12.54],
    [101.44, 12.58],
  ],
  // Koh Lipe
  [
    [99.29, 6.50],
    [99.32, 6.50],
    [99.32, 6.48],
    [99.29, 6.48],
    [99.29, 6.50],
  ],
];

const BATHYMETRY_SHELF_RINGS: Array<{ depthLabel: string; coords: Array<[number, number]> }> = [
  {
    depthLabel: 'gulf_shallow',
    coords: [
      [99.55, 13.45],
      [102.45, 12.60],
      [103.30, 9.80],
      [102.20, 6.30],
      [100.30, 6.90],
      [99.45, 9.50],
      [99.55, 13.45],
    ],
  },
  {
    depthLabel: 'andaman_shelf',
    coords: [
      [97.50, 10.60],
      [98.55, 10.20],
      [98.90, 7.90],
      [99.65, 6.40],
      [98.35, 5.90],
      [97.35, 7.80],
      [97.50, 10.60],
    ],
  },
];

export const FALLBACK_LAND_GEOJSON = {
  type: 'FeatureCollection' as const,
  features: [
    {
      type: 'Feature' as const,
      properties: { kind: 'mainland' },
      geometry: {
        type: 'Polygon' as const,
        coordinates: [THAILAND_MAINLAND_RING],
      },
    },
    {
      type: 'Feature' as const,
      properties: { kind: 'peninsula' },
      geometry: {
        type: 'Polygon' as const,
        coordinates: [MALAY_PENINSULA_RING],
      },
    },
    ...MAJOR_ISLANDS_RINGS.map((ring, idx) => ({
      type: 'Feature' as const,
      properties: { kind: 'island', idx },
      geometry: {
        type: 'Polygon' as const,
        coordinates: [ring],
      },
    })),
  ],
};

export const FALLBACK_SHELF_GEOJSON = {
  type: 'FeatureCollection' as const,
  features: BATHYMETRY_SHELF_RINGS.map((item) => ({
    type: 'Feature' as const,
    properties: { depthLabel: item.depthLabel },
    geometry: {
      type: 'Polygon' as const,
      coordinates: [item.coords],
    },
  })),
};

export const ESRI_IMAGERY_TILES =
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
export const ESRI_LABELS_TILES =
  'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}';
/** Local relief, satellite imagery and optional labels. Marine depth data
 * is installed alongside the regional satellite grids in addAtlas(). */
export function buildThailandMapStyle(initialMode: SatelliteMapMode): StyleSpecification {
  const showLabels = initialMode === 'hybrid';

  return {
    version: 8,
    name: 'Waveorbis · Thailand & Bali',
    projection:{type:'globe'},
    sky:{
      'sky-color':'#75a9c5','horizon-color':'#e5f2fb','fog-color':'#aec2cc',
      'horizon-fog-blend':.18,'sky-horizon-blend':.62,
      'atmosphere-blend':['interpolate',['linear'],['zoom'],0,1,4,1,6,0],
    },
    sources: {
      'relief': {
        type:'raster-dem',encoding:'terrarium',tileSize:256,minzoom:12,maxzoom:12,
        tiles:['relief://tiles/{z}/{x}/{y}'],
        attribution:'Mapzen / USGS',
      },
      'fallback-shelf': {
        type: 'geojson',
        data: FALLBACK_SHELF_GEOJSON,
      },
      'fallback-land': {
        type: 'geojson',
        data: FALLBACK_LAND_GEOJSON,
      },
      'esri-imagery': {
        type: 'raster',
        tiles: [ESRI_IMAGERY_TILES],
        tileSize: 256,
        maxzoom: 18,
        attribution: 'Esri, Maxar, Earthstar Geographics',
      },
      'esri-labels': {
        type: 'raster',
        tiles: [ESRI_LABELS_TILES],
        tileSize: 256,
        maxzoom: 16,
      },
    },
    layers: [
      {
        id: 'abyss-background',
        type: 'background',
        paint: {
          'background-color': '#041222',
        },
      },
      {
        id: 'fallback-shelf-fill',
        type: 'fill',
        source: 'fallback-shelf',
        paint: {
          'fill-color': '#08253c',
          'fill-opacity': 0.72,
        },
      },
      {
        id: 'fallback-shelf-outline',
        type: 'line',
        source: 'fallback-shelf',
        paint: {
          'line-color': '#185075',
          'line-width': 1,
          'line-opacity': 0.45,
          'line-dasharray': [4, 4],
        },
      },
      {
        id: 'fallback-land-fill',
        type: 'fill',
        source: 'fallback-land',
        paint: {
          'fill-color': '#0e2431',
          'fill-opacity': 0.96,
        },
      },
      {
        id: 'fallback-land-glow',
        type: 'line',
        source: 'fallback-land',
        paint: {
          'line-color': '#2aa4c4',
          'line-width': 1.4,
          'line-opacity': 0.55,
        },
      },
      {
        id: 'esri-imagery-layer',
        type: 'raster',
        source: 'esri-imagery',
        layout: {
          visibility: 'none',
        },
        paint: {
          'raster-opacity': 1,
          'raster-fade-duration': 180,
          'raster-contrast': 0.08,
          'raster-saturation': 0.14,
          'raster-brightness-min': 0.02,
        },
      },
      {
        id: 'esri-labels-layer',
        type: 'raster',
        source: 'esri-labels',
        layout: {
          visibility: showLabels ? 'visible' : 'none',
        },
        paint: {
          'raster-opacity': 0.86,
          'raster-fade-duration': 160,
        },
      },
    ],
  };
}

// ============================================================================
// WATER MASK & DETERMINISTIC MACRO PARTICLE POOLS (ZERO PER-FRAME ALLOCATIONS)
// ============================================================================

interface WaterSeed {
  lon: number;
  lat: number;
  basin: 'andaman' | 'gulf';
  phaseOffset: number;
  scale: number;
}

/**
 * Fast piecewise-linear longitude of the Malay Peninsula / Thailand coasts
 * so macro swell trains & wind ribbons stay strictly over open ocean water.
 */
function approxWestCoastLon(lat: number): number {
  if (lat >= 10.5) return 98.58;
  if (lat >= 9.0) return 98.30 + ((lat - 9.0) / 1.5) * 0.28;
  if (lat >= 8.0) return 98.24 + ((lat - 8.0) / 1.0) * 0.06;
  if (lat >= 7.0) return 99.45 - ((lat - 7.0) / 1.0) * 1.21;
  return 100.05 - ((lat - 6.0) / 1.0) * 0.60;
}

function approxEastCoastLon(lat: number): number {
  if (lat >= 12.6) return 100.02;
  if (lat >= 11.4) return 99.65 + ((lat - 11.4) / 1.2) * 0.37;
  if (lat >= 9.6) return 99.22 + ((lat - 9.6) / 1.8) * 0.43;
  if (lat >= 8.2) return 100.18 - ((lat - 8.2) / 1.4) * 0.96;
  if (lat >= 7.0) return 100.85 - ((lat - 7.0) / 1.2) * 0.67;
  return 102.10 - ((lat - 6.0) / 1.0) * 1.25;
}

function approxCambodiaEastLimitLon(lat: number): number {
  if (lat >= 12.6) return 101.20;
  if (lat >= 11.8) return 102.45 - ((lat - 11.8) / 0.8) * 1.25;
  if (lat >= 10.4) return 103.40 - ((lat - 10.4) / 1.4) * 0.95;
  return 103.50;
}

function isInThailandOpenSea(lon: number, lat: number): 'andaman' | 'gulf' | null {
  if (lat < 5.9 || lat > 13.15) return null;
  if (lon >= 96.2 && lon <= approxWestCoastLon(lat) - 0.16 && lat <= 10.2) {
    return 'andaman';
  }
  if (
    lon >= approxEastCoastLon(lat) + 0.18 &&
    lon <= approxCambodiaEastLimitLon(lat) - 0.15 &&
    lat <= 13.05
  ) {
    return 'gulf';
  }
  return null;
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function buildWaterSeeds(count: number, seedNum: number): WaterSeed[] {
  const rand = seededRand(seedNum);
  const out: WaterSeed[] = [];
  let guard = 0;
  while (out.length < count && guard < count * 18) {
    guard += 1;
    const lon = 96.4 + rand() * 6.8;
    const lat = 6.0 + rand() * 7.1;
    const basin = isInThailandOpenSea(lon, lat);
    if (!basin) continue;
    out.push({
      lon,
      lat,
      basin,
      phaseOffset: rand(),
      scale: 0.72 + rand() * 0.62,
    });
  }
  return out;
}

const MACRO_SWELL_SEEDS: WaterSeed[] = buildWaterSeeds(44, 4219);
const MACRO_WIND_SEEDS: WaterSeed[] = buildWaterSeeds(68, 9137);

interface BasinTelemetry {
  avgHeightM: number;
  avgPeriodS: number;
  swellFromDeg: number;
  windFromDeg: number;
  windSpeedKmh: number;
}

function computeBasinTelemetry(
  beaches: BeachProfile[],
  forecastsByBeachId: Record<string, BeachHourForecast>,
): { andaman: BasinTelemetry; gulf: BasinTelemetry } {
  let aCount = 0;
  let aH = 0;
  let aT = 0;
  let aSinSwell = 0;
  let aCosSwell = 0;
  let aSinWind = 0;
  let aCosWind = 0;
  let aWind = 0;

  let gCount = 0;
  let gH = 0;
  let gT = 0;
  let gSinSwell = 0;
  let gCosSwell = 0;
  let gSinWind = 0;
  let gCosWind = 0;
  let gWind = 0;

  for (let i = 0; i < beaches.length; i += 1) {
    const b = beaches[i];
    const f = forecastsByBeachId[b.id];
    if (!f) continue;

    const swellRad = f.effectiveDirectionDeg * DEG2RAD;
    const windRad = f.raw.windDirectionDeg * DEG2RAD;

    if (b.basin === 'andaman') {
      aCount += 1;
      aH += f.p50M;
      aT += f.effectivePeriodS;
      aSinSwell += Math.sin(swellRad) * Math.max(0.2, f.p50M);
      aCosSwell += Math.cos(swellRad) * Math.max(0.2, f.p50M);
      aSinWind += Math.sin(windRad);
      aCosWind += Math.cos(windRad);
      aWind += f.raw.windSpeedKmh;
    } else {
      gCount += 1;
      gH += f.p50M;
      gT += f.effectivePeriodS;
      gSinSwell += Math.sin(swellRad) * Math.max(0.2, f.p50M);
      gCosSwell += Math.cos(swellRad) * Math.max(0.2, f.p50M);
      gSinWind += Math.sin(windRad);
      gCosWind += Math.cos(windRad);
      gWind += f.raw.windSpeedKmh;
    }
  }

  const normalizeDeg = (sinVal: number, cosVal: number, fallback: number): number => {
    if (Math.hypot(sinVal, cosVal) < 1e-4) return fallback;
    return ((Math.atan2(sinVal, cosVal) / DEG2RAD) + 360) % 360;
  };

  return {
    andaman: {
      avgHeightM: aCount > 0 ? aH / aCount : 0.6,
      avgPeriodS: aCount > 0 ? aT / aCount : 9.5,
      swellFromDeg: normalizeDeg(aSinSwell, aCosSwell, 255),
      windFromDeg: normalizeDeg(aSinWind, aCosWind, 55),
      windSpeedKmh: aCount > 0 ? aWind / aCount : 12,
    },
    gulf: {
      avgHeightM: gCount > 0 ? gH / gCount : 0.85,
      avgPeriodS: gCount > 0 ? gT / gCount : 7.0,
      swellFromDeg: normalizeDeg(gSinSwell, gCosSwell, 60),
      windFromDeg: normalizeDeg(gSinWind, gCosWind, 55),
      windSpeedKmh: gCount > 0 ? gWind / gCount : 18,
    },
  };
}

// ============================================================================
// STANDALONE 2D FALLBACK PROJECTION (ONLY IF WEBGL CONTEXT UNAVAILABLE)
// ============================================================================

export interface FallbackCameraState {
  centerLon: number;
  centerLat: number;
  zoom: number;
}

/**
 * Pure WebMercator 2D projection helper used ONLY if WebGL context initialization fails
 * (e.g., restricted headless environment), ensuring ThailandSatelliteMap never renders blank.
 */
export function projectWebMercator(
  lon: number,
  lat: number,
  cam: FallbackCameraState,
  width: number,
  height: number,
): ProjectedPoint {
  const scale = 256 * Math.pow(2, cam.zoom);
  const toMercX = (l: number) => ((l + 180) / 360) * scale;
  const toMercY = (la: number) => {
    const rad = clamp(la, -85, 85) * DEG2RAD;
    return ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) * 0.5) * scale;
  };
  return {
    x: width * 0.5 + (toMercX(lon) - toMercX(cam.centerLon)),
    y: height * 0.5 + (toMercY(lat) - toMercY(cam.centerLat)),
  };
}

export function renderFallbackVectorBase(
  ctx: CanvasRenderingContext2D,
  project: ProjectFn,
  width: number,
  height: number,
): void {
  const grad = ctx.createLinearGradient(0, 0, 0, height);
  grad.addColorStop(0, '#041222');
  grad.addColorStop(0.5, '#061c33');
  grad.addColorStop(1, '#04101e');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Draw bathymetric shelves
  ctx.save();
  ctx.fillStyle = 'rgba(14, 58, 92, 0.42)';
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.20)';
  ctx.lineWidth = 1;
  for (const shelf of BATHYMETRY_SHELF_RINGS) {
    ctx.beginPath();
    shelf.coords.forEach((coord, i) => {
      const p = project(coord);
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  // Draw Thailand landmass & islands
  const rings: Array<Array<[number, number]>> = [
    THAILAND_MAINLAND_RING,
    MALAY_PENINSULA_RING,
    ...MAJOR_ISLANDS_RINGS,
  ];
  ctx.fillStyle = '#0e2432';
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
  ctx.lineWidth = 1.4;
  for (const ring of rings) {
    ctx.beginPath();
    ring.forEach((coord, i) => {
      const p = project(coord);
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

// ============================================================================
// MAIN HIGH-FPS CANVAS OVERLAY RENDERER
// ============================================================================

interface LabelRect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

const FLAGSHIP_BEACH_IDS = new Set([
  'kata',
  'railay-west',
  'memories-pakarang',
  'koh-lipe-pattaya',
  'samui-chaweng',
  'tao-sairee',
  'hua-hin',
  'koh-chang-lonely-whitesand',
  'songkhla-samila',
]);

function parseBangkokHour(iso: string | undefined): number {
  if (!iso) return 11;
  const match = iso.match(/T(\d{2}):(\d{2})/);
  if (match) {
    return Number(match[1]) + Number(match[2]) / 60;
  }
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 11;
  return ((d.getUTCHours() + 7) % 24) + d.getUTCMinutes() / 60;
}

interface SolarWavePalette {
  crestRgb: [number, number, number];
  foamRgb: [number, number, number];
  nightGlazeAlpha: number;
  sunIntensity: number;
}

function computeSolarWavePalette(timeIso: string | undefined, cloudCoverPct = 20): SolarWavePalette {
  const hr = parseBangkokHour(timeIso);
  const cloudDamp = clamp(1 - (cloudCoverPct / 100) * 0.28, 0.68, 1);

  // Dawn (05:30 - 08:00)
  if (hr >= 5.5 && hr < 8.0) {
    const t = (hr - 5.5) / 2.5;
    return {
      crestRgb: [
        Math.round(255 - 19 * t),
        Math.round(218 + 35 * t),
        Math.round(196 + 59 * t),
      ],
      foamRgb: [255, 244, 236],
      nightGlazeAlpha: Math.max(0, (1 - t) * 0.14),
      sunIntensity: (0.85 + 0.15 * t) * cloudDamp,
    };
  }
  // Tropical Day (08:00 - 16:30)
  if (hr >= 8.0 && hr < 16.5) {
    return {
      crestRgb: [236, 253, 255],
      foamRgb: [248, 253, 255],
      nightGlazeAlpha: 0,
      sunIntensity: 1.0 * cloudDamp,
    };
  }
  // Golden Hour & Sunset (16:30 - 19:00)
  if (hr >= 16.5 && hr < 19.0) {
    const t = (hr - 16.5) / 2.5;
    return {
      crestRgb: [
        255,
        Math.round(238 - 44 * t),
        Math.round(210 - 68 * t),
      ],
      foamRgb: [255, 239, 214],
      nightGlazeAlpha: t * 0.16,
      sunIntensity: (0.96 - 0.18 * t) * cloudDamp,
    };
  }
  // Tropical Moonlit Night (19:00 - 05:30)
  return {
    crestRgb: [165, 243, 252],
    foamRgb: [207, 250, 254],
    nightGlazeAlpha: 0.22,
    sunIntensity: 0.78 * cloudDamp,
  };
}

export class MapWaveOverlayRenderer {
  private hitTargets: BeachHitTarget[] = [];
  private coasts = new Map<string,{coast:Coast|null; train:WaveTrain; forecast:BeachHourForecast}>();
  private placedLabels: LabelRect[] = [];

  public getHitTargets(): readonly BeachHitTarget[] {
    return this.hitTargets;
  }

  public hitTestBeach(screenX: number, screenY: number): string | null {
    // Check in reverse draw order so top-most (selected / hovered) beacons win
    let bestId: string | null = null;
    let bestDistSq = Infinity;
    for (let i = this.hitTargets.length - 1; i >= 0; i -= 1) {
      const target = this.hitTargets[i];
      const box=target.box;
      if(box&&screenX>=box.x1&&screenX<=box.x2&&screenY>=box.y1&&screenY<=box.y2)return target.beachId;
      const dx = screenX - target.x;
      const dy = screenY - target.y;
      const dSq = dx * dx + dy * dy;
      const rSq = target.radius * target.radius;
      if (dSq <= rSq && dSq < bestDistSq) {
        bestDistSq = dSq;
        bestId = target.beachId;
      }
    }
    return bestId;
  }

  public render(ctx: CanvasRenderingContext2D, state: OverlayRenderState): void {
    const { width, height, dpr, zoom, showWaveOverlay, forecastsByBeachId, selectedBeachId } = state;
    if (width <= 0 || height <= 0) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    // Subtle time-of-day atmospheric glaze synchronized with the 14-day timeline scrubber
    const activeForecast = forecastsByBeachId[selectedBeachId];
    if (activeForecast&&!state.showDepths) {
      const solar = computeSolarWavePalette(activeForecast.timeIso, activeForecast.raw.cloudCoverPct);
      if (solar.nightGlazeAlpha > 0.01) {
        ctx.fillStyle = `rgba(3, 10, 26, ${solar.nightGlazeAlpha.toFixed(3)})`;
        ctx.fillRect(0, 0, width, height);
      }
    }

    if ((showWaveOverlay||state.showDepths) && zoom>4) {
      const macroAlpha = clamp((12.8 - zoom) / 1.8, 0, 1);
      if (macroAlpha > 0.01 && showWaveOverlay) {
        this.renderMacroOceanFields(ctx, state, macroAlpha);
      }

      const coastalAlpha = clamp((zoom - 11.4) / 1.45, 0, 1);
      if (coastalAlpha > 0.01) {
        this.renderCoastalWaveFronts(ctx, state, coastalAlpha);
      }
    }

    if (zoom < 4.7) {
      this.hitTargets.length=0;
      const b=state.beaches.find(x=>x.id===selectedBeachId);
      if(!b)return;
      const p=state.project([b.lon,b.lat]);
      ctx.fillStyle='#fff';
      ctx.beginPath();ctx.arc(p.x,p.y,5,0,TWO_PI);ctx.fill();
      this.hitTargets.push({beachId:b.id,...p,radius:22});
      return;
    }
    this.renderBeachBeacons(ctx, state);
  }

  // --------------------------------------------------------------------------
  // LAYER 1: COUNTRY / REGION ZOOM — SWELL TRAINS & MONSOON WIND STREAMLINES
  // --------------------------------------------------------------------------

  private renderMacroOceanFields(
    ctx: CanvasRenderingContext2D,
    state: OverlayRenderState,
    alpha: number,
  ): void {
    const { project, width, height, timeSec, beaches, forecastsByBeachId, isMobile, zoom } = state;
    const basins = computeBasinTelemetry(beaches, forecastsByBeachId);

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // 1. Subtle basin energy luminance halos around active swell spots
    for (let i = 0; i < beaches.length; i += 1) {
      const b = beaches[i];
      const f = forecastsByBeachId[b.id];
      if (!f || f.p50M < 0.35) continue;
      // Only sample subset for glow halos so overlapping beaches don't over-saturate
      if (i % 2 === 1 && b.id !== state.selectedBeachId) continue;

      const p = project([b.lon, b.lat]);
      if (p.x < -80 || p.x > width + 80 || p.y < -80 || p.y > height + 80) continue;

      const color = getWaveHeightColor(f.p50M);
      const radiusPx = clamp(24 + f.p50M * 26 + (zoom - 5) * 4, 22, 86);
      const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, radiusPx);
      const peakA = clamp(0.16 * alpha * (0.65 + f.p50M * 0.4), 0.03, 0.24);
      grad.addColorStop(
        0,
        `rgba(${color.rgb[0]}, ${color.rgb[1]}, ${color.rgb[2]}, ${peakA.toFixed(3)})`,
      );
      grad.addColorStop(1, `rgba(${color.rgb[0]}, ${color.rgb[1]}, ${color.rgb[2]}, 0)`);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(p.x, p.y, radiusPx, 0, TWO_PI);
      ctx.fill();
    }

    // 2. Luminous directional swell trains sweeping Andaman Sea & Gulf of Thailand
    const swellCount = isMobile ? Math.floor(MACRO_SWELL_SEEDS.length * 0.72) : MACRO_SWELL_SEEDS.length;
    const spanDegBase = clamp(0.32 * Math.pow(0.84, Math.max(0, zoom - 5.5)), 0.055, 0.36);

    for (let i = 0; i < swellCount; i += 1) {
      const seed = MACRO_SWELL_SEEDS[i];
      const telemetry = seed.basin === 'andaman' ? basins.andaman : basins.gulf;
      const color = getWaveHeightColor(telemetry.avgHeightM);

      // Propagation direction = opposite of "from" direction
      const travelDeg = (telemetry.swellFromDeg + 180) % 360;
      const travelRad = travelDeg * DEG2RAD;
      const dirEast = Math.sin(travelRad);
      const dirNorth = Math.cos(travelRad);
      // Crest tangent is perpendicular to propagation direction
      const tanEast = Math.cos(travelRad);
      const tanNorth = -Math.sin(travelRad);

      const speed = 1 / Math.max(6, telemetry.avgPeriodS*1.6);
      const cycle = (timeSec * speed + seed.phaseOffset) % 1;
      const lifeEnv = Math.sin(cycle * Math.PI);
      if (lifeEnv < 0.04) continue;

      const driftDeg = (cycle - 0.5) * spanDegBase * 1.45;
      const cLon = seed.lon + dirEast * driftDeg;
      const cLat = seed.lat + dirNorth * driftDeg;

      const centerScreen = project([cLon, cLat]);
      if (
        centerScreen.x < -90 ||
        centerScreen.x > width + 90 ||
        centerScreen.y < -90 ||
        centerScreen.y > height + 90
      ) {
        continue;
      }

      const halfWidthDeg = spanDegBase * 0.52 * seed.scale;
      const spacingDeg = spanDegBase * 0.15;
      const waveAlpha = alpha * lifeEnv * clamp(0.28 + telemetry.avgHeightM * 0.34, 0.22, 0.74);

      // Draw 3 parallel curved swell train arcs
      for (let k = -1; k <= 1; k += 1) {
        const subWeight = k === 0 ? 1 : 0.58;
        const offLon = cLon + dirEast * k * spacingDeg;
        const offLat = cLat + dirNorth * k * spacingDeg;

        const pStart = project([
          offLon - tanEast * halfWidthDeg,
          offLat - tanNorth * halfWidthDeg,
        ]);
        const pMid = project([
          offLon + dirEast * spacingDeg * 0.55,
          offLat + dirNorth * spacingDeg * 0.55,
        ]);
        const pEnd = project([
          offLon + tanEast * halfWidthDeg,
          offLat + tanNorth * halfWidthDeg,
        ]);

        ctx.strokeStyle = `rgba(${color.rgb[0]}, ${color.rgb[1]}, ${color.rgb[2]}, ${(waveAlpha * subWeight).toFixed(3)})`;
        ctx.lineWidth = (k === 0 ? 2.1 : 1.25) * clamp(0.75 + telemetry.avgHeightM * 0.32, 0.75, 1.55);
        ctx.beginPath();
        ctx.moveTo(pStart.x, pStart.y);
        ctx.quadraticCurveTo(pMid.x, pMid.y, pEnd.x, pEnd.y);
        ctx.stroke();

        if (k === 0 && telemetry.avgHeightM >= 0.45) {
          ctx.strokeStyle = `rgba(240, 253, 255, ${(waveAlpha * 0.45).toFixed(3)})`;
          ctx.lineWidth = 0.85;
          ctx.stroke();
        }
      }
    }

    // 3. Monsoon wind streamlines (silky tapered trajectories over sea)
    const windCount = isMobile ? Math.floor(MACRO_WIND_SEEDS.length * 0.65) : MACRO_WIND_SEEDS.length;
    const windLenDeg = clamp(0.46 * Math.pow(0.84, Math.max(0, zoom - 5.5)), 0.08, 0.52);

    for (let i = 0; i < windCount; i += 1) {
      const seed = MACRO_WIND_SEEDS[i];
      const telemetry = seed.basin === 'andaman' ? basins.andaman : basins.gulf;
      const travelRad = ((telemetry.windFromDeg + 180) % 360) * DEG2RAD;
      const dirEast = Math.sin(travelRad);
      const dirNorth = Math.cos(travelRad);

      const speed = 0.16 + telemetry.windSpeedKmh * 0.011;
      const cycle = (timeSec * speed + seed.phaseOffset) % 1;
      const lifeEnv = Math.sin(cycle * Math.PI);
      if (lifeEnv < 0.05) continue;

      const headOffset = (cycle - 0.5) * windLenDeg * 1.9;
      const tailLen = windLenDeg * (0.45 + 0.45 * seed.scale);
      const headLon = seed.lon + dirEast * headOffset;
      const headLat = seed.lat + dirNorth * headOffset;
      const tailLon = headLon - dirEast * tailLen;
      const tailLat = headLat - dirNorth * tailLen;

      const pHead = project([headLon, headLat]);
      if (pHead.x < -70 || pHead.x > width + 70 || pHead.y < -70 || pHead.y > height + 70) {
        continue;
      }
      const pTail = project([tailLon, tailLat]);

      const streamAlpha = alpha * lifeEnv * clamp(0.16 + telemetry.windSpeedKmh * 0.009, 0.14, 0.42);
      const grad = ctx.createLinearGradient(pTail.x, pTail.y, pHead.x, pHead.y);
      grad.addColorStop(0, 'rgba(186, 230, 253, 0)');
      grad.addColorStop(0.65, `rgba(186, 230, 253, ${(streamAlpha * 0.72).toFixed(3)})`);
      grad.addColorStop(1, `rgba(240, 249, 255, ${streamAlpha.toFixed(3)})`);

      ctx.strokeStyle = grad;
      ctx.lineWidth = 1.15;
      ctx.beginPath();
      ctx.moveTo(pTail.x, pTail.y);
      ctx.lineTo(pHead.x, pHead.y);
      ctx.stroke();
    }

    ctx.restore();
  }

  // --------------------------------------------------------------------------
  // LAYER 2: CLOSE-UP BEACH ZOOM — REFRACTING 3D WAVE CRESTS, FOAM & VECTORS
  // --------------------------------------------------------------------------

  private renderCoastalWaveFronts(
    ctx: CanvasRenderingContext2D,
    state: OverlayRenderState,
    alpha: number,
  ): void {
    const { beaches, forecastsByBeachId, project, width, height, selectedBeachId } = state;

    // Collect beaches currently visible in/near the viewport, up to 3 closest
    const candidates: Array<{ beach: BeachProfile; forecast: BeachHourForecast; distSq: number }> = [];
    const cx = width * 0.5;
    const cy = height * 0.5;
    const padX = width * 0.42;
    const padY = height * 0.42;

    for (let i = 0; i < beaches.length; i += 1) {
      const b = beaches[i];
      const f = forecastsByBeachId[b.id];
      if (!f) continue;
      const p = project([b.lon, b.lat]);
      if (p.x < -padX || p.x > width + padX || p.y < -padY || p.y > height + padY) continue;
      const dx = p.x - cx;
      const dy = p.y - cy;
      const priorityBias = b.id === selectedBeachId ? 0.35 : 1;
      candidates.push({ beach: b, forecast: f, distSq: (dx * dx + dy * dy) * priorityBias });
    }

    if (candidates.length === 0) return;
    candidates.sort((a, b) => a.distSq - b.distSq);
    const activeCount = Math.min(candidates.length, state.isMobile ? 2 : 3);

    for (let i = 0; i < activeCount; i += 1) {
      this.renderSingleBeachWaves(
        ctx,
        state,
        candidates[i].beach,
        candidates[i].forecast,
        alpha * (i === 0 ? 1 : 0.72),
        i === 0,
      );
    }
  }

  private renderSingleBeachWaves(
    ctx: CanvasRenderingContext2D,
    state: OverlayRenderState,
    beach: BeachProfile,
    forecast: BeachHourForecast,
    alpha: number,
    showVectors: boolean,
  ): void {
    const { project, timeSec, zoom }=state;
    let entry=this.coasts.get(beach.id);
    if(!entry) {
      const current={coast:null as Coast|null,train:new WaveTrain(forecastSetup(beach,forecast)),forecast};
      this.coasts.set(beach.id,current);
      if(this.coasts.size>4)this.coasts.delete(this.coasts.keys().next().value!);
      void loadCoast(beach).then(coast=>{current.coast=coast;}).catch(()=>this.coasts.delete(beach.id));
      entry=current;
    }
    if(entry.forecast!==forecast){
      entry.forecast=forecast;
      entry.train.reset(forecastSetup(beach,forecast));
    }
    const {train,coast}=entry;
    if(!coast)return;
    if(state.showDepths && zoom>12.5) {
      // Modelled local profile, labelled independently of the 15" NOAA grid.
      const depths=zoom<14 ? [5,10,20] : [1,2,5,10,20];
      ctx.save();
      ctx.globalAlpha=clamp((zoom-12.5)*.8,0,.92);
      ctx.lineWidth=1.2;
      ctx.setLineDash([6,4]);
      ctx.font='600 11px -apple-system, system-ui, sans-serif';
      ctx.textAlign='center';
      for(const depth of depths){
        let lo=0,hi=1000;
        if(train.at(hi,3)<depth)continue;
        for(let i=0;i<16;i++){
          const mid=(lo+hi)*.5;
          if(train.at(mid,3)<depth)lo=mid;
          else hi=mid;
        }
        ctx.beginPath();
        let started=false,label:ProjectedPoint|undefined;
        const d=hi+train.line;
        for(let j=-28;j<=28;j++){
          const x=j*8;
          const z=coast.shoreAt(x,d);
          if(Math.abs(coast.sample(x,z)-d)>3 || Math.abs(z+d)>98){started=false;continue;}
          const point=project(localToLngLat(beach,x,z));
          if(started)ctx.lineTo(point.x,point.y);else ctx.moveTo(point.x,point.y);
          started=true;
          if(j===((depth%3)-1)*9)label=point;
        }
        ctx.strokeStyle='rgba(228,255,255,.82)';
        ctx.stroke();
        if(label){
          ctx.fillStyle='rgba(1,32,55,.84)';
          ctx.beginPath();ctx.roundRect(label.x-21,label.y-9,42,18,8);ctx.fill();
          ctx.fillStyle='#edffff';ctx.fillText('≈'+depth+' м',label.x,label.y+4);
        }
      }
      ctx.restore();
    }
    if(!state.showWaveOverlay || forecast.p50M<.05)return;
    const sample=state.selectedBeachId===beach.id?state.clock:undefined;
    const t=sample?.seconds??timeSec;
    const clock=(sample?.radians??timeSec*train.omega)+residualPhase(t);
    const start=Math.floor(clock/TWO_PI);
    const count=Math.min(25,2+Math.floor(train.at(570)/TWO_PI));
    const segments=state.isMobile ? 16:28;
    ctx.save();
    ctx.strokeStyle='#f6ffff';
    ctx.lineJoin='round';
    ctx.lineCap='round';
    for(let n=start-1;n<start+count;n++) {
      const phase=TWO_PI*n-clock;
      const d=train.distanceAt(phase);
      const fade=clamp((590-d)/210,0,1)*clamp((d+26)/28,0,1);
      if(fade<.005)continue;
      const broken=d<train.breaker*1.2;
      ctx.globalAlpha=alpha*fade*(broken?.84:.40)*clamp(forecast.p50M*1.45,.19,1);
      ctx.lineWidth=broken?clamp((zoom-10)*.6,1.3,4):1;
      ctx.beginPath();
      let active=false;
      for(let j=0;j<=segments;j++) {
        const x=(j/segments-.5)*Math.min(940,442+d*.7);
        const zero=coast.shoreAt(x);
        const cross=train.distanceAt(phase-frontOffset(x,t)-x*train.alongK-arrivalOffset(train,zero,0))+train.line;
        const z=zero-cross;
        if(coast.sample(x,z)<0 || coast.sample(x,z,3)>.15){active=false;continue;}
        const p=project(localToLngLat(beach,x,z));
        if(active)ctx.lineTo(p.x,p.y);
        else ctx.moveTo(p.x,p.y);
        active=true;
      }
      ctx.stroke();
    }
    if(showVectors && zoom>13.3){
      const size=clamp(290-26*(zoom-13),70,330);
      this.drawGeoVectorArrow(ctx,project,localToLngLat(beach,-size*.68,-size*1.22),
        (forecast.effectiveDirectionDeg+180)%360,size*.57,'#fff',
        `Волны · ${forecast.effectivePeriodS.toFixed(1)} с`,alpha*.94,timeSec);
      this.drawGeoVectorArrow(ctx,project,localToLngLat(beach,size*.68,-size*1.22),
        (forecast.raw.windDirectionDeg+180)%360,size*.57,'#d7eaff',
        `Ветер · ${Math.round(forecast.raw.windSpeedKmh)} км/ч`,alpha*.92,timeSec+.5);
    }
    ctx.restore();
  }

  private drawGeoVectorArrow(
    ctx: CanvasRenderingContext2D,
    project: ProjectFn,
    originGeo: [number, number],
    travelDeg: number,
    lengthM: number,
    strokeColor: string,
    label: string,
    alpha: number,
    timeSec: number,
  ): void {
    if (alpha < 0.05) return;
    const rad = travelDeg * DEG2RAD;
    const halfM = lengthM * 0.5;
    const tailGeo = offsetLonLat(originGeo[0], originGeo[1], -Math.sin(rad) * halfM, -Math.cos(rad) * halfM);
    const tipGeo = offsetLonLat(originGeo[0], originGeo[1], Math.sin(rad) * halfM, Math.cos(rad) * halfM);

    const pTail = project(tailGeo);
    const pTip = project(tipGeo);
    const dx = pTip.x - pTail.x;
    const dy = pTip.y - pTail.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 14) return;

    const ux = dx / dist;
    const uy = dy / dist;
    // Clamp screen arrow length so it stays refined at all zoom levels
    const clampedLen = clamp(dist, 32, 74);
    const midX = (pTail.x + pTip.x) * 0.5;
    const midY = (pTail.y + pTip.y) * 0.5;
    const x1 = midX - ux * clampedLen * 0.5;
    const y1 = midY - uy * clampedLen * 0.5;
    const x2 = midX + ux * clampedLen * 0.5;
    const y2 = midY + uy * clampedLen * 0.5;

    ctx.save();
    ctx.globalAlpha = alpha;

    // Dark backing halo for crystal readability over bright satellite water
    ctx.strokeStyle = 'rgba(3, 12, 24, 0.72)';
    ctx.lineWidth = 5.5;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    // Glowing shaft
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    // Animated pulse bead moving along shaft
    const pulseT = (timeSec * 0.7) % 1;
    const px = x1 + (x2 - x1) * pulseT;
    const py = y1 + (y2 - y1) * pulseT;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(px, py, 2.3, 0, TWO_PI);
    ctx.fill();

    // Arrowhead
    const headLen = 9;
    const perpX = -uy;
    const perpY = ux;
    ctx.fillStyle = strokeColor;
    ctx.beginPath();
    ctx.moveTo(x2 + ux * 2, y2 + uy * 2);
    ctx.lineTo(x2 - ux * headLen + perpX * 5.2, y2 - uy * headLen + perpY * 5.2);
    ctx.lineTo(x2 - ux * headLen - perpX * 5.2, y2 - uy * headLen - perpY * 5.2);
    ctx.closePath();
    ctx.fill();

    // Borderless neutral Apple frosted glass label pill
    ctx.font = '600 10.5px -apple-system, BlinkMacSystemFont, Inter, sans-serif';
    const textW = ctx.measureText(label).width;
    const pillW = textW + 16;
    const pillH = 21;
    const pillX = midX - pillW * 0.5;
    const pillY = Math.min(y1, y2) - pillH - 8;

    this.drawRoundedRect(ctx, pillX, pillY, pillW, pillH, pillH * 0.5);
    ctx.fillStyle = 'rgba(16, 20, 26, 0.72)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = 0.75;
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, midX, pillY + pillH * 0.5 + 0.5);

    ctx.restore();
  }

  // --------------------------------------------------------------------------
  // LAYER 3: PULSING BEACH WAVE-HEIGHT BEACONS WITH SMART LOD
  // --------------------------------------------------------------------------

  private renderBeachBeacons(ctx: CanvasRenderingContext2D, state: OverlayRenderState): void {
    const {
      beaches,
      forecastsByBeachId,
      selectedBeachId,
      hoveredBeachId,
      calibratedBeachIds,
      activeRegion,
      project,
      width,
      height,
      zoom,
      timeSec,
      isMobile,
    } = state;

    this.hitTargets.length = 0;
    this.placedLabels.length = 0;

    // Sort draw order: unselected first, then flagship, then hovered, then selected on top
    const ordered: BeachProfile[] = [];
    let selectedBeach: BeachProfile | null = null;
    let hoveredBeach: BeachProfile | null = null;

    for (let i = 0; i < beaches.length; i += 1) {
      const b = beaches[i];
      if (b.id === selectedBeachId) {
        selectedBeach = b;
      } else if (b.id === hoveredBeachId) {
        hoveredBeach = b;
      } else {
        ordered.push(b);
      }
    }
    if (hoveredBeach) ordered.push(hoveredBeach);
    if (selectedBeach) ordered.push(selectedBeach);

    // Reserve label space for selected & hovered first so unselected pills never collide with them
    const isDeepCloseUp = zoom >= 14.5;
    const preReservedIds = new Set<string>();
    const priorityBeaches = [selectedBeach, hoveredBeach];
    for (let i = 0; i < priorityBeaches.length; i += 1) {
      const pb = priorityBeaches[i];
      if (!pb) continue;
      const p = project([pb.lon, pb.lat]);
      if (p.x < -40 || p.x > width + 40 || p.y < -40 || p.y > height + 40) continue;
      const isSel = pb.id === selectedBeachId;
      const f = forecastsByBeachId[pb.id];
      const hText = f&&!f.raw.incomplete ? `${f.p50M.toFixed(1).replace('.',',')} м` : 'оценка';
      const shortName = pb.nameRu.includes('·')
        ? pb.nameRu.split('·')[1].trim()
        : pb.nameRu.split('(')[0].trim();
      const labelText = `${shortName} · ${hText}`;
      ctx.font = isSel
        ? '600 13px Inter, -apple-system, BlinkMacSystemFont, sans-serif'
        : '500 12px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
      const baseR = isSel ? (isDeepCloseUp ? 7.2 : 8.5) : 7.8;
      const pillW = ctx.measureText(labelText).width + 14;
      const pillH = isSel ? 28 : 24;
      const pillX = p.x+pillW+22>width ? p.x-baseR-pillW-6 : p.x+baseR+6;
      const pillY = p.y - pillH * 0.5;
      this.placedLabels.push({
        x1: pillX - 4,
        y1: pillY - 3,
        x2: pillX + pillW + 4,
        y2: pillY + pillH + 3,
      });
      preReservedIds.add(pb.id);
    }

    ctx.save();
    ctx.textBaseline = 'middle';

    for (let i = 0; i < ordered.length; i += 1) {
      const beach = ordered[i];
      const forecast = forecastsByBeachId[beach.id];
      const p = project([beach.lon, beach.lat]);
      if (p.x < -40 || p.x > width + 40 || p.y < -40 || p.y > height + 40) continue;

      const isSelected = beach.id === selectedBeachId;
      const isHovered = beach.id === hoveredBeachId;
      const isCalibrated = calibratedBeachIds.has(beach.id);
      const isInActiveRegion = activeRegion === 'all' || beach.region === activeRegion;

      const heightM = forecast?.p50M ?? 0.4;
      const color = getWaveHeightColor(heightM);

      const dimFactor = isInActiveRegion || isSelected || isHovered ? 1 : 0.42;
      const baseRadius = isSelected
        ? isDeepCloseUp
          ? 7.2
          : 8.5
        : isHovered
          ? 7.8
          : isDeepCloseUp
            ? 5.2
            : zoom >= 9.5
              ? 6.2
              : 5.0;

      // Record hit target (generous touch radius on mobile)
      this.hitTargets.push({
        beachId: beach.id,
        x: p.x,
        y: p.y,
        radius: isMobile ? Math.max(18, baseRadius + 11) : Math.max(13, baseRadius + 7),
      });

      ctx.globalAlpha = dimFactor;

      // Expanding bioluminescent sonar ring for selected, hovered, or high-energy beaches
      if (isSelected || isHovered || (heightM >= 0.75 && isInActiveRegion && !isDeepCloseUp)) {
        const pulsePhase = (timeSec * (isSelected ? 0.85 : 0.55) + i * 0.17) % 1;
        const maxR = isSelected ? 28 : isHovered ? 23 : 18;
        const ringR = baseRadius + pulsePhase * (maxR - baseRadius);
        const ringA = (1 - pulsePhase) * (isSelected ? 0.72 : 0.42);
        ctx.strokeStyle = isSelected
          ? `rgba(255, 255, 255, ${ringA.toFixed(3)})`
          : `rgba(${color.rgb[0]}, ${color.rgb[1]}, ${color.rgb[2]}, ${ringA.toFixed(3)})`;
        ctx.lineWidth = isSelected ? 2 : 1.35;
        ctx.beginPath();
        ctx.arc(p.x, p.y, ringR, 0, TWO_PI);
        ctx.stroke();
      }

      // Soft outer glow halo
      const haloGrad = ctx.createRadialGradient(p.x, p.y, baseRadius * 0.3, p.x, p.y, baseRadius * 2.45);
      haloGrad.addColorStop(0, color.glow);
      haloGrad.addColorStop(1, `rgba(${color.rgb[0]}, ${color.rgb[1]}, ${color.rgb[2]}, 0)`);
      ctx.fillStyle = haloGrad;
      ctx.beginPath();
      ctx.arc(p.x, p.y, baseRadius * 2.45, 0, TWO_PI);
      ctx.fill();

      // Core beacon orb
      ctx.fillStyle = color.main;
      ctx.beginPath();
      ctx.arc(p.x, p.y, baseRadius, 0, TWO_PI);
      ctx.fill();

      // Specular highlight dot inside orb
      ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.beginPath();
      ctx.arc(p.x - baseRadius * 0.28, p.y - baseRadius * 0.28, baseRadius * 0.32, 0, TWO_PI);
      ctx.fill();

      // Crisp border
      ctx.strokeStyle = isSelected ? '#ffffff' : 'rgba(5, 16, 30, 0.88)';
      ctx.lineWidth = isSelected ? 2.2 : 1.5;
      ctx.beginPath();
      ctx.arc(p.x, p.y, baseRadius, 0, TWO_PI);
      ctx.stroke();

      // Calibrated Bayesian sparkle indicator (violet ring accent)
      if (isCalibrated) {
        ctx.fillStyle = '#c4b5fd';
        ctx.strokeStyle = '#061224';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(p.x + baseRadius * 0.85, p.y - baseRadius * 0.85, 3.1, 0, TWO_PI);
        ctx.fill();
        ctx.stroke();
      }

      // Liquid Glass pill label (smart collision-free LOD)
      const wantsLabel =
        isSelected ||
        isHovered ||
        (!isDeepCloseUp &&
          isInActiveRegion &&
          (zoom >= 8.2 || FLAGSHIP_BEACH_IDS.has(beach.id)));

      if (wantsLabel) {
        const heightText = forecast?.raw.incomplete ? 'оценка' : `${heightM.toFixed(1).replace('.',',')} м`;
        const showName = isSelected || isHovered || zoom >= 9.0 || FLAGSHIP_BEACH_IDS.has(beach.id);
        const shortName = beach.nameRu.includes('·')
          ? beach.nameRu.split('·')[1].trim()
          : beach.nameRu.split('(')[0].trim();

        const labelText = showName ? `${shortName} · ${heightText}` : heightText;
        ctx.font = isSelected
          ? '600 13px Inter, -apple-system, BlinkMacSystemFont, sans-serif'
          : '500 12px Inter, -apple-system, BlinkMacSystemFont, sans-serif';

        const textW = ctx.measureText(labelText).width;
        const pillW = textW + 14;
        const pillH = isSelected ? 28 : 24;
        const pillX = p.x+pillW+22>width ? p.x-baseRadius-pillW-6 : p.x+baseRadius+6;
        const pillY = p.y - pillH * 0.5;

        const rect: LabelRect = {
          x1: pillX - 3,
          y1: pillY - 2,
          x2: pillX + pillW + 3,
          y2: pillY + pillH + 2,
        };

        const collides = !preReservedIds.has(beach.id) && this.overlapsPlacedLabel(rect);
        if (!collides) {
          if (!preReservedIds.has(beach.id)) {
            this.placedLabels.push(rect);
          }

          this.hitTargets[this.hitTargets.length-1].box=rect;
          this.drawRoundedRect(ctx, pillX, pillY, pillW, pillH, pillH * 0.5);
          ctx.fillStyle = isSelected
            ? 'rgba(255, 255, 255, 0.94)'
            : 'rgba(16, 20, 26, 0.72)';
          ctx.fill();

          ctx.strokeStyle = isSelected
            ? 'rgba(255, 255, 255, 0.95)'
            : 'rgba(255, 255, 255, 0.16)';
          ctx.lineWidth = 0.75;
          ctx.stroke();

          ctx.fillStyle = isSelected ? '#0b1118' : '#ffffff';
          ctx.textAlign = 'left';
          ctx.fillText(labelText, pillX + 7, pillY + pillH * 0.5 + 0.5);
        }
      }
    }

    ctx.restore();
  }

  private overlapsPlacedLabel(candidate: LabelRect): boolean {
    for (let i = 0; i < this.placedLabels.length; i += 1) {
      const r = this.placedLabels[i];
      if (
        candidate.x1 < r.x2 &&
        candidate.x2 > r.x1 &&
        candidate.y1 < r.y2 &&
        candidate.y2 > r.y1
      ) {
        return true;
      }
    }
    return false;
  }

  private drawRoundedRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number,
  ): void {
    const rr = Math.min(r, w * 0.5, h * 0.5);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.lineTo(x + w - rr, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
    ctx.lineTo(x + w, y + h - rr);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
    ctx.lineTo(x + rr, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
    ctx.lineTo(x, y + rr);
    ctx.quadraticCurveTo(x, y, x + rr, y);
    ctx.closePath();
  }
}
