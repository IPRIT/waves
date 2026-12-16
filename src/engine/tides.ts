import baliTides from './baliTides.json';
import tidalStations from './tidalStations.json';
import type { TidePoint, TideRegime, TideState } from '../types/waves';

export type ConstituentName = 'M2' | 'S2' | 'N2' | 'K2' | 'K1' | 'O1' | 'P1' | 'Q1';

export interface ConstituentSpec {
  name: ConstituentName;
  /** Angular speed in degrees per mean solar hour (Doodson/IHO exact). */
  speedDegPerHr: number;
  /** Period in hours. */
  periodHr: number;
}

/**
 * 8 principal astronomical tidal constituents with exact IHO/Schureman angular speeds.
 */
export const TIDAL_CONSTITUENTS: readonly ConstituentSpec[] = [
  { name: 'M2', speedDegPerHr: 28.9841042, periodHr: 12.4206012 },
  { name: 'S2', speedDegPerHr: 30.0, periodHr: 12.0 },
  { name: 'N2', speedDegPerHr: 28.4397295, periodHr: 12.6583475 },
  { name: 'K2', speedDegPerHr: 30.0821373, periodHr: 11.9672361 },
  { name: 'K1', speedDegPerHr: 15.0410686, periodHr: 23.9344721 },
  { name: 'O1', speedDegPerHr: 13.9430356, periodHr: 25.8193387 },
  { name: 'P1', speedDegPerHr: 14.9589314, periodHr: 24.0658877 },
  { name: 'Q1', speedDegPerHr: 13.3986609, periodHr: 26.86835 },
] as const;

export interface ConstituentHarmonic {
  /** Amplitude in meters. */
  amplitudeM: number;
  /** Greenwich phase lag g in degrees [0, 360). */
  phaseLagDeg: number;
}

export interface TideStationConfig {
  id: string;
  nameRu: string;
  code: string;
  seasonal: number[];
  validationMaeM?: number;
  validationP90M?: number;
  /** Station mean above Lowest Low Water (LLW) in meters. */
  meanLevelM: number;
  /** 0.5 and 99.5 percentiles of the 2026 station predictions for normalization to [0, 1]. */
  refMinM: number;
  refMaxM: number;
  regime: TideRegime;
  harmonics: Record<ConstituentName, ConstituentHarmonic>;
}

// The eight local constituents were fitted to 2026 Thai Hydrographic Department
// station predictions. See scripts/tides. They describe the station, not an
// observation or a depth measurement at an individual beach.
export const TIDE_STATIONS = {...tidalStations,...baliTides} as Record<string, TideStationConfig>;

const J2000_EPOCH_MS = Date.UTC(2000, 0, 1, 12, 0, 0);
const MS_PER_HOUR = 3_600_000;
const DEG_TO_RAD = Math.PI / 180;
const BANGKOK_OFFSET_MS = 7 * MS_PER_HOUR;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function toTimestampMs(time: Date | string | number): number {
  if (typeof time === 'number') return time;
  if (time instanceof Date) return time.getTime();
  return new Date(time).getTime();
}

function formatBangkokIso(ms: number,stationId=""): string {
  const local = new Date(ms + BANGKOK_OFFSET_MS+(stationId.startsWith('bali_')?3600000:0));
  const y = local.getUTCFullYear();
  const mo = String(local.getUTCMonth() + 1).padStart(2, '0');
  const d = String(local.getUTCDate()).padStart(2, '0');
  const h = String(local.getUTCHours()).padStart(2, '0');
  const mi = String(local.getUTCMinutes()).padStart(2, '0');
  const s = String(local.getUTCSeconds()).padStart(2, '0');
  return `${y}-${mo}-${d}T${h}:${mi}:${s}${stationId.startsWith("bali_")?"+08:00":"+07:00"}`;
}

/**
 * Evaluates J2000-referenced equilibrium arguments V_k(t) and Schureman 18.6-year
 * lunar nodal factors (f_k, u_k) for all 8 constituents.
 */
function evalAstronomicalState(hoursSinceJ2000: number): {
  V: Record<ConstituentName, number>;
  f: Record<ConstituentName, number>;
  u: Record<ConstituentName, number>;
} {
  const t = hoursSinceJ2000;
  // Mean astronomical longitudes (deg) relative to J2000.0 (2000-01-01T12:00:00Z)
  const s = 218.3164477 + 0.54901653 * t; // Moon mean longitude
  const h = 280.4664567 + 0.04106864 * t; // Sun mean longitude
  const p = 83.3532465 + 0.00464183 * t; // Lunar perigee
  const N = 125.0445222 - 0.00220641 * t; // Lunar ascending node

  // Solar hour angle T (deg): 0° at J2000 12:00 UTC -> 15°/hr
  const T = 15.0 * t;
  const tau = T + h - s; // Mean lunar time

  const Nrad = N * DEG_TO_RAD;
  const cosN = Math.cos(Nrad);
  const sinN = Math.sin(Nrad);
  const cos2N = Math.cos(2 * Nrad);
  const sin2N = Math.sin(2 * Nrad);

  const fM2 = 1.0004 - 0.0373 * cosN + 0.0002 * cos2N;
  const uM2 = -2.14 * sinN;
  const fK2 = 1.0241 + 0.2863 * cosN + 0.0083 * cos2N;
  const uK2 = -17.74 * sinN + 0.68 * sin2N;
  const fK1 = 1.006 + 0.115 * cosN - 0.0088 * cos2N;
  const uK1 = -8.86 * sinN + 0.68 * sin2N;
  const fO1 = 1.0089 + 0.1871 * cosN - 0.0147 * cos2N;
  const uO1 = 10.8 * sinN - 1.34 * sin2N;

  return {
    V: {
      M2: 2 * tau,
      S2: 2 * T,
      N2: 2 * tau - (s - p),
      K2: 2 * (T + h),
      K1: T + h - 90,
      O1: T + h - 2 * s + 90,
      P1: T - h + 90,
      Q1: T + h - 3 * s + p + 90,
    },
    f: {
      M2: fM2,
      S2: 1.0,
      N2: fM2,
      K2: fK2,
      K1: fK1,
      O1: fO1,
      P1: 1.0,
      Q1: fO1,
    },
    u: {
      M2: uM2,
      S2: 0,
      N2: uM2,
      K2: uK2,
      K1: uK1,
      O1: uO1,
      P1: 0,
      Q1: uO1,
    },
  };
}

export function getTideStation(stationId: string): TideStationConfig {
  return TIDE_STATIONS[stationId] ?? TIDE_STATIONS.phuket_west;
}

/**
 * Courtier's Form Number (Formzahl): F = (K1 + O1) / (M2 + S2).
 * F < 0.25: semidiurnal (Andaman Sea)
 * 0.25 <= F < 1.5: mixed mainly semidiurnal
 * 1.5 <= F < 3.0: mixed mainly diurnal (Upper Gulf of Thailand)
 * F >= 3.0: diurnal (Central/Lower Gulf — Samui/Phangan/Tao)
 */
export function getTideFormNumber(stationId: string): number {
  const station = getTideStation(stationId);
  const { K1, O1, M2, S2 } = station.harmonics;
  return (K1.amplitudeM + O1.amplitudeM) / Math.max(0.01, M2.amplitudeM + S2.amplitudeM);
}

/**
 * Exact harmonic evaluation of tide height (m above station LLW) and exact analytical
 * time derivative dh/dt (m/hr) at timestamp `ms`.
 */
export function evalTideRawMs(
  station: TideStationConfig,
  ms: number,
): { heightM: number; rateMPerHr: number; springNeapFactor: number } {
  const tHr = (ms - J2000_EPOCH_MS) / MS_PER_HOUR;
  const astro = evalAstronomicalState(tHr);

  let heightM = station.meanLevelM;
  let rateMPerHr = 0;
  // Slow annual variation of the mean level, separate from the tidal constituents.
  for(let n=1;n<=2;n++){
    const frequency = 2 * Math.PI * n / 8765.82;
    const c = Math.cos(frequency*tHr), s = Math.sin(frequency*tHr);
    const a=station.seasonal[2*n-2], b=station.seasonal[2*n-1];
    heightM += a*c+b*s;
    rateMPerHr += (b*c-a*s)*frequency;
  }

  for (const spec of TIDAL_CONSTITUENTS) {
    const h = station.harmonics[spec.name];
    const amp = astro.f[spec.name] * h.amplitudeM;
    const phaseRad = (astro.V[spec.name] + astro.u[spec.name] - h.phaseLagDeg) * DEG_TO_RAD;
    heightM += amp * Math.cos(phaseRad);
    rateMPerHr -= amp * (spec.speedDegPerHr * DEG_TO_RAD) * Math.sin(phaseRad);
  }

  // Spring/neap (semidiurnal) or tropic/equatorial (diurnal) modulation in [0, 1]
  let springNeapFactor: number;
  if (station.regime === 'semidiurnal') {
    const phaseM2 =
      (astro.V.M2 + astro.u.M2 - station.harmonics.M2.phaseLagDeg) * DEG_TO_RAD;
    const phaseS2 =
      (astro.V.S2 + astro.u.S2 - station.harmonics.S2.phaseLagDeg) * DEG_TO_RAD;
    // Aligned M2 & S2 -> spring (1.0), 180° out of phase -> neap (0.0)
    springNeapFactor = 0.5 * (1 + Math.cos(phaseM2 - phaseS2));
  } else {
    // In diurnal Gulf of Thailand, K1 + O1 alignment drives tropic (spring) vs equatorial (neap) tides
    const phaseK1 =
      (astro.V.K1 + astro.u.K1 - station.harmonics.K1.phaseLagDeg) * DEG_TO_RAD;
    const phaseO1 =
      (astro.V.O1 + astro.u.O1 - station.harmonics.O1.phaseLagDeg) * DEG_TO_RAD;
    springNeapFactor = 0.5 * (1 + Math.cos(phaseK1 - phaseO1));
  }

  return {
    heightM: Math.max(0.02, heightM),
    rateMPerHr,
    springNeapFactor: clamp(springNeapFactor, 0, 1),
  };
}

export function computeTideHeightRaw(
  stationId: string,
  time: Date | string | number,
): { heightM: number; rateMPerHr: number } {
  const station = getTideStation(stationId);
  const res = evalTideRawMs(station, toTimestampMs(time));
  return { heightM: res.heightM, rateMPerHr: res.rateMPerHr };
}

/**
 * Refines an extremum (zero crossing of dh/dt) inside [tA, tB] via bisection + parabolic polish.
 */
function refineExtremumMs(
  station: TideStationConfig,
  tA: number,
  tB: number,
  wantMax: boolean,
): { ms: number; heightM: number } {
  let lo = tA;
  let hi = tB;
  for (let iter = 0; iter < 8; iter++) {
    const mid = 0.5 * (lo + hi);
    const { rateMPerHr } = evalTideRawMs(station, mid);
    if (wantMax) {
      // Rate goes from + to -
      if (rateMPerHr > 0) lo = mid;
      else hi = mid;
    } else {
      // Rate goes from - to +
      if (rateMPerHr < 0) lo = mid;
      else hi = mid;
    }
  }
  // Parabolic vertex refinement on [lo, mid, hi]
  const mid = 0.5 * (lo + hi);
  const y1 = evalTideRawMs(station, lo).heightM;
  const y2 = evalTideRawMs(station, mid).heightM;
  const y3 = evalTideRawMs(station, hi).heightM;
  const denom = y1 - 2 * y2 + y3;
  let bestMs = mid;
  if (Math.abs(denom) > 1e-10) {
    const delta = 0.5 * ((y1 - y3) / denom);
    if (Math.abs(delta) <= 1) {
      bestMs = mid + delta * (mid - lo);
    }
  }
  const finalEval = evalTideRawMs(station, bestMs);
  return { ms: Math.round(bestMs), heightM: finalEval.heightM };
}

/**
 * Searches forward in 10-minute steps (up to 38 hours, covering diurnal Gulf cycles)
 * to locate the exact next High Water and Low Water times & heights.
 */
function findNextHighAndLow(
  station: TideStationConfig,
  startMs: number,
): {
  nextHighMs: number;
  nextHighM: number;
  nextLowMs: number;
  nextLowM: number;
} {
  const stepMs = 10 * 60_000; // 10 minutes
  const maxSteps = 228; // 38 hours ahead

  let prevMs = startMs;
  let prevRate = evalTideRawMs(station, prevMs).rateMPerHr;

  let nextHigh: { ms: number; heightM: number } | null = null;
  let nextLow: { ms: number; heightM: number } | null = null;

  for (let i = 1; i <= maxSteps; i++) {
    const currMs = startMs + i * stepMs;
    const currRate = evalTideRawMs(station, currMs).rateMPerHr;

    if (!nextHigh && prevRate > 0 && currRate <= 0) {
      nextHigh = refineExtremumMs(station, prevMs, currMs, true);
    } else if (!nextLow && prevRate < 0 && currRate >= 0) {
      nextLow = refineExtremumMs(station, prevMs, currMs, false);
    }

    if (nextHigh && nextLow) break;
    prevMs = currMs;
    prevRate = currRate;
  }

  // Fallback safeguard (should never trigger within 38h for real Earth constituents)
  if (!nextHigh) {
    const fallbackMs = startMs + 6 * MS_PER_HOUR;
    nextHigh = { ms: fallbackMs, heightM: evalTideRawMs(station, fallbackMs).heightM };
  }
  if (!nextLow) {
    const fallbackMs = startMs + 12 * MS_PER_HOUR;
    nextLow = { ms: fallbackMs, heightM: evalTideRawMs(station, fallbackMs).heightM };
  }

  return {
    nextHighMs: nextHigh.ms,
    nextHighM: nextHigh.heightM,
    nextLowMs: nextLow.ms,
    nextLowM: nextLow.heightM,
  };
}

/**
 * Computes full astronomical TidePoint at any timestamp for a Thailand tide station.
 */
export function computeTideAt(stationId: string, time: Date | string | number): TidePoint {
  const station = getTideStation(stationId);
  const ms = toTimestampMs(time);
  const { heightM, rateMPerHr, springNeapFactor } = evalTideRawMs(station, ms);

  const normalized01 = clamp(
    (heightM - station.refMinM) / Math.max(0.2, station.refMaxM - station.refMinM),
    0,
    1,
  );

  // Slack water threshold: |dh/dt| < 0.032 m/hr (scaled gently for micro-tidal stations)
  const slackThreshold = station.regime === 'semidiurnal' ? 0.04 : 0.025;
  let state: TideState;
  if (Math.abs(rateMPerHr) < slackThreshold) {
    state = normalized01 >= 0.5 ? 'high_slack' : 'low_slack';
  } else {
    state = rateMPerHr > 0 ? 'rising' : 'falling';
  }

  const { nextHighMs, nextHighM, nextLowMs, nextLowM } = findNextHighAndLow(station, ms);

  return {
    timeIso: typeof time === 'string' ? time : formatBangkokIso(ms,stationId),
    heightM: Number(heightM.toFixed(2)),
    rateMPerHr: Number(rateMPerHr.toFixed(3)),
    state,
    normalized01: Number(normalized01.toFixed(3)),
    nextHighIso: formatBangkokIso(nextHighMs,stationId),
    nextHighM: Number(nextHighM.toFixed(2)),
    nextLowIso: formatBangkokIso(nextLowMs,stationId),
    nextLowM: Number(nextLowM.toFixed(2)),
    regime: station.regime,
    springNeapFactor: Number(springNeapFactor.toFixed(3)),
  };
}

/**
 * Fast batch evaluation of an entire hourly series (e.g. 336 hours = 14 days)
 * reusing bracketed extrema so computing 14 days of tides takes <1ms!
 */
export function computeTideSeries(
  stationId: string,
  timestamps: Array<Date | string | number>,
): TidePoint[] {
  if (timestamps.length === 0) return [];
  const station = getTideStation(stationId);
  const msList = timestamps.map(toTimestampMs);

  // Pre-scan extrema once across [minMs, maxMs + 38h] in 15-min steps
  const minMs = Math.min(...msList);
  const maxMs = Math.max(...msList) + 38 * MS_PER_HOUR;
  const stepMs = 15 * 60_000;
  const highs: Array<{ ms: number; heightM: number }> = [];
  const lows: Array<{ ms: number; heightM: number }> = [];

  let prevMs = minMs;
  let prevRate = evalTideRawMs(station, prevMs).rateMPerHr;
  for (let t = minMs + stepMs; t <= maxMs; t += stepMs) {
    const currRate = evalTideRawMs(station, t).rateMPerHr;
    if (prevRate > 0 && currRate <= 0) {
      highs.push(refineExtremumMs(station, prevMs, t, true));
    } else if (prevRate < 0 && currRate >= 0) {
      lows.push(refineExtremumMs(station, prevMs, t, false));
    }
    prevMs = t;
    prevRate = currRate;
  }

  const slackThreshold = station.regime === 'semidiurnal' ? 0.04 : 0.025;
  let hiIdx = 0;
  let loIdx = 0;
  const isMonotonic = msList.every((v, i) => i === 0 || v >= msList[i - 1]);

  return msList.map((ms, idx) => {
    const rawTime = timestamps[idx];
    const { heightM, rateMPerHr, springNeapFactor } = evalTideRawMs(station, ms);
    const normalized01 = clamp(
      (heightM - station.refMinM) / Math.max(0.2, station.refMaxM - station.refMinM),
      0,
      1,
    );

    let state: TideState;
    if (Math.abs(rateMPerHr) < slackThreshold) {
      state = normalized01 >= 0.5 ? 'high_slack' : 'low_slack';
    } else {
      state = rateMPerHr > 0 ? 'rising' : 'falling';
    }

    let nextHigh: { ms: number; heightM: number } | undefined;
    let nextLow: { ms: number; heightM: number } | undefined;

    if (isMonotonic) {
      while (hiIdx < highs.length && highs[hiIdx].ms <= ms) hiIdx++;
      while (loIdx < lows.length && lows[loIdx].ms <= ms) loIdx++;
      nextHigh = highs[hiIdx];
      nextLow = lows[loIdx];
    } else {
      nextHigh = highs.find((e) => e.ms > ms);
      nextLow = lows.find((e) => e.ms > ms);
    }

    if (!nextHigh || !nextLow) {
      const fb = findNextHighAndLow(station, ms);
      nextHigh = nextHigh ?? { ms: fb.nextHighMs, heightM: fb.nextHighM };
      nextLow = nextLow ?? { ms: fb.nextLowMs, heightM: fb.nextLowM };
    }

    return {
      timeIso: typeof rawTime === 'string' ? rawTime : formatBangkokIso(ms,stationId),
      heightM: Number(heightM.toFixed(2)),
      rateMPerHr: Number(rateMPerHr.toFixed(3)),
      state,
      normalized01: Number(normalized01.toFixed(3)),
      nextHighIso: formatBangkokIso(nextHigh.ms,stationId),
      nextHighM: Number(nextHigh.heightM.toFixed(2)),
      nextLowIso: formatBangkokIso(nextLow.ms,stationId),
      nextLowM: Number(nextLow.heightM.toFixed(2)),
      regime: station.regime,
      springNeapFactor: Number(springNeapFactor.toFixed(3)),
    };
  });
}
