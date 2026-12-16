import { intervalPath } from './intervalPath';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type {
  AttributionCategory,
  AttributionStep,
  BeachHourForecast,
  DayComparisonItem,
  GroundTruthObservation,
  ProbabilityBreakdown,
  TideState,
} from '../types/waves';

// ============================================================================
// Exported Prop Interfaces
// ============================================================================

export interface TimelineFanChartProps {
  timeline: BeachHourForecast[];
  nowIndex: number;
  selectedHourIndex: number;
  onSelectHourIndex: (index: number) => void;
  observations?: GroundTruthObservation[];
  className?: string;
}

export interface ProbabilitySpectrumProps {
  probabilities: ProbabilityBreakdown;
  confidence01?: number;
  className?: string;
}

export interface PhysicsWaterfallChartProps {
  attribution: AttributionStep[];
  rawPhysicsHeightM?: number;
  calibratedHeightM?: number;
  className?: string;
}

export interface DayComparisonChartProps {
  items: DayComparisonItem[];
  className?: string;
}

// ============================================================================
// Shared Russian Formatters & Pure Apple Optical Surface Tokens (ZERO borders!)
// ============================================================================

const RU_MONTHS_SHORT = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];

const GLASS_SURFACE =
  'rounded-2xl bg-white/[0.045] shadow-[inset_0_0.5px_0_rgba(255,255,255,0.20),inset_0_-0.5px_0_rgba(255,255,255,0.05)]';

function parseIsoDayHour(iso: string): { day: number; monthIdx: number; hour: number; min: number; ms: number } {
  const m = /(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(iso);
  const ms = Date.parse(iso);
  if (m) {
    return {
      day: Number(m[3]),
      monthIdx: Math.max(0, Math.min(11, Number(m[2]) - 1)),
      hour: Number(m[4]),
      min: Number(m[5]),
      ms: Number.isFinite(ms) ? ms : 0,
    };
  }
  const d = new Date(iso);
  return {
    day: d.getDate(),
    monthIdx: d.getMonth(),
    hour: d.getHours(),
    min: d.getMinutes(),
    ms: d.getTime(),
  };
}

function formatRuShortDateTime(iso: string): string {
  const p = parseIsoDayHour(iso);
  const hh = String(p.hour).padStart(2, '0');
  const mm = String(p.min).padStart(2, '0');
  return `${p.day} ${RU_MONTHS_SHORT[p.monthIdx]} · ${hh}:${mm}`;
}

function formatRuDayTick(iso: string, isToday: boolean): string {
  if (isToday) return 'Сегодня';
  const p = parseIsoDayHour(iso);
  return `${p.day} ${RU_MONTHS_SHORT[p.monthIdx]}`;
}

function formatRelativeOffsetHours(diffHours: number): string {
  if (diffHours === 0) return 'Сейчас';
  const abs = Math.abs(diffHours);
  const sign = diffHours > 0 ? '+' : '−';
  if (abs < 24) return `${sign}${abs}ч`;
  const days = Math.floor(abs / 24);
  const remH = abs % 24;
  return remH === 0 ? `${sign}${days}д` : `${sign}${days}д ${remH}ч`;
}

function tideStateRu(state: TideState): string {
  switch (state) {
    case 'rising':
      return 'Прилив ↑';
    case 'falling':
      return 'Отлив ↓';
    case 'high_slack':
      return 'Пик прилива';
    case 'low_slack':
      return 'Пик отлива';
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function fmtM(v: number): string {
  return v.toFixed(2).replace('.',',')+' м';
}

function fmtSignedM(v: number): string {
  const sign = v > 0.005 ? '+' : v < -0.005 ? '−' : '';
  return `${sign}${Math.abs(v).toFixed(2)} м`;
}

// ============================================================================
// 1. TimelineFanChart — Borderless Apple Liquid Glass 14-Day Probabilistic Fan
// ============================================================================

export function TimelineFanChart({
  timeline,
  nowIndex,
  selectedHourIndex,
  onSelectHourIndex,
  observations = [],
  className,
}: TimelineFanChartProps) {
  const uid = useId().replace(/:/g, '');
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const count = timeline.length;
  const safeNow = clamp(nowIndex, 0, Math.max(0, count - 1));
  const safeSelected = clamp(selectedHourIndex, 0, Math.max(0, count - 1));
  const activeIdx=clamp(hoverIndex??safeSelected,0,Math.max(0,count-1));

  const [W,setWidth]=useState(780);
  useEffect(()=>{
    const svg=svgRef.current;
    if(!svg)return;
    const watch=new ResizeObserver(([entry])=>{
      const w=entry.contentRect.width;
      if(w>0)setWidth(clamp(Math.round(w),280,930));
    });
    watch.observe(svg);
    return ()=>watch.disconnect();
  },[count]);
  const H = 264;
  const PAD_L = 44;
  const PAD_R = 16;
  const PAD_T = 26;
  const PAD_B = 34;
  const PLOT_W = W - PAD_L - PAD_R;
  const PLOT_H = H - PAD_T - PAD_B;
  const TIDE_BAND_H = 44;

  const computed = useMemo(() => {
    if (count === 0) return null;

    let maxH = 1.4;
    for (let i = 0; i < count; i++) {
      const f = timeline[i];
      maxH = Math.max(maxH, f.p90M, f.rawPhysicsHeightM, f.calibratedHeightM);
    }

    const timeMs = timeline.map((f) => parseIsoDayHour(f.timeIso).ms);
    const plottedObs: Array<{ idx: number; obs: GroundTruthObservation }> = [];
    for (const obs of observations) {
      const obsMs = Date.parse(obs.timestampIso);
      if (!Number.isFinite(obsMs)) continue;
      let bestIdx = -1;
      let bestDist = Infinity;
      for (let i = 0; i < count; i++) {
        const d = Math.abs(timeMs[i] - obsMs);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      if (bestIdx >= 0 && bestDist <= 95 * 60 * 1000) {
        plottedObs.push({ idx: bestIdx, obs });
        maxH = Math.max(maxH, obs.observedHeightM + 0.15);
      }
    }

    const yMax = Math.ceil((maxH * 1.12) * 2) / 2;
    const xAt = (i: number) => PAD_L + (count > 1 ? (i / (count - 1)) * PLOT_W : PLOT_W * 0.5);
    const yAt = (m: number) => PAD_T + PLOT_H - TIDE_BAND_H - 9 - clamp(m / yMax, 0, 1) * (PLOT_H - TIDE_BAND_H - 14);
    const yTide = (norm01: number) => PAD_T + PLOT_H - clamp(norm01, 0, 1) * TIDE_BAND_H;

    const buildBandPath = (upper: (f: BeachHourForecast) => number, lower: (f: BeachHourForecast) => number) =>
      intervalPath(timeline, xAt, yAt, upper, lower);

    const buildLinePath = (val: (f: BeachHourForecast) => number) => {
      const pts: string[] = [];
      for (let i = 0; i < count; i++) {
        pts.push(`${i === 0 ? 'M' : 'L'}${xAt(i).toFixed(1)},${yAt(val(timeline[i])).toFixed(1)}`);
      }
      return pts.join(' ');
    };

    const p10p90Path = buildBandPath((f) => f.p90M, (f) => f.p10M);
    const p25p75Path = buildBandPath((f) => f.p75M, (f) => f.p25M);
    const p50Path = buildLinePath((f) => f.p50M);
    const rawPath = buildLinePath((f) => f.rawPhysicsHeightM);

    const tideTopPts: string[] = [];
    for (let i = 0; i < count; i++) {
      tideTopPts.push(`${i === 0 ? 'M' : 'L'}${xAt(i).toFixed(1)},${yTide(timeline[i].tide.normalized01).toFixed(1)}`);
    }
    const baseLineY = (PAD_T + PLOT_H).toFixed(1);
    const tideAreaPath = `${tideTopPts.join(' ')} L${xAt(count - 1).toFixed(1)},${baseLineY} L${xAt(0).toFixed(1)},${baseLineY} Z`;
    const tideLinePath = tideTopPts.join(' ');

    const step = yMax <= 2.0 ? 0.5 : yMax <= 4.0 ? 1.0 : 1.5;
    const yTicks: number[] = [];
    for (let v = 0; v <= yMax + 0.001; v += step) {
      yTicks.push(Number(v.toFixed(1)));
    }

    const nowDay = parseIsoDayHour(timeline[safeNow].timeIso);
    const dayTicks: Array<{ idx: number; label: string; isToday: boolean }> = [];
    const seenDays = new Set<string>();
    const stride=count>180?(PLOT_W<440?4:PLOT_W<620?3:2):1;
    let dayCounter = 0;
    for (let i = 0; i < count; i++) {
      const p = parseIsoDayHour(timeline[i].timeIso);
      const key = `${p.monthIdx}-${p.day}`;
      if (!seenDays.has(key) && (p.hour === 12 || i === 0)) {
        seenDays.add(key);
        const isToday = p.day === nowDay.day && p.monthIdx === nowDay.monthIdx;
        if (isToday || dayCounter % stride === 0) {
          dayTicks.push({ idx: i, label: formatRuDayTick(timeline[i].timeIso, isToday), isToday });
        }
        dayCounter++;
      }
    }

    const todayX=dayTicks.find(d=>d.isToday)?.idx;
    const filteredTicks=dayTicks.filter(t=>t.isToday||todayX===undefined||Math.abs(xAt(todayX)-xAt(t.idx))>53);
    return {
      yMax,
      xAt,
      yAt,
      yTide,
      p10p90Path,
      p25p75Path,
      p50Path,
      rawPath,
      tideAreaPath,
      tideLinePath,
      yTicks,
      dayTicks:filteredTicks,
      plottedObs,
    };
  }, [timeline, observations, count, safeNow, PLOT_W, PLOT_H]);

  const indexFromClientX = useCallback(
    (clientX: number): number => {
      const svg = svgRef.current;
      if (!svg || count <= 1) return 0;
      const rect = svg.getBoundingClientRect();
      const relX = ((clientX - rect.left) / Math.max(rect.width, 1)) * W;
      const norm = clamp((relX - PAD_L) / PLOT_W, 0, 1);
      return Math.round(norm * (count - 1));
    },
    [count, PLOT_W, W]
  );

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    const idx = indexFromClientX(e.clientX);
    setIsDragging(true);
    setHoverIndex(idx);
    onSelectHourIndex(idx);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const idx = indexFromClientX(e.clientX);
    setHoverIndex(idx);
    if (isDragging) {
      onSelectHourIndex(idx);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    setIsDragging(false);
    if(e.pointerType==='touch')setHoverIndex(null);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  if (!computed || count === 0) {
    return (
      <div className={`flex h-60 items-center justify-center ${GLASS_SURFACE} text-sm text-white/50 ${className ?? ''}`}>
        Загрузка 14-дневного вероятностного прогноза…
      </div>
    );
  }

  const activeForecast = timeline[activeIdx];
  const activeX = computed.xAt(activeIdx);
  const activeY = computed.yAt(activeForecast.p50M);
  const nowX = computed.xAt(safeNow);
  const activeObs = computed.plottedObs.find((o) => Math.abs(o.idx - activeIdx) <= 1)?.obs ?? null;
  const calibrationDelta = activeForecast.calibratedHeightM - activeForecast.rawPhysicsHeightM;


  return (
    <div className={`relative flex flex-col gap-3 select-none ${className ?? ''}`}>
      {/* Clean Monochrome Legend */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5 text-[11px] text-white/60">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="inline-flex items-center gap-1.5 font-medium text-white">
            <span className="h-[2px] w-3.5 rounded-full bg-white" />
            Высота волн
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-3.5 rounded-sm bg-sky-300/22" />
            Диапазон P10–P90
          </span>
          <span className="inline-flex items-center gap-1.5 text-white/50">
            <span className="h-0 w-3.5 border-t border-dashed border-white/45" />
            Без поправок
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-3 rounded-sm bg-teal-300/20" />
            Прилив
          </span>
          {computed.plottedObs.length > 0 && (
            <span className="inline-flex items-center gap-1.5 text-amber-300">
              <span className="inline-block h-2 w-2 rotate-45 bg-amber-300" />
              Факт ({computed.plottedObs.length})
            </span>
          )}
        </div>
        <span className="font-mono text-[11px] text-white/40 tabular-nums">−7д · Сейчас · +7д</span>
      </div>

      {/* Borderless Frosted Plot Surface */}
      <div className={`relative w-full overflow-hidden ${GLASS_SURFACE}`}>
        <svg
          ref={svgRef}
          viewBox={`0 0 ${W} ${H}`}
          className="block h-auto w-full cursor-crosshair touch-none"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onKeyDown={e=>{
            if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
            e.preventDefault();
            setHoverIndex(null);
            const next=e.key==='Home'?0:e.key==='End'?count-1:safeSelected+(e.key==='ArrowRight'?1:-1);
            onSelectHourIndex(clamp(next,0,count-1));
          }}
          onPointerLeave={() => {
            if (!isDragging) setHoverIndex(null);
          }}
          role="slider" tabIndex={0} aria-valuemin={0} aria-valuemax={count-1}
          aria-valuenow={safeSelected} aria-valuetext={formatRuShortDateTime(timeline[safeSelected].timeIso)+' · '+fmtM(timeline[safeSelected].p50M)}
          aria-label="График волн и приливов на две недели"
        >
          <defs>
            <linearGradient id={`p90Grad-${uid}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#93c5fd" stopOpacity="0.18" />
              <stop offset="100%" stopColor="#60a5fa" stopOpacity="0.03" />
            </linearGradient>
            <linearGradient id={`p75Grad-${uid}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#a7f3d0" stopOpacity="0.24" />
              <stop offset="100%" stopColor="#7dd3fc" stopOpacity="0.06" />
            </linearGradient>
            <linearGradient id={`p50Stroke-${uid}`} x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#e2e8f0" />
              <stop offset="50%" stopColor="#ffffff" />
              <stop offset="100%" stopColor="#a7f3d0" />
            </linearGradient>
            <linearGradient id={`tideGrad-${uid}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#5eead4" stopOpacity="0.18" />
              <stop offset="100%" stopColor="#0f766e" stopOpacity="0.02" />
            </linearGradient>
          </defs>

          {/* Past 7-day subtle dusk veil */}
          <rect
            x={PAD_L}
            y={PAD_T}
            width={Math.max(0, nowX - PAD_L)}
            height={PLOT_H}
            fill="rgba(0, 0, 0, 0.14)"
          />

          {/* Clean Hairline Y Gridlines */}
          {computed.yTicks.map((tick) => {
            const y = computed.yAt(tick);
            return (
              <g key={tick}>
                <line
                  x1={PAD_L}
                  y1={y}
                  x2={W - PAD_R}
                  y2={y}
                  stroke={tick === 0 ? 'rgba(255, 255, 255, 0.16)' : 'rgba(255, 255, 255, 0.06)'}
                  strokeWidth={1}
                />
                <text
                  x={PAD_L - 8}
                  y={y + 3.5}
                  textAnchor="end"
                  fill="rgba(255, 255, 255, 0.44)"
                  fontSize="10"
                  fontFamily="JetBrains Mono, ui-monospace, monospace"
                >
                  {tick.toFixed(1).replace('.',',')} м
                </text>
              </g>
            );
          })}

          <text x={PAD_L-8} y={PAD_T+PLOT_H-TIDE_BAND_H*.38} textAnchor="end" fill="#99f6e4" fontSize="9">Вода</text>
          {/* Synchronized Bottom Tide Ribbon */}
          <path d={computed.tideAreaPath} fill={`url(#tideGrad-${uid})`} />
          <path d={computed.tideLinePath} fill="none" stroke="rgba(153, 246, 228, 0.34)" strokeWidth={1.1} />

          {/* Uncertainty Ribbons */}
          <path d={computed.p10p90Path} fill={`url(#p90Grad-${uid})`} />
          <path d={computed.p25p75Path} fill={`url(#p75Grad-${uid})`} />

          {/* Raw Physics Dashed Reference Curve */}
          <path
            d={computed.rawPath}
            fill="none"
            stroke="rgba(255, 255, 255, 0.38)"
            strokeWidth={1.2}
            strokeDasharray="4 4"
          />

          {/* Crisp Pure-White P50 Calibrated Curve */}
          <path
            d={computed.p50Path}
            fill="none"
            stroke={`url(#p50Stroke-${uid})`}
            strokeWidth={2.2}
            strokeLinejoin="round"
            strokeLinecap="round"
          />

          {/* Clean "СЕЙЧАС" Hairline Marker */}
          <g>
            <line
              x1={nowX}
              y1={PAD_T - 4}
              x2={nowX}
              y2={PAD_T + PLOT_H}
              stroke="rgba(255, 255, 255, 0.45)"
              strokeWidth={1.25}
            />
            <rect
              x={clamp(nowX - 27, PAD_L, W - PAD_R - 54)}
              y={4}
              width={54}
              height={16}
              rx={8}
              fill="rgba(255, 255, 255, 0.16)"
            />
            <text
              x={clamp(nowX, PAD_L + 27, W - PAD_R - 27)}
              y={15}
              textAnchor="middle"
              fill="#ffffff"
              fontSize="8.5"
              fontWeight="600"
              letterSpacing="0.05em"
            >
              СЕЙЧАС
            </text>
          </g>

          {/* Ground-Truth Observation Markers */}
          {computed.plottedObs.map(({ idx, obs }) => {
            const ox = computed.xAt(idx);
            const oy = computed.yAt(obs.observedHeightM);
            const predY = computed.yAt(obs.predictedBeforeM);
            const isUser = obs.source === 'user_checkin';
            return (
              <g key={obs.id}>
                <line
                  x1={ox}
                  y1={predY}
                  x2={ox}
                  y2={oy}
                  stroke={isUser ? 'rgba(252, 211, 77, 0.5)' : 'rgba(196, 181, 253, 0.5)'}
                  strokeWidth={1.1}
                  strokeDasharray="2 2"
                />
                {isUser ? (
                  <g transform={`translate(${ox}, ${oy})`}>
                    <circle r={7.5} fill="rgba(252, 211, 77, 0.2)" />
                    <polygon points="0,-5 5,0 0,5 -5,0" fill="#fcd34d" />
                  </g>
                ) : (
                  <g transform={`translate(${ox}, ${oy})`}>
                    <circle r={6.5} fill="rgba(196, 181, 253, 0.2)" />
                    <circle r={3.8} fill="#c4b5fd" />
                  </g>
                )}
              </g>
            );
          })}

          {/* Active Scrubbing Cursor */}
          <g>
            <line
              x1={activeX}
              y1={PAD_T}
              x2={activeX}
              y2={PAD_T + PLOT_H}
              stroke="rgba(255, 255, 255, 0.32)"
              strokeWidth={1}
              strokeDasharray="2 3"
            />
            <line
              x1={activeX}
              y1={computed.yAt(activeForecast.p90M)}
              x2={activeX}
              y2={computed.yAt(activeForecast.p10M)}
              stroke="rgba(255, 255, 255, 0.72)"
              strokeWidth={2.6}
              strokeLinecap="round"
            />
            <circle cx={activeX} cy={activeY} r={7.5} fill="rgba(255, 255, 255, 0.18)" />
            <circle cx={activeX} cy={activeY} r={4} fill="#ffffff" />
            <circle cx={activeX} cy={computed.yTide(activeForecast.tide.normalized01)} r={2.8} fill="#99f6e4" />
          </g>

          {/* X-axis Day Labels */}
          {computed.dayTicks.map((t) => {
            const x = computed.xAt(t.idx);
            return (
              <g key={`${t.idx}-${t.label}`}>
                <line
                  x1={x}
                  y1={PAD_T + PLOT_H}
                  x2={x}
                  y2={PAD_T + PLOT_H + 4}
                  stroke={t.isToday ? 'rgba(255, 255, 255, 0.65)' : 'rgba(255, 255, 255, 0.18)'}
                  strokeWidth={1}
                />
                <text
                  x={clamp(x,31,W-26)}
                  y={H - 10}
                  textAnchor="middle"
                  fill={t.isToday ? '#ffffff' : 'rgba(255, 255, 255, 0.48)'}
                  fontWeight={t.isToday ? '600' : '400'}
                  fontSize="10"
                >
                  {t.label}
                </text>
              </g>
            );
          })}
        </svg>

        <div className="fan-values">
          <div><small>{formatRelativeOffsetHours(activeIdx-safeNow)}</small><b>{formatRuShortDateTime(activeForecast.timeIso)}</b></div>
          <div><small>Волны у берега</small><b>{fmtM(activeForecast.p50M)}</b></div>
          <div><small>Диапазон P10–P90</small><b>{activeForecast.p10M.toFixed(2).replace('.',',')}–{fmtM(activeForecast.p90M)}</b></div>
          <div><small>Период</small><b>{activeForecast.effectivePeriodS.toFixed(1).replace('.',',')} с</b></div>
          <div><small>{tideStateRu(activeForecast.tide.state)}</small><b>{fmtM(activeForecast.tide.heightM)}</b></div>
          {Math.abs(calibrationDelta)>=.02&&<div><small>Поправка</small><b>{fmtSignedM(calibrationDelta)}</b></div>}
          {activeObs&&<div><small>{activeObs.source==='user_checkin'?'Ваша отметка':'Отчёт из чата'}</small><b>{fmtM(activeObs.observedHeightM)}</b></div>}
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// 2. ProbabilitySpectrum — Borderless Apple Gauges + Clean Wave Distribution
// ============================================================================

export function ProbabilitySpectrum({ probabilities, className }: ProbabilitySpectrumProps) {
  const classes = [
    { id: 'flat', label: 'Штиль', range: '<0,25 м', pct: probabilities.flatPct, bar: 'from-white/50 to-white/75' },
    { id: 'small', label: 'Рябь', range: '0,25–0,6 м', pct: probabilities.smallPct, bar: 'from-sky-300/80 to-teal-200/90' },
    { id: 'moderate', label: 'Средние', range: '0,6–1,2 м', pct: probabilities.moderatePct, bar: 'from-emerald-300/85 to-teal-300/95' },
    { id: 'large', label: 'Большие', range: '1,2–2 м', pct: probabilities.largePct, bar: 'from-amber-300/85 to-orange-300/95' },
    { id: 'heavy', label: 'Шторм', range: 'от 2 м', pct: probabilities.heavyPct, bar: 'from-rose-400/85 to-orange-400/95' },
  ];

  const peakId = classes.reduce((best, item) => (item.pct > best.pct ? item : best), classes[0]).id;

  return (
    <div className={`flex flex-col gap-3.5 ${className ?? ''}`}>
      <div className="my-3">
        <div className="flex flex-col gap-2.5">
          {classes.map((c) => {
            const pct = clamp(c.pct, 0, 100);
            const isPeak = c.id === peakId && pct >= 15;
            return (
              <div key={c.id} className="flex items-center gap-3">
                <div className="flex w-32 shrink-0 items-baseline justify-between gap-1 text-xs">
                  <span className={isPeak ? 'font-medium text-white' : 'text-white/65'}>{c.label}</span>
                  <span className="font-mono text-[10px] text-white/40">{c.range}</span>
                </div>
                <div className="relative h-2 flex-1 overflow-hidden rounded-full bg-white/[0.08]">
                  <div
                    className={`h-full rounded-full bg-gradient-to-r ${c.bar} transition-all duration-500 ease-out`}
                    style={{ width: `${Math.max(pct > 0.4 ? 2 : 0, pct)}%` }}
                  />
                </div>
                <span className={`w-10 shrink-0 text-right font-mono text-xs tabular-nums ${isPeak ? 'font-semibold text-white' : 'text-white/50'}`}>
                  {Math.round(pct)}%
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// 3. PhysicsWaterfallChart — Clean Borderless Step-by-Step Nearshore Waterfall
// ============================================================================

const CATEGORY_META: Record<AttributionCategory, { badge: string; barPos: string; barNeg: string; dot: string }> = {
  offshore: { badge: 'Океан', barPos: 'bg-sky-300/85', barNeg: 'bg-sky-300/85', dot: 'bg-sky-300' },
  exposure: { badge: 'Окно', barPos: 'bg-emerald-300/85', barNeg: 'bg-amber-300/85', dot: 'bg-teal-300' },
  shoaling: { badge: 'Мелководье', barPos: 'bg-teal-200/90', barNeg: 'bg-amber-300/85', dot: 'bg-emerald-300' },
  tide: { badge: 'Прилив', barPos: 'bg-sky-200/85', barNeg: 'bg-amber-300/85', dot: 'bg-sky-200' },
  wind: { badge: 'Ветер', barPos: 'bg-emerald-300/85', barNeg: 'bg-white/45', dot: 'bg-white/70' },
  learned: { badge: 'Поправка', barPos: 'bg-violet-300/90', barNeg: 'bg-rose-300/90', dot: 'bg-violet-300' },
};

export function PhysicsWaterfallChart({
  attribution,
  rawPhysicsHeightM,
  calibratedHeightM,
  className,
}: PhysicsWaterfallChartProps) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const waterfall = useMemo(() => {
    let running = 0;
    let peak = 0.6;
    const rows = attribution.map((step, idx) => {
      const start = idx === 0 ? 0 : running;
      const end = Math.max(0, start + step.deltaM);
      running = end;
      peak = Math.max(peak, start, end);
      return { step, start, end, isBase: idx === 0 };
    });

    const finalP50 = calibratedHeightM ?? running;
    peak = Math.max(peak, finalP50, rawPhysicsHeightM ?? 0) * 1.1;

    return { rows, finalP50, maxScale: Math.max(peak, 0.5) };
  }, [attribution, calibratedHeightM, rawPhysicsHeightM]);

  const bayesianStep = attribution.find((s) => s.category === 'learned');

  return (
    <div className={`flex flex-col gap-3 ${className ?? ''}`}>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-medium text-white/85">Декомпозиция расчёта (от океана к берегу)</span>
        <span className="font-mono text-[11px] text-white/65 tabular-nums">
          Итог P50: <strong className="text-white">{fmtM(waterfall.finalP50)}</strong>
        </span>
      </div>

      <div className={`flex flex-col divide-y divide-white/[0.06] px-3.5 py-2 ${GLASS_SURFACE}`}>
        {waterfall.rows.map(({ step, start, end, isBase }) => {
          const meta = CATEGORY_META[step.category];
          const loPct = (Math.min(start, end) / waterfall.maxScale) * 100;
          const widthPct = Math.max(1.2, (Math.abs(end - start) / waterfall.maxScale) * 100);
          const isPositive = step.deltaM >= 0;
          const isHovered = hoveredId === step.id;

          return (
            <div
              key={step.id}
              onMouseEnter={() => setHoveredId(step.id)}
              onMouseLeave={() => setHoveredId(null)}
              className={`py-2.5 transition-opacity ${isHovered ? 'opacity-100' : 'opacity-90'}`}
            >
              <div className="flex items-center gap-3">
                <span className="inline-flex w-20 shrink-0 items-center gap-1.5 text-[11px] font-medium text-white/60">
                  <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />
                  {meta.badge}
                </span>

                <div className="min-w-0 flex-1">
                  <div className="mb-1.5 flex items-baseline justify-between gap-2">
                    <span className="truncate text-xs font-medium text-white">{step.labelRu}</span>
                    <div className="flex shrink-0 items-center gap-2 font-mono text-[11px] tabular-nums">
                      {!isBase && step.multiplier !== 1 && (
                        <span className="text-[10px] text-white/40">×{step.multiplier.toFixed(2)}</span>
                      )}
                      <span
                        className={`font-medium ${
                          isBase
                            ? 'text-white'
                            : step.deltaM > 0.005
                              ? 'text-emerald-300'
                              : step.deltaM < -0.005
                                ? 'text-amber-300'
                                : 'text-white/45'
                        }`}
                      >
                        {isBase ? fmtM(end) : fmtSignedM(step.deltaM)}
                      </span>
                    </div>
                  </div>

                  <div className="relative h-1.5 w-full rounded-full bg-white/[0.08]">
                    {!isBase && (
                      <div
                        className="absolute top-0 bottom-0 w-px bg-white/30"
                        style={{ left: `${(start / waterfall.maxScale) * 100}%` }}
                      />
                    )}
                    <div
                      className={`absolute top-0 bottom-0 rounded-full ${isPositive ? meta.barPos : meta.barNeg} transition-all duration-300`}
                      style={{ left: `${loPct}%`, width: `${widthPct}%` }}
                    />
                  </div>
                </div>
              </div>

              <p className="mt-1.5 pl-[92px] text-[11px] leading-snug text-white/48">{step.detailRu}</p>
            </div>
          );
        })}

        {/* Final Calibrated Total Row */}
        <div className="flex items-center gap-3 pt-3 pb-1.5">
          <span className="inline-flex w-20 shrink-0 items-center gap-1.5 text-[11px] font-semibold text-white">
            <span className="h-1.5 w-1.5 rounded-full bg-white" />
            Итог
          </span>
          <div className="min-w-0 flex-1">
            <div className="mb-1.5 flex items-baseline justify-between gap-2">
              <span className="text-xs font-semibold text-white">Высота у берега</span>
              <span className="font-mono text-xs font-semibold text-white tabular-nums">{fmtM(waterfall.finalP50)}</span>
            </div>
            <div className="relative h-2 w-full overflow-hidden rounded-full bg-white/[0.10]">
              <div
                className="h-full rounded-full bg-gradient-to-r from-white/90 to-emerald-200 transition-all duration-500"
                style={{ width: `${clamp((waterfall.finalP50 / waterfall.maxScale) * 100, 2, 100)}%` }}
              />
            </div>
            {rawPhysicsHeightM !== undefined && (
              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-white/48 tabular-nums">
                <span>Без поправок: {fmtM(rawPhysicsHeightM)}</span>
                <span>
                  Вклад обучения:{' '}
                  <strong className="text-white/90">
                    {fmtSignedM(bayesianStep ? bayesianStep.deltaM : waterfall.finalP50 - rawPhysicsHeightM)}
                  </strong>
                </span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// 4. DayComparisonChart — Clean Borderless Apple Day Comparison
// ============================================================================

export function DayComparisonChart({ items, className }: DayComparisonChartProps) {
  const maxVal = useMemo(() => {
    let m = 1.0;
    for (const item of items) {
      m = Math.max(m, item.peakHeightM, item.avgHeightM, item.actualAvgM ?? 0);
    }
    return Math.ceil(m * 2) / 2;
  }, [items]);

  if (items.length === 0) {
    return (
      <div className={`flex h-44 items-center justify-center ${GLASS_SURFACE} text-sm text-white/50 ${className ?? ''}`}>
        Недостаточно данных для сравнения по дням
      </div>
    );
  }

  return (
    <div className={`flex flex-col gap-3 ${className ?? ''}`}>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-medium text-white/85">Сравнение с прошлыми днями</span>
        <div className="flex items-center gap-3.5 text-[11px] text-white/50">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-white/85" />
            Средняя
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-white/18" />
            Пик дня
          </span>
          <span className="inline-flex items-center gap-1.5 text-amber-300">
            <span className="inline-block h-2 w-2 rotate-45 bg-amber-300" />
            Факт
          </span>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {items.map((item) => {
          const isToday = item.offsetDays === 0;
          const avgPct = clamp((item.avgHeightM / maxVal) * 100, 4, 100);
          const peakPct = clamp((item.peakHeightM / maxVal) * 100, avgPct, 100);
          const actualPct = item.actualAvgM !== null ? clamp((item.actualAvgM / maxVal) * 100, 4, 100) : null;

          const deltaVal = item.deltaHeightM;
          const deltaLabel = isToday
            ? 'Сегодня'
            : Math.abs(deltaVal) < 0.03
              ? '≈ так же'
              : `${deltaVal > 0 ? '+' : '−'}${Math.abs(deltaVal).toFixed(2)}м`;

          const deltaCls = isToday
            ? 'bg-white/16 text-white'
            : deltaVal > 0.03
              ? 'bg-emerald-400/16 text-emerald-200'
              : deltaVal < -0.03
                ? 'bg-amber-400/16 text-amber-200'
                : 'bg-white/10 text-white/65';

          return (
            <div
              key={`${item.offsetDays}-${item.dateIso}`}
              className={`flex flex-col rounded-2xl p-3.5 transition-colors ${
                isToday
                  ? 'bg-white/[0.09] shadow-[inset_0_0.5px_0_rgba(255,255,255,0.30)]'
                  : 'bg-white/[0.04] shadow-[inset_0_0.5px_0_rgba(255,255,255,0.16)] hover:bg-white/[0.06]'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className={`text-xs font-medium ${isToday ? 'text-white' : 'text-white/75'}`}>{item.labelRu}</span>
                <span className={`rounded-full px-2 py-0.5 font-mono text-[10px] tabular-nums ${deltaCls}`}>{deltaLabel}</span>
              </div>

              <div className="relative my-3 flex h-32 items-end justify-center rounded-xl bg-black/20 px-3 pt-4 pb-2">
                <div className="pointer-events-none absolute inset-x-3 top-1/2 h-px bg-white/[0.06]" />

                <div className="relative flex h-full w-11 items-end justify-center">
                  <div
                    className="absolute bottom-0 w-9 rounded-t-lg bg-white/[0.14] transition-all duration-500"
                    style={{ height: `${peakPct}%` }}
                  />
                  <div
                    className={`relative w-6 rounded-t-md bg-gradient-to-t transition-all duration-500 ${
                      isToday ? 'from-teal-200/80 via-white/90 to-white' : 'from-white/45 via-white/65 to-white/80'
                    }`}
                    style={{ height: `${avgPct}%` }}
                  />
                  {actualPct !== null && (
                    <div
                      className="absolute left-1/2 -translate-x-1/2 translate-y-1/2 transition-all duration-500"
                      style={{ bottom: `${actualPct}%` }}
                      title={`Фактические чекины (${item.actualObsCount}): ${item.actualAvgM?.toFixed(2)} м`}
                    >
                      <div className="h-3.5 w-3.5 rotate-45 rounded-[2px] bg-amber-300 shadow-[0_0_10px_rgba(252,211,77,0.85)]" />
                    </div>
                  )}
                </div>

                <span className="absolute top-1.5 right-2 font-mono text-[10px] text-white/45 tabular-nums">
                  пик {item.peakHeightM.toFixed(1)}м
                </span>
              </div>

              <div className="flex items-baseline justify-between">
                <span className="font-mono text-base font-semibold text-white tabular-nums">
                  {item.avgHeightM.toFixed(2)} <span className="text-xs font-normal text-white/45">м</span>
                </span>
                <span className="font-mono text-[11px] text-white/70 tabular-nums">{item.periodS.toFixed(1)} с</span>
              </div>

              <div className="mt-2 flex items-center justify-between pt-2 font-mono text-[10px] text-white/45 shadow-[inset_0_0.5px_0_rgba(255,255,255,0.08)] tabular-nums">
                <span>{Math.round(item.windKmh)} км/ч</span>
                <span>{item.energyKwM.toFixed(1)} кВт/м</span>
              </div>

              {item.actualObsCount > 0 && item.actualAvgM !== null && (
                <div className="mt-2 flex items-center justify-between rounded-xl bg-amber-400/15 px-2.5 py-1 font-mono text-[10px] text-amber-200 tabular-nums">
                  <span>Факт ({item.actualObsCount})</span>
                  <strong>{item.actualAvgM.toFixed(2)} м</strong>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
