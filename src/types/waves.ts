/**
 * WAVEORBIS — Canonical Shared TypeScript Contract
 * Owned by scaffolder. Used across engine, data, visuals, and UI layers.
 */

export type BasinType = 'andaman' | 'gulf_west' | 'gulf_east' | 'gulf_south' | 'indian' | 'bali_sea';

export type RegionId =
  | 'phuket'
  | 'khaolak_krabi'
  | 'andaman_islands'
  | 'samui_gulf'
  | 'huahin_west'
  | 'east_gulf' | 'bali';

export type BottomType = 'sand' | 'reef' | 'sandbar' | 'point' | 'bay';

export type MonsoonPeak = 'sw' | 'ne' | 'both';

export type RockType =
  | 'granite_boulders'
  | 'limestone_karst'
  | 'volcanic_basalt'
  | 'coral_shelf'
  | 'sand_spit';

export interface HeadlandProfile {
  present: boolean;
  heightM: number;
  lengthM: number;
  widthM: number;
  rockType: RockType;
  offsetRatio: number;
}

export type OffshoreFeatureKind = 'islet' | 'boulder_cluster' | 'reef_patch' | 'pier';

export interface OffshoreFeature {
  nameEn: string;
  kind: OffshoreFeatureKind;
  xNorm: number;
  zNorm: number;
  radiusM: number;
  heightM: number;
  rockType: RockType;
}

export interface CoastalGeometryProfile {
  bayCurvature: number;
  sandColorHex: string;
  waterTurbidity01: number;
  reefDepthM: number | null;
  leftHeadland: HeadlandProfile;
  rightHeadland: HeadlandProfile;
  offshoreFeatures: OffshoreFeature[];
  palmDensity01: number;
  beachWidthM: number;
}

export type QualityTier = 'auto' | 'ultra' | 'high' | 'balanced' | 'eco';

export interface PerformanceTelemetry {
  fps: number;
  targetFps: number;
  frameTimeMs: number;
  activeTier: Exclude<QualityTier, 'auto'>;
  dpr: number;
  isMobile: boolean;
  meshSegments: number;
  particleCount: number;
}

export interface ShadowSector {
  startDeg: number;
  endDeg: number;
  /** Remaining energy transmission factor in [0, 1] (0 = fully blocked, 1 = no shadow). */
  attenuation: number;
}

export interface BeachProfile {
  id: string;
  nameRu: string;
  nameEn: string;
  region: RegionId;
  regionNameRu: string;
  basin: BasinType;
  lat: number;
  lon: number;
  /** Outward shoreline normal azimuth in degrees clockwise from North (0=N, 90=E, 180=S, 270=W). */
  facingDeg: number;
  /** Start azimuth (deg) of open-ocean swell exposure arc. */
  windowStartDeg: number;
  /** End azimuth (deg) of open-ocean swell exposure arc. */
  windowEndDeg: number;
  /** Island/headland directional shadow sectors. */
  shadowSectors: ShadowSector[];
  /** Foreshore beach slope tan(beta), e.g. 0.03 gentle sandbar .. 0.11 steep shorebreak. */
  tanBeta: number;
  bottomType: BottomType;
  /** Optimal normalized tide range [min, max] in [0, 1] for best wave shape/surfability. */
  optimalTideRange: [number, number];
  /** Sensitivity to tide level in [0, 1]. */
  tideSensitivity: number;
  /** Local wind shelter in [0, 1] (0 = fully exposed, 1 = heavily sheltered cove). */
  windShelterFactor: number;
  /** Baseline shorebreak hazard in [0, 1]. */
  shorebreakRiskBase: number;
  /** Baseline rip-current hazard in [0, 1]. */
  ripCurrentBase: number;
  /** Harmonic tide station key matching src/engine/tides.ts. */
  tideStationId: string;
  monsoonPeak: MonsoonPeak;
  /** Local material and substrate assumptions, separate from the OSM/DEM geometry. */
  coastalGeometry: CoastalGeometryProfile;
  descriptionRu: string;
  localQuirksRu: string[];
  tags: string[];
}

export type CloudKind = 'auto'|'cirrus'|'cirrocumulus'|'cirrostratus'|'altocumulus'|'altostratus'|
  'nimbostratus'|'stratocumulus'|'stratus'|'cumulus'|'cumulonimbus';

export interface WaveComponent {heightM:number;periodS:number;dirDeg:number}
export interface HourlyRawSignal {
  trackedSwell?:[WaveComponent,WaveComponent];
  missingComponents?:boolean;
  cloudKind?:CloudKind;
  missingClouds?:boolean;
  missingWeather?:boolean;
  missingGust?:boolean;
  cloudMidSpeedKmh?:number;
  cloudMidDirectionDeg?:number;
  cloudHighSpeedKmh?:number;
  cloudHighDirectionDeg?:number;
  cloudLowPct?:number;
  cloudMidPct?:number;
  cloudHighPct?:number;
  cloudSpeedKmh?:number;
  cloudDirectionDeg?:number;
  beamWm2?:number;
  diffuseWm2?:number;
  weatherCode?:number;
  visibilityM?:number;
  /** ISO-8601 timestamp with Bangkok offset (+07:00) or UTC ISO string. */
  timeIso: string;
  /** Missing or substituted hourly inputs must not be presented as complete. */
  incomplete?: boolean;
  missingSst?: boolean;
  missingSecondary?: boolean;
  waveHeightM: number;
  wavePeriodS: number;
  waveDirectionDeg: number;
  swellHeightM: number;
  swellPeriodS: number;
  swellDirectionDeg: number;
  secondarySwellHeightM: number;
  secondarySwellPeriodS: number;
  secondarySwellDirectionDeg: number;
  windWaveHeightM: number;
  windWavePeriodS: number;
  windWaveDirectionDeg: number;
  seaSurfaceTempC: number;
  seaLevelM: number;
  windSpeedKmh: number;
  windGustsKmh: number;
  windDirectionDeg: number;
  pressureHpa: number;
  /** 3-hour barometric pressure tendency (hPa / 3h); negative values indicate falling pressure / squall risk. */
  pressureTendencyHpa3h: number;
  precipitationMm: number;
  cloudCoverPct: number;
}

export type TideState = 'rising' | 'falling' | 'high_slack' | 'low_slack';
export type TideRegime = 'semidiurnal' | 'diurnal_mixed';

export interface TidePoint {
  timeIso: string;
  /** Astronomical tide height in meters above the reference station’s Lowest Low Water (LLW). */
  heightM: number;
  /** Rate of change in meters per hour. */
  rateMPerHr: number;
  state: TideState;
  /** Tide height normalized to [0, 1] across the station's typical spring tidal range. */
  normalized01: number;
  nextHighIso: string;
  nextHighM: number;
  nextLowIso: string;
  nextLowM: number;
  regime: TideRegime;
  /** Spring-neap tidal modulation factor in [0, 1] (1 = peak spring tide, 0 = neap). */
  springNeapFactor: number;
}

export type WaveRegime = 'glassy' | 'ripple' | 'spilling' | 'plunging' | 'surging' | 'chop';

export type WaveHeightClass = 'flat' | 'small' | 'moderate' | 'large' | 'heavy';

export type ObservedRegime = 'glassy' | 'clean_swell' | 'choppy' | 'shorebreak';

export type ObservedWind = 'calm' | 'breeze' | 'strong';

export type WindQuality = 'offshore' | 'cross_off' | 'cross' | 'onshore' | 'calm';

export type CameraMode = 'shore' | 'aerial' | 'cross_section' | 'fly' | 'bay';

export interface ProbabilityBreakdown {
  /** Probability (%) that nearshore breaking wave height >= 0.25 m. */
  wavePresentPct: number;
  /** < 0.25 m */
  flatPct: number;
  /** 0.25 - 0.60 m */
  smallPct: number;
  /** 0.60 - 1.20 m */
  moderatePct: number;
  /** 1.20 - 2.00 m */
  largePct: number;
  /** >= 2.00 m */
  heavyPct: number;
  /** Probability (%) of clean/organized water surface. */
  cleanSurfacePct: number;
  /** Probability (%) of surfable wave energy & face quality. */
  surfablePct: number;
  /** Probability (%) of safe swimming conditions. */
  swimSafePct: number;
}

export type AttributionCategory = 'offshore' | 'exposure' | 'shoaling' | 'tide' | 'wind' | 'learned';

export interface AttributionStep {
  id: string;
  labelRu: string;
  /** Signed height contribution in meters. */
  deltaM: number;
  /** Effective multiplicative gain at this physical stage. */
  multiplier: number;
  detailRu: string;
  category: AttributionCategory;
}

export interface BeachHourForecast {
  /** Visual-only flag set by the manual tsunami scenario. */
  tsunami?: boolean;
  solarElevationDeg?: number;
  timeIso: string;
  raw: HourlyRawSignal;
  tide: TidePoint;
  rawPhysicsHeightM: number;
  calibratedHeightM: number;
  p10M: number;
  p25M: number;
  p50M: number;
  p75M: number;
  p90M: number;
  /** Predictive standard deviation in log-height space. */
  sigmaLog: number;
  effectivePeriodS: number;
  effectiveDirectionDeg: number;
  /** Surf similarity (Iribarren) parameter xi_b = tan(beta) / sqrt(H_b / L_0). */
  iribarrenNumber: number;
  regime: WaveRegime;
  /** Deep/nearshore energy flux in kW per meter of wave crest. */
  wavePowerKwM: number;
  windQuality: WindQuality;
  surfaceScore01: number;
  surfScore01: number;
  swimSafety01: number;
  ripRisk01: number;
  probabilities: ProbabilityBreakdown;
  attribution: AttributionStep[];
  verdictTitleRu: string;
  verdictSummaryRu: string;
  confidence01: number;
}

export type ObservationSource = 'user_checkin' | 'community_signal';

export interface GroundTruthObservation {
  id: string;
  beachId: string;
  timestampIso: string;
  source: ObservationSource;
  observedHeightClass: WaveHeightClass;
  observedHeightM: number;
  observedRegime: ObservedRegime;
  observedWind: ObservedWind;
  tags: string[];
  rawMessage?: string;
  predictedBeforeM: number;
  predictedAfterM: number;
  /** Forecast recorded before assimilation, for out-of-sample diagnostics. */
  prior?: { rawM:number; p10M:number; p90M:number; waveProb:number };
  provisional?:boolean;
  residualM: number;
  appliedWeight: number;
}

export interface BeachPosterior {
  beachId: string;
  /** 7-element Bayesian linear correction mean vector in log-height space. */
  weights: number[];
  /** 7x7 symmetric positive-definite posterior covariance matrix. */
  covariance: number[][];
  observationCount: number;
  indirectTransferCount: number;
  /** Beta prior/posterior alpha for clean surface probability. */
  cleanAlpha: number;
  /** Beta prior/posterior beta for clean surface probability. */
  cleanBeta: number;
  lastUpdatedIso: string | null;
  history: GroundTruthObservation[];
}

export interface CalibrationMetrics {
  evaluatedCount:number;
  observationCount: number;
  rawMaeM: number;
  calibratedMaeM: number;
  improvementPct: number;
  brierScore: number;
  ci80CoveragePct: number;
  meanBiasM: number;
}

export interface DayComparisonItem {
  labelRu: string;
  offsetDays: number;
  dateIso: string;
  avgHeightM: number;
  peakHeightM: number;
  periodS: number;
  windKmh: number;
  energyKwM: number;
  deltaHeightM: number;
  actualObsCount: number;
  actualAvgM: number | null;
}

export type LiveDataSource = 'open_meteo_live' | 'cached_live' | 'physical_fallback';

export interface LiveSignalBundle {
  beachId: string;
  fetchedAtIso: string;
  dataSource: LiveDataSource;
  hourly: HourlyRawSignal[];
}

export interface CheckInInput {
  beachId: string;
  timestampIso?: string;
  heightClass: WaveHeightClass;
  /** Optional explicit observed wave height in meters (e.g. extracted from a chat report). */
  observedHeightM?: number;
  regime: ObservedRegime;
  wind: ObservedWind;
  tags: string[];
  rawMessage?: string;
  source?: ObservationSource;
}

export interface TransferredBeachDelta {
  beachId: string;
  beachNameRu: string;
  kernelWeight: number;
  deltaM: number;
}

export interface LearningUpdateResult {
  observation: GroundTruthObservation;
  beforeForecast: BeachHourForecast;
  afterForecast: BeachHourForecast;
  beforeSigma: number;
  afterSigma: number;
  outlierGated: boolean;
  transferredBeaches: TransferredBeachDelta[];
}

export interface ParsedCommunitySignal {
  rawMessage: string;
  matchedBeaches: Array<{
    beachId: string;
    beachNameRu: string;
    confidence01: number;
  }>;
  primaryBeachId: string | null;
  primaryBeachNameRu: string | null;
  heightClass: WaveHeightClass;
  estimatedHeightM: number;
  explicitHeightFound: boolean;
  regime: ObservedRegime;
  wind: ObservedWind;
  tags: string[];
  confidence01: number;
  summaryRu: string;
  checkInPayload: CheckInInput | null;
}

export interface SampleCommunitySignal {
  id: string;
  authorLabel: string;
  channelLabel: string;
  timestampHintRu: string;
  text: string;
}

export type SimulationPresetId = 'live' | 'glassy' | 'ideal_surf' | 'monsoon_storm' | 'mega_tsunami';

export interface SimulationOverrides {
  enabled: boolean;
  presetId?: SimulationPresetId;
  tsunami?: boolean;
  /** 0.0 .. 18.0 m (supports mega-tsunami simulation). */
  waveHeightM?: number;
  /** 3.0 .. 24.0 s */
  periodS?: number;
  /** 0 .. 360 deg */
  swellDirectionDeg?: number;
  /** 0 .. 110 km/h */
  windSpeedKmh?: number;
  /** 0 .. 360 deg */
  windDirectionDeg?: number;
  /** 0.0 .. 3.2 m */
  tideHeightM?: number;
  /** 0 .. 23.75 (fractional local ICT hour) */
  hourOfDay?: number;
  /** 0 .. 100 % */
  cloudCoverPct?: number;
  cloudKind?:CloudKind;
  /** 0 .. 40 mm/h */
  precipitationMm?: number;
}
