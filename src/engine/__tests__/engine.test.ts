import { describe, expect, it } from 'vitest';
import { generatePhysicalFallback } from '../../data/liveApi';
import { SAMPLE_COMMUNITY_SIGNALS, parseCommunitySignal } from '../../data/signalParser';
import type { HourlyRawSignal } from '../../types/waves';
import {
  BEACH_BY_ID,
  THAILAND_BEACHES,
  applyBayesianObservation,
  computeBeachTimeline,
  computeCalibrationMetrics,
  computeDayComparisons,
  computeDirectionalExposure,
  computeShoalingAndRefraction,
  computeSolarPosition,
  computeSpatialTransferKernel,
  computeTideAt,
  computeTideHeightRaw,
  computeTideSeries,
  createInitialPosteriorStore,
  exportPosteriorsJson,
  findNearestBeach,
  forecastBeachHour,
  getTideFormNumber,
  getWasmSprayViews,
  getWasmStatus,
  getWaveWasmBytes,
  haversineKm,
  importPosteriorsJson,
  initWaveWasm,
  initWaveWasmSync,
  isWaveWasmReady,
  rankBeachesNow,
  resetAllPosteriors,
  resetBeachPosterior,
  solveDispersionShoalingWasm,
  solveWaveNumber,
  solveWaveNumberWasm,
  stepSprayWasm,
  TIDE_STATIONS,
} from '../index';

function makeRawSignal(overrides: Partial<HourlyRawSignal> = {}): HourlyRawSignal {
  return {
    timeIso: '2026-07-15T09:00:00+07:00',
    waveHeightM: 1.0,
    wavePeriodS: 10.5,
    waveDirectionDeg: 265,
    swellHeightM: 0.9,
    swellPeriodS: 11.0,
    swellDirectionDeg: 265,
    secondarySwellHeightM: 0.25,
    secondarySwellPeriodS: 8.5,
    secondarySwellDirectionDeg: 245,
    windWaveHeightM: 0.3,
    windWavePeriodS: 4.8,
    windWaveDirectionDeg: 260,
    seaSurfaceTempC: 29.2,
    seaLevelM: 0.1,
    windSpeedKmh: 9,
    windGustsKmh: 13,
    windDirectionDeg: 85, // light offshore for west-facing Phuket
    pressureHpa: 1009,
    pressureTendencyHpa3h: -0.3,
    precipitationMm: 0,
    cloudCoverPct: 35,
    ...overrides,
  };
}

describe('WAVEORBIS — 37 Thailand Beaches & Coastal Geometry', () => {
  it('defines exactly 37 unique, oceanographically valid Thailand beaches across all 6 regions', () => {
    expect(THAILAND_BEACHES).toHaveLength(37);

    const ids = new Set(THAILAND_BEACHES.map((b) => b.id));
    expect(ids.size).toBe(37);

    const regions = new Set(THAILAND_BEACHES.map((b) => b.region));
    expect(regions).toEqual(
      new Set(['phuket', 'khaolak_krabi', 'andaman_islands', 'samui_gulf', 'huahin_west', 'east_gulf']),
    );

    for (const beach of THAILAND_BEACHES) {
      expect(beach.lat).toBeGreaterThanOrEqual(6.0);
      expect(beach.lat).toBeLessThanOrEqual(13.5);
      expect(beach.lon).toBeGreaterThanOrEqual(98.0);
      expect(beach.lon).toBeLessThanOrEqual(103.0);
      expect(beach.facingDeg).toBeGreaterThanOrEqual(0);
      expect(beach.facingDeg).toBeLessThan(360);
      expect(beach.tanBeta).toBeGreaterThan(0.015);
      expect(beach.tanBeta).toBeLessThan(0.15);
      expect(beach.optimalTideRange[0]).toBeGreaterThanOrEqual(0);
      expect(beach.optimalTideRange[1]).toBeLessThanOrEqual(1);
      expect(beach.optimalTideRange[0]).toBeLessThan(beach.optimalTideRange[1]);
      expect(TIDE_STATIONS[beach.tideStationId]).toBeDefined();

      // Local substrate and material validation
      const g = beach.coastalGeometry;
      expect(g.bayCurvature).toBeGreaterThanOrEqual(0);
      expect(g.bayCurvature).toBeLessThanOrEqual(1);
      expect(g.sandColorHex).toMatch(/^#[0-9A-Fa-f]{6}$/);
      expect(g.waterTurbidity01).toBeGreaterThanOrEqual(0);
      expect(g.waterTurbidity01).toBeLessThanOrEqual(1);
      expect(g.palmDensity01).toBeGreaterThanOrEqual(0);
      expect(g.palmDensity01).toBeLessThanOrEqual(1);
      expect(g.beachWidthM).toBeGreaterThan(10);
      for (const feat of g.offshoreFeatures) {
        expect(feat.xNorm).toBeGreaterThanOrEqual(-1);
        expect(feat.xNorm).toBeLessThanOrEqual(1);
        expect(feat.zNorm).toBeGreaterThanOrEqual(0);
        expect(feat.zNorm).toBeLessThanOrEqual(1);
        expect(feat.radiusM).toBeGreaterThan(0);
      }
    }

    // Iconic landmark & bay openness sanity checks
    expect(
      BEACH_BY_ID.kata.coastalGeometry.offshoreFeatures.some((f) => f.nameEn.includes('Koh Pu')),
    ).toBe(true);
    expect(BEACH_BY_ID['railay-west'].coastalGeometry.leftHeadland.rockType).toBe('limestone_karst');
    expect(BEACH_BY_ID.kalim.coastalGeometry.reefDepthM).not.toBeNull();
    expect(BEACH_BY_ID['samui-chaweng'].facingDeg).toBeCloseTo(124, 0);
    expect(BEACH_BY_ID['koh-chang-lonely-whitesand'].facingDeg).toBeCloseTo(226, 0);

    // Nai Harn horseshoe bay + wide crescent + far-offshore Koh Man (no mid-bay rock)
    const nhGeo = BEACH_BY_ID['nai-harn'].coastalGeometry;
    expect(nhGeo.bayCurvature).toBeGreaterThanOrEqual(0.8);
    expect(nhGeo.beachWidthM).toBeGreaterThanOrEqual(100);
    expect(nhGeo.leftHeadland.present && nhGeo.rightHeadland.present).toBe(true);
    expect(nhGeo.offshoreFeatures.every((f) => Math.abs(f.xNorm) >= 0.85)).toBe(true);
    expect(nhGeo.offshoreFeatures.some((f) => f.nameEn.includes('Koh Man') && f.zNorm >= 0.88)).toBe(
      true,
    );

    // Ensure flagship sandy swimming beaches never have stray boulder clusters obstructing center bay
    for (const id of ['nai-harn', 'kata', 'kata-noi', 'karon', 'surin', 'railay-west', 'samui-chaweng', 'samui-lamai']) {
      for (const feat of BEACH_BY_ID[id].coastalGeometry.offshoreFeatures) {
        if (feat.kind === 'boulder_cluster' || feat.kind === 'islet') {
          expect(Math.abs(feat.xNorm)).toBeGreaterThanOrEqual(0.75);
        }
      }
    }
  });

  it('computes accurate Haversine distances and locates nearest Thailand beach', () => {
    const kataNearest = findNearestBeach(7.821, 98.3);
    expect(kataNearest.beach.id).toBe('kata');
    expect(kataNearest.distanceKm).toBeLessThan(0.5);

    const chawengNearest = findNearestBeach(9.53, 100.06);
    expect(chawengNearest.beach.id).toBe('samui-chaweng');
    expect(chawengNearest.distanceKm).toBeLessThan(1);

    const huahinNearest = findNearestBeach(12.57, 99.96);
    expect(huahinNearest.beach.id).toBe('hua-hin');

    // Kata (Phuket) <-> Chaweng (Samui) is roughly ~265-280 km
    const dist = haversineKm(
      BEACH_BY_ID.kata.lat,
      BEACH_BY_ID.kata.lon,
      BEACH_BY_ID['samui-chaweng'].lat,
      BEACH_BY_ID['samui-chaweng'].lon,
    );
    expect(dist).toBeGreaterThan(240);
    expect(dist).toBeLessThan(300);
  });
});

describe('WAVEORBIS — 8-Constituent Astronomical Harmonic Tides', () => {
  it('distinguishes Andaman semidiurnal tides (2 highs/2 lows) from Gulf diurnal tides (1 dominant cycle)', () => {
    // Formzahl F = (K1+O1)/(M2+S2)
    expect(getTideFormNumber('phuket_west')).toBeLessThan(0.25);
    expect(getTideFormNumber('krabi')).toBeLessThan(0.25);
    // 2026 Ko Samui fit gives F ≈ 2.51 (mixed, mainly diurnal).
    expect(getTideFormNumber('samui')).toBeCloseTo(2.51, 1);
    expect(getTideFormNumber('huahin')).toBeGreaterThan(1.5);

    // Count local maxima over a 25-hour lunar day in 15-minute resolution
    const startMs = Date.parse('2026-12-15T00:00:00+07:00');
    const countPeaksAndRange = (stationId: string) => {
      const vals: number[] = [];
      for (let m = 0; m <= 25 * 60; m += 15) {
        vals.push(computeTideHeightRaw(stationId, startMs + m * 60_000).heightM);
      }
      let peaks = 0;
      for (let i = 1; i < vals.length - 1; i++) {
        if (vals[i] > vals[i - 1] && vals[i] >= vals[i + 1]) peaks++;
      }
      const range = Math.max(...vals) - Math.min(...vals);
      return { peaks, range };
    };

    const phuket = countPeaksAndRange('phuket_west');
    const samui = countPeaksAndRange('samui');

    expect(phuket.peaks).toBe(2);
    expect(samui.peaks).toBe(1);
    expect(phuket.range).toBeGreaterThan(1.4);
    expect(samui.range).toBeGreaterThan(0.8);

    const ptPhuket = computeTideAt('phuket_west', startMs);
    const ptSamui = computeTideAt('samui', startMs);
    expect(ptPhuket.regime).toBe('semidiurnal');
    expect(ptSamui.regime).toBe('diurnal_mixed');
    expect(Date.parse(ptPhuket.nextHighIso)).toBeGreaterThan(startMs);
    expect(Date.parse(ptPhuket.nextLowIso)).toBeGreaterThan(startMs);
    expect(ptPhuket.nextHighM).toBeGreaterThan(ptPhuket.nextLowM);
  });

  it('matches analytical rateMPerHr against finite-difference derivative and batch series', () => {
    const t0 = Date.parse('2026-07-15T10:00:00+07:00');
    const dtMin = 2;
    const hMinus = computeTideHeightRaw('phuket_west', t0 - dtMin * 60_000).heightM;
    const hPlus = computeTideHeightRaw('phuket_west', t0 + dtMin * 60_000).heightM;
    const fdRate = (hPlus - hMinus) / ((2 * dtMin) / 60);
    const exactRate = computeTideHeightRaw('phuket_west', t0).rateMPerHr;
    expect(Math.abs(fdRate - exactRate)).toBeLessThan(0.005);

    const hours = Array.from({ length: 48 }, (_, i) =>
      new Date(t0 + i * 3_600_000).toISOString(),
    );
    const series = computeTideSeries('samui', hours);
    expect(series).toHaveLength(48);
    const singleCheck = computeTideAt('samui', hours[17]);
    expect(series[17].heightM).toBeCloseTo(singleCheck.heightM, 2);
    expect(series[17].state).toBe(singleCheck.state);
  });
});

describe('WAVEORBIS — Spectral Nearshore Physics & Probabilistic Conservation', () => {
  it('blocks swell arriving from behind the landmass and attenuates island-shadowed bays', () => {
    const kata = BEACH_BY_ID.kata;
    const directW = computeDirectionalExposure(kata, 265, 11);
    const behindE = computeDirectionalExposure(kata, 85, 11);
    expect(directW.exposure).toBeGreaterThan(0.95);
    expect(behindE.exposure).toBeLessThanOrEqual(0.05);

    // Same offshore swell from 85° E vs 265° W on Kata
    const fDirect = forecastBeachHour(kata, makeRawSignal({ swellDirectionDeg: 265, waveDirectionDeg: 265, windWaveDirectionDeg: 265, secondarySwellDirectionDeg: 265 }));
    const fBehind = forecastBeachHour(kata, makeRawSignal({ swellDirectionDeg: 85, waveDirectionDeg: 85, windWaveDirectionDeg: 85, secondarySwellDirectionDeg: 85 }));
    expect(fBehind.rawPhysicsHeightM).toBeLessThan(fDirect.rawPhysicsHeightM * 0.15);

    // Island shadow: Koh Yao Yai (behind Phuket) vs open Bang Tao under identical 275° W swell
    const bangTao = BEACH_BY_ID['bang-tao'];
    const yaoYai = BEACH_BY_ID['koh-yao-yai-loh-paret'];
    const westSwell = makeRawSignal({
      swellDirectionDeg: 275,
      waveDirectionDeg: 275,
      windWaveDirectionDeg: 275,
      secondarySwellDirectionDeg: 275,
      windSpeedKmh: 5,
    });
    const fOpen = forecastBeachHour(bangTao, westSwell);
    const fShadowed = forecastBeachHour(yaoYai, westSwell);
    expect(fShadowed.rawPhysicsHeightM).toBeLessThan(fOpen.rawPhysicsHeightM * 0.35);

    // Wrap-around aperture [315, 25] at Loh Dalum (Phi Phi)
    const lohDalum = BEACH_BY_ID['koh-phi-phi-loh-dalum'];
    expect(computeDirectionalExposure(lohDalum, 0, 8).inWindow).toBe(true);
    expect(computeDirectionalExposure(lohDalum, 180, 8).exposure).toBeLessThanOrEqual(0.05);
  });

  it('solves linear wave dispersion accurately and amplifies longer-period shoaling', () => {
    const g = 9.80665;
    for (const [periodS, depthM] of [
      [5, 1.2],
      [10, 2.0],
      [14, 1.5],
      [8, 30.0],
    ]) {
      const omega = (2 * Math.PI) / periodS;
      const k = solveWaveNumber(omega, depthM);
      const residual = Math.abs(g * k * Math.tanh(k * depthM) - omega * omega);
      expect(residual).toBeLessThan(1e-8);
    }

    const shortPeriod = computeShoalingAndRefraction(0.8, 4.5, 10, 0.04);
    const longPeriod = computeShoalingAndRefraction(0.8, 13.0, 10, 0.04);
    expect(longPeriod.ks).toBeGreaterThan(shortPeriod.ks);
  });

  it('maintains strict probability conservation (sum = 100%) and monotonic quantiles across regimes', () => {
    const cases: HourlyRawSignal[] = [
      makeRawSignal({ waveHeightM: 0.12, swellHeightM: 0.1, secondarySwellHeightM: 0, windWaveHeightM: 0.06, windSpeedKmh: 3 }),
      makeRawSignal({ waveHeightM: 0.55, swellHeightM: 0.48, swellPeriodS: 8.5 }),
      makeRawSignal({ waveHeightM: 1.15, swellHeightM: 1.05, swellPeriodS: 12.0 }),
      makeRawSignal({ waveHeightM: 2.6, swellHeightM: 2.3, swellPeriodS: 13.5, windSpeedKmh: 34, windDirectionDeg: 265, pressureTendencyHpa3h: -4.2 }),
    ];

    for (const raw of cases) {
      for (const beachId of ['kata', 'surin', 'samui-chaweng', 'hua-hin']) {
        const fc = forecastBeachHour(BEACH_BY_ID[beachId], raw);
        const p = fc.probabilities;
        const total = p.flatPct + p.smallPct + p.moderatePct + p.largePct + p.heavyPct;
        expect(total).toBe(100);
        expect(p.wavePresentPct).toBe(100 - p.flatPct);
        expect(fc.p10M).toBeGreaterThanOrEqual(0);
        expect(fc.p10M).toBeLessThanOrEqual(fc.p25M);
        expect(fc.p25M).toBeLessThanOrEqual(fc.p50M);
        expect(fc.p50M).toBeLessThanOrEqual(fc.p75M);
        expect(fc.p75M).toBeLessThanOrEqual(fc.p90M);
        expect(fc.attribution).toHaveLength(6);
        const tideStep = fc.attribution.find((a) => a.category === 'tide');
        expect(tideStep?.detailRu).not.toMatch(/\b(sandbar|sand|reef|point|bay)\b/);
        expect(fc.verdictTitleRu.length).toBeGreaterThan(4);
        expect(fc.verdictSummaryRu.length).toBeGreaterThan(15);
      }
    }

    // Steep Surin vs gentle Memories Iribarren & pressure squall check
    const swell = makeRawSignal({ waveHeightM: 1.1, swellHeightM: 1.0, swellPeriodS: 11.5, swellDirectionDeg: 280, waveDirectionDeg: 280 });
    const fSurin = forecastBeachHour(BEACH_BY_ID.surin, swell);
    const fMemories = forecastBeachHour(BEACH_BY_ID['memories-pakarang'], swell);
    expect(fSurin.iribarrenNumber).toBeGreaterThan(fMemories.iribarrenNumber * 2.5);

    const calmPressure = forecastBeachHour(BEACH_BY_ID.kata, makeRawSignal({ pressureTendencyHpa3h: 0.2 }));
    const dropPressure = forecastBeachHour(BEACH_BY_ID.kata, makeRawSignal({ pressureTendencyHpa3h: -4.8 }));
    expect(dropPressure.rawPhysicsHeightM).toBeGreaterThan(calmPressure.rawPhysicsHeightM);
    expect(dropPressure.sigmaLog).toBeGreaterThan(calmPressure.sigmaLog);
  });
});

describe('WAVEORBIS — Online Bayesian Ridge-Kalman Learning, Huber Gating & Spatial Transfer', () => {
  it('reduces MAE on systematically biased observations and shrinks predictive uncertainty sigmaLog', () => {
    let store = createInitialPosteriorStore();
    const kata = BEACH_BY_ID.kata;
    const baseSignal = makeRawSignal({
      waveHeightM: 0.72,
      swellHeightM: 0.65,
      swellPeriodS: 10.5,
      swellDirectionDeg: 265,
    });

    const initialForecast = forecastBeachHour(kata, baseSignal, store.kata);
    // Simulate real world consistently having +0.50m bigger waves than raw offshore model
    const trueBiasM = 0.5;
    let firstSigma = initialForecast.sigmaLog;
    let latestSigma = firstSigma;

    for (let i = 0; i < 6; i++) {
      const sig = makeRawSignal({
        timeIso: `2026-07-${15 + i}T09:00:00+07:00`,
        waveHeightM: 0.68 + i * 0.04,
        swellHeightM: 0.62 + i * 0.04,
        swellPeriodS: 10.0 + (i % 3) * 0.6,
        swellDirectionDeg: 260 + (i % 3) * 4,
      });
      const rawFc = forecastBeachHour(kata, sig);
      const observedM = rawFc.rawPhysicsHeightM + trueBiasM;
      const { nextStore, result } = applyBayesianObservation(
        store,
        {
          beachId: 'kata',
          timestampIso: sig.timeIso,
          heightClass: observedM >= 1.2 ? 'large' : 'moderate',
          observedHeightM: observedM,
          regime: 'clean_swell',
          wind: 'calm',
          tags: ['отличный сёрф'],
          source: 'user_checkin',
        },
        sig,
        { persist: false },
      );
      if (i === 0) firstSigma = result.beforeSigma;
      latestSigma = result.afterSigma;
      expect(result.outlierGated).toBe(false);
      store = nextStore;
    }

    // Epistemic + total predictive uncertainty must visibly shrink
    expect(latestSigma).toBeLessThan(firstSigma);

    // Out-of-sample test on an unseen hour
    const unseenSignal = makeRawSignal({
      timeIso: '2026-07-22T09:00:00+07:00',
      waveHeightM: 0.75,
      swellHeightM: 0.68,
      swellPeriodS: 10.8,
      swellDirectionDeg: 264,
    });
    const rawUnseen = forecastBeachHour(kata, unseenSignal);
    const calUnseen = forecastBeachHour(kata, unseenSignal, store.kata);
    const trueUnseenM = rawUnseen.rawPhysicsHeightM + trueBiasM;

    const rawErr = Math.abs(trueUnseenM - rawUnseen.rawPhysicsHeightM);
    const calErr = Math.abs(trueUnseenM - calUnseen.calibratedHeightM);
    expect(calErr).toBeLessThan(rawErr * 0.45);

    const metrics = computeCalibrationMetrics(store.kata);
    expect(metrics.observationCount).toBe(6);
    expect(metrics.calibratedMaeM).toBeLessThan(metrics.rawMaeM);
    expect(metrics.improvementPct).toBeGreaterThan(35);

    // Verify posterior covariance remains strictly symmetric and positive diagonal
    const cov = store.kata.covariance;
    for (let i = 0; i < cov.length; i++) {
      expect(cov[i][i]).toBeGreaterThan(0);
      for (let j = i + 1; j < cov.length; j++) {
        expect(cov[i][j]).toBeCloseTo(cov[j][i], 10);
      }
    }
  });

  it('activates Huber outlier gating on an extreme rogue click so model weights do not blow up', () => {
    const store = createInitialPosteriorStore();
    const flatSignal = makeRawSignal({
      waveHeightM: 0.16,
      swellHeightM: 0.14,
      secondarySwellHeightM: 0,
      windWaveHeightM: 0.08,
      windSpeedKmh: 4,
    });

    const { nextStore, result } = applyBayesianObservation(
      store,
      {
        beachId: 'kata',
        heightClass: 'heavy',
        observedHeightM: 2.5, // absurd storm claim during flat glass!
        regime: 'shorebreak',
        wind: 'strong',
        tags: [],
        source: 'user_checkin',
      },
      flatSignal,
      { persist: false },
    );

    expect(result.outlierGated).toBe(true);
    expect(result.observation.appliedWeight).toBeLessThan(0.5);
    // Bounded shift: calibrated forecast must NOT jump anywhere near 2.5m from a single rogue click
    expect(result.afterForecast.calibratedHeightM).toBeLessThan(0.65);
    expect(Math.abs(nextStore.kata.weights[0])).toBeLessThan(0.55);
  });

  it('transfers learning to nearby same-facing beaches without contaminating opposite basins or opposite coasts', () => {
    const kata = BEACH_BY_ID.kata;
    const kataNoi = BEACH_BY_ID['kata-noi'];
    const chaweng = BEACH_BY_ID['samui-chaweng'];
    const lamai = BEACH_BY_ID['samui-lamai'];
    const lipaNoi = BEACH_BY_ID['samui-lipa-noi'];

    // Kernel math checks
    expect(computeSpatialTransferKernel(kata, kataNoi)).toBeGreaterThan(0.5);
    expect(computeSpatialTransferKernel(kata, chaweng)).toBe(0); // Andaman vs Gulf
    expect(computeSpatialTransferKernel(chaweng, lamai)).toBeGreaterThan(0.45); // Same island, similar E facing
    expect(computeSpatialTransferKernel(chaweng, lipaNoi)).toBe(0); // Same island, opposite coasts (95° vs 272°)

    // Live check-in update at Kata
    const store = createInitialPosteriorStore();
    const sig = makeRawSignal({ waveHeightM: 0.7, swellHeightM: 0.65 });
    const { nextStore, result } = applyBayesianObservation(
      store,
      {
        beachId: 'kata',
        heightClass: 'large',
        observedHeightM: 1.35,
        regime: 'clean_swell',
        wind: 'calm',
        tags: [],
        source: 'user_checkin',
      },
      sig,
      { persist: false },
    );

    expect(result.transferredBeaches.some((t) => t.beachId === 'kata-noi')).toBe(true);
    expect(result.transferredBeaches.some((t) => t.beachId === 'samui-chaweng')).toBe(false);
    expect(nextStore['kata-noi'].indirectTransferCount).toBe(1);
    expect(nextStore['kata-noi'].weights[0]).toBeGreaterThan(0.05);
    expect(nextStore['samui-chaweng'].indirectTransferCount).toBe(0);
    expect(nextStore['samui-chaweng'].weights[0]).toBe(0);

    // JSON export/import roundtrip & reset
    const exported = exportPosteriorsJson(nextStore);
    const restored = importPosteriorsJson(exported, THAILAND_BEACHES, false);
    expect(restored.kata.observationCount).toBe(1);
    expect(restored['kata-noi'].indirectTransferCount).toBe(1);

    const afterSingleReset = resetBeachPosterior(restored, 'kata', false);
    expect(afterSingleReset.kata.observationCount).toBe(0);
    expect(afterSingleReset['kata-noi'].indirectTransferCount).toBe(1);

    const afterGlobalReset = resetAllPosteriors(THAILAND_BEACHES, false);
    expect(afterGlobalReset['kata-noi'].indirectTransferCount).toBe(0);
  });
});

describe('WAVEORBIS — Timeline, Day Comparisons & Beach Ranking', () => {
  it('computes 14-day timeline, overlays actual observations in day comparisons, and ranks beaches accurately', () => {
    const kata = BEACH_BY_ID.kata;
    const nowIso = '2026-07-15T12:00:00+07:00';
    const startMs = Date.parse('2026-07-08T00:00:00+07:00');
    const hourly: HourlyRawSignal[] = Array.from({ length: 14 * 24 }, (_, h) => {
      const dayOffset = Math.floor(h / 24) - 7; // -7 .. +6
      const waveH = dayOffset === 0 ? 1.05 : dayOffset === -1 ? 0.65 : 0.85;
      return makeRawSignal({
        timeIso: new Date(startMs + h * 3_600_000).toISOString(),
        waveHeightM: waveH,
        swellHeightM: waveH * 0.9,
      });
    });

    let store = createInitialPosteriorStore();
    // Add an actual observation on Yesterday (2026-07-14)
    const yesterdaySignal = hourly[6 * 24 + 10];
    const update = applyBayesianObservation(
      store,
      {
        beachId: 'kata',
        timestampIso: yesterdaySignal.timeIso,
        heightClass: 'moderate',
        observedHeightM: 0.9,
        regime: 'clean_swell',
        wind: 'calm',
        tags: [],
      },
      yesterdaySignal,
      { persist: false },
    );
    store = update.nextStore;

    const timeline = computeBeachTimeline(kata, hourly, store.kata, nowIso);
    expect(timeline).toHaveLength(336);

    const comparisons = computeDayComparisons(timeline, store.kata, nowIso);
    expect(comparisons).toHaveLength(4);
    expect(comparisons[0].offsetDays).toBe(0);
    expect(comparisons[0].deltaHeightM).toBe(0);
    expect(comparisons[1].offsetDays).toBe(-1);
    expect(comparisons[1].actualObsCount).toBe(1);
    expect(comparisons[1].actualAvgM).toBeCloseTo(0.9, 2);
    // Yesterday had smaller waves than Today -> negative deltaHeightM
    expect(comparisons[1].deltaHeightM).toBeLessThan(0);

    // Ranking check under West Andaman swell: Kata (open) beats Koh Yao Yai (shadowed) for surf,
    // while Koh Yao Yai beats Kata for calm swimming!
    const westSwell = makeRawSignal({
      waveHeightM: 1.2,
      swellHeightM: 1.1,
      swellDirectionDeg: 270,
      waveDirectionDeg: 270,
      windWaveDirectionDeg: 270,
    });
    const pair = [BEACH_BY_ID.kata, BEACH_BY_ID['koh-yao-yai-loh-paret']];
    const fcMap = Object.fromEntries(pair.map((b) => [b.id, forecastBeachHour(b, westSwell)]));
    const surfRanked = rankBeachesNow(pair, fcMap, 'surf');
    const calmRanked = rankBeachesNow(pair, fcMap, 'calm');
    expect(surfRanked[0].beach.id).toBe('kata');
    expect(calmRanked[0].beach.id).toBe('koh-yao-yai-loh-paret');
  });

  it('models tide-coupled reef vs steep shorebreak response, Beta clean-surface learning, and user vs chat precision', () => {
    const kalim = BEACH_BY_ID.kalim;
    const surin = BEACH_BY_ID.surin;
    const sig = makeRawSignal({ waveHeightM: 1.0, swellHeightM: 0.92, swellDirectionDeg: 265 });

    const lowTide = {
      ...computeTideAt('phuket_west', sig.timeIso),
      heightM: 0.35,
      normalized01: 0.08,
    };
    const highTide = {
      ...computeTideAt('phuket_west', sig.timeIso),
      heightM: 2.85,
      normalized01: 0.88,
    };

    // Kalim shallow coral reef loses shore wave energy & surf quality at dead low tide
    const kalimLow = forecastBeachHour(kalim, sig, undefined, { tide: lowTide });
    const kalimHigh = forecastBeachHour(kalim, sig, undefined, { tide: highTide });
    expect(kalimHigh.rawPhysicsHeightM).toBeGreaterThan(kalimLow.rawPhysicsHeightM);
    expect(kalimHigh.surfScore01).toBeGreaterThan(kalimLow.surfScore01);

    // Steep Surin amplifies shorebreak height at high tide vs low tide
    const surinLow = forecastBeachHour(surin, sig, undefined, { tide: lowTide });
    const surinHigh = forecastBeachHour(surin, sig, undefined, { tide: highTide });
    expect(surinHigh.rawPhysicsHeightM).toBeGreaterThan(surinLow.rawPhysicsHeightM);

    // Direct user check-in carries tighter measurement variance than noisier community chat signal
    const baseStore = createInitialPosteriorStore();
    const smallerSig = makeRawSignal({
      waveHeightM: 0.65,
      swellHeightM: 0.6,
      swellPeriodS: 9.0,
      swellDirectionDeg: 265,
    });
    const userRes = applyBayesianObservation(
      baseStore,
      {
        beachId: 'kata',
        heightClass: 'large',
        observedHeightM: 1.5,
        regime: 'choppy',
        wind: 'strong',
        tags: [],
        source: 'user_checkin',
      },
      smallerSig,
      { persist: false },
    );
    const chatRes = applyBayesianObservation(
      baseStore,
      {
        beachId: 'kata',
        heightClass: 'large',
        observedHeightM: 1.5,
        regime: 'choppy',
        wind: 'strong',
        tags: [],
        source: 'community_signal',
      },
      smallerSig,
      { persist: false },
    );
    expect(userRes.result.afterForecast.calibratedHeightM).toBeGreaterThan(
      chatRes.result.afterForecast.calibratedHeightM,
    );
    expect(userRes.result.afterSigma).toBeLessThan(chatRes.result.afterSigma);
    // Choppy report reduces cleanSurfacePct via Beta-Binomial posterior
    expect(userRes.result.afterForecast.probabilities.cleanSurfacePct).toBeLessThan(
      userRes.result.beforeForecast.probabilities.cleanSurfacePct,
    );
  });

  it('computes accurate astronomical solar elevation/azimuth for Thailand beaches', () => {
    const kata = BEACH_BY_ID.kata;
    const noon = computeSolarPosition(kata.lat, kata.lon, '2026-12-15T12:30:00+07:00');
    const midnight = computeSolarPosition(kata.lat, kata.lon, '2026-12-15T00:30:00+07:00');
    const sunset = computeSolarPosition(kata.lat, kata.lon, '2026-12-15T18:10:00+07:00');

    expect(noon.elevationDeg).toBeGreaterThan(50);
    expect(noon.daylight01).toBe(1);
    expect(midnight.elevationDeg).toBeLessThan(-50);
    expect(midnight.daylight01).toBe(0);
    expect(Math.abs(sunset.elevationDeg)).toBeLessThan(12);
    expect(sunset.goldenHour01).toBeGreaterThan(0.35);
    expect(sunset.azimuthDeg).toBeGreaterThan(220); // Setting in WSW in December
  });

  it('integrates cleanly end-to-end with liveApi seasonal fallback across all 37 beaches and community signalParser', () => {
    // 1. Thai beaches forecast cleanly from seasonal physical fallback (December NE monsoon)
    const decDate = new Date('2026-12-15T10:00:00+07:00');
    const forecasts: Record<string, ReturnType<typeof forecastBeachHour>> = {};
    for (const beach of THAILAND_BEACHES) {
      const bundle = generatePhysicalFallback(beach, decDate);
      expect(bundle.hourly.length).toBeGreaterThanOrEqual(24);
      const fc = forecastBeachHour(beach, bundle.hourly[bundle.hourly.length - 1]);
      const p = fc.probabilities;
      expect(p.flatPct + p.smallPct + p.moderatePct + p.largePct + p.heavyPct).toBe(100);
      expect(Number.isFinite(fc.calibratedHeightM)).toBe(true);
      expect(Number.isFinite(fc.iribarrenNumber)).toBe(true);
      forecasts[beach.id] = fc;
    }

    // 2. Every sample community chat message parses to a real beach in THAILAND_BEACHES and updates the Bayesian store
    let store = createInitialPosteriorStore();
    for (const sample of SAMPLE_COMMUNITY_SIGNALS) {
      const parsed = parseCommunitySignal(sample.text, THAILAND_BEACHES);
      expect(parsed.primaryBeachId).not.toBeNull();
      expect(parsed.checkInPayload).not.toBeNull();
      const targetBeach = BEACH_BY_ID[parsed.primaryBeachId!];
      expect(targetBeach).toBeDefined();
      const { nextStore, result } = applyBayesianObservation(
        store,
        parsed.checkInPayload!,
        makeRawSignal(),
        { persist: false },
      );
      expect(result.observation.beachId).toBe(targetBeach.id);
      store = nextStore;
    }
    const globalMetrics = computeCalibrationMetrics(store);
    expect(globalMetrics.observationCount).toBe(SAMPLE_COMMUNITY_SIGNALS.length);
  });
});

describe('WAVEORBIS — Genuine Compiled WebAssembly (WASM 1.0) Physics Kernel', () => {
  it('compiles a spec-valid <4KB WebAssembly 1.0 binary and instantiates natively', async () => {
    const bytes = getWaveWasmBytes();
    // Exact WebAssembly 1.0 binary magic: \0asm\x01\0\0\0
    expect(Array.from(bytes.slice(0, 8))).toEqual([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);
    expect(bytes.byteLength).toBeGreaterThan(400);
    expect(bytes.byteLength).toBeLessThan(4096); // Guarantees sync browser WebAssembly.Module compilation
    expect(WebAssembly.validate(bytes)).toBe(true);

    expect(initWaveWasmSync()).toBe(true);
    expect(await initWaveWasm()).toBe(true);
    expect(isWaveWasmReady()).toBe(true);

    const status = getWasmStatus();
    expect(status.active).toBe(true);
    expect(status.validated).toBe(true);
    expect(status.memoryBytes).toBe(2 * 65536);

    const views = getWasmSprayViews();
    expect(views.isWasmBacked).toBe(true);
    expect(views.positions.buffer.byteLength).toBe(2 * 65536);
  });

  it('matches analytical dispersion & Airy/Snell shoaling to <1e-7 across a full 336-hour batch in native WASM f64', () => {
    const g = 9.80665;
    for (const [periodS, depthM] of [
      [3.5, 0.7],
      [6.0, 1.4],
      [10.5, 2.2],
      [14.5, 1.8],
      [8.0, 40.0],
    ]) {
      const omega = (2 * Math.PI) / periodS;
      const kWasm = solveWaveNumberWasm(omega, depthM);
      const residual = Math.abs(g * kWasm * Math.tanh(kWasm * depthM) - omega * omega);
      expect(residual).toBeLessThan(1e-10);
    }

    // Full 336-hour (14-day) batch test
    const inputs = Array.from({ length: 336 }, (_, idx) => ({
      exposedHeightM: 0.25 + (idx % 19) * 0.11,
      periodS: 4.5 + (idx % 12) * 0.9,
      incidenceDeg: (idx * 7) % 72,
      tanBeta: 0.025 + (idx % 5) * 0.018,
    }));

    const wasmOut = solveDispersionShoalingWasm(inputs);
    expect(wasmOut).toHaveLength(336);

    for (let i = 0; i < inputs.length; i++) {
      const inp = inputs[i];
      const ref = computeShoalingAndRefraction(
        inp.exposedHeightM,
        inp.periodS,
        inp.incidenceDeg,
        inp.tanBeta,
      );
      expect(Math.abs(wasmOut[i].ks - ref.ks)).toBeLessThan(1e-7);
      expect(Math.abs(wasmOut[i].kr - ref.kr)).toBeLessThan(1e-7);
      expect(Math.abs(wasmOut[i].breakingDepthM - ref.breakingDepthM)).toBeLessThan(1e-10);
      expect(Math.abs(wasmOut[i].wavelength0M - ref.wavelength0M)).toBeLessThan(1e-10);
    }
  });

  it('simulates quadratic aerodynamic drag, gravity, 3D rock collision bounce, and water splash termination in WASM linear memory', () => {
    const views = getWasmSprayViews();
    views.lives.fill(0);
    views.ages.fill(0);

    // Obstacle 0: granite rock at (x=2.0, z=0.0), radius=1.5m, height=5.0m
    views.obstacles[0] = 2.0;
    views.obstacles[1] = 0.0;
    views.obstacles[2] = 1.5;
    views.obstacles[3] = 5.0;

    // Particle 0 (droplet): flying straight into rock face from left (x=0.35, y=1.8, z=0) at vx=+8 m/s
    views.positions[0] = 0.35;
    views.positions[1] = 1.8;
    views.positions[2] = 0.0;
    views.velocities[0] = 8.0;
    views.velocities[1] = 0.5;
    views.velocities[2] = 0.0;
    views.ages[0] = 0.0;
    views.lives[0] = 1.4;
    views.sizes[0] = 0.14;
    views.kinds[0] = 0.0; // droplet

    // Particle 1 (mist): high air over water, wind blowing +Z at 6 m/s
    views.positions[3] = -6.0;
    views.positions[4] = 2.5;
    views.positions[5] = 0.0;
    views.velocities[3] = 0.0;
    views.velocities[4] = 0.8;
    views.velocities[5] = 0.0;
    views.ages[1] = 0.0;
    views.lives[1] = 1.8;
    views.sizes[1] = 0.4;
    views.kinds[1] = 1.0; // mist

    // Particle 2 (droplet): falling into water surface (y=0.02, vy=-4.0, tideY=0.1) -> must splash-terminate
    views.positions[6] = -10.0;
    views.positions[7] = 0.02;
    views.positions[8] = 4.0;
    views.velocities[6] = 0.0;
    views.velocities[7] = -4.0;
    views.velocities[8] = 0.0;
    views.ages[2] = 0.1;
    views.lives[2] = 1.5;
    views.sizes[2] = 0.12;
    views.kinds[2] = 0.0;

    const active = stepSprayWasm(3, 0.05, 0.0, 6.0, 9.81, 0.18, 0.1, 1);

    // Particle 2 terminated on water splash; Particles 0 and 1 remain active
    expect(active).toBe(2);
    expect(views.lives[2]).toBe(0);
    expect(views.positions[7]).toBeCloseTo(-99.0, 2);

    // Particle 0 collided with rock at x=2.0, r=1.5 -> pushed outside (x <= 0.5) & velocity bounced negative (-X) + upward splash!
    expect(views.positions[0]).toBeLessThanOrEqual(0.5);
    expect(views.velocities[0]).toBeLessThan(-1.5); // Reversed off rock face!
    expect(views.velocities[1]).toBeGreaterThan(0.8); // Upward splash deflection!
    expect(views.alphas[0]).toBeGreaterThan(0);

    // Particle 1 (mist) accelerated along +Z wind via exact quadratic drag:
    // relSpeed = sqrt((-5.1)^2 + 0.8^2) = 5.16236, damp = 0.18*1.85*5.16236*0.05 = 0.085953
    // vz_new = 5.1 * 0.085953 = 0.43836 m/s (exact IEEE-754 f32 parity!)
    const expectedRelSpeed = Math.hypot(0, 0.8, -6.0 * 0.85);
    const expectedVz = 6.0 * 0.85 * (0.18 * 1.85 * expectedRelSpeed * 0.05);
    expect(views.velocities[5]).toBeCloseTo(expectedVz, 4);
    expect(views.sizes[1]).toBeGreaterThan(0.41);

    // Verify quadratic scaling of aerodynamic drag (2x wind speed -> ~4x drag acceleration)
    views.lives.fill(0);
    views.positions.set([0, 4, 0, 0, 4, 0]);
    views.velocities.set([0, 0, 0, 0, 0, 0]);
    views.ages.set([0, 0]);
    views.lives.set([1, 1]);
    views.kinds.set([0, 0]);
    stepSprayWasm(1, 0.02, 0, 4.0, 0, 0.15, -10, 0);
    const dvLow = views.velocities[2];
    views.positions.set([0, 4, 0]);
    views.velocities.set([0, 0, 0]);
    views.ages[0] = 0;
    views.lives[0] = 1;
    stepSprayWasm(1, 0.02, 0, 8.0, 0, 0.15, -10, 0);
    const dvHigh = views.velocities[2];
    expect(dvHigh / dvLow).toBeCloseTo(4.0, 3);
  });
});
