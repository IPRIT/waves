import type {
  BeachHourForecast,
  BeachPosterior,
  BeachProfile,
  DayComparisonItem,
  HourlyRawSignal,
} from '../types/waves';
import { haversineKm } from './beaches';
import { forecastBeachHour } from './physics';
import { computeTideSeries } from './tides';

export * from './beaches';
export * from './tides';
export * from './physics';
export * from './learning';
export * from './wasmKernel';

const BANGKOK_OFFSET_MS = 7 * 3_600_000;
const DAY_MS = 24 * 3_600_000;

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function toBangkokDayKey(isoOrMs: string | number,extra=0): string {
  const ms = typeof isoOrMs === 'number' ? isoOrMs : new Date(isoOrMs).getTime();
  const shifted = new Date(ms + BANGKOK_OFFSET_MS + extra);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Finds the index in an hourly array whose timestamp is closest to `targetIso`
 * (defaults to current wall-clock time).
 */
export function findClosestHourIndex(
  items: ReadonlyArray<{ timeIso: string }>,
  targetIso?: string,
): number {
  if (items.length === 0) return 0;
  const targetMs = targetIso ? new Date(targetIso).getTime() : Date.now();
  let bestIdx = 0;
  let bestDiff = Infinity;
  for (let i = 0; i < items.length; i++) {
    const diff = Math.abs(new Date(items[i].timeIso).getTime() - targetMs);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestIdx = i;
    }
  }
  return bestIdx;
}

/**
 * Computes the complete 14-day (or arbitrary-length) hourly physical + Bayesian
 * probabilistic forecast timeline for a beach using batch harmonic tide synthesis.
 */
export function computeBeachTimeline(
  beach: BeachProfile,
  hourly: HourlyRawSignal[],
  posterior?: BeachPosterior,
  nowIso?: string,
): BeachHourForecast[] {
  if (hourly.length === 0) return [];
  const referenceNow = nowIso ?? new Date().toISOString();
  const tides = computeTideSeries(
    beach.tideStationId,
    hourly.map((h) => h.timeIso),
  );

  return hourly.map((raw, idx) =>
    forecastBeachHour(beach, raw, posterior, {
      nowIso: referenceNow,
      tide: tides[idx],
    }),
  );
}

/**
 * Compares Today vs Yesterday (-1d), -3d, and -7d along the beach timeline,
 * overlaying actual user/community ground-truth check-ins recorded on each day.
 */
export function computeDayComparisons(
  timeline: BeachHourForecast[],
  posterior?: BeachPosterior,
  nowIso?: string,
): DayComparisonItem[] {
  if (timeline.length === 0) return [];

  const refMs = nowIso ? new Date(nowIso).getTime() : Date.now();
  const extra=timeline[0].timeIso.endsWith('+08:00')?3600000:0;
  const byDay = new Map<string, BeachHourForecast[]>();
  for (const hour of timeline) {
    const key = toBangkokDayKey(hour.timeIso,extra);
    const list = byDay.get(key);
    if (list) list.push(hour);
    else byDay.set(key, [hour]);
  }

  const obsByDay = new Map<string, number[]>();
  if (posterior?.history) {
    for (const obs of posterior.history) {
      const key = toBangkokDayKey(obs.timestampIso,extra);
      const list = obsByDay.get(key);
      if (list) list.push(obs.observedHeightM);
      else obsByDay.set(key, [obs.observedHeightM]);
    }
  }

  const targets: Array<{ offsetDays: number; labelRu: string }> = [
    { offsetDays: 0, labelRu: 'Сегодня' },
    { offsetDays: -1, labelRu: 'Вчера' },
    { offsetDays: -3, labelRu: '3 дня назад' },
    { offsetDays: -7, labelRu: '7 дней назад' },
  ];

  // Fallback to closest available day in timeline if exact -7d is outside fetch window
  const availableKeys = Array.from(byDay.keys()).sort();

  const rawItems = targets.map(({ offsetDays, labelRu }) => {
    const targetMs = refMs + offsetDays * DAY_MS;
    let dayKey = toBangkokDayKey(targetMs,extra);
    let hours = byDay.get(dayKey);

    if ((!hours || hours.length === 0) && availableKeys.length > 0) {
      // Pick nearest existing day key if boundary hour shifted by timezone
      let nearestKey = availableKeys[0];
      let nearestDiff = Infinity;
      const targetDayMs = new Date(`${dayKey}T12:00:00+07:00`).getTime();
      for (const k of availableKeys) {
        const diff = Math.abs(new Date(`${k}T12:00:00+07:00`).getTime() - targetDayMs);
        if (diff < nearestDiff) {
          nearestDiff = diff;
          nearestKey = k;
        }
      }
      dayKey = nearestKey;
      hours = byDay.get(nearestKey) ?? [];
    }

    const safeHours = hours ?? [];
    const n = safeHours.length || 1;
    const avgHeightM = safeHours.reduce((s, h) => s + h.calibratedHeightM, 0) / n;
    const peakHeightM = safeHours.reduce((m, h) => Math.max(m, h.calibratedHeightM), 0);
    const periodS = safeHours.reduce((s, h) => s + h.effectivePeriodS, 0) / n;
    const windKmh = safeHours.reduce((s, h) => s + h.raw.windSpeedKmh, 0) / n;
    const energyKwM = safeHours.reduce((s, h) => s + h.wavePowerKwM, 0) / n;

    const obsList = obsByDay.get(dayKey) ?? [];
    const actualObsCount = obsList.length;
    const actualAvgM =
      actualObsCount > 0
        ? round2(obsList.reduce((s, v) => s + v, 0) / actualObsCount)
        : null;

    return {
      labelRu,
      offsetDays,
      dateIso: dayKey,
      avgHeightM: round2(avgHeightM),
      peakHeightM: round2(peakHeightM),
      periodS: round2(periodS),
      windKmh: round2(windKmh),
      energyKwM: round2(energyKwM),
      deltaHeightM: 0,
      actualObsCount,
      actualAvgM,
    };
  });

  const todayAvg = rawItems[0]?.avgHeightM ?? 0;
  return rawItems.map((item) => ({
    ...item,
    deltaHeightM: item.offsetDays === 0 ? 0 : round2(item.avgHeightM - todayAvg),
  }));
}

export type BeachRankMode = 'surf' | 'calm' | 'power' | 'nearest' | 'region';

export interface RankedBeachItem {
  beach: BeachProfile;
  forecast: BeachHourForecast;
  score: number;
  distanceKm?: number;
}

/**
 * Ranks supported beaches for the current hour by surf quality, calm swimming conditions,
 * raw wave power, GPS proximity, or canonical regional order.
 */
export function rankBeachesNow(
  beaches: BeachProfile[],
  forecastsByBeachId: Record<string, BeachHourForecast>,
  mode: BeachRankMode = 'surf',
  userCoords?: { lat: number; lon: number } | null,
): RankedBeachItem[] {
  const entries: RankedBeachItem[] = [];

  for (const beach of beaches) {
    const forecast = forecastsByBeachId[beach.id];
    if (!forecast) continue;

    const distanceKm = userCoords
      ? round2(haversineKm(userCoords.lat, userCoords.lon, beach.lat, beach.lon))
      : undefined;

    let score = 0;
    if (mode === 'surf') {
      // Favor rideable clean surfable waves with good period and power
      score =
        forecast.surfScore01 * 0.65 +
        (forecast.probabilities.wavePresentPct / 100) * 0.2 +
        Math.min(1, forecast.wavePowerKwM / 12) * 0.15;
    } else if (mode === 'calm') {
      // Favor safe, glassy, low-wave swimming conditions
      score =
        forecast.swimSafety01 * 0.5 +
        (1 - Math.min(1, forecast.calibratedHeightM / 1.2)) * 0.3 +
        forecast.surfaceScore01 * 0.2;
    } else if (mode === 'power') {
      score = forecast.wavePowerKwM + forecast.calibratedHeightM * 2;
    } else if (mode === 'nearest') {
      score = distanceKm !== undefined ? -distanceKm : 0;
    } else {
      score = 0;
    }

    entries.push({ beach, forecast, score, distanceKm });
  }

  if (mode === 'region') {
    return entries;
  }

  return entries.sort((a, b) => b.score - a.score);
}
