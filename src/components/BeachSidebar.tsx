import React, { useMemo } from 'react';
import { MapPin, RefreshCw, Search, X } from 'lucide-react';
import type {
  BeachHourForecast,
  BeachPosterior,
  BeachProfile,
  LiveDataSource,
  RegionId,
} from '../types/waves';
import {
  formatBangkokTime,
  formatDataSourceMeta,
  formatTideStateRu,
  formatWaveRegimeRu,
  REGION_PILLS,
  waveEnergyDotClass,
} from './formatters';

export type BeachSortMode = 'best_waves' | 'calm_swim' | 'nearest' | 'region';

export interface BeachSidebarProps {
  isOpen: boolean;
  onClose: () => void;
  beaches: BeachProfile[];
  forecastsByBeachId: Record<string, BeachHourForecast>;
  posteriorsByBeachId: Record<string, BeachPosterior>;
  selectedBeachId: string;
  onSelectBeach: (beachId: string) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  activeRegion: RegionId | 'all';
  onRegionChange: (region: RegionId | 'all') => void;
  regionCounts: Record<RegionId | 'all', number>;
  sortMode: BeachSortMode;
  onSortModeChange: (mode: BeachSortMode) => void;
  distancesByBeachId: Record<string, number>;
  dataSource: LiveDataSource;
  fetchedAtIso: string | null;
  isRefreshing: boolean;
  onRefresh: () => void;
}

const SORT_OPTIONS: Array<{ id: BeachSortMode; labelRu: string }> = [
  { id: 'best_waves', labelRu: 'Волны' },
  { id: 'calm_swim', labelRu: 'Штиль' },
  { id: 'nearest', labelRu: 'Рядом' },
  { id: 'region', labelRu: 'Регионы' },
];

/**
 * Borderless Apple iOS 26 / visionOS Frosted Liquid Glass Beach Popover/Drawer.
 * Opens smoothly from the top-left beach pill; zero persistent sidebar boxing the 3D ocean.
 */
export const BeachSidebar: React.FC<BeachSidebarProps> = ({
  isOpen,
  onClose,
  beaches,
  forecastsByBeachId,
  posteriorsByBeachId,
  selectedBeachId,
  onSelectBeach,
  searchQuery,
  onSearchChange,
  activeRegion,
  onRegionChange,
  regionCounts,
  sortMode,
  onSortModeChange,
  distancesByBeachId,
  dataSource,
  fetchedAtIso,
  isRefreshing,
  onRefresh,
}) => {
  const sortedBeaches = useMemo(() => {
    const arr = [...beaches];
    arr.sort((a, b) => {
      const fa = forecastsByBeachId[a.id];
      const fb = forecastsByBeachId[b.id];

      if((sortMode==='best_waves'||sortMode==='calm_swim')&&!!fa?.raw.incomplete!==!!fb?.raw.incomplete)
        return fa?.raw.incomplete?1:-1;
      if (sortMode === 'best_waves') {
        const sa = fa ? fa.surfScore01 * 1.4 + fa.p50M * 0.45 + fa.surfaceScore01 * 0.25 : 0;
        const sb = fb ? fb.surfScore01 * 1.4 + fb.p50M * 0.45 + fb.surfaceScore01 * 0.25 : 0;
        return sb - sa;
      }
      if (sortMode === 'calm_swim') {
        const sa = fa ? fa.swimSafety01 * 1.5 - fa.p50M * 0.65 - fa.ripRisk01 * 0.4 : 0;
        const sb = fb ? fb.swimSafety01 * 1.5 - fb.p50M * 0.65 - fb.ripRisk01 * 0.4 : 0;
        return sb - sa;
      }
      if (sortMode === 'nearest') {
        const da = distancesByBeachId[a.id] ?? 99999;
        const db = distancesByBeachId[b.id] ?? 99999;
        if (da !== db) return da - db;
        return a.nameRu.localeCompare(b.nameRu, 'ru');
      }
      const regCmp = a.regionNameRu.localeCompare(b.regionNameRu, 'ru');
      if (regCmp !== 0) return regCmp;
      return a.nameRu.localeCompare(b.nameRu, 'ru');
    });
    return arr;
  }, [beaches, forecastsByBeachId, sortMode, distancesByBeachId]);

  if (!isOpen) return null;

  const sourceMeta = formatDataSourceMeta(dataSource);

  return (
    <div className="fixed inset-0 z-40" role="dialog" aria-modal="true" aria-label="Выбор пляжа">
      {/* Subtle Click-Away Backdrop */}
      <div
        className="fixed inset-0 bg-black/25 backdrop-blur-[2px]"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Floating Borderless Liquid Glass Popover Drawer */}
      <aside className="drawer-enter apple-glass-sheet fixed left-3 top-[64px] bottom-3 sm:left-5 sm:top-[68px] sm:bottom-5 z-10 flex w-[calc(100vw-24px)] max-w-[390px] flex-col overflow-hidden rounded-[28px]">
        {/* Header */}
        <div className="flex items-center justify-between px-4 pt-4 pb-2.5">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-[15px] font-semibold tracking-tight text-white">
                Пляжи Таиланда и Бали
              </h2>
              <span className="text-xs font-mono-tech text-white/45">{sortedBeaches.length}</span>
            </div>
            <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-white/50">
              <span className={`h-1.5 w-1.5 rounded-full ${sourceMeta.dotClass}`} />
              <span>{sourceMeta.labelRu}</span>
              {fetchedAtIso && <span className="font-mono-tech">{formatBangkokTime(fetchedAtIso)}</span>}
            </div>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onRefresh}
              disabled={isRefreshing}
              aria-label="Обновить данные"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-white/[0.08] text-white/75 hover:bg-white/[0.15] hover:text-white cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Закрыть выбор пляжа"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-white/[0.08] text-white/75 hover:bg-white/[0.15] hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Borderless Search Field */}
        <div className="px-4 pb-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-white/45" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Януй, Най Харн, Кута, Чангу…"
              aria-label="Поиск пляжа"
              className="apple-well w-full rounded-2xl py-2 pl-9 pr-8 text-[13px] text-white placeholder:text-white/40 focus:bg-white/[0.11] focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-1 text-white/50 hover:text-white cursor-pointer"
                aria-label="Очистить поиск"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Region Filter Strip (Borderless Pills) */}
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar px-4 pb-2.5">
          {REGION_PILLS.map((pill) => {
            const active = activeRegion === pill.id;
            const count = regionCounts[pill.id] ?? 0;
            return (
              <button
                key={pill.id}
                type="button"
                onClick={() => onRegionChange(pill.id)}
                className={`shrink-0 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-medium transition cursor-pointer ${
                  active
                    ? 'apple-seg-active text-white'
                    : 'bg-white/[0.05] text-white/62 hover:bg-white/[0.10] hover:text-white'
                }`}
              >
                <span>{pill.shortRu}</span>
                <span className="text-[10px] font-mono-tech opacity-65">{count}</span>
              </button>
            );
          })}
        </div>

        {/* Sort Segmented Track */}
        <div className="px-4 pb-3">
          <div className="apple-well grid grid-cols-4 gap-1 rounded-2xl p-1">
            {SORT_OPTIONS.map((opt) => {
              const active = sortMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onSortModeChange(opt.id)}
                  className={`rounded-xl py-1.5 text-[11.5px] font-medium transition cursor-pointer ${
                    active ? 'apple-seg-active text-white' : 'text-white/58 hover:text-white'
                  }`}
                >
                  {opt.labelRu}
                </button>
              );
            })}
          </div>
        </div>

        {/* Hairline-Separated Beach List (ZERO nested bordered cards!) */}
        <div className="apple-scroll flex-1 overflow-y-auto px-2 pb-3 divide-y divide-white/[0.06]">
          {sortedBeaches.length === 0 ? (
            <div className="px-4 py-10 text-center text-xs text-white/50">
              Пляжи не найдены. Очистите фильтр поиска.
            </div>
          ) : (
            sortedBeaches.map((beach) => {
              const forecast = forecastsByBeachId[beach.id];
              const posterior = posteriorsByBeachId[beach.id];
              const isSelected = beach.id === selectedBeachId;
              const distanceKm = distancesByBeachId[beach.id];

              const directCount = posterior?.observationCount ?? 0;
              const transferCount = posterior?.indirectTransferCount ?? 0;
              const regimeMeta = forecast ? formatWaveRegimeRu(forecast.regime) : null;
              const tideMeta = forecast ? formatTideStateRu(forecast.tide.state) : null;

              return (
                <button
                  key={beach.id}
                  type="button"
                  onClick={() => {
                    onSelectBeach(beach.id);
                    onClose();
                  }}
                  className={`flex w-full items-center justify-between gap-3 rounded-2xl px-3 py-3 text-left transition cursor-pointer ${
                    isSelected ? 'bg-white/[0.14]' : 'hover:bg-white/[0.07]'
                  }`}
                >
                  {/* Left: Energy dot + Beach Name + Region + Calibration hint */}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${
                          forecast ? waveEnergyDotClass(forecast.p50M) : 'bg-white/30'
                        }`}
                      />
                      <span className="truncate text-[14px] font-semibold text-white">
                        {beach.nameRu}
                      </span>
                      {(directCount > 0 || transferCount > 0) && (
                        <span className="shrink-0 rounded-full bg-white/[0.12] px-1.5 py-0.5 text-[9.5px] font-medium text-white/85 tabular-nums">
                          {directCount > 0 ? `Обучен · ${directCount}` : `Трансфер · ${transferCount}`}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 pl-4 text-[11.5px] text-white/52">
                      <span className="truncate">{beach.regionNameRu}</span>
                      {regimeMeta && <span>· {regimeMeta.short}</span>}
                      {typeof distanceKm === 'number' && (
                        <span className="inline-flex items-center gap-0.5 font-mono-tech text-white/65">
                          · <MapPin className="h-2.5 w-2.5" />
                          {distanceKm < 10 ? distanceKm.toFixed(1) : Math.round(distanceKm)}км
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Right: Tabular P50 Height ± spread + Wave Prob & Tide */}
                  {forecast ? (
                    <div className="shrink-0 text-right tabular-nums">
                      <div className="flex items-baseline justify-end gap-1">
                        <span className="text-[16px] font-semibold text-white">
                          {forecast.p50M.toFixed(1).replace('.',',')} м
                        </span>
                        <span className="text-[10.5px] font-mono-tech text-white/45">
                          {forecast.raw.incomplete?'оценка':''}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[11px] font-mono-tech text-white/55">
                        {tideMeta?.label} {forecast.tide.heightM.toFixed(1).replace('.',',')} м
                      </div>
                    </div>
                  ) : (
                    <div className="h-4 w-16 rounded-full bg-white/10" />
                  )}
                </button>
              );
            })
          )}
        </div>
      </aside>
    </div>
  );
};

export default BeachSidebar;
