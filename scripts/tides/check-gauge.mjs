// Historical station water level, never labelled as a measurement of surf.
// 2024 estimates a single offset for the vertical datum; all errors below
// refer to independent 2025 observations in the local station time.
import { readFile,writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { build } from 'esbuild';
import {parseArgs} from 'node:util';
import assert from 'node:assert/strict';
const {values}=parseArgs({options:{input:{type:'string'},output:{type:'string'},site:{type:'string',default:'phuket'},followup:{type:'string'}}});
const gauges={
  phuket:{name:'Ko Taphao Noi, Phuket',station:148,model:'phuket_west',utc:7},
  benoa:{name:'Benoa, Bali',station:163,model:'bali_south',utc:8},
  kolak:{name:'Ko Lak, Gulf of Thailand',station:328,model:'kolak',utc:7},
};
const site=gauges[values.site];
assert.ok(site,'Unknown station');
const stationURL=(start,end)=>'https://uhslc.soest.hawaii.edu/erddap/tabledap/global_hourly_fast.csv?time,sea_level,station_name,uhslc_id&uhslc_id='+site.station+'&time%3E='+start+'T00:00:00Z&time%3C'+end+'T00:00:00Z';
const url=stationURL('2024-01-01','2026-01-01');
const csv=values.input?await readFile(values.input,'utf8'):await fetch(url).then(r=>{assert(r.ok);return r.text()});
const {outputFiles}=await build({entryPoints:['src/engine/tides.ts'],bundle:true,format:'esm',platform:'node',write:false});
const {computeTideHeightRaw}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'));
const data=new Map();
function add(csv){
for(const row of csv.trim().split(/\r?\n/).slice(2)){
  const [stamp,mm,,id]=row.split(',');
  assert.equal(id,String(site.station));
  const time=Date.parse(stamp);
  if(!mm||!Number.isFinite(+mm)||Math.abs(+mm)>9500||!Number.isFinite(time))continue;
  const level=+mm/1000;
  const predicted=computeTideHeightRaw(site.model,time).heightM;
  const local=new Date(time+site.utc*3600e3);
  data.set(time,{time,level,predicted,day:local.toISOString().slice(0,10),year:local.getUTCFullYear()});
}
}
add(csv);
const followup=values.followup?await readFile(values.followup,'utf8'):null;
if(followup)add(followup);
const rows=Array.from(data.values());
const train=rows.filter(r=>r.year===2024);
const test=rows.filter(r=>r.year===2025);
assert.ok(train.length>365*12&&test.length>365*12);
const mean=x=>x.reduce((s,n)=>s+n,0)/x.length;
const round=n=>+n.toFixed(5);
const offset=mean(train.map(r=>r.level-r.predicted));
function score(errors){
  const absolute=errors.map(Math.abs).sort((a,b)=>a-b);
  return {hours:errors.length,mae:round(mean(absolute)),bias:round(mean(errors)),rmse:round(Math.sqrt(mean(errors.map(e=>e**2)))),p90:round(absolute[Math.ceil(.9*absolute.length)-1])};
}
function compare(test){
const comparison=test.filter(r=>data.has(r.time-25*3600e3));
return {
  raw:score(test.map(r=>r.predicted-r.level)),
  adjusted:score(test.map(r=>r.predicted+offset-r.level)),
  identicalHours:{adjusted:score(comparison.map(r=>r.predicted+offset-r.level)),
    persistence25h:score(comparison.map(r=>data.get(r.time-25*3600e3).level-r.level))}
};
}
const report={site:site.name,station:site.station,model:site.model,units:'metres',source:url,
  sha256:createHash('sha256').update(csv).digest('hex'),
  trainingHours:train.length,datumOffsetM:round(offset),testYear:2025,coverage:round(test.length/8760),
  ...compare(test),
  byMonth:Object.fromEntries(Array.from({length:12},(_,i)=>{
    const month='2025-'+String(i+1).padStart(2,'0');
    const arr=test.filter(r=>r.day.startsWith(month));return [month,arr.length?score(arr.map(r=>r.predicted+offset-r.level)):null];
  }))};
if(followup){
  const next=rows.filter(r=>r.time>=Date.UTC(2026,0,1)&&r.time<Date.UTC(2026,10,1));
  assert.ok(next.length>5000);
  report.followup={source:stationURL('2026-01-01','2026-12-01'),
    sha256:createHash('sha256').update(followup).digest('hex'),
    firstHourUtc:new Date(next[0].time).toISOString(),lastHourUtc:new Date(next.at(-1).time).toISOString(),
    ...compare(next)};
}
if(values.output)await writeFile(values.output,JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({...report,byMonth:undefined}));
