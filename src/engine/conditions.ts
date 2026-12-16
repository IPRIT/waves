import type { WaveRegime, WindQuality, BeachHourForecast, LiveDataSource, BeachPosterior } from '../types/waves';

const winds: Record<WindQuality, string> = {
  offshore: 'от берега',
  cross_off: 'вдоль берега в сторону моря',
  cross: 'вдоль берега',
  onshore: 'к берегу',
  calm: 'слабый',
};

// Describe what a person on the beach can see. A wave forecast cannot tell
// whether a lifeguard has raised a flag or whether swimming is safe.
export function describeConditions(
  height: number, period: number, regime: WaveRegime, wind: WindQuality, speed: number, ripRisk: number,
) {
  function title() {
    if (height >= 6) return 'Экстремальные волны';
    if (height >= 2) return 'Очень сильный прибой';
    if (height >= 1.2) return 'Сильный прибой';
    if (height < 0.05 && wind === 'calm') return 'Штиль';
    if (height < 0.25) return regime === 'glassy' ? 'Почти без волн' : 'Лёгкая рябь';
    if (regime === 'chop') return 'Короткие неровные волны';
    if (height < 0.6) return 'Небольшие волны';
    if (regime === 'plunging') return 'Крутые волны';
    if (regime === 'surging') return 'Сильный накат';
    return 'Умеренные волны';
  }

  const wave = height < 0.05 ? 'У берега почти нет волн.'
    : `У берега около ${height.toFixed(height < 0.3 ? 2 : 1).replace('.', ',')} м. Между гребнями примерно ${Math.round(period)} с.`;
  const breeze = wind === 'calm' ? 'Ветер слабый.' : `Ветер ${winds[wind]}, ${Math.round(speed)} км/ч.`;
  return {
    verdictTitleRu: title(),
    verdictSummaryRu: `${wave} ${breeze}${ripRisk >= 0.55 ? ' Возможны сильные обратные течения.' : ''}`,
  };
}


export type SwimTone = 'caution' | 'avoid' | 'low' | 'unknown';
export interface SwimSummary {tone:SwimTone; title:string; note:string}

/** Conservative qualitative guide, never a calibrated probability of safety. */
export function swimming(f: BeachHourForecast, source:LiveDataSource, simulation=false):SwimSummary {
  if(simulation&&f.tsunami)return {tone:'unknown',title:'Симуляция цунами',note:'Границы затопления условны'};
  if(simulation)return {tone:'unknown',title:'Симуляция',note:'Параметры заданы вручную'};
  if(source==='physical_fallback'||f.raw.incomplete)return {
    tone:'unknown',title:'Нет полной сводки',note:'Для купания уточните условия на месте',
  };
  if(f.solarElevationDeg!==undefined&&f.solarElevationDeg<-.83)return {
    tone:'avoid',title:'Лучше не купаться',note:'Уже темно, прибой и течения плохо видны',
  };
  if((f.raw.weatherCode??0)>=95) return {
    tone:'avoid',title:'Лучше не купаться',note:'По прогнозу гроза',
  };
  if(f.raw.windGustsKmh>=65||f.raw.precipitationMm>12||f.raw.windSpeedKmh>=42)return {
    tone:'avoid',title:'Лучше не купаться',note:'Сильный ветер или ливень',
  };
  if(f.p50M>=1.15 || f.ripRisk01>=.58 || f.p90M>=2)return {
    tone:'avoid',title:'Лучше не купаться',note:f.ripRisk01>=.58?'Возможны сильные обратные течения':'Сильный прибой',
  };
  if(f.raw.missingGust)return {tone:'unknown',title:'Нет полной сводки',note:'Нет данных о порывах ветра'};
  if(f.raw.trackedSwell)return {tone:'caution',title:'Купание с осторожностью',note:'Направление волн меняется, проверьте прибой на месте'};
  if(f.p50M>=.55||f.p90M>=.9||f.raw.windGustsKmh>=38||f.swimSafety01<.73)return {
    tone:'caution',title:'Купание с осторожностью',
    note:f.raw.windGustsKmh>=38 ? `Порывы до ${Math.round(f.raw.windGustsKmh)} км/ч${f.p90M>=.9?' и резкий прибой':''}`
      : f.regime==='plunging'||f.regime==='surging' ? 'Волны резко разбиваются у берега'
      : f.p90M>=.9 ? 'Возможны серии крупных волн' : 'Уточните условия у спасателей',
  };
  return {tone:'low',title:'По прогнозу море спокойное',note:'Проверьте флаг у спасателей'};
}

export function currentHazard(posterior?:BeachPosterior, now=Date.now()):SwimSummary|undefined{
  const report=posterior?.history.find(o=>{
    const minutes=(now-Date.parse(o.timestampIso))/60000;
    return o.source==='user_checkin'&&minutes>=0&&minutes<=60&&
      (o.tags.includes('Красные флаги')||o.tags.includes('Обратное течение'));
  });
  if(!report)return;
  return {tone:'avoid',title:'Не входите в воду',
    note:report.tags.includes('Красные флаги')?'Ваша отметка о красном флаге':'Вы отметили обратное течение'};
}

export function quieterHours(timeline:BeachHourForecast[],now:number) {
  // Compare only contiguous daylight hours with actual meteorological coverage.
  let score=Infinity;
  let best=-1;
  for(let i=now;i<=Math.min(now+31,timeline.length-3);i++){
    const slot=timeline.slice(i,i+3);
    const start=(new Date(slot[0].timeIso).getUTCHours()+(slot[0].timeIso.endsWith('+08:00')?8:7))%24;
    if(start<7||start>15||slot.some(f=>['unknown','avoid'].includes(swimming(f,'open_meteo_live').tone)))continue;
    const value=Math.max(...slot.map(f=>f.p90M+f.ripRisk01*.65+f.raw.windGustsKmh*.006));
    if(value<score){score=value;best=i;}
  }
  return best;
}
