import React from 'react';
import { cloudKinds } from '../visuals/ocean/atmosphere';
import { propagationPeriod } from '../visuals/ocean/waveTrain';
import { TIDE_STATIONS } from '../engine/tides';
import { RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import type {
  BeachHourForecast,
  BeachProfile,
  CloudKind,
  SimulationOverrides,
  SimulationPresetId,
} from '../types/waves';
import { formatDegToCompassRu } from './formatters';

export interface SimulationSettingsPopoverProps {
  isOpen: boolean;
  onClose: () => void;
  beach: BeachProfile;
  liveForecast: BeachHourForecast;
  overrides: SimulationOverrides;
  onChangeOverrides: (next: SimulationOverrides) => void;
  onResetToLive: () => void;
}

/**
 * Non-linear wave height mapping on slider range [0..1000]:
 * - [0..500]   -> 0.00 .. 2.50 m (0.05m precision for everyday Thai waves)
 * - [500..780] -> 2.50 .. 6.00 m (0.10m precision for heavy monsoon storms)
 * - [780..1000]-> 6.00 .. 18.00 m (0.25m precision up to mega-tsunami wall!)
 */
function sliderToWaveHeightM(pos: number): number {
  const p = Math.max(0, Math.min(1000, pos));
  if (p <= 500) {
    return Math.round(((p / 500) * 2.5) * 20) / 20;
  }
  if (p <= 780) {
    const t = (p - 500) / 280;
    return Math.round((2.5 + t * 3.5) * 10) / 10;
  }
  const t = (p - 780) / 220;
  return Math.round((6.0 + t * 12.0) * 4) / 4;
}

function waveHeightMToSlider(h: number): number {
  const clamped = Math.max(0, Math.min(18, h));
  if (clamped <= 2.5) {
    return Math.round((clamped / 2.5) * 500);
  }
  if (clamped <= 6.0) {
    return Math.round(500 + ((clamped - 2.5) / 3.5) * 280);
  }
  return Math.round(780 + ((clamped - 6.0) / 12.0) * 220);
}

function extractBangkokHourOfDay(iso: string): number {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 12;
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: iso.endsWith('+08:00')?'Asia/Makassar':'Asia/Bangkok',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const hh = Number(parts.find((p) => p.type === 'hour')?.value ?? '12');
  const mm = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  const h = (hh % 24) + mm / 60;
  return Math.round(h * 4) / 4;
}

function formatFractionalHour(h: number): string {
  const wrapped = ((h % 24) + 24) % 24;
  const totalMin = Math.round(wrapped * 60);
  const hh = Math.floor(totalMin / 60) % 24;
  const mm = totalMin % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export const SimulationSettingsPopover: React.FC<SimulationSettingsPopoverProps> = ({
  isOpen,
  onClose,
  beach,
  liveForecast,
  overrides,
  onChangeOverrides,
  onResetToLive,
}) => {
  if (!isOpen) return null;

  const liveHour = extractBangkokHourOfDay(liveForecast.timeIso);

  const curWave = overrides.enabled && overrides.waveHeightM !== undefined
    ? overrides.waveHeightM
    : liveForecast.p50M;
  const curPeriod = overrides.enabled && overrides.periodS !== undefined
    ? overrides.periodS
    : liveForecast.effectivePeriodS;
  const curSwellDir = overrides.enabled && overrides.swellDirectionDeg !== undefined
    ? overrides.swellDirectionDeg
    : Math.round(liveForecast.effectiveDirectionDeg);
  const curWind = overrides.enabled && overrides.windSpeedKmh !== undefined
    ? overrides.windSpeedKmh
    : Math.round(liveForecast.raw.windSpeedKmh);
  const curWindDir = overrides.enabled && overrides.windDirectionDeg !== undefined
    ? overrides.windDirectionDeg
    : Math.round(liveForecast.raw.windDirectionDeg);
  const curTide = overrides.enabled && overrides.tideHeightM !== undefined
    ? overrides.tideHeightM
    : liveForecast.tide.heightM;
  const curHour = overrides.enabled && overrides.hourOfDay !== undefined
    ? overrides.hourOfDay
    : liveHour;
  const curCloud = overrides.enabled && overrides.cloudCoverPct !== undefined
    ? overrides.cloudCoverPct
    : Math.round(liveForecast.raw.cloudCoverPct);
  const curRain = overrides.enabled && overrides.precipitationMm !== undefined
    ? overrides.precipitationMm
    : liveForecast.raw.precipitationMm;

  const patchOverride = (partial: Partial<SimulationOverrides>) => {
    onChangeOverrides({
      ...overrides,
      enabled: true,
      presetId: undefined,
      tsunami: overrides.tsunami && (partial.waveHeightM ?? curWave) >= 6,
      ...partial,
    });
  };

  const applyPreset = (id: SimulationPresetId) => {
    if (id === 'live') {
      onResetToLive();
      return;
    }
    const facing = Math.round(((beach.facingDeg % 360) + 360) % 360);
    const offshoreDir = (facing + 180) % 360;

    if (id === 'glassy') {
      onChangeOverrides({
        enabled: true,
        presetId: 'glassy',
        waveHeightM: 0,
        periodS: 7.0,
        swellDirectionDeg: facing,
        windSpeedKmh: 0,
        windDirectionDeg: offshoreDir,
        tideHeightM: 1.5,
        hourOfDay: 10.0,
        cloudCoverPct: 12,
        precipitationMm: 0,
      });
      return;
    }

    if (id === 'ideal_surf') {
      onChangeOverrides({
        enabled: true,
        presetId: 'ideal_surf',
        waveHeightM: 1.6,
        periodS: 13.5,
        swellDirectionDeg: facing,
        windSpeedKmh: 9,
        windDirectionDeg: offshoreDir,
        tideHeightM: 1.6,
        hourOfDay: 16.5,
        cloudCoverPct: 22,
        precipitationMm: 0,
      });
      return;
    }

    if (id === 'monsoon_storm') {
      onChangeOverrides({
        enabled: true,
        presetId: 'monsoon_storm',
        waveHeightM: 4.5,
        periodS: 16.0,
        swellDirectionDeg: facing,
        windSpeedKmh: 58,
        windDirectionDeg: facing,
        tideHeightM: 2.3,
        hourOfDay: 14.0,
        cloudCoverPct: 86,
        precipitationMm: 12,
      });
      return;
    }

    // mega_tsunami
    onChangeOverrides({
      enabled: true,
      presetId: 'mega_tsunami',
      tsunami: true,
      waveHeightM: 15.0,
      periodS: 22.0,
      swellDirectionDeg: facing,
      windSpeedKmh: 68,
      windDirectionDeg: facing,
      tideHeightM: 2.6,
      hourOfDay: 15.5,
      cloudCoverPct: 88,
      precipitationMm: 14,
    });
  };

  const presets: Array<{ id: SimulationPresetId; labelRu: string; dotClass?: string }> = [
    { id: 'live', labelRu: 'Прогноз', dotClass: 'bg-emerald-400' },
    { id: 'glassy', labelRu: 'Штиль' },
    { id: 'ideal_surf', labelRu: 'Сёрф 1,6 м' },
    { id: 'monsoon_storm', labelRu: 'Шторм 4,5 м', dotClass: 'bg-amber-400' },
    { id: 'mega_tsunami', labelRu: 'Цунами 15 м', dotClass: 'bg-rose-400' },
  ];

  const isExtreme = curWave >= 6.0;
  const feasible=propagationPeriod(curWave,curPeriod);
  const station=TIDE_STATIONS[beach.tideStationId];

  return (
    <div
      className="fixed inset-0 z-40 pointer-events-none simulator"
      role="dialog"
      aria-label="Настройки симуляции волн и погоды"
    >
      {/* Invisible click-away layer — NO dark scrim so the 3D ocean stays 100% visible while dragging sliders! */}
      <div
        className="pointer-events-auto fixed inset-0"
        onClick={onClose}
        aria-hidden="true"
      />

      <div className="pointer-events-auto glass-enter apple-glass-sheet fixed right-3 top-[58px] sm:right-5 sm:top-[66px] z-10 w-[calc(100vw-24px)] max-w-[364px] max-h-[calc(100dvh-82px)] overflow-y-auto apple-scroll rounded-[26px] p-4 sm:p-5">
        {/* Header */}
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/[0.08]">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="h-4 w-4 text-white/75" />
            <div>
              <h2 className="text-[14px] font-semibold tracking-tight text-white">
                Симуляция волн
              </h2>
              <p className="text-[11px] text-white/48">
                {overrides.enabled ? 'Ручные параметры' : 'По прогнозу на выбранный час'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть настройки симуляции"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-white/[0.08] hover:bg-white/[0.16] text-white/75 hover:text-white cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* 5 One-Tap Presets */}
        <div className="mt-3.5">
          <div className="text-[10.5px] font-medium uppercase tracking-[0.12em] text-white/42 mb-2">
            Сценарии
          </div>
          <div className="flex flex-wrap gap-1.5">
            {presets.map((p) => {
              const active =
                (!overrides.enabled && p.id === 'live') ||
                (overrides.enabled && overrides.presetId === p.id);
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => applyPreset(p.id)}
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[11.5px] font-medium transition cursor-pointer ${
                    active
                      ? 'apple-seg-active font-semibold text-white'
                      : 'bg-white/[0.06] text-white/72 hover:bg-white/[0.12] hover:text-white'
                  }`}
                >
                  {p.dotClass && <span className={`h-1.5 w-1.5 rounded-full ${p.dotClass}`} />}
                  <span>{p.labelRu}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Real-Time Sliders */}
        <div className="mt-4 space-y-3.5 border-t border-white/[0.08] pt-3.5">
          {/* Wave Height (Non-linear 0 .. 18m!) */}
          <div>
            <div className="flex items-baseline justify-between text-xs mb-0.5">
              <span className="font-medium text-white/85">Высота волны</span>
              <span
                className={`font-mono-tech font-semibold ${
                  isExtreme ? 'text-rose-300' : curWave >= 3.0 ? 'text-amber-300' : 'text-white'
                }`}
              >
                {curWave >= 10 ? curWave.toFixed(1) : curWave.toFixed(2)} м

              </span>
            </div>
            <input
              type="range"
              min={0}
              max={1000}
              step={1}
              value={waveHeightMToSlider(curWave)}
              onChange={(e) => patchOverride({ waveHeightM: sliderToWaveHeightM(Number(e.target.value)) })}
              className="apple-scrubber"
              aria-label="Высота волны (от 0 до 18 метров)" aria-valuetext={curWave.toFixed(2)+' м'}
            />
            <div className="flex justify-between text-[9.5px] font-mono-tech text-white/36 -mt-1">
              <span>0м</span>
              <span>1.2м</span>
              <span>2.5м</span>
              <span>6м</span>
              <span>18м</span>
            </div>
          </div>

          {/* Swell Period & Direction */}
          <div className="grid grid-cols-2 gap-3.5">
            <div>
              <div className="flex items-baseline justify-between text-[11.5px] mb-0.5">
                <span className="text-white/70">Период</span>
                <span className="font-mono-tech text-white">{curPeriod.toFixed(1)} с</span>
              </div>
              <input
                type="range"
                min={3}
                max={24}
                step={0.5}
                value={curPeriod}
                onChange={(e) => patchOverride({ periodS: Number(e.target.value) })}
                className="apple-scrubber"
                aria-label="Период волн в секундах"
              />
            </div>

            <div>
              <div className="flex items-baseline justify-between text-[11.5px] mb-0.5">
                <span className="text-white/70">Волны из</span>
                <span className="font-mono-tech text-white">
                  {Math.round(curSwellDir)}° {formatDegToCompassRu(curSwellDir)}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={360}
                step={5}
                value={curSwellDir}
                onChange={(e) => patchOverride({ swellDirectionDeg: Number(e.target.value) })}
                className="apple-scrubber"
                aria-label="Направление волн в градусах"
              />
            </div>
          </div>

          {/* Wind Speed & Direction */}
          <div className="grid grid-cols-2 gap-3.5">
            <div>
              <div className="flex items-baseline justify-between text-[11.5px] mb-0.5">
                <span className="text-white/70">Ветер</span>
                <span className="font-mono-tech text-white">{Math.round(curWind)} км/ч</span>
              </div>
              <input
                type="range"
                min={0}
                max={110}
                step={1}
                value={curWind}
                onChange={(e) => patchOverride({ windSpeedKmh: Number(e.target.value) })}
                className="apple-scrubber"
                aria-label="Скорость ветра в км/ч"
              />
            </div>

            <div>
              <div className="flex items-baseline justify-between text-[11.5px] mb-0.5">
                <span className="text-white/70">Ветер из</span>
                <span className="font-mono-tech text-white">
                  {Math.round(curWindDir)}° {formatDegToCompassRu(curWindDir)}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={360}
                step={5}
                value={curWindDir}
                onChange={(e) => patchOverride({ windDirectionDeg: Number(e.target.value) })}
                className="apple-scrubber"
                aria-label="Направление ветра в градусах"
              />
            </div>
          </div>

          {/* Tide & Local Hour of Day */}
          <div className="grid grid-cols-2 gap-3.5">
            <div>
              <div className="flex items-baseline justify-between text-[11.5px] mb-0.5">
                <span className="text-white/70">Прилив</span>
                <span className="font-mono-tech text-white">{curTide.toFixed(2)} м</span>
              </div>
              <input
                type="range"
                min={0}
                max={Math.max(3.2,station.refMaxM)}
                step={0.05}
                value={curTide}
                onChange={(e) => patchOverride({ tideHeightM: Number(e.target.value) })}
                className="apple-scrubber"
                aria-label="Уровень прилива в метрах"
              />
            </div>

            <div>
              <div className="flex items-baseline justify-between text-[11.5px] mb-0.5">
                <span className="text-white/70">Время дня</span>
                <span className="font-mono-tech text-white">{formatFractionalHour(curHour)}</span>
              </div>
              <input
                type="range"
                min={0}
                max={23.75}
                step={0.25}
                value={curHour}
                onChange={(e) => patchOverride({ hourOfDay: Number(e.target.value) })}
                className="apple-scrubber"
                aria-label="Время суток в Таиланде"
              />
            </div>
          </div>

          {/* Cloud Cover & Rainfall */}
          <div className="grid grid-cols-2 gap-3.5">
            <div>
              <div className="flex items-baseline justify-between text-[11.5px] mb-0.5">
                <span className="text-white/70">Облачность</span>
                <span className="font-mono-tech text-white">{Math.round(curCloud)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={curCloud}
                onChange={(e) => patchOverride({ cloudCoverPct: Number(e.target.value) })}
                className="apple-scrubber"
                aria-label="Облачность в процентах"
              />
            </div>

            <div>
              <div className="flex items-baseline justify-between text-[11.5px] mb-0.5">
                <span className="text-white/70">Ливень</span>
                <span className="font-mono-tech text-white">{curRain.toFixed(1)} мм/ч</span>
              </div>
              <input
                type="range"
                min={0}
                max={40}
                step={0.5}
                value={curRain}
                onChange={(e) => patchOverride({ precipitationMm: Number(e.target.value) })}
                className="apple-scrubber"
                aria-label="Осадки в миллиметрах в час"
              />
            </div>
          </div>
        </div>

        <label className="cloud-chooser">Облака
          <select aria-label="Тип облаков" value={overrides.cloudKind??'auto'} onChange={e=>{
            const cloudKind=e.target.value as CloudKind;
            patchOverride({
              cloudKind:cloudKind==='auto'?undefined:cloudKind,
              cloudCoverPct:cloudKind==='auto'?undefined:Math.max(curCloud,cloudKind==='cumulonimbus'?78:52),
            });
          }}>
            {Object.entries(cloudKinds).map(([v,name])=><option key={v} value={v}>{name}</option>)}
          </select>
        </label>
        <div className="compare-tides">
          <button onClick={()=>patchOverride({tideHeightM:station.refMinM})}>Низкая вода</button>
          <button onClick={()=>patchOverride({tideHeightM:station.refMaxM})}>Высокая вода</button>
        </div>
        {isExtreme&&<p className="mt-3 text-xs leading-relaxed text-white/75">{overrides.tsunami
          ? 'В этом сценарии море сначала отступает, затем вода идёт на сушу. Время ускорено, границы затопления условны. Цунами может начаться и без отступления воды.'
          : 'Экстремальный сценарий показывает большой вал. Это не расчёт затопления при цунами.'}</p>}
        {feasible>curPeriod+.015&&<p className="mt-2 text-xs leading-relaxed text-amber-100">Для такой высоты период слишком короткий. В 3D он увеличен до {feasible.toFixed(1).replace('.',',')} с.</p>}
        {/* Reset to the current hour and real forecast. */}
        <div className="mt-4 border-t border-white/[0.08] pt-3.5">
          <button
            type="button"
            disabled={!overrides.enabled}
            onClick={onResetToLive}
            className={`w-full inline-flex items-center justify-center gap-2 rounded-full py-2.5 px-4 text-xs font-semibold transition cursor-pointer ${
              overrides.enabled
                ? 'apple-cta'
                : 'bg-white/[0.06] text-white/38 cursor-default'
            }`}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Сбросить к текущему состоянию</span>
          </button>
        </div>
      </div>
    </div>
  );
};

export default SimulationSettingsPopover;
