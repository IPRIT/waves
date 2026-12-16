import type { BeachProfile,BeachHourForecast, LiveDataSource } from '../types/waves';
import { swimming } from './conditions';

const dec=(n:number)=>n.toFixed(1).replace('.',',');
export function makeBrief(beaches:BeachProfile[],forecasts:Record<string,BeachHourForecast>,now=new Date()){
  const items=beaches.flatMap(beach=>{
    const f=forecasts[beach.id];
    return f?[{beach,f,guide:swimming(f,'open_meteo_live')}]:[];
  });
  const available=items.filter(item=>!item.f.raw.incomplete);
  const calm=available.filter(item=>item.guide.tone!=='avoid')
    .sort((a,b)=>a.f.p90M-b.f.p90M||a.f.raw.windSpeedKmh-b.f.raw.windSpeedKmh).slice(0,3);
  const surf=available.filter(item=>item.f.p50M>.35&&(item.f.solarElevationDeg??1)>0)
    .sort((a,b)=>b.f.surfScore01-a.f.surfScore01).slice(0,3);
  const warnings=available.filter(item=>item.guide.tone==='avoid').sort((a,b)=>b.f.p50M-a.f.p50M);
  const stamp=new Intl.DateTimeFormat('ru-RU',{timeZone:'Asia/Bangkok',day:'numeric',month:'long',hour:'2-digit',minute:'2-digit'}).format(now);
  const count=available.length;
  const source:LiveDataSource=count?'open_meteo_live':'physical_fallback';
  const coverage=count?`Open-Meteo · ${count} из ${beaches.length} пляжей`:'Актуальных данных нет. Доступны только сезонные оценки.';
  const label=(item:typeof items[number])=>`${item.beach.nameRu} — ${dec(item.f.p50M)} м, ${dec(item.f.effectivePeriodS)} с, ветер ${Math.round(item.f.raw.windSpeedKmh)} км/ч`;
  const lines=[
    'Волны в Таиланде и на Бали · '+stamp+' по Бангкоку',
    coverage,
    ...(calm.length?['','Где волны ниже',...calm.map(label)]:[]),
    ...(surf.length?['','Для сёрфинга',...surf.map(label)]:[]),
    ...(warnings.length?['','Лучше не купаться',...warnings.slice(0,4).map(x=>x.beach.nameRu+' — '+x.guide.note.toLowerCase())]:[]),
    '', 'Проверьте флаг и спросите спасателей о течениях. При красном флаге не входите в воду.',
  ];
  return {items,calm,surf,warnings,coverage,source,stamp,text:lines.join('\n')};
}

function escape(s:string){
  return s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
}

export function printBrief(b:ReturnType<typeof makeBrief>){
  return `<!doctype html><html lang="ru"><head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Waveorbis · Волны в Таиланде и на Бали</title>
<style>
*{box-sizing:border-box}body{max-width:950px;margin:auto;font:16px/1.48 system-ui,sans-serif;padding:28px 16px 70px;background:#fafbf9;color:#14282c}
h1{font-size:clamp(26px,5vw,41px);letter-spacing:-.043em;font-weight:600;margin:0 0 12px}
h2{font-size:20px;margin-top:32px}small,th{color:#576a6a}pre{white-space:pre-wrap;font:inherit;margin:20px 0;}
table{border-collapse:collapse;text-align:left;width:100%;font-size:14px;font-variant-numeric:tabular-nums}th,td{padding:10px 6px;border-bottom:1px solid #14282c22}
td b,td small{display:block}.grid{overflow-x:auto}a{color:inherit}@media(max-width:600px){th,td{font-size:12px;padding:8px 3px}tr>*:nth-child(4),tr>*:nth-child(5){display:none}}
</style></head>
<body><small>Waveorbis · ${escape(b.stamp)} по Бангкоку</small><h1>Волны в Таиланде и на Бали</h1>
<pre>${escape(b.text.substring(b.text.indexOf('\n')+1))}</pre>
<h2>Все пляжи</h2><div class="grid"><table>
<thead><tr><th>Пляж</th><th>Волны</th><th>Период</th><th>Ветер</th><th>Уровень воды</th><th>Купание</th></tr></thead>
<tbody>${b.items.map(({beach,f,guide})=>`<tr><td><b>${escape(beach.nameRu)}</b><small>${escape(beach.regionNameRu)}</small></td>
<td>${dec(f.p50M)} м${f.raw.incomplete?'<small>оценка</small>':''}</td>
<td>${dec(f.effectivePeriodS)} с</td><td>${Math.round(f.raw.windSpeedKmh)} км/ч</td>
<td>${dec(f.tide.heightM)} м</td><td>${escape(guide.title)}</td></tr>`).join('')}</tbody></table></div>
<p><small>Показана модельная высота волн у берега. Уровень воды над нулём станции не равен глубине. <a href="https://open-meteo.com/">Open-Meteo</a> · <a href="https://hydro.navy.mi.th/waterlaveltable">Таблицы приливов Таиланда</a></small></p>
</body></html>`;
}
