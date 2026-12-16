import { describeConditions } from './conditions';
import type {
  AttributionStep,
  BeachHourForecast,
  BeachProfile,
  BottomType,
  HourlyRawSignal,
  ProbabilityBreakdown,
  TidePoint,
  WaveRegime,
  WindQuality,
} from '../types/waves';

export const BOTTOM_TYPE_LABELS_RU: Record<BottomType, string> = {
  sand: 'песок',
  reef: 'риф',
  sandbar: 'песчаная банка',
  point: 'мыс',
  bay: 'бухта',
};
import { computeTideAt } from './tides';
import { isWaveWasmReady, solveWaveNumberWasm } from './wasmKernel';

export const FEATURE_DIM = 7;

export const FEATURE_NAMES_RU: readonly string[] = [
  'Смещение базы пляжа',
  'Открытость берега',
  'Период волн',
  'Ветровая рябь (к берегу)',
  'Влияние уровня прилива',
  'Направление волн (sin Δθ)',
  'Направление волн (cos Δθ)',
] as const;

export const LOG_OFFSET_M = 0.05;

/**
 * Default prior variance diagonal for the 7 Bayesian log-height correction weights.
 * Shared with learning.ts so uncalibrated forecasts and newly initialized posteriors
 * produce identical epistemic variance.
 */
export const DEFAULT_PRIOR_VARIANCES: readonly number[] = [
  0.22 * 0.22, // intercept (baseline beach height offset)
  0.11 * 0.11, // log exposure sensitivity
  0.1 * 0.1, // wave period / shoaling correction
  0.11 * 0.11, // local onshore wind growth correction
  0.09 * 0.09, // tide-depth transfer correction
  0.09 * 0.09, // swell directional sin(deltaTheta)
  0.09 * 0.09, // swell directional cos(deltaTheta)
] as const;

const GRAVITY = 9.80665;
const SEAWATER_DENSITY = 1023; // Warm tropical Andaman / Gulf of Thailand (~29 °C)
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

const Z_10 = -1.2815515655446004;
const Z_25 = -0.6744897501960817;
const Z_75 = 0.6744897501960817;
const Z_90 = 1.2815515655446004;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

export function normalizeDeg(deg: number): number {
  const m = deg % 360;
  return m < 0 ? m + 360 : m;
}

/**
 * Shortest signed angular difference a - b in (-180, 180].
 */
export function angularDiffDeg(a: number, b: number): number {
  let d = normalizeDeg(a) - normalizeDeg(b);
  if (d > 180) d -= 360;
  if (d <= -180) d += 360;
  return d;
}

export function absAngularDiffDeg(a: number, b: number): number {
  return Math.abs(angularDiffDeg(a, b));
}

/**
 * Checks whether `angle` lies inside the clockwise arc [startDeg, endDeg],
 * correctly handling arcs that wrap across 360° -> 0° (e.g. [315, 25]).
 */
export function isAngleInArc(angleDeg: number, startDeg: number, endDeg: number): boolean {
  const a = normalizeDeg(angleDeg);
  const s = normalizeDeg(startDeg);
  const e = normalizeDeg(endDeg);
  if (s <= e) {
    return a >= s && a <= e;
  }
  return a >= s || a <= e;
}

/**
 * Returns 0 if `angleDeg` is inside the clockwise arc [startDeg, endDeg],
 * or the positive angular distance (deg) to the nearest arc boundary.
 */
export function angularDistanceOutsideArc(
  angleDeg: number,
  startDeg: number,
  endDeg: number,
): number {
  if (isAngleInArc(angleDeg, startDeg, endDeg)) return 0;
  return Math.min(absAngularDiffDeg(angleDeg, startDeg), absAngularDiffDeg(angleDeg, endDeg));
}

/**
 * Computes directional exposure K_dir(theta, T) in [0.02, 1.0]:
 * - Smooth cosine roll-off inside the beach's open swell window
 * - Continuous headland diffraction tail outside the aperture (wider for longer periods)
 * - Landmass back-block when waves arrive from behind the shoreline
 * - Smooth Gaussian-feathered island/headland shadow sector attenuation
 */
export function computeDirectionalExposure(
  beach: BeachProfile,
  incomingDeg: number,
  periodS: number,
): { exposure: number; inWindow: boolean; shadowTransmission: number; deltaFromFacingDeg: number } {
  const deltaFromFacingDeg = absAngularDiffDeg(incomingDeg, beach.facingDeg);
  const distOut = angularDistanceOutsideArc(incomingDeg, beach.windowStartDeg, beach.windowEndDeg);
  const inWindow = distOut === 0;

  let apertureFactor: number;
  if (inWindow) {
    const clampedAngle = Math.min(deltaFromFacingDeg, 84);
    apertureFactor = Math.max(0.28, Math.pow(Math.cos(clampedAngle * DEG_TO_RAD), 0.55));
  } else {
    // Match boundary value seamlessly to avoid cliff discontinuities
    const dStart = absAngularDiffDeg(incomingDeg, beach.windowStartDeg);
    const dEnd = absAngularDiffDeg(incomingDeg, beach.windowEndDeg);
    const nearestEdgeDeg = dStart <= dEnd ? beach.windowStartDeg : beach.windowEndDeg;
    const edgeDelta = Math.min(absAngularDiffDeg(nearestEdgeDeg, beach.facingDeg), 84);
    const edgeVal = Math.max(0.28, Math.pow(Math.cos(edgeDelta * DEG_TO_RAD), 0.55));

    // Longer-period swells diffract further around headlands than short wind chop
    const diffractionScaleDeg = 17 + clamp((periodS - 6) * 1.4, 0, 14);
    const diffractionTail = Math.exp(-Math.pow(distOut / diffractionScaleDeg, 1.85));
    apertureFactor = edgeVal * diffractionTail;
  }

  // Smooth landmass back-block envelope when swell originates behind the coast (>95° off normal)
  if (deltaFromFacingDeg > 95) {
    const behindDeg = deltaFromFacingDeg - 95;
    const backBlock = Math.exp(-Math.pow(behindDeg / 16, 2));
    apertureFactor *= backBlock;
  }

  // Island & headland shadow sectors (smooth 7° edge feathering)
  let shadowTransmission = 1.0;
  for (const sector of beach.shadowSectors) {
    const dSector = angularDistanceOutsideArc(incomingDeg, sector.startDeg, sector.endDeg);
    const membership = dSector === 0 ? 1.0 : Math.exp(-Math.pow(dSector / 7.5, 2));
    const trans = clamp(sector.attenuation, 0, 1);
    shadowTransmission *= 1 - (1 - trans) * membership;
  }

  const exposure = clamp(apertureFactor * shadowTransmission, 0.02, 1.0);
  return { exposure, inWindow, shadowTransmission, deltaFromFacingDeg };
}

/**
 * Solves the exact linear wave dispersion relation omega^2 = g * k * tanh(k * d).
 * Uses the compiled WebAssembly f64 Newton-Raphson kernel when available, with
 * an exact JS fallback (<1e-12 relative error).
 */
export function solveWaveNumber(omega: number, depthM: number): number {
  if (isWaveWasmReady()) {
    return solveWaveNumberWasm(omega, depthM);
  }
  const d = Math.max(0.2, depthM);
  const kDeep = (omega * omega) / GRAVITY;
  const y0 = kDeep * d;
  if (y0 > 20) return kDeep; // Deep water limit tanh(kd) == 1

  // Fenton-McKee initial approximation
  const thInit = Math.tanh(Math.pow(y0, 0.75));
  let k = kDeep / Math.pow(Math.max(1e-6, thInit), 2 / 3);

  for (let i = 0; i < 5; i++) {
    const kd = k * d;
    const th = Math.tanh(kd);
    const sech2 = 1 - th * th;
    const f = GRAVITY * k * th - omega * omega;
    const fp = GRAVITY * (th + kd * sech2);
    if (Math.abs(fp) < 1e-12) break;
    const nextK = k - f / fp;
    k = Math.max(1e-5, nextK);
  }
  return k;
}

/**
 * Computes Airy/Green nearshore shoaling coefficient K_s and Snell's law
 * refraction coefficient K_r at the estimated breaking depth d_b.
 */
export function computeShoalingAndRefraction(
  exposedHeightM: number,
  periodS: number,
  incidenceDeg: number,
  tanBeta: number,
): {
  ks: number;
  kr: number;
  breakingDepthM: number;
  wavelength0M: number;
} {
  const T = clamp(periodS, 2.5, 22.0);
  const omega = (2 * Math.PI) / T;
  const wavelength0M = (GRAVITY * T * T) / (2 * Math.PI);
  const c0 = wavelength0M / T;
  const cg0 = 0.5 * c0;

  // Slope-dependent breaker index gamma_b (Komar / Battjes): 0.78 gentle .. 1.0 steep
  const gammaB = 0.78 + 0.22 * clamp(tanBeta / 0.1, 0, 1);
  const breakingDepthM = Math.max(0.55, Math.max(exposedHeightM, 0.12) / gammaB);

  const k = solveWaveNumber(omega, breakingDepthM);
  const cb = omega / k;
  const twoKd = 2 * k * breakingDepthM;
  const n = twoKd > 40 ? 0.5 : 0.5 * (1 + twoKd / Math.sinh(twoKd));
  const cgb = Math.max(0.05, n * cb);

  const ks = clamp(Math.sqrt(cg0 / cgb), 0.88, 1.46);

  // Snell's Law refraction: sin(theta_b) = (C_b / C_0) * sin(theta_0)
  const theta0Rad = Math.min(Math.abs(incidenceDeg), 80) * DEG_TO_RAD;
  const sinThetaB = clamp((cb / c0) * Math.sin(theta0Rad), -0.98, 0.98);
  const cosThetaB = Math.sqrt(Math.max(0.04, 1 - sinThetaB * sinThetaB));
  const cosTheta0 = Math.max(0.12, Math.cos(theta0Rad));
  const kr = clamp(Math.sqrt(cosTheta0 / cosThetaB), 0.52, 1.05);

  return { ks, kr, breakingDepthM, wavelength0M };
}

/**
 * Standard Normal CDF Phi(z) using Abramowitz & Stegun 7.1.26 (max error < 1.5e-7).
 */
export function normalCdf(z: number): number {
  if (z < -8) return 0;
  if (z > 8) return 1;
  const sign = z < 0 ? -1 : 1;
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const poly =
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t +
      0.254829592) *
    t;
  const erf = 1 - poly * Math.exp(-x * x);
  return 0.5 * (1 + sign * erf);
}

/**
 * Apportions continuous probabilities (summing to 1.0) into integer percentages
 * that strictly sum to 100 using the Largest Remainder (Hamilton) method.
 */
function apportionTo100(probs: number[]): number[] {
  const scaled = probs.map((p) => Math.max(0, p) * 100);
  const floors = scaled.map((v) => Math.floor(v));
  let remainder = 100 - floors.reduce((a, b) => a + b, 0);
  const order = scaled
    .map((v, idx) => ({ idx, frac: v - floors[idx] }))
    .sort((a, b) => b.frac - a.frac);

  for (let i = 0; i < order.length && remainder > 0; i++) {
    floors[order[i].idx] += 1;
    remainder -= 1;
  }
  return floors;
}

export function classifyWindQuality(
  windSpeedKmh: number,
  windDirectionDeg: number,
  beachFacingDeg: number,
): { windQuality: WindQuality; onshoreMs: number; deltaWindDeg: number } {
  const deltaWindDeg = absAngularDiffDeg(windDirectionDeg, beachFacingDeg);
  const speedMs = Math.max(0, windSpeedKmh) / 3.6;
  // Meteorological windDirectionDeg = "coming from"; coming from facingDeg means onshore!
  const onshoreMs = speedMs * Math.cos(deltaWindDeg * DEG_TO_RAD);

  if (windSpeedKmh < 6) {
    return { windQuality: 'calm', onshoreMs, deltaWindDeg };
  }
  if (deltaWindDeg <= 55) {
    return { windQuality: 'onshore', onshoreMs, deltaWindDeg };
  }
  if (deltaWindDeg <= 95) {
    return { windQuality: 'cross', onshoreMs, deltaWindDeg };
  }
  if (deltaWindDeg <= 130) {
    return { windQuality: 'cross_off', onshoreMs, deltaWindDeg };
  }
  return { windQuality: 'offshore', onshoreMs, deltaWindDeg };
}

export interface PhysicsIntermediate {
  tide: TidePoint;
  offshoreCombinedM: number;
  afterExposureM: number;
  afterShoalingM: number;
  afterTideM: number;
  rawPhysicsHeightM: number;
  exposureFactor: number;
  shoalingMultiplier: number;
  tideMultiplier: number;
  windMultiplier: number;
  pressureMultiplier: number;
  squallSigmaBoost: number;
  effectivePeriodS: number;
  effectiveDirectionDeg: number;
  wavelength0M: number;
  windQuality: WindQuality;
  effectiveOnshoreMs: number;
  surfaceScore01: number;
  dominantShadowBlocked: boolean;
  /** 7-dimensional standardized physical feature vector for Bayesian calibration. */
  features: number[];
}

/**
 * Pure deterministic nearshore physical transformation pipeline (prior to Bayesian overlay).
 * Shared directly by `forecastBeachHour` and `learning.ts` so feature vectors never diverge.
 */
export function computePhysicsIntermediate(
  beach: BeachProfile,
  raw: HourlyRawSignal,
  tideInput?: TidePoint,
): PhysicsIntermediate {
  const tide = tideInput ?? computeTideAt(beach.tideStationId, raw.timeIso);

  // 1. Assemble spectral wave partitions (Primary Swell, Secondary Swell, Wind Sea + any residual)
  interface Partition {
    heightM: number;
    periodS: number;
    dirDeg: number;
    kind: 'swell1' | 'swell2' | 'windsea' | 'residual';
  }

  const partitions: Partition[] = [];
  if(raw.trackedSwell) {
    partitions.push({...raw.trackedSwell[0],kind:'swell1'},{...raw.trackedSwell[1],kind:'swell2'});
  }else if (raw.swellHeightM > 0.01) {
    partitions.push({
      heightM: raw.swellHeightM,
      periodS: raw.swellPeriodS > 1 ? raw.swellPeriodS : Math.max(raw.wavePeriodS, 7),
      dirDeg: raw.swellDirectionDeg,
      kind: 'swell1',
    });
  }
  if (!raw.trackedSwell && raw.secondarySwellHeightM > 0.01) {
    partitions.push({
      heightM: raw.secondarySwellHeightM,
      periodS:
        raw.secondarySwellPeriodS > 1
          ? raw.secondarySwellPeriodS
          : Math.max(raw.wavePeriodS, 6.5),
      dirDeg: raw.secondarySwellDirectionDeg,
      kind: 'swell2',
    });
  }
  if (raw.windWaveHeightM > 0.01) {
    partitions.push({
      heightM: raw.windWaveHeightM,
      periodS: raw.windWavePeriodS > 1 ? raw.windWavePeriodS : Math.min(raw.wavePeriodS, 5.5),
      dirDeg: raw.windWaveDirectionDeg,
      kind: 'windsea',
    });
  }

  const partsEnergy = partitions.reduce((sum, p) => sum + p.heightM * p.heightM, 0);
  const totalEnergy = raw.waveHeightM * raw.waveHeightM;
  // Hs² is proportional to variance. A residual contributes only the missing
  // variance, never a second complete copy of the offshore sea state.
  if (totalEnergy > 0 && partsEnergy > totalEnergy) {
    const normalize = Math.sqrt(totalEnergy / partsEnergy);
    for (const partition of partitions) partition.heightM *= normalize;
  }
  if (totalEnergy > partsEnergy || partitions.length === 0) {
    const resHeight = Math.sqrt(Math.max(0, totalEnergy - partsEnergy));
    if (resHeight > 0.01 || partitions.length === 0) {
      partitions.push({
        heightM: resHeight,
        periodS: raw.wavePeriodS > 1 ? raw.wavePeriodS : 5.0,
        dirDeg: raw.waveDirectionDeg,
        kind: 'residual',
      });
    }
  }

  const offshoreCombinedM = Math.sqrt(
    partitions.reduce((sum, p) => sum + p.heightM * p.heightM, 0),
  );

  // 2. Component-wise angular exposure, shadow attenuation, Airy shoaling & Snell refraction
  let exposedEnergySum = 0;
  let shoaledEnergySum = 0;
  let weightedPeriodNum = 0;
  let weightedSinDir = 0;
  let weightedCosDir = 0;
  let minShadowTransmission = 1.0;

  for (const part of partitions) {
    const dirRes = computeDirectionalExposure(beach, part.dirDeg, part.periodS);
    if (dirRes.shadowTransmission < minShadowTransmission) {
      minShadowTransmission = dirRes.shadowTransmission;
    }

    const hExposed = part.heightM * dirRes.exposure;
    const { ks, kr } = computeShoalingAndRefraction(
      hExposed,
      part.periodS,
      dirRes.deltaFromFacingDeg,
      beach.tanBeta,
    );
    const hNear = hExposed * ks * kr;
    const eNear = hNear * hNear;

    exposedEnergySum += hExposed * hExposed;
    shoaledEnergySum += eNear;
    weightedPeriodNum += eNear * part.periodS;
    weightedSinDir += eNear * Math.sin(part.dirDeg * DEG_TO_RAD);
    weightedCosDir += eNear * Math.cos(part.dirDeg * DEG_TO_RAD);
  }

  const afterExposureM = Math.sqrt(exposedEnergySum);
  const afterShoalingM = Math.sqrt(shoaledEnergySum);
  const exposureFactor =
    offshoreCombinedM > 0.01 ? clamp(afterExposureM / offshoreCombinedM, 0.02, 1.0) : 0.5;
  const shoalingMultiplier =
    afterExposureM > 0.01 ? clamp(afterShoalingM / afterExposureM, 0.55, 1.5) : 1.0;

  const effectivePeriodS =
    shoaledEnergySum > 1e-6
      ? clamp(weightedPeriodNum / shoaledEnergySum, 2.5, 20.0)
      : clamp(raw.wavePeriodS || 5.0, 2.5, 20.0);

  const effectiveDirectionDeg =
    shoaledEnergySum > 1e-6
      ? normalizeDeg(Math.atan2(weightedSinDir, weightedCosDir) * RAD_TO_DEG)
      : normalizeDeg(raw.waveDirectionDeg);

  const wavelength0M = (GRAVITY * effectivePeriodS * effectivePeriodS) / (2 * Math.PI);

  // 3. Tide-coupled bathymetric breaking transfer function
  const [optMin, optMax] = beach.optimalTideRange;
  const optCenter = 0.5 * (optMin + optMax);
  const optHalfWidth = Math.max(0.18, 0.5 * (optMax - optMin));
  const tideNormOffset = (tide.normalized01 - optCenter) / optHalfWidth;

  let tideMultiplier = 1.0;
  if (beach.bottomType === 'reef') {
    // Low tide exposes outer coral reef (blocks/breaks wave outside lagoon -> reduced shore height);
    // optimal mid-high tide lets swell surge cleanly over reef shelf.
    if (tide.normalized01 < optMin) {
      const deficit = clamp((optMin - tide.normalized01) / Math.max(0.2, optMin), 0, 1);
      tideMultiplier = 1 - 0.24 * beach.tideSensitivity * deficit;
    } else if (tide.normalized01 <= optMax) {
      tideMultiplier = 1 + 0.07 * beach.tideSensitivity;
    } else {
      const excess = clamp((tide.normalized01 - optMax) / Math.max(0.15, 1 - optMax), 0, 1);
      tideMultiplier = 1 + 0.03 * beach.tideSensitivity * (1 - excess);
    }
  } else if (beach.bottomType === 'sandbar') {
    // Sandbars shoal best near optimal tide; very high tide floods bar (fattens/dampens breaking)
    if (tide.normalized01 > optMax) {
      const excess = clamp((tide.normalized01 - optMax) / Math.max(0.15, 1 - optMax), 0, 1);
      tideMultiplier = 1 - 0.14 * beach.tideSensitivity * excess;
    } else if (tide.normalized01 < optMin) {
      const deficit = clamp((optMin - tide.normalized01) / Math.max(0.2, optMin), 0, 1);
      tideMultiplier = 1 - 0.08 * beach.tideSensitivity * deficit;
    } else {
      tideMultiplier = 1 + 0.05 * beach.tideSensitivity;
    }
  } else if (beach.bottomType === 'sand' && beach.tanBeta >= 0.065) {
    // Steep beaches (Surin, Karon, Mai Khao, Lamai): high tide pushes waves onto steep upper face
    // -> stronger shorebreak amplification!
    const highTidePush = clamp((tide.normalized01 - 0.45) / 0.55, -0.5, 1.0);
    tideMultiplier = 1 + 0.13 * beach.tideSensitivity * highTidePush;
  } else {
    // Bay / gentle sand / point
    const distFromOpt = Math.max(0, Math.abs(tide.normalized01 - optCenter) - optHalfWidth);
    tideMultiplier = 1 + 0.04 * beach.tideSensitivity * (1 - clamp(distFromOpt * 3, 0, 2));
  }
  tideMultiplier = clamp(tideMultiplier, 0.76, 1.18);
  const afterTideM = afterShoalingM * tideMultiplier;

  // 4. Local fetch-limited wind wave growth (onshore) vs grooming/damping (offshore)
  const { windQuality, onshoreMs } = classifyWindQuality(
    raw.windSpeedKmh,
    raw.windDirectionDeg,
    beach.facingDeg,
  );
  const effectiveOnshoreMs = onshoreMs * (1 - 0.75 * beach.windShelterFactor);
  const gustExcessMs = Math.max(0, (raw.windGustsKmh - raw.windSpeedKmh) / 3.6);

  let afterWindM = afterTideM;
  if (effectiveOnshoreMs > 1.6) {
    // SMB-inspired local nearshore fetch growth added in energy space
    const windExposure = computeDirectionalExposure(beach, raw.windDirectionDeg, 4.0).exposure;
    const fetchFactor = clamp(0.35 + 0.65 * windExposure, 0.2, 1.0);
    const localWindWaveM =
      0.017 * Math.pow(effectiveOnshoreMs + 0.25 * gustExcessMs, 1.42) * Math.sqrt(fetchFactor);
    afterWindM = Math.sqrt(afterTideM * afterTideM + localWindWaveM * localWindWaveM);
  } else if (effectiveOnshoreMs < -1.5) {
    // Offshore wind gently trims short-period wind chop without killing groundswell
    const offshoreStrength = clamp((-effectiveOnshoreMs - 1.5) / 8, 0, 1);
    const periodProtection = clamp((effectivePeriodS - 4.5) / 8, 0.25, 1);
    const offshoreDamp = 1 - 0.1 * offshoreStrength * (1 - 0.65 * periodProtection);
    afterWindM = afterTideM * offshoreDamp;
  }

  // 5. Barometric pressure tendency squall/storm multiplier & uncertainty boost
  let pressureMultiplier = 1.0;
  let squallSigmaBoost = 0.0;
  if (raw.pressureTendencyHpa3h < -2.0) {
    const squallSeverity = clamp((-2.0 - raw.pressureTendencyHpa3h) / 4.0, 0, 1);
    const rainBoost = raw.precipitationMm > 2 ? 0.03 : 0;
    pressureMultiplier = 1 + 0.14 * squallSeverity + rainBoost;
    squallSigmaBoost = 0.09 * squallSeverity;
  }

  const rawPhysicsHeightM = Math.max(0.02, afterWindM * pressureMultiplier);
  const windMultiplier =
    afterTideM > 0.01 ? clamp(rawPhysicsHeightM / afterTideM, 0.75, 1.85) : 1.0;

  // 6. Surface cleanliness score (0 = chaotic chop, 1 = glassy/clean)
  const windSpeedMs = Math.max(0, raw.windSpeedKmh) / 3.6;
  const shelteredWindMs = windSpeedMs * (1 - 0.65 * beach.windShelterFactor);
  let surfaceScore01 = 0.88;
  if (windQuality === 'calm') {
    surfaceScore01 = 0.94;
  } else if (windQuality === 'offshore') {
    // Light-to-moderate offshore grooms faces; gale offshore creates spray/texture
    surfaceScore01 = shelteredWindMs <= 6 ? 0.92 : clamp(0.92 - (shelteredWindMs - 6) * 0.04, 0.5, 0.92);
  } else if (windQuality === 'cross_off') {
    surfaceScore01 = clamp(0.84 - Math.max(0, shelteredWindMs - 2) * 0.045, 0.35, 0.88);
  } else if (windQuality === 'cross') {
    surfaceScore01 = clamp(0.72 - shelteredWindMs * 0.055, 0.18, 0.78);
  } else {
    // Onshore wind degrades face cleanliness rapidly
    surfaceScore01 = clamp(0.65 - shelteredWindMs * 0.085, 0.08, 0.68);
  }
  // Longer period swells resist light chop better than 4s wind sea
  const periodCleanBonus = clamp((effectivePeriodS - 6.5) * 0.022, -0.08, 0.12);
  // Heavy gustiness / rain squalls roughen water surface
  const gustPenalty = clamp(gustExcessMs * 0.022, 0, 0.15) + (raw.precipitationMm > 4 ? 0.07 : 0);
  surfaceScore01 = clamp(surfaceScore01 + periodCleanBonus - gustPenalty, 0.05, 0.98);

  // 7. Standardized 7D physical feature vector for Online Bayesian Ridge-Kalman model
  const deltaEffRad = angularDiffDeg(effectiveDirectionDeg, beach.facingDeg) * DEG_TO_RAD;
  const features: number[] = [
    1.0, // x0: beach baseline intercept
    clamp(Math.log(exposureFactor + 0.15) / 1.4, -1.4, 0.9), // x1: log directional exposure
    clamp((effectivePeriodS - 8.0) / 4.5, -1.3, 2.0), // x2: normalized period / shoaling
    clamp(effectiveOnshoreMs / 7.5, -1.5, 2.0), // x3: onshore wind component
    clamp(tideNormOffset, -1.5, 1.5), // x4: tide offset from optimal range
    Math.sin(deltaEffRad), // x5: swell azimuth sin
    Math.cos(deltaEffRad), // x6: swell azimuth cos
  ];

  return {
    tide,
    offshoreCombinedM,
    afterExposureM,
    afterShoalingM,
    afterTideM,
    rawPhysicsHeightM,
    exposureFactor,
    shoalingMultiplier,
    tideMultiplier,
    windMultiplier,
    pressureMultiplier,
    squallSigmaBoost,
    effectivePeriodS,
    effectiveDirectionDeg,
    wavelength0M,
    windQuality,
    effectiveOnshoreMs,
    surfaceScore01,
    dominantShadowBlocked: minShadowTransmission < 0.78,
    features,
  };
}

function dot(a: readonly number[], b: readonly number[]): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}

function quadForm(x: readonly number[], cov: readonly (readonly number[])[]): number {
  let sum = 0;
  for (let i = 0; i < x.length; i++) {
    const row = cov[i];
    let rowDot = 0;
    for (let j = 0; j < x.length; j++) {
      rowDot += row[j] * x[j];
    }
    sum += x[i] * rowDot;
  }
  return sum;
}

function classifyWaveRegime(
  heightM: number,
  effectivePeriodS: number,
  iribarren: number,
  windQuality: WindQuality,
  windSpeedKmh: number,
  surfaceScore01: number,
): WaveRegime {
  if (heightM < 0.2) {
    return windSpeedKmh < 11 && surfaceScore01 >= 0.7 ? 'glassy' : 'ripple';
  }
  if (heightM < 0.36 && (effectivePeriodS < 5.5 || surfaceScore01 < 0.55)) {
    return 'ripple';
  }
  if (
    windQuality === 'onshore' &&
    windSpeedKmh >= 17 &&
    effectivePeriodS < 7.2 &&
    surfaceScore01 < 0.45
  ) {
    return 'chop';
  }
  // Canonical Battjes (1974) Iribarren surf-similarity classification
  if (iribarren >= 3.3) return 'surging';
  if (iribarren >= 0.5) return 'plunging';
  return 'spilling';
}

export interface ForecastOptions {
  /** Reference current timestamp ISO for lead-time uncertainty scaling. */
  nowIso?: string;
  /** Precomputed TidePoint (avoids redundant harmonic calculation on timelines). */
  tide?: TidePoint;
}

/**
 * Full spectral nearshore physical + Online Bayesian probabilistic wave forecast
 * for a single beach and hour.
 */
export function forecastBeachHour(
  beach: BeachProfile,
  raw: HourlyRawSignal,
  posterior?: {
    weights: number[];
    covariance: number[][];
    observationCount: number;
    indirectTransferCount: number;
    cleanAlpha: number;
    cleanBeta: number;
  },
  options?: ForecastOptions,
): BeachHourForecast {
  const phys = computePhysicsIntermediate(beach, raw, options?.tide);

  // 1. Bayesian calibration overlay in log(H + 0.05) space
  const logPhys = Math.log(phys.rawPhysicsHeightM + LOG_OFFSET_M);
  let bayesianDeltaLog = 0;
  let epistemicVar = 0;
  const obsCount = posterior?.observationCount ?? 0;
  const transferCount = posterior?.indirectTransferCount ?? 0;

  if (posterior && posterior.weights.length === FEATURE_DIM && posterior.covariance.length === FEATURE_DIM) {
    bayesianDeltaLog = clamp(dot(phys.features, posterior.weights), -1.15, 1.15);
    epistemicVar = Math.max(0.0004, quadForm(phys.features, posterior.covariance));
  } else {
    // Prior epistemic variance x^T Sigma_0 x
    for (let i = 0; i < FEATURE_DIM; i++) {
      epistemicVar += phys.features[i] * phys.features[i] * DEFAULT_PRIOR_VARIANCES[i];
    }
  }

  // Forecast lead-time & weather-instability aleatoric uncertainty
  let leadHours = 0;
  if (options?.nowIso) {
    const dtHours = (new Date(raw.timeIso).getTime() - new Date(options.nowIso).getTime()) / 3_600_000;
    // Past hours have small reanalysis uncertainty; future hours grow steadily up to +7 days
    leadHours = dtHours >= 0 ? Math.min(168, dtHours) : Math.min(48, Math.abs(dtHours) * 0.2);
  }
  const gustSpread = Math.max(0, raw.windGustsKmh - raw.windSpeedKmh);
  const diffractionUncertainty = phys.exposureFactor < 0.35 ? 0.045 : 0.0;
  const aleatoricStd =
    0.11 +
    leadHours * 0.00072 +
    clamp(gustSpread * 0.0022, 0, 0.06) +
    diffractionUncertainty +
    phys.squallSigmaBoost;

  const sigmaLog = Math.sqrt(aleatoricStd * aleatoricStd + epistemicVar + (raw.trackedSwell?.length ? .013 : 0));
  const muLog = logPhys + bayesianDeltaLog;

  // 2. Exact Log-Normal Quantiles (guaranteed monotonic P10 <= P25 <= P50 <= P75 <= P90)
  const rawP10 = Math.max(0, Math.exp(muLog + Z_10 * sigmaLog) - LOG_OFFSET_M);
  const rawP25 = Math.max(rawP10, Math.exp(muLog + Z_25 * sigmaLog) - LOG_OFFSET_M);
  const rawP50 = Math.max(rawP25, Math.exp(muLog) - LOG_OFFSET_M);
  const rawP75 = Math.max(rawP50, Math.exp(muLog + Z_75 * sigmaLog) - LOG_OFFSET_M);
  const rawP90 = Math.max(rawP75, Math.exp(muLog + Z_90 * sigmaLog) - LOG_OFFSET_M);

  const p10M = round2(rawP10);
  const p25M = Math.max(p10M, round2(rawP25));
  const p50M = Math.max(p25M, round2(rawP50));
  const p75M = Math.max(p50M, round2(rawP75));
  const p90M = Math.max(p75M, round2(rawP90));
  const calibratedHeightM = p50M;

  // 3. Analytical Normal CDF Class Probabilities (strict conservation = 100%)
  const cdf025 = normalCdf((Math.log(0.25 + LOG_OFFSET_M) - muLog) / sigmaLog);
  const cdf060 = normalCdf((Math.log(0.6 + LOG_OFFSET_M) - muLog) / sigmaLog);
  const cdf120 = normalCdf((Math.log(1.2 + LOG_OFFSET_M) - muLog) / sigmaLog);
  const cdf200 = normalCdf((Math.log(2.0 + LOG_OFFSET_M) - muLog) / sigmaLog);

  const [flatPct, smallPct, moderatePct, largePct, heavyPct] = apportionTo100([
    cdf025,
    Math.max(0, cdf060 - cdf025),
    Math.max(0, cdf120 - cdf060),
    Math.max(0, cdf200 - cdf120),
    Math.max(0, 1 - cdf200),
  ]);
  const wavePresentPct = 100 - flatPct;

  // 4. Beta-Binomial Bayesian Clean Surface Probability
  let cleanProb01 = phys.surfaceScore01;
  if (posterior) {
    const obsCleanPos = Math.max(0, posterior.cleanAlpha - 2);
    const obsCleanNeg = Math.max(0, posterior.cleanBeta - 2);
    const nClean = obsCleanPos + obsCleanNeg;
    if (nClean > 0) {
      const priorStrength = 4.0;
      cleanProb01 = clamp(
        (priorStrength * phys.surfaceScore01 + obsCleanPos) / (priorStrength + nClean),
        0.03,
        0.99,
      );
    }
  }

  // 5. Iribarren Number, Wave Regime & Energy Flux (kW/m)
  const steepness = Math.max(calibratedHeightM, 0.04) / Math.max(phys.wavelength0M, 4.0);
  const iribarrenNumber = round2(beach.tanBeta / Math.sqrt(steepness));
  const regime = classifyWaveRegime(
    calibratedHeightM,
    phys.effectivePeriodS,
    iribarrenNumber,
    phys.windQuality,
    raw.windSpeedKmh,
    cleanProb01,
  );

  // Energy flux P = (rho * g^2 / (64 * pi)) * H^2 * T / 1000  [kW/m]
  const wavePowerKwM = round2(
    ((SEAWATER_DENSITY * GRAVITY * GRAVITY) / (64 * Math.PI)) *
      calibratedHeightM *
      calibratedHeightM *
      phys.effectivePeriodS *
      0.001,
  );

  // 6. Rip Risk, Swim Safety, Surfability
  const tideDrainingBoost = phys.tide.state === 'falling' ? 0.12 : 0.0;
  const energyRipTerm = clamp((calibratedHeightM - 0.25) / 1.45, 0, 1) *
    (0.75 + 0.25 * clamp((phys.effectivePeriodS - 6) / 8, 0, 1));
  const ripRisk01 = round3(
    clamp(
      (0.15 + 0.85 * beach.ripCurrentBase) * energyRipTerm + tideDrainingBoost * energyRipTerm,
      0.03,
      0.98,
    ),
  );

  const shorebreakHazard =
    beach.shorebreakRiskBase *
    clamp((calibratedHeightM - 0.3) / 1.2, 0, 1) *
    (regime === 'plunging' || regime === 'surging' ? 1.2 : 0.85);
  const reefLowTideHazard =
    beach.bottomType === 'reef' && phys.tide.normalized01 < beach.optimalTideRange[0]
      ? 0.28 * beach.tideSensitivity
      : 0;
  const probUnder09 = normalCdf((Math.log(0.9 + LOG_OFFSET_M) - muLog) / sigmaLog);
  const swimSafety01 = round3(
    clamp(
      0.52 * probUnder09 +
        0.48 * (1 - clamp(0.55 * ripRisk01 + 0.45 * shorebreakHazard + reefLowTideHazard, 0, 1)),
      0.04,
      0.98,
    ),
  );

  // Surfability: probability of rideable height (0.45m..2.5m) × period × face quality × tide window
  const cdf045 = normalCdf((Math.log(0.45 + LOG_OFFSET_M) - muLog) / sigmaLog);
  const cdf250 = normalCdf((Math.log(2.5 + LOG_OFFSET_M) - muLog) / sigmaLog);
  const probRideableHeight = Math.max(0, cdf250 - cdf045);
  const periodFactor = clamp((phys.effectivePeriodS - 4.2) / 6.5, 0.2, 1.0);
  const [optMin, optMax] = beach.optimalTideRange;
  const inOptTide = phys.tide.normalized01 >= optMin && phys.tide.normalized01 <= optMax;
  const tideSurfPenalty = inOptTide ? 1.0 : 1 - 0.25 * beach.tideSensitivity;
  const surfScore01 = round3(
    clamp(
      probRideableHeight * (0.45 + 0.55 * cleanProb01) * periodFactor * tideSurfPenalty *
        (regime === 'surging' ? 0.65 : regime === 'chop' ? 0.6 : 1.0),
      0.01,
      0.98,
    ),
  );

  const probabilities: ProbabilityBreakdown = {
    wavePresentPct,
    flatPct,
    smallPct,
    moderatePct,
    largePct,
    heavyPct,
    cleanSurfacePct: Math.round(cleanProb01 * 100),
    surfablePct: Math.round(surfScore01 * 100),
    swimSafePct: Math.round(swimSafety01 * 100),
  };

  // 7. Transparent Step-by-Step Physical + Bayesian Attribution Waterfall
  const offshoreRounded = round2(phys.offshoreCombinedM);
  const expRounded = round2(phys.afterExposureM);
  const shoalRounded = round2(phys.afterShoalingM);
  const tideRounded = round2(phys.afterTideM);
  const physRounded = round2(phys.rawPhysicsHeightM);

  const exposurePct = Math.round(phys.exposureFactor * 100);
  const windDirRu =
    phys.windQuality === 'offshore'
      ? 'от берега'
      : phys.windQuality === 'cross_off'
        ? 'боковой с берега'
        : phys.windQuality === 'cross'
          ? 'боковой ветер'
          : phys.windQuality === 'onshore'
            ? 'к берегу'
            : 'штиль';

  const attribution: AttributionStep[] = [
    {
      id: 'offshore',
      labelRu: 'Волны в открытом море',
      deltaM: offshoreRounded,
      multiplier: 1.0,
      detailRu: `Открытое море: ${offshoreRounded.toFixed(2)} м · период ${phys.effectivePeriodS.toFixed(
        1,
      )} с · азимут ${Math.round(phys.effectiveDirectionDeg)}°`,
      category: 'offshore',
    },
    {
      id: 'exposure',
      labelRu: 'Ориентация берега и острова',
      deltaM: round2(expRounded - offshoreRounded),
      multiplier: round2(phys.exposureFactor),
      detailRu: `Доля волн, дошедших до пляжа (${beach.facingDeg}°): ${exposurePct}%${
        phys.dominantShadowBlocked ? ' · часть волн закрывают острова' : ''
      }`,
      category: 'exposure',
    },
    {
      id: 'shoaling',
      labelRu: 'Как меняются волны на мелководье',
      deltaM: round2(shoalRounded - expRounded),
      multiplier: round2(phys.shoalingMultiplier),
      detailRu: `Трансформация Эйри/Снеллиуса на склоне tan β = ${beach.tanBeta.toFixed(
        3,
      )} (K_s·K_r = ${phys.shoalingMultiplier.toFixed(2)})`,
      category: 'shoaling',
    },
    {
      id: 'tide',
      labelRu: 'Прилив и профиль дна',
      deltaM: round2(tideRounded - shoalRounded),
      multiplier: round2(phys.tideMultiplier),
      detailRu: `${
        phys.tide.regime === 'semidiurnal' ? 'Полусуточный' : 'Суточный'
      } прилив ${phys.tide.heightM.toFixed(2)} м (${Math.round(
        phys.tide.normalized01 * 100,
      )}% шкалы, дно: ${BOTTOM_TYPE_LABELS_RU[beach.bottomType]})`,
      category: 'tide',
    },
    {
      id: 'wind',
      labelRu: 'Локальный ветер и давление',
      deltaM: round2(physRounded - tideRounded),
      multiplier: round2(phys.windMultiplier),
      detailRu: `Ветер ${Math.round(raw.windSpeedKmh)} км/ч — ${windDirRu}${
        raw.pressureTendencyHpa3h < -2
          ? ` · падение давления ${raw.pressureTendencyHpa3h.toFixed(1)} гПа/3ч (риск шквала)`
          : ''
      }`,
      category: 'wind',
    },
    {
      id: 'learned',
      labelRu: 'Поправка по наблюдениям',
      deltaM: round2(calibratedHeightM - physRounded),
      multiplier: physRounded > 0.01 ? round2(calibratedHeightM / physRounded) : 1.0,
      detailRu:
        obsCount > 0 || transferCount > 0
          ? `Местные отметки — ${obsCount}, от соседних пляжей — ${transferCount} (σ = ${sigmaLog.toFixed(
              2,
            )})`
          : `Пока нет наблюдений. Поправка равна нулю.`,
      category: 'learned',
    },
  ];

  // 8. Model Confidence (0..1): inversely linked to total predictive sigmaLog
  const confidence01 = round3(clamp(1 - (sigmaLog - 0.1) / 0.42, 0.25, 0.97));

  const { verdictTitleRu, verdictSummaryRu } = describeConditions(
    p50M, phys.effectivePeriodS, regime, phys.windQuality, raw.windSpeedKmh, ripRisk01,
  );

  return {
    timeIso: raw.timeIso,
    raw,
    tide: phys.tide,
    solarElevationDeg:computeSolarPosition(beach.lat,beach.lon,raw.timeIso).elevationDeg,
    rawPhysicsHeightM: physRounded,
    calibratedHeightM,
    p10M,
    p25M,
    p50M,
    p75M,
    p90M,
    sigmaLog: round3(sigmaLog),
    effectivePeriodS: round2(phys.effectivePeriodS),
    effectiveDirectionDeg: Math.round(phys.effectiveDirectionDeg),
    iribarrenNumber,
    regime,
    wavePowerKwM,
    windQuality: phys.windQuality,
    surfaceScore01: round3(cleanProb01),
    surfScore01,
    swimSafety01,
    ripRisk01,
    probabilities,
    attribution,
    verdictTitleRu,
    verdictSummaryRu,
    confidence01,
  };
}

export interface SolarPosition {
  /** Solar elevation angle above horizon in degrees (-90 .. +90). */
  elevationDeg: number;
  /** Solar compass azimuth in degrees clockwise from North [0, 360). */
  azimuthDeg: number;
  /** 0 = deep night, 1 = full daylight; smooth twilight ramp in [-6°, +10°]. */
  daylight01: number;
  /** Peak golden-hour glow in [0, 1] near sunrise/sunset. */
  goldenHour01: number;
}

/**
 * Computes real astronomical solar elevation & compass azimuth (NOAA/Spencer equations)
 * for any Thailand beach coordinate and timestamp.
 */
export function computeSolarPosition(
  latDeg: number,
  lonDeg: number,
  time: Date | string | number,
): SolarPosition {
  const ms = typeof time === 'number' ? time : time instanceof Date ? time.getTime() : new Date(time).getTime();
  const d = new Date(ms);
  const startOfYear = Date.UTC(d.getUTCFullYear(), 0, 1);
  const dayOfYear = Math.floor((ms - startOfYear) / 86_400_000) + 1;
  const utcHours = d.getUTCHours() + d.getUTCMinutes() / 60 + d.getUTCSeconds() / 3600;

  // Fractional year gamma (radians)
  const gamma = ((2 * Math.PI) / 365) * (dayOfYear - 1 + (utcHours - 12) / 24);

  // Equation of time (minutes) & solar declination (radians)
  const eqTimeMin =
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(gamma) -
      0.032077 * Math.sin(gamma) -
      0.014615 * Math.cos(2 * gamma) -
      0.040849 * Math.sin(2 * gamma));

  const declRad =
    0.006918 -
    0.399912 * Math.cos(gamma) +
    0.070257 * Math.sin(gamma) -
    0.006758 * Math.cos(2 * gamma) +
    0.000907 * Math.sin(2 * gamma) -
    0.002697 * Math.cos(3 * gamma) +
    0.00148 * Math.sin(3 * gamma);

  // True solar time (minutes) & solar hour angle (deg)
  const trueSolarTimeMin = ((utcHours * 60 + eqTimeMin + 4 * lonDeg) % 1440 + 1440) % 1440;
  const hourAngleDeg = trueSolarTimeMin / 4 - 180;
  const hourAngleRad = hourAngleDeg * DEG_TO_RAD;
  const latRad = latDeg * DEG_TO_RAD;

  const sinElev = clamp(
    Math.sin(latRad) * Math.sin(declRad) +
      Math.cos(latRad) * Math.cos(declRad) * Math.cos(hourAngleRad),
    -1,
    1,
  );
  const elevRad = Math.asin(sinElev);
  const elevationDeg = elevRad * RAD_TO_DEG;

  const cosAz = clamp(
    (Math.sin(declRad) - Math.sin(latRad) * sinElev) /
      Math.max(1e-6, Math.cos(latRad) * Math.cos(elevRad)),
    -1,
    1,
  );
  let azimuthDeg = Math.acos(cosAz) * RAD_TO_DEG;
  if (hourAngleDeg > 0) {
    azimuthDeg = 360 - azimuthDeg;
  }

  const daylight01 = clamp((elevationDeg + 6) / 16, 0, 1);
  const goldenHour01 = clamp(Math.exp(-Math.pow((elevationDeg - 5) / 8.5, 2)), 0, 1);

  return {
    elevationDeg: round2(elevationDeg),
    azimuthDeg: round2(normalizeDeg(azimuthDeg)),
    daylight01: round3(daylight01),
    goldenHour01: round3(goldenHour01),
  };
}
