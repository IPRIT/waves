/**
 * WAVEORBIS — Bilingual (RU + EN) Community Surf & Beach Chat Signal Parser
 * Parses real-world Telegram / WhatsApp / beach-chat messages into structured ground-truth
 * observations ready for direct Bayesian Kalman assimilation.
 */

import type {
  BeachProfile,
  CheckInInput,
  ObservedRegime,
  ObservedWind,
  ParsedCommunitySignal,
  SampleCommunitySignal,
  WaveHeightClass,
} from '../types/waves';

export const HEIGHT_CLASS_MIDPOINTS_M: Record<WaveHeightClass, number> = {
  flat: 0.12,
  small: 0.42,
  moderate: 0.88,
  large: 1.58,
  heavy: 2.35,
};

export const HEIGHT_CLASS_LABELS_RU: Record<WaveHeightClass, string> = {
  flat: 'Штиль (<0.25 м)',
  small: 'Рябь / малые (0.25–0.6 м)',
  moderate: 'Средние (0.6–1.2 м)',
  large: 'Большие (1.2–2.0 м)',
  heavy: 'Шторм (2.0+ м)',
};

export function classifyWaveHeight(heightM: number): WaveHeightClass {
  if (heightM < 0.25) return 'flat';
  if (heightM < 0.6) return 'small';
  if (heightM < 1.2) return 'moderate';
  if (heightM < 2.0) return 'large';
  return 'heavy';
}

/**
 * Curated realistic community reports (clearly labeled as demo examples for 1-click parser testing).
 */
export const SAMPLE_COMMUNITY_SIGNALS: SampleCommunitySignal[] = [
  {
    id: 'sample-kata-clean',
    authorLabel: 'Демо · Чат сёрферов Пхукета',
    channelLabel: 'Telegram-пример',
    timestampHintRu: 'Только что',
    text: 'На Кате сейчас около 1.1м, ровные волны, ветра почти нет, отличный сёрф на приливе!',
  },
  {
    id: 'sample-chaweng-storm',
    authorLabel: 'Демо · Самуи Погода & Пляжи',
    channelLabel: 'Telegram-пример',
    timestampHintRu: '12 мин назад',
    text: 'Чавенг штормит 1.8м, сильный ветер в берег, каша и красные флаги, купаться опасно.',
  },
  {
    id: 'sample-naiharn-glass',
    authorLabel: 'Демо · Найхарн Локалы',
    channelLabel: 'Telegram-пример',
    timestampHintRu: '25 мин назад',
    text: 'Найхарн полный штиль, вода как зеркало, гладь без ветра — идеально для купания.',
  },
  {
    id: 'sample-surin-shorebreak',
    authorLabel: 'Демо · Пхукет Пляжи Live',
    channelLabel: 'Telegram-пример',
    timestampHintRu: '40 мин назад',
    text: 'На Сурине жёсткий прибой ~1.4м, закрывает на берегу, сильный тягун, вода мутная.',
  },
  {
    id: 'sample-memories-en',
    authorLabel: 'Demo · Khao Lak Surf Check',
    channelLabel: 'Chat example',
    timestampHintRu: '1 ч назад',
    text: 'Memories Beach waist to chest high 3-4ft clean swell, light offshore breeze, super fun!',
  },
];

/**
 * Explicit alias stems mapping colloquial Russian/English spellings & declensions
 * onto canonical English beach name keywords (so matching works regardless of exact slug format).
 */
const ALIAS_PATTERNS: Array<{ canonicalKeywords: string[]; aliases: string[] }> = [
  // Phuket (ordered specific-first, e.g. Kata Noi before Kata)
  { canonicalKeywords: ['kata noi', 'ката ной'], aliases: ['ката ной', 'кате ной', 'катаной', 'kata noi', 'katanoi'] },
  { canonicalKeywords: ['kata', 'ката'], aliases: ['ката бич', 'на кате', 'ката', 'кате', 'кату', 'каты', 'kata'] },
  { canonicalKeywords: ['karon', 'карон'], aliases: ['карон', 'кароне', 'карона', 'karon'] },
  { canonicalKeywords: ['kalim', 'калим'], aliases: ['калим', 'калиме', 'калим риф', 'kalim'] },
  { canonicalKeywords: ['patong', 'патонг'], aliases: ['патонг', 'патонге', 'патонга', 'patong'] },
  { canonicalKeywords: ['kamala', 'камала'], aliases: ['камала', 'камале', 'камалу', 'kamala'] },
  { canonicalKeywords: ['surin', 'сурин'], aliases: ['сурин', 'сурине', 'сурина', 'surin'] },
  { canonicalKeywords: ['bang tao', 'банг тао'], aliases: ['банг тао', 'бангтао', 'банг-тао', 'bang tao', 'bangtao'] },
  { canonicalKeywords: ['nai harn', 'най харн'], aliases: ['найхарн', 'най харн', 'най-харн', 'найхарне', 'най харне', 'nai harn', 'naiharn'] },
  { canonicalKeywords: ['nai yang', 'най янг'], aliases: ['най янг', 'найянг', 'най-янг', 'най янге', 'nai yang', 'naiyang'] },
  { canonicalKeywords: ['mai khao', 'май кхао'], aliases: ['май кхао', 'майкхао', 'май као', 'майкао', 'mai khao', 'maikhao'] },

  // Khao Lak & Krabi
  { canonicalKeywords: ['memories', 'pakarang', 'меморис'], aliases: ['меморис', 'мемориз', 'мемори', 'пакаранг', 'memories', 'pakarang'] },
  { canonicalKeywords: ['nang thong', 'нанг тонг'], aliases: ['нанг тонг', 'нангтонг', 'као лак', 'nang thong', 'nangthong'] },
  { canonicalKeywords: ['bang niang', 'банг нианг'], aliases: ['банг нианг', 'бангнианг', 'bang niang', 'bangniang'] },
  { canonicalKeywords: ['railay', 'рейли'], aliases: ['рейли', 'рейлей', 'рэйли', 'railay'] },
  { canonicalKeywords: ['ao nang', 'ао нанг'], aliases: ['ао нанг', 'аонанг', 'ао-нанг', 'краби', 'ao nang', 'aonang'] },
  { canonicalKeywords: ['lanta', 'klong dao', 'kantiang', 'ланта'], aliases: ['ко ланта', 'ланта', 'ланте', 'клонг дао', 'кантианг', 'lanta', 'klong dao', 'kantiang'] },

  // Andaman Islands
  { canonicalKeywords: ['phi phi', 'loh dalum', 'пхи'], aliases: ['пхи-пхи', 'пхи пхи', 'пи-пи', 'пипи', 'ло далум', 'phi phi', 'phiphi', 'loh dalum'] },
  { canonicalKeywords: ['lipe', 'липе'], aliases: ['ко липе', 'липе', 'koh lipe', 'lipe'] },
  { canonicalKeywords: ['yao yai', 'loh paret', 'яо яй'], aliases: ['яо яй', 'яояй', 'ло парет', 'yao yai', 'loh paret'] },

  // Samui Archipelago
  { canonicalKeywords: ['chaweng', 'чавенг'], aliases: ['чавенг', 'чавенге', 'чавенга', 'chaweng'] },
  { canonicalKeywords: ['lamai', 'ламай'], aliases: ['ламай', 'ламае', 'ламаи', 'lamai'] },
  { canonicalKeywords: ['bophut', 'бопхут'], aliases: ['бопхут', 'бопут', 'бопхуте', 'bophut', 'bo phut'] },
  { canonicalKeywords: ['maenam', 'мэнам'], aliases: ['мэнам', 'менам', 'маенам', 'мэнаме', 'maenam', 'mae nam'] },
  { canonicalKeywords: ['lipa noi', 'липа ной'], aliases: ['липа ной', 'липаной', 'lipa noi', 'lipanoi'] },
  { canonicalKeywords: ['haad rin', 'хаад рин'], aliases: ['хаад рин', 'хад рин', 'хадрин', 'haad rin', 'haadrin'] },
  { canonicalKeywords: ['thong nai pan', 'тонг най пан'], aliases: ['тонг най пан', 'тонгнайпан', 'thong nai pan'] },
  { canonicalKeywords: ['srithanu', 'шритану'], aliases: ['шритану', 'сритану', 'панган', 'srithanu', 'sri thanu'] },
  { canonicalKeywords: ['sairee', 'tao', 'сайри'], aliases: ['сайри', 'саири', 'ко тао', 'тао', 'sairee', 'koh tao'] },

  // West Gulf / Hua Hin
  { canonicalKeywords: ['hua hin', 'хуахин'], aliases: ['хуа хин', 'хуахин', 'хуахине', 'хуа хине', 'hua hin', 'huahin'] },
  { canonicalKeywords: ['cha-am', 'cha am', 'ча-ам'], aliases: ['ча-ам', 'ча ам', 'чаам', 'чааме', 'cha-am', 'cha am', 'chaam'] },
  { canonicalKeywords: ['prachuap', 'ao manao', 'прачуап'], aliases: ['прачуап', 'ао манао', 'prachuap', 'ao manao'] },

  // East & South Gulf
  { canonicalKeywords: ['white sand', 'вайт сэнд'], aliases: ['вайт сэнд', 'вайт сенд', 'белый песок', 'ко чанг', 'white sand', 'koh chang'] },
  { canonicalKeywords: ['lonely', 'лонли'], aliases: ['лонли бич', 'лонли', 'lonely beach', 'lonely'] },
  { canonicalKeywords: ['samet', 'sai kaew', 'самет'], aliases: ['ко самет', 'самет', 'самете', 'сай кео', 'samet', 'sai kaew'] },
  { canonicalKeywords: ['rayong', 'mae ramphueng', 'районг'], aliases: ['районг', 'районге', 'мэ рампынг', 'rayong', 'mae ramphueng'] },
  { canonicalKeywords: ['jomtien', 'джомтьен'], aliases: ['джомтьен', 'джомтьене', 'паттайя', 'паттайе', 'jomtien', 'pattaya'] },
  { canonicalKeywords: ['songkhla', 'samila', 'сонгкхла'], aliases: ['сонгкхла', 'сонкхла', 'самила', 'songkhla', 'samila'] },
];

function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/['"`«»()[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsToken(normalized: string, phrase: string): boolean {
  const escaped = escapeRegExp(phrase);
  const re = new RegExp(`(^|[^a-zа-я0-9])${escaped}($|[^a-zа-я0-9])`, 'i');
  return re.test(normalized);
}

function matchBeachesInText(
  normalized: string,
  beaches: BeachProfile[],
): Array<{ beachId: string; beachNameRu: string; confidence01: number; matchedSpanLength: number }> {
  const scored = new Map<
    string,
    { beachId: string; beachNameRu: string; confidence01: number; matchedSpanLength: number }
  >();

  const recordMatch = (beach: BeachProfile, confidence01: number, spanLen: number) => {
    const prev = scored.get(beach.id);
    if (!prev || spanLen > prev.matchedSpanLength || confidence01 > prev.confidence01) {
      scored.set(beach.id, {
        beachId: beach.id,
        beachNameRu: beach.nameRu,
        confidence01,
        matchedSpanLength: spanLen,
      });
    }
  };

  // 1) Direct matching against live beach list names/ids
  for (const beach of beaches) {
    const ruNorm = normalizeText(beach.nameRu);
    const enNorm = normalizeText(beach.nameEn);
    const idNorm = normalizeText(beach.id.replace(/[_-]/g, ' '));

    if (ruNorm.length >= 3 && containsToken(normalized, ruNorm)) {
      recordMatch(beach, 0.96, ruNorm.length);
    }
    if (enNorm.length >= 3 && containsToken(normalized, enNorm)) {
      recordMatch(beach, 0.96, enNorm.length);
    }
    if (idNorm.length >= 3 && containsToken(normalized, idNorm)) {
      recordMatch(beach, 0.92, idNorm.length);
    }

    // Stem match for single-word Russian beach names (e.g. "Карон" -> "Кароне")
    const ruFirstWord = ruNorm.split(' ')[0];
    if (ruFirstWord.length >= 4) {
      const stem = ruFirstWord.slice(0, -1);
      const stemRe = new RegExp(`(^|[^а-я])${escapeRegExp(stem)}[а-я]{0,3}($|[^а-я])`, 'i');
      if (stemRe.test(normalized)) {
        // Avoid matching short single word "ката" if "ката ной" matched with longer span
        recordMatch(beach, ruNorm.includes(' ') ? 0.72 : 0.88, stem.length);
      }
    }
  }

  // 2) Curated bilingual alias table
  for (const entry of ALIAS_PATTERNS) {
    let bestAliasLen = 0;
    for (const alias of entry.aliases) {
      if (containsToken(normalized, alias) && alias.length > bestAliasLen) {
        bestAliasLen = alias.length;
      }
    }
    if (bestAliasLen === 0) continue;

    // Resolve target beach from provided BeachProfile[], preferring exact match / shortest name
    // so e.g. 'kata' always maps to 'Kata' and never to 'Kata Noi' even if array order changes.
    const candidates = beaches.filter((b) => {
      const haystack = normalizeText(`${b.id.replace(/[_-]/g, ' ')} ${b.nameEn} ${b.nameRu}`);
      return entry.canonicalKeywords.some((kw) => containsToken(haystack, kw) || haystack.includes(kw));
    });
    if (candidates.length > 0) {
      candidates.sort((a, b) => {
        const aExact = entry.canonicalKeywords.some(
          (kw) => normalizeText(a.nameEn) === kw || normalizeText(a.nameRu) === kw,
        )
          ? 0
          : 1;
        const bExact = entry.canonicalKeywords.some(
          (kw) => normalizeText(b.nameEn) === kw || normalizeText(b.nameRu) === kw,
        )
          ? 0
          : 1;
        if (aExact !== bExact) return aExact - bExact;
        return a.nameEn.length - b.nameEn.length;
      });
      recordMatch(candidates[0], 0.94, bestAliasLen + 2);
    }
  }

  // Remove shorter substring false-positives (e.g. "Ката" when "Ката Ной" was explicitly written)
  const list = Array.from(scored.values()).sort(
    (a, b) => b.matchedSpanLength - a.matchedSpanLength || b.confidence01 - a.confidence01,
  );

  if (list.length > 1) {
    const filtered: typeof list = [];
    for (const item of list) {
      const itemNorm = normalizeText(item.beachNameRu);
      const subsumed = filtered.some((kept) => {
        const keptNorm = normalizeText(kept.beachNameRu);
        return keptNorm.includes(itemNorm) && kept.matchedSpanLength > item.matchedSpanLength;
      });
      if (!subsumed) {
        filtered.push(item);
      }
    }
    return filtered;
  }

  return list;
}

function extractHeightEstimate(normalized: string): {
  heightM: number;
  heightClass: WaveHeightClass;
  explicit: boolean;
  confidenceBoost: number;
} {
  // 1) Explicit range in meters: e.g. "0.8-1.2м", "от 1 до 1.5 м", "1,0 - 1,4 m"
  const meterRange = normalized.match(
    /(?:от\s+)?(\d+(?:[.,]\d+)?)\s*(?:-|–|—|до|to)\s*(\d+(?:[.,]\d+)?)\s*(?:м(?:етр[а-я]*)?|m(?:eters?)?)(?![а-яa-z])/i,
  );
  if (meterRange) {
    const a = Number.parseFloat(meterRange[1].replace(',', '.'));
    const b = Number.parseFloat(meterRange[2].replace(',', '.'));
    if (Number.isFinite(a) && Number.isFinite(b) && b <= 8) {
      const mid = Math.round(((a + b) / 2) * 100) / 100;
      return { heightM: mid, heightClass: classifyWaveHeight(mid), explicit: true, confidenceBoost: 0.25 };
    }
  }

  // 2) Single explicit meter measurement: e.g. "1.8м", "~1.1 м", "2 метра", "0.5m"
  const meterSingle = normalized.match(
    /(?:~|около\s+|до\s+|под\s+)?(\d+(?:[.,]\d+)?)\s*(?:м(?:етр[а-я]*)?|m(?:eters?)?)(?![а-яa-z])/i,
  );
  if (meterSingle) {
    const v = Number.parseFloat(meterSingle[1].replace(',', '.'));
    if (Number.isFinite(v) && v >= 0 && v <= 8) {
      const rounded = Math.round(v * 100) / 100;
      return {
        heightM: rounded,
        heightClass: classifyWaveHeight(rounded),
        explicit: true,
        confidenceBoost: 0.24,
      };
    }
  }

  // 3) Centimeters: e.g. "50-70 см", "80cm"
  const cmRange = normalized.match(
    /(\d{2,3})\s*(?:-|–|до|to)\s*(\d{2,3})\s*(?:см|cm)(?![а-яa-z])/i,
  );
  if (cmRange) {
    const midM = Math.round((((Number(cmRange[1]) + Number(cmRange[2])) / 2) / 100) * 100) / 100;
    return { heightM: midM, heightClass: classifyWaveHeight(midM), explicit: true, confidenceBoost: 0.24 };
  }
  const cmSingle = normalized.match(/(\d{2,3})\s*(?:см|cm)(?![а-яa-z])/i);
  if (cmSingle) {
    const valM = Math.round((Number(cmSingle[1]) / 100) * 100) / 100;
    return { heightM: valM, heightClass: classifyWaveHeight(valM), explicit: true, confidenceBoost: 0.22 };
  }

  // 4) Feet (surf reports): e.g. "3-4ft", "2-3 фута", "5 ft"
  const ftRange = normalized.match(
    /(\d+(?:[.,]\d+)?)\s*(?:-|–|до|to)\s*(\d+(?:[.,]\d+)?)\s*(?:ft|feet|фут[а-я]*)(?![а-яa-z])/i,
  );
  if (ftRange) {
    const a = Number.parseFloat(ftRange[1].replace(',', '.'));
    const b = Number.parseFloat(ftRange[2].replace(',', '.'));
    const midM = Math.round(((a + b) / 2) * 0.3048 * 100) / 100;
    return { heightM: midM, heightClass: classifyWaveHeight(midM), explicit: true, confidenceBoost: 0.23 };
  }
  const ftSingle = normalized.match(/(\d+(?:[.,]\d+)?)\s*(?:ft|feet|фут[а-я]*)(?![а-яa-z])/i);
  if (ftSingle) {
    const valM = Math.round(Number.parseFloat(ftSingle[1].replace(',', '.')) * 0.3048 * 100) / 100;
    return { heightM: valM, heightClass: classifyWaveHeight(valM), explicit: true, confidenceBoost: 0.22 };
  }

  // 5) Idiomatic surf/Russian height references
  const idiomChecks: Array<{ re: RegExp; heightM: number; explicit: boolean }> = [
    { re: /(полторашк|полтора\s+метр|по\s+плеч|shoulder\s*high)/i, heightM: 1.48, explicit: true },
    { re: /(пол\s*метр|полметра|по\s+колен|knee\s*high)/i, heightM: 0.5, explicit: true },
    {
      re: /(около\s+метра|под\s+метр|(?:^|[^а-яa-z0-9])метр(?:а|ов)?(?=$|[^а-яa-z0-9])|по\s+пояс|waist\s*high)/i,
      heightM: 0.98,
      explicit: true,
    },
    { re: /(по\s+грудь|chest\s*high)/i, heightM: 1.22, explicit: true },
    { re: /(в\s+рост|по\s+голов|выше\s+головы|head\s*high|overhead)/i, heightM: 1.85, explicit: true },
    { re: /(по\s+щиколот|ankle)/i, heightM: 0.22, explicit: true },
  ];
  for (const item of idiomChecks) {
    if (item.re.test(normalized)) {
      return {
        heightM: item.heightM,
        heightClass: classifyWaveHeight(item.heightM),
        explicit: item.explicit,
        confidenceBoost: 0.18,
      };
    }
  }

  // 6) Qualitative intensity keywords
  if (/(шторм|огромн|жесть|смывает|massive|huge|storm)/i.test(normalized)) {
    return { heightM: 2.25, heightClass: 'heavy', explicit: false, confidenceBoost: 0.12 };
  }
  if (/(больш\w*\s+волн|высок\w*\s+волн|мощн\w*|сильн\w*\s+(?:волн|прибой)|качает\s+сильн|pumping|solid\s+swell|big\s+waves)/i.test(normalized)) {
    return { heightM: 1.55, heightClass: 'large', explicit: false, confidenceBoost: 0.12 };
  }
  if (/(полн\w*\s+штиль|штиль|гладь|зеркал|волн\s+нет|нет\s+волн|плоско|озер\w*|flat|glassy|mirror|no\s+waves|calm\s+sea)/i.test(normalized)) {
    return { heightM: 0.1, heightClass: 'flat', explicit: false, confidenceBoost: 0.14 };
  }
  if (/(рябь|маленьк\w*|небольш\w*|мелк\w*|слаб\w*\s+волн|чуть\s+качает|ripple|small\s+waves|tiny)/i.test(normalized)) {
    return { heightM: 0.4, heightClass: 'small', explicit: false, confidenceBoost: 0.11 };
  }
  if (/(средн\w*|хорош\w*\s+волн|свелл|катабельн|катит|рабоч\w*\s+волн|fun\s+waves|surfable|swell)/i.test(normalized)) {
    return { heightM: 0.88, heightClass: 'moderate', explicit: false, confidenceBoost: 0.1 };
  }

  return { heightM: 0.55, heightClass: 'small', explicit: false, confidenceBoost: 0 };
}

function extractRegime(normalized: string, heightClass: WaveHeightClass): ObservedRegime {
  if (
    /(шорбрейк|жестк\w*\s+прибой|закрывает\s+на\s+берег|долбит\s+в\s+берег|клозаут|closeout|shorebreak|dumping|смывает)/i.test(
      normalized,
    )
  ) {
    return 'shorebreak';
  }
  if (
    /(чоп|каша|рван\w*|барашк|шторм|ветер\s+в\s+берег|оншор|chop|choppy|messy|blown\s*out|onshore)/i.test(
      normalized,
    )
  ) {
    return 'choppy';
  }
  if (/(гладь|зеркал|штиль|стекл|glass|glassy|mirror|flat)/i.test(normalized)) {
    return 'glassy';
  }
  if (
    /(ровн\w*|чист\w*\s+свелл|свелл|оффшор|длинн\w*\s+период|clean|swell|offshore|groomed|lined\s*up)/i.test(
      normalized,
    )
  ) {
    return 'clean_swell';
  }
  if (heightClass === 'flat') return 'glassy';
  if (heightClass === 'heavy') return 'choppy';
  return 'clean_swell';
}

function extractWind(normalized: string): ObservedWind {
  if (
    /(сильн\w*\s+вет|шторм|раздувает|порыв|сдувает|ураган|strong\s+wind|gale|gusty|blown\s*out|very\s+windy)/i.test(
      normalized,
    )
  ) {
    return 'strong';
  }
  if (
    /(ветра\s+(?:почти\s+)?нет|без\s+ветра|нет\s+ветра|полн\w*\s+штиль|тихо|no\s+wind|dead\s+calm|windless)/i.test(
      normalized,
    )
  ) {
    return 'calm';
  }
  if (
    /(ветер|бриз|поддувает|ветерок|оншор|оффшор|breeze|wind|windy|onshore|offshore)/i.test(
      normalized,
    )
  ) {
    return 'breeze';
  }
  return 'calm';
}

function extractTags(normalized: string): string[] {
  const tags: string[] = [];
  const rules: Array<{ re: RegExp; tag: string }> = [
    { re: /(риф|камн|коралл|reef|rocks)/i, tag: 'Риф на отливе' },
    { re: /(тягун|течени|уносит|обратн\w*\s+теч|rip\s*current|rip\b|undertow)/i, tag: 'Тягун' },
    { re: /(мутн|грязн|песок\s+поднял|murky|brown\s+water)/i, tag: 'Мутная вода' },
    { re: /(дожд|ливень|шквал|гроз|rain|squall|storm)/i, tag: 'Дождь / шквал' },
    { re: /(красн[а-я]*\s+флаг|купаться\s+опасн|закрыт\w*\s+пляж|red\s*flag|no\s+swim)/i, tag: 'Красные флаги' },
    { re: /(шорбрейк|прибой|закрывает\s+на\s+берег|shorebreak|dumping)/i, tag: 'Шорбрейк' },
    { re: /(отличн\w*\s+серф|супер\s+серф|катаем|хорош\w*\s+серф|fun\s+surf|super\s+fun|pumping)/i, tag: 'Отличный сёрф' },
    { re: /(идеальн\w*\s+для\s+купан|супер\s+купать|спокойн\w*\s+море|great\s+for\s+swim|glass)/i, tag: 'Идеально для купания' },
    { re: /(медуз|планктон|jellyfish)/i, tag: 'Медузы / планктон' },
  ];

  for (const rule of rules) {
    if (rule.re.test(normalized)) {
      tags.push(rule.tag);
    }
  }
  return tags;
}

const REGIME_LABELS_RU: Record<ObservedRegime, string> = {
  glassy: 'гладь',
  clean_swell: 'ровные волны',
  choppy: 'ветровая рябь',
  shorebreak: 'жёсткий прибой',
};

const WIND_LABELS_RU: Record<ObservedWind, string> = {
  calm: 'почти нет ветра',
  breeze: 'умеренный бриз',
  strong: 'сильный ветер',
};

/**
 * Parses an arbitrary Russian or English surf/beach chat report into a structured
 * signal ready for Bayesian calibration.
 */
export function parseCommunitySignal(
  text: string,
  beaches: BeachProfile[],
): ParsedCommunitySignal {
  const trimmed = text.trim();
  const normalized = normalizeText(trimmed);

  const matchedRaw = matchBeachesInText(normalized, beaches);
  const matchedBeaches = matchedRaw.map(({ beachId, beachNameRu, confidence01 }) => ({
    beachId,
    beachNameRu,
    confidence01,
  }));

  const primary = matchedBeaches[0] ?? null;
  const heightInfo = extractHeightEstimate(normalized);
  const regime = extractRegime(normalized, heightInfo.heightClass);
  const wind = extractWind(normalized);
  const tags = extractTags(normalized);

  const baseConfidence = primary ? 0.45 + primary.confidence01 * 0.25 : 0.2;
  const tagBoost = Math.min(0.08, tags.length * 0.03);
  const confidence01 = Math.min(0.97, Math.round((baseConfidence + heightInfo.confidenceBoost + tagBoost) * 100) / 100);

  const summaryParts: string[] = [];
  if (primary) {
    summaryParts.push(primary.beachNameRu);
  } else {
    summaryParts.push('Пляж не распознан');
  }
  summaryParts.push(`~${heightInfo.heightM.toFixed(2)} м (${REGIME_LABELS_RU[regime]})`);
  summaryParts.push(WIND_LABELS_RU[wind]);
  if (tags.length > 0) {
    summaryParts.push(tags.slice(0, 2).join(', '));
  }

  // A named beach alone has no observational value. Avoid silently
  // treating a greeting, a wind report, or a flag as a wave measurement.
  const checkInPayload: CheckInInput | null = primary && heightInfo.confidenceBoost>0 && heightInfo.heightM<=6
    ? {
        beachId: primary.beachId,
        heightClass: heightInfo.heightClass,
        observedHeightM: heightInfo.heightM,
        regime,
        wind,
        tags,
        rawMessage: trimmed,
        source: 'community_signal',
      }
    : null;

  return {
    rawMessage: trimmed,
    matchedBeaches,
    primaryBeachId: primary?.beachId ?? null,
    primaryBeachNameRu: primary?.beachNameRu ?? null,
    heightClass: heightInfo.heightClass,
    estimatedHeightM: heightInfo.heightM,
    explicitHeightFound: heightInfo.explicit,
    regime,
    wind,
    tags,
    confidence01,
    summaryRu: summaryParts.join(' · '),
    checkInPayload,
  };
}
