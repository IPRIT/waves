#!/usr/bin/env node
// Run the same TypeScript forecast and tide model as the browser. No sending,
// credential handling, or independent table of beaches in this CLI.
import { build } from 'esbuild';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const root=fileURLToPath(new URL('../',import.meta.url));
const {values}=parseArgs({options:{
  out:{type:'string',default:resolve(root,'morning-brief.html')},
  json:{type:'boolean'},offline:{type:'boolean'},model:{type:'string'},
}});
const {outputFiles}=await build({
  stdin:{contents:`
    export * from './src/engine/index';
    export * from './src/data/liveApi';
    export * from './src/engine/brief';
    export * from './src/components/formatters';
  `,loader:'ts',resolveDir:root},
  bundle:true,platform:'node',format:'esm',target:'node20',write:false,
});
const engine=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'));
const beaches=engine.BEACHES;
const now=new Date();
const model=values.model?engine.importPosteriorsJson(
  await (await import('node:fs/promises')).readFile(values.model,'utf8'),beaches,false
):engine.createInitialPosteriorStore(beaches);
const bundles=await engine.fetchAllBeachesSignals(beaches,{offlineFallbackOnly:values.offline});
const forecasts={};
const list=[];
for(const beach of beaches){
  const b=bundles[beach.id];
  const i=engine.findCurrentHourIndex(b.hourly,now);
  const hour=index=>engine.forecastBeachHour(beach,b.hourly[index],model[beach.id],{nowIso:now.toISOString()});
  const f=forecasts[beach.id]=hour(i);
  const prev=i>=24?hour(i-24):null;
  list.push({
    beach:{id:beach.id,nameRu:beach.nameRu,regionRu:beach.regionNameRu,lat:beach.lat,lon:beach.lon},
    dataSource:b.dataSource, incomplete:!!f.raw.incomplete,
    timeIso:f.timeIso,heightM:f.p50M,p10M:f.p10M,p90M:f.p90M,periodS:f.effectivePeriodS,
    deltaYesterdayM:prev?Number((f.p50M-prev.p50M).toFixed(2)):null,
    windSpeedKmh:f.raw.windSpeedKmh,windQualityRu:engine.formatWindQualityRu(f.windQuality).label,
    regimeRu:f.verdictTitleRu,tide:{...f.tide,stateRu:engine.formatTideStateRu(f.tide.state).label},
    wavePresentPct:f.probabilities.wavePresentPct,wavePowerKwM:f.wavePowerKwM,
    surfScore:f.surfScore01,swimScore:f.swimSafety01,
  });
}
const brief=engine.makeBrief(beaches,forecasts,now);
const reportPath=resolve(values.out);
await writeFile(reportPath,engine.printBrief(brief),'utf8');
if(values.json)console.log(JSON.stringify({generatedAtIso:now.toISOString(),dataSource:brief.source,reportPath,beaches:list},null,2));
else console.log(brief.text+'\n\n'+reportPath);
