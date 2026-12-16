import type {
  BasinType,
  BeachHourForecast,
  BottomType,
  LiveDataSource,
  ObservedRegime,
  ObservedWind,
  QualityTier,
  RegionId,
  RockType,
  TideState,
  WaveHeightClass,
  WaveRegime,
  WindQuality,
} from '../types/waves';

export const REGION_PILLS: Array<{ id: RegionId | 'all'; labelRu: string; shortRu: string }> = [
  { id: 'all', labelRu: 'Все', shortRu: 'Все' },
  {id:'bali',labelRu:'Бали',shortRu:'Бали'},
  { id: 'phuket', labelRu: 'Пхукет', shortRu: 'Пхукет' },
  { id: 'khaolak_krabi', labelRu: 'Као Лак и Краби', shortRu: 'Краби' },
  { id: 'andaman_islands', labelRu: 'Острова Андамана', shortRu: 'Острова' },
  { id: 'samui_gulf', labelRu: 'Самуи и Панган', shortRu: 'Самуи' },
  { id: 'huahin_west', labelRu: 'Хуахин', shortRu: 'Хуахин' },
  { id: 'east_gulf', labelRu: 'Восток', shortRu: 'Восток' },
];

export const POSTERIOR_WEIGHT_LABELS_RU: Array<{ key: string; labelRu: string; hintRu: string }> = [
  { key: 'bias', labelRu: 'Смещение базы', hintRu: 'Общая систематическая поправка высоты для пляжа' },
  { key: 'exposure', labelRu: 'Открытость берега', hintRu: 'Чувствительность бухты к волнам из открытого моря' },
  { key: 'period', labelRu: 'Период волн', hintRu: 'Усиление длинных волн на мелководье' },
  { key: 'wind', labelRu: 'Ветровая рябь', hintRu: 'Влияние локального прижимного/берегового ветра' },
  { key: 'tide', labelRu: 'Влияние прилива', hintRu: 'Отклик песчаной косы или рифа на фазу прилива' },
  { key: 'sinDir', labelRu: 'Направление волн (sin Δθ)', hintRu: 'Боковая рефракция относительно нормали пляжа' },
  { key: 'cosDir', labelRu: 'Направление волн (cos Δθ)', hintRu: 'Фронтальный заход энергии в створ бухты' },
];

export function formatDegToCompassRu(deg: number): string {
  const dirs = ['С', 'ССВ', 'СВ', 'ВСВ', 'В', 'ВЮВ', 'ЮВ', 'ЮЮВ', 'Ю', 'ЮЮЗ', 'ЮЗ', 'ЗЮЗ', 'З', 'ЗСЗ', 'СЗ', 'ССЗ'];
  const norm = ((deg % 360) + 360) % 360;
  const idx = Math.round(norm / 22.5) % 16;
  return dirs[idx] ?? 'С';
}

export function formatBasinRu(basin: BasinType): string {
  if (basin==='indian')return 'Индийский океан';
  if(basin==='bali_sea')return 'Море Бали';
  if (basin === 'andaman') return 'Андаманское море';
  if (basin === 'gulf_west') return 'Запад Сиамского залива';
  if (basin === 'gulf_east') return 'Восток Сиамского залива';
  return 'Юг Сиамского залива';
}

export function formatBottomTypeRu(bottom: BottomType): string {
  switch (bottom) {
    case 'sand':
      return 'Песчаное дно';
    case 'sandbar':
      return 'Песчаная банка';
    case 'reef':
      return 'Коралловый риф';
    case 'point':
      return 'Прибой у мыса';
    case 'bay':
      return 'Закрытая бухта';
  }
}

/**
 * Pure neutral Apple typography + subtle 6px semantic dot (zero colored borders!).
 * Keeps `colorClass` compatible with ThailandSatelliteMap imports.
 */
export function formatWaveRegimeRu(regime: WaveRegime): {
  label: string;
  short: string;
  dotClass: string;
  colorClass: string;
} {
  switch (regime) {
    case 'glassy':
      return {
        label: 'Гладь / штиль',
        short: 'Штиль',
        dotClass: 'bg-emerald-300',
        colorClass: 'text-white/90 bg-white/10',
      };
    case 'ripple':
      return {
        label: 'Лёгкая рябь',
        short: 'Рябь',
        dotClass: 'bg-sky-300',
        colorClass: 'text-white/90 bg-white/10',
      };
    case 'spilling':
      return {
        label: 'Ровные волны',
        short: 'Волны',
        dotClass: 'bg-emerald-400',
        colorClass: 'text-white bg-white/12',
      };
    case 'plunging':
      return {
        label: 'Крутой прибой',
        short: 'Прибой',
        dotClass: 'bg-amber-400',
        colorClass: 'text-white bg-white/12',
      };
    case 'surging':
      return {
        label: 'Резкий накат',
        short: 'Накат',
        dotClass: 'bg-rose-400',
        colorClass: 'text-white bg-white/12',
      };
    case 'chop':
      return {
        label: 'Ветровая рябь',
        short: 'Рябь',
        dotClass: 'bg-amber-300',
        colorClass: 'text-white/90 bg-white/10',
      };
  }
}

export function formatWindQualityRu(q: WindQuality): { label: string; short: string; toneClass: string } {
  switch (q) {
    case 'offshore':
      return { label: 'От берега', short: 'от берега', toneClass: 'text-white' };
    case 'cross_off':
      return { label: 'Боковой с берега', short: 'с берега под углом', toneClass: 'text-white/90' };
    case 'calm':
      return { label: 'Штиль', short: 'штиль', toneClass: 'text-white/85' };
    case 'cross':
      return { label: 'Боковой', short: 'боковой', toneClass: 'text-white/80' };
    case 'onshore':
      return { label: 'К берегу', short: 'к берегу', toneClass: 'text-white/75' };
  }
}

export function formatTideStateRu(state: TideState): { label: string; arrow: string } {
  switch (state) {
    case 'rising':
      return { label: 'Прилив', arrow: '↑' };
    case 'falling':
      return { label: 'Отлив', arrow: '↓' };
    case 'high_slack':
      return { label: 'Пик прилива', arrow: '▲' };
    case 'low_slack':
      return { label: 'Пик отлива', arrow: '▼' };
  }
}

export function formatHeightClassRu(cls: WaveHeightClass): string {
  switch (cls) {
    case 'flat':
      return 'Штиль (до 0,25 м)';
    case 'small':
      return 'Рябь (0,25–0,6 м)';
    case 'moderate':
      return 'Средние (0,6–1,2 м)';
    case 'large':
      return 'Большие (1,2–2 м)';
    case 'heavy':
      return 'Шторм (2.0+ м)';
  }
}

export function formatObservedRegimeRu(r: ObservedRegime): string {
  switch (r) {
    case 'glassy':
      return 'Гладь';
    case 'clean_swell':
      return 'Ровные волны';
    case 'choppy':
      return 'Неровные волны';
    case 'shorebreak':
      return 'Сильный прибой';
  }
}

export function formatObservedWindRu(w: ObservedWind): string {
  switch (w) {
    case 'calm':
      return 'Тихо';
    case 'breeze':
      return 'Бриз';
    case 'strong':
      return 'Сильный ветер';
  }
}

export function formatDataSourceMeta(source: LiveDataSource): {
  labelRu: string;
  shortRu: string;
  dotClass: string;
} {
  if (source === 'open_meteo_live') {
    return {
      labelRu: 'Open-Meteo Live',
      shortRu: 'Live',
      dotClass: 'bg-emerald-400',
    };
  }
  if (source === 'cached_live') {
    return {
      labelRu: 'Open-Meteo Кеш',
      shortRu: 'Кеш',
      dotClass: 'bg-white/80',
    };
  }
  return {
    labelRu: 'Сезонная оценка без актуальных данных',
    shortRu: 'Офлайн',
    dotClass: 'bg-amber-400',
  };
}

export function formatBangkokTime(iso: string,bali=iso.endsWith('+08:00')): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '--:--';
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone: bali?'Asia/Makassar':'Asia/Bangkok',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

export function formatBangkokDateTime(iso: string, referenceNowIso?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;

  const fmtDay = (d: Date) =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone: iso.endsWith('+08:00')?'Asia/Makassar':'Asia/Bangkok',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(d);

  const now = referenceNowIso ? new Date(referenceNowIso) : new Date();
  const targetDay = fmtDay(date);
  const todayDay = fmtDay(now);
  const yesterday = new Date(now.getTime() - 86_400_000);
  const tomorrow = new Date(now.getTime() + 86_400_000);

  const timeStr = formatBangkokTime(iso);

  if (targetDay === todayDay) return `Сегодня, ${timeStr}`;
  if (targetDay === fmtDay(yesterday)) return `Вчера, ${timeStr}`;
  if (targetDay === fmtDay(tomorrow)) return `Завтра, ${timeStr}`;

  const dateStr = new Intl.DateTimeFormat('ru-RU', {
    timeZone: iso.endsWith('+08:00')?'Asia/Makassar':'Asia/Bangkok',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(date);

  return `${dateStr.charAt(0).toUpperCase()}${dateStr.slice(1)}, ${timeStr}`;
}

export function formatBangkokShortDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone: iso.endsWith('+08:00')?'Asia/Makassar':'Asia/Bangkok',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

export function forecastHalfSpreadM(f: BeachHourForecast): number {
  return Math.max(0.04, (f.p90M - f.p10M) * 0.5);
}

export function waveEnergyDotClass(heightM: number): string {
  if (heightM >= 1.8) return 'bg-rose-400';
  if (heightM >= 1.15) return 'bg-amber-400';
  if (heightM >= 0.45) return 'bg-emerald-400';
  return 'bg-white/65';
}

export function formatQualityTierRu(tier: QualityTier): string {
  switch (tier) {
    case 'auto':
      return 'Авто';
    case 'ultra':
      return 'Ультра';
    case 'high':
      return 'Высокий';
    case 'balanced':
      return 'Баланс';
    case 'eco':
      return 'Эко';
  }
}

export function formatRockTypeRu(rock: RockType): string {
  switch (rock) {
    case 'granite_boulders':
      return 'Гранитные валуны';
    case 'limestone_karst':
      return 'Известняковый карст';
    case 'volcanic_basalt':
      return 'Базальтовые скалы';
    case 'coral_shelf':
      return 'Коралловый риф';
    case 'sand_spit':
      return 'Песчаная коса';
  }
}
