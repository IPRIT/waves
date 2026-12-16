import type {
  BeachPosterior,
  BeachProfile,
  CalibrationMetrics,
  CheckInInput,
  GroundTruthObservation,
  HourlyRawSignal,
  LearningUpdateResult,
  ObservationSource,
  TransferredBeachDelta,
  WaveHeightClass,
} from '../types/waves';
import { BEACH_BY_ID, BEACHES, haversineKm } from './beaches';
import {
  DEFAULT_PRIOR_VARIANCES,
  FEATURE_DIM,
  LOG_OFFSET_M,
  angularDiffDeg,
  computePhysicsIntermediate,
  forecastBeachHour,
} from './physics';

// Keep the previous storage key so the rename never discards user check-ins.
export const STORAGE_KEY = 'siamwave_bayesian_posteriors_v1';

export const HEIGHT_CLASS_MIDPOINTS_M: Record<WaveHeightClass, number> = {
  flat: 0.12,
  small: 0.42,
  moderate: 0.88,
  large: 1.58,
  heavy: 2.35,
};

export const HEIGHT_CLASS_BOUNDS_M: Record<WaveHeightClass, [number, number]> = {
  flat: [0, 0.25],
  small: [0.25, 0.6],
  moderate: [0.6, 1.2],
  large: [1.2, 2.0],
  heavy: [2.0, 4.0],
};

export function heightMetersToClass(heightM: number): WaveHeightClass {
  if (heightM < 0.25) return 'flat';
  if (heightM < 0.6) return 'small';
  if (heightM < 1.2) return 'moderate';
  if (heightM < 2.0) return 'large';
  return 'heavy';
}

// Observation noise variances in log(H + 0.05) space
const R_USER_CHECKIN = 0.14 * 0.14; // ~14% relative visual/on-beach precision
const R_COMMUNITY_SIGNAL = 0.24 * 0.24; // ~24% noisier parsed chat message
const HUBER_KAPPA = 2.5; // Mahalanobis z-score threshold for outlier gating
const PROCESS_FORGETTING_Q = 0.000075; // Gentle diagonal drift for seasonal bathymetry adaptation
const SPATIAL_LENGTH_SCALE_KM = 45;
const SPATIAL_MAX_WEIGHT = 0.75;
const SPATIAL_MIN_KERNEL = 0.12;
const MAX_HISTORY_PER_BEACH = 120;

const DEG_TO_RAD = Math.PI / 180;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

function getSafeStorage(): Storage | null {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      const testKey = '__waveorbis_test__';
      globalThis.localStorage.setItem(testKey, '1');
      globalThis.localStorage.removeItem(testKey);
      return globalThis.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function createDiagonalMatrix(diag: readonly number[]): number[][] {
  const n = diag.length;
  return Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (__, j) => (i === j ? diag[i] : 0)),
  );
}

function cloneMatrix(m: readonly (readonly number[])[]): number[][] {
  return m.map((row) => [...row]);
}

function clonePosterior(p: BeachPosterior): BeachPosterior {
  return {
    ...p,
    weights: [...p.weights],
    covariance: cloneMatrix(p.covariance),
    history: [...p.history],
  };
}

export function createDefaultPosterior(beachId: string): BeachPosterior {
  return {
    beachId,
    weights: new Array<number>(FEATURE_DIM).fill(0),
    covariance: createDiagonalMatrix(DEFAULT_PRIOR_VARIANCES),
    observationCount: 0,
    indirectTransferCount: 0,
    cleanAlpha: 2.0,
    cleanBeta: 2.0,
    lastUpdatedIso: null,
    history: [],
  };
}

export function createInitialPosteriorStore(
  beaches: BeachProfile[] = BEACHES,
): Record<string, BeachPosterior> {
  const store: Record<string, BeachPosterior> = {};
  for (const beach of beaches) {
    store[beach.id] = createDefaultPosterior(beach.id);
  }
  return store;
}

function isValidPosterior(value: unknown): value is BeachPosterior {
  if (!value || typeof value !== 'object') return false;
  const p = value as Partial<BeachPosterior>;
  return (
    typeof p.beachId === 'string' &&
    Array.isArray(p.weights) &&
    p.weights.length === FEATURE_DIM && p.weights.every(Number.isFinite) &&
    Array.isArray(p.covariance) &&
    p.covariance.length === FEATURE_DIM &&
    p.covariance.every((row) => Array.isArray(row) && row.length === FEATURE_DIM && row.every(Number.isFinite)) &&
    typeof p.observationCount === 'number' &&
    typeof p.indirectTransferCount === 'number' &&
    typeof p.cleanAlpha === 'number' &&
    typeof p.cleanBeta === 'number' &&
    Array.isArray(p.history) && p.history.length<=MAX_HISTORY_PER_BEACH &&
    p.history.every(obs=>obs && typeof obs.id==='string' && Array.isArray(obs.tags)
      && Number.isFinite(obs.observedHeightM) && Number.isFinite(Date.parse(obs.timestampIso))
      && Number.isFinite(obs.predictedBeforeM) && Number.isFinite(obs.predictedAfterM)
      && (!obs.prior || [obs.prior.rawM,obs.prior.waveProb,obs.prior.p10M,obs.prior.p90M].every(Number.isFinite))) &&
    p.cleanAlpha>0 && p.cleanBeta>0 && p.observationCount>=0 && p.indirectTransferCount>=0
  );
}

export function loadPosteriors(
  beaches: BeachProfile[] = BEACHES,
): Record<string, BeachPosterior> {
  const base = createInitialPosteriorStore(beaches);
  const storage = getSafeStorage();
  if (!storage) return base;

  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return base;
    for (const beach of beaches) {
      const candidate = parsed[beach.id];
      if (isValidPosterior(candidate)) {
        base[beach.id] = clonePosterior(candidate);
      }
    }
  } catch {
    return base;
  }
  return base;
}

export function savePosteriors(store: Record<string, BeachPosterior>): void {
  const storage = getSafeStorage();
  if (!storage) return;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Ignore quota errors in restricted browsers
  }
}

/**
 * Hierarchical cross-beach spatial-aspect transfer kernel:
 * - Same-basin mask (strictly 0 across Andaman <-> Gulf of Thailand)
 * - RBF geospatial haversine distance (length scale 45 km)
 * - Coastline aspect alignment max(0, cos(facing_a - facing_b))
 * - Bottom-type structural affinity
 */
export function computeSpatialTransferKernel(source: BeachProfile, target: BeachProfile): number {
  if (source.id === target.id) return 1.0;
  if (source.basin !== target.basin) return 0.0;

  const distKm = haversineKm(source.lat, source.lon, target.lat, target.lon);
  const kDist = Math.exp(-(distKm * distKm) / (2 * SPATIAL_LENGTH_SCALE_KM * SPATIAL_LENGTH_SCALE_KM));

  const deltaFacingDeg = angularDiffDeg(source.facingDeg, target.facingDeg);
  const kAspect = Math.max(0, Math.cos(deltaFacingDeg * DEG_TO_RAD));
  if (kAspect <= 0) return 0.0;

  const kBottom = source.bottomType === target.bottomType ? 1.0 : 0.84;
  return SPATIAL_MAX_WEIGHT * kDist * kAspect * kBottom;
}

export interface NeighborTransferLink {
  beachId: string;
  beachNameRu: string;
  distanceKm: number;
  kernelWeight: number;
}

export function getNeighborTransferLinks(
  sourceBeachId: string,
  beaches: BeachProfile[] = BEACHES,
): NeighborTransferLink[] {
  const source = beaches.find((b) => b.id === sourceBeachId) ?? BEACH_BY_ID[sourceBeachId];
  if (!source) return [];

  const links: NeighborTransferLink[] = [];
  for (const target of beaches) {
    if (target.id === source.id) continue;
    const kernelWeight = computeSpatialTransferKernel(source, target);
    if (kernelWeight >= SPATIAL_MIN_KERNEL) {
      links.push({
        beachId: target.id,
        beachNameRu: target.nameRu,
        distanceKm: round2(haversineKm(source.lat, source.lon, target.lat, target.lon)),
        kernelWeight: round3(kernelWeight),
      });
    }
  }
  return links.sort((a, b) => b.kernelWeight - a.kernelWeight);
}

interface KalmanStepResult {
  weights: number[];
  covariance: number[][];
  innovation: number;
  mahalanobisZ: number;
  huberWeight: number;
  outlierGated: boolean;
  rEffective: number;
}

/**
 * Conjugate Bayesian Recursive Ridge-Kalman update with:
 * - Mahalanobis / Huber outlier gating (z > 2.5 smoothly inflates R_eff)
 * - Numerically stable Joseph-form symmetric covariance update:
 *     Sigma_new = (I - K x^T) Sigma (I - K x^T)^T + K R_eff K^T + Q
 */
function kalmanUpdateStep(
  weights: readonly number[],
  covariance: readonly (readonly number[])[],
  x: readonly number[],
  targetDeltaLog: number,
  rBase: number,
  forgettingScale = 1.0,
): KalmanStepResult {
  const d = FEATURE_DIM;

  // Prior prediction & innovation e = y_target - x^T mu
  let predDelta = 0;
  for (let i = 0; i < d; i++) predDelta += x[i] * weights[i];
  const innovation = targetDeltaLog - predDelta;

  // p = Sigma * x, priorVar = x^T * Sigma * x
  const p = new Array<number>(d).fill(0);
  let priorVar = 0;
  for (let i = 0; i < d; i++) {
    let s = 0;
    for (let j = 0; j < d; j++) s += covariance[i][j] * x[j];
    p[i] = s;
    priorVar += x[i] * s;
  }
  priorVar = Math.max(1e-7, priorVar);

  // Innovation variance S_0 = x^T Sigma x + R_base
  const s0 = priorVar + rBase;
  const mahalanobisZ = Math.abs(innovation) / Math.sqrt(s0);

  // Huber M-estimator gating for robustness against extreme rogue clicks
  let outlierGated = false;
  let huberWeight = 1.0;
  let rEffective = rBase;
  if (mahalanobisZ > HUBER_KAPPA) {
    outlierGated = true;
    huberWeight = HUBER_KAPPA / mahalanobisZ;
    // Quadratic variance inflation (redescending bounded influence!)
    rEffective = rBase / (huberWeight * huberWeight);
  }

  const sEff = priorVar + rEffective;
  const K = p.map((pi) => pi / sEff);

  // Posterior mean update with physical guardrail
  const nextWeights = weights.map((wi, i) => clamp(wi + K[i] * innovation, -1.15, 1.15));

  // Joseph-form covariance update: A = I - K x^T
  const A: number[][] = Array.from({ length: d }, (_, i) =>
    Array.from({ length: d }, (__, j) => (i === j ? 1 : 0) - K[i] * x[j]),
  );

  // Temp = A * Sigma
  const AS: number[][] = Array.from({ length: d }, (_, i) =>
    Array.from({ length: d }, (__, j) => {
      let sum = 0;
      for (let m = 0; m < d; m++) sum += A[i][m] * covariance[m][j];
      return sum;
    }),
  );

  // Sigma_new = AS * A^T + R_eff * K K^T + Q_diag
  const nextCov: number[][] = Array.from({ length: d }, (_, i) =>
    Array.from({ length: d }, (__, j) => {
      let sum = 0;
      for (let m = 0; m < d; m++) sum += AS[i][m] * A[j][m];
      const joseph = sum + rEffective * K[i] * K[j];
      const qAdd = i === j ? PROCESS_FORGETTING_Q * forgettingScale : 0;
      return joseph + qAdd;
    }),
  );

  // Explicit symmetrization and positive-definite diagonal floor
  for (let i = 0; i < d; i++) {
    nextCov[i][i] = clamp(nextCov[i][i], 1e-5, DEFAULT_PRIOR_VARIANCES[i] * 1.15);
    for (let j = i + 1; j < d; j++) {
      const sym = 0.5 * (nextCov[i][j] + nextCov[j][i]);
      nextCov[i][j] = sym;
      nextCov[j][i] = sym;
    }
  }

  return {
    weights: nextWeights,
    covariance: nextCov,
    innovation,
    mahalanobisZ,
    huberWeight,
    outlierGated,
    rEffective,
  };
}

export interface ApplyObservationOptions {
  beaches?: BeachProfile[];
  nowIso?: string;
  persist?: boolean;
}

/**
 * Assimilates a new on-beach check-in or community chat signal into the Online Bayesian
 * Ridge-Kalman model for the target beach AND transfers scaled partial updates to
 * nearby similar-facing beaches in the same oceanographic basin.
 */
export function applyBayesianObservation(
  store: Record<string, BeachPosterior>,
  input: CheckInInput,
  rawSignal: HourlyRawSignal,
  options?: ApplyObservationOptions,
): { nextStore: Record<string, BeachPosterior>; result: LearningUpdateResult } {
  const beaches = options?.beaches ?? BEACHES;
  const beach = beaches.find((b) => b.id === input.beachId) ?? BEACH_BY_ID[input.beachId];
  if (!beach) {
    throw new Error(`Unknown beachId for Bayesian observation: ${input.beachId}`);
  }

  const nowIso = options?.nowIso ?? input.timestampIso ?? rawSignal.timeIso;
  const source: ObservationSource = input.source ?? 'user_checkin';
  const observedHeightM = clamp(
    input.observedHeightM ?? HEIGHT_CLASS_MIDPOINTS_M[input.heightClass],
    0.03,
    6.0,
  );

  const nextStore: Record<string, BeachPosterior> = {};
  for (const [id, p] of Object.entries(store)) {
    nextStore[id] = clonePosterior(p);
  }
  const currentPosterior = nextStore[beach.id] ?? createDefaultPosterior(beach.id);

  // Evaluate BEFORE forecast
  const beforeForecast = forecastBeachHour(beach, rawSignal, currentPosterior, { nowIso });
  const phys = computePhysicsIntermediate(beach, rawSignal, beforeForecast.tide);

  // Target delta in log(H + 0.05) space relative to deterministic physics
  const targetDeltaLog =
    Math.log(observedHeightM + LOG_OFFSET_M) - Math.log(phys.rawPhysicsHeightM + LOG_OFFSET_M);
  const rBase = (source === 'user_checkin' ? R_USER_CHECKIN : R_COMMUNITY_SIGNAL)
    * (rawSignal.incomplete ? 12 : 1);

  const step = kalmanUpdateStep(
    currentPosterior.weights,
    currentPosterior.covariance,
    phys.features,
    targetDeltaLog,
    rBase,
    1.0,
  );

  // Beta-Binomial clean-surface conjugate update
  const isCleanObs = input.regime === 'glassy' || input.regime === 'clean_swell';
  const betaIncrement = (source === 'user_checkin' ? 1.0 : 0.6) * (0.35 + 0.65 * step.huberWeight);
  const nextCleanAlpha = currentPosterior.cleanAlpha + (isCleanObs ? betaIncrement : 0);
  const nextCleanBeta = currentPosterior.cleanBeta + (isCleanObs ? 0 : betaIncrement);

  const updatedPosterior: BeachPosterior = {
    ...currentPosterior,
    weights: step.weights,
    covariance: step.covariance,
    observationCount: currentPosterior.observationCount + 1,
    cleanAlpha: round3(nextCleanAlpha),
    cleanBeta: round3(nextCleanBeta),
    lastUpdatedIso: nowIso,
    history: [...currentPosterior.history],
  };

  // Evaluate AFTER forecast
  const afterForecast = forecastBeachHour(beach, rawSignal, updatedPosterior, { nowIso });

  const obsId = `obs_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const observation: GroundTruthObservation = {
    id: obsId,
    beachId: beach.id,
    timestampIso: input.timestampIso ?? rawSignal.timeIso,
    source,
    observedHeightClass: input.heightClass,
    observedHeightM: round2(observedHeightM),
    observedRegime: input.regime,
    observedWind: input.wind,
    tags: [...input.tags],
    rawMessage: input.rawMessage,
    predictedBeforeM: beforeForecast.calibratedHeightM,
    predictedAfterM: afterForecast.calibratedHeightM,
    provisional: rawSignal.incomplete,
    prior: {
      rawM: beforeForecast.rawPhysicsHeightM,
      p10M: beforeForecast.p10M,
      p90M: beforeForecast.p90M,
      waveProb: beforeForecast.probabilities.wavePresentPct/100,
    },
    residualM: round2(observedHeightM - beforeForecast.calibratedHeightM),
    appliedWeight: round3(step.huberWeight),
  };

  updatedPosterior.history = [observation, ...updatedPosterior.history].slice(
    0,
    MAX_HISTORY_PER_BEACH,
  );
  nextStore[beach.id] = updatedPosterior;

  // Hierarchical Cross-Beach Spatial-Aspect Transfer (same basin + proximity + facing alignment)
  const transferredBeaches: TransferredBeachDelta[] = [];
  for (const neighbor of beaches) {
    if (neighbor.id === beach.id || rawSignal.incomplete) continue;
    const kTransfer = computeSpatialTransferKernel(beach, neighbor);
    if (kTransfer < SPATIAL_MIN_KERNEL) continue;

    const neighborPosterior = nextStore[neighbor.id] ?? createDefaultPosterior(neighbor.id);
    const neighborBefore = forecastBeachHour(neighbor, rawSignal, neighborPosterior, { nowIso });
    const neighborPhys = computePhysicsIntermediate(neighbor, rawSignal, neighborBefore.tide);

    // Transfer the observed multiplicative log-residual with R_neighbor = R_eff / k_transfer
    const rNeighbor = step.rEffective / kTransfer;
    const neighborStep = kalmanUpdateStep(
      neighborPosterior.weights,
      neighborPosterior.covariance,
      neighborPhys.features,
      targetDeltaLog,
      rNeighbor,
      kTransfer * 0.4,
    );

    const neighborBetaInc = betaIncrement * kTransfer * 0.55;
    const updatedNeighbor: BeachPosterior = {
      ...neighborPosterior,
      weights: neighborStep.weights,
      covariance: neighborStep.covariance,
      indirectTransferCount: neighborPosterior.indirectTransferCount + 1,
      cleanAlpha: round3(neighborPosterior.cleanAlpha + (isCleanObs ? neighborBetaInc : 0)),
      cleanBeta: round3(neighborPosterior.cleanBeta + (isCleanObs ? 0 : neighborBetaInc)),
      lastUpdatedIso: nowIso,
    };

    const neighborAfter = forecastBeachHour(neighbor, rawSignal, updatedNeighbor, { nowIso });
    nextStore[neighbor.id] = updatedNeighbor;

    transferredBeaches.push({
      beachId: neighbor.id,
      beachNameRu: neighbor.nameRu,
      kernelWeight: round3(kTransfer),
      deltaM: round2(neighborAfter.calibratedHeightM - neighborBefore.calibratedHeightM),
    });
  }

  transferredBeaches.sort((a, b) => b.kernelWeight - a.kernelWeight);

  if (options?.persist !== false) {
    savePosteriors(nextStore);
  }

  const result: LearningUpdateResult = {
    observation,
    beforeForecast,
    afterForecast,
    beforeSigma: beforeForecast.sigmaLog,
    afterSigma: afterForecast.sigmaLog,
    outlierGated: step.outlierGated,
    transferredBeaches,
  };

  return { nextStore, result };
}

export function resetBeachPosterior(
  store: Record<string, BeachPosterior>,
  beachId: string,
  persist = true,
): Record<string, BeachPosterior> {
  const nextStore: Record<string, BeachPosterior> = {
    ...store,
    [beachId]: createDefaultPosterior(beachId),
  };
  if (persist) savePosteriors(nextStore);
  return nextStore;
}

export function resetAllPosteriors(
  beaches: BeachProfile[] = BEACHES,
  persist = true,
): Record<string, BeachPosterior> {
  const nextStore = createInitialPosteriorStore(beaches);
  if (persist) savePosteriors(nextStore);
  return nextStore;
}

export function exportPosteriorsJson(store: Record<string, BeachPosterior>): string {
  return JSON.stringify(
    {
      version: 2,
      exportedAtIso: new Date().toISOString(),
      posteriors: store,
    },
    null,
    2,
  );
}

export function importPosteriorsJson(
  json: string,
  beaches: BeachProfile[] = BEACHES,
  persist = true,
): Record<string, BeachPosterior> {
  const parsed = JSON.parse(json) as {
    posteriors?: Record<string, unknown>;
  };
  const sourceMap = parsed.posteriors ?? (parsed as unknown as Record<string, unknown>);
  const nextStore = createInitialPosteriorStore(beaches);
  if (sourceMap && typeof sourceMap === 'object') {
    for (const beach of beaches) {
      const candidate = sourceMap[beach.id];
      if (candidate===undefined)continue;
      if(!isValidPosterior(candidate)||candidate.beachId!==beach.id)throw new Error('Некорректный профиль');
      nextStore[beach.id] = clonePosterior(candidate);
    }
  }
  if(!beaches.some(beach=>Object.hasOwn(sourceMap,beach.id)))throw new Error('В файле нет профилей пляжей');
  if (persist) savePosteriors(nextStore);
  return nextStore;
}

/**
 * Computes transparent model calibration diagnostics over a single beach posterior
 * or across the entire Thailand network.
 */
export function computeCalibrationMetrics(
  storeOrPosterior: BeachPosterior | Record<string, BeachPosterior>,
): CalibrationMetrics {
  const posteriors: BeachPosterior[] =
    'beachId' in storeOrPosterior && Array.isArray(storeOrPosterior.history)
      ? [storeOrPosterior as BeachPosterior]
      : Object.values(storeOrPosterior as Record<string, BeachPosterior>);

  const observations: GroundTruthObservation[] = [];
  for (const p of posteriors) {
    observations.push(...p.history);
  }

  // Test against what was actually forecast BEFORE seeing the report.
  // Legacy histories and seasonal approximations have no comparable metadata.
  const comparable=observations.filter(o=>o.prior&&!o.provisional);
  const n = comparable.length;
  if (n === 0) {
    return {
      observationCount: observations.length,
      evaluatedCount: 0,
      rawMaeM: 0,
      calibratedMaeM: 0,
      improvementPct: 0,
      brierScore: 0,
      ci80CoveragePct: 0,
      meanBiasM: 0,
    };
  }

  let rawAbsErrSum = 0;
  let calAbsErrSum = 0;
  let brierSum = 0;
  let ciCoveredCount = 0;
  let biasSum = 0;

  for (const obs of comparable) {
    const {rawM,p10M,p90M,waveProb}=obs.prior!;
    rawAbsErrSum+=Math.abs(obs.observedHeightM-rawM);
    calAbsErrSum+=Math.abs(obs.observedHeightM-obs.predictedBeforeM);
    biasSum+=obs.observedHeightM-obs.predictedBeforeM;
    const event=obs.observedHeightM>=.25 ? 1:0;
    brierSum+=(waveProb-event)**2;
    if(obs.observedHeightM>=p10M&&obs.observedHeightM<=p90M)ciCoveredCount++;
  }

  const rawMaeM = rawAbsErrSum / n;
  const calibratedMaeM = calAbsErrSum / n;
  const improvementPct =
    rawMaeM > 1e-6 ? ((rawMaeM - calibratedMaeM) / rawMaeM) * 100 : 0;

  return {
    observationCount: observations.length,
    evaluatedCount:n,
    rawMaeM: round3(rawMaeM),
    calibratedMaeM: round3(calibratedMaeM),
    improvementPct: round2(improvementPct),
    brierScore: round3(brierSum / n),
    ci80CoveragePct: round2((ciCoveredCount / n) * 100),
    meanBiasM: round3(biasSum / n),
  };
}

export function getCalibratedBeachIds(store: Record<string, BeachPosterior>): Set<string> {
  const calibrated = new Set<string>();
  for (const p of Object.values(store)) {
    if (p.observationCount > 0 || p.indirectTransferCount > 0) {
      calibrated.add(p.beachId);
    }
  }
  return calibrated;
}
