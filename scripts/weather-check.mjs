#!/usr/bin/env node
// Compare source cells with the values passed to the GPU for the exact same
// instants. No second weather query or claim to see the actual sky.
import { build } from 'esbuild';
import { strict as assert } from 'node:assert';
const {outputFiles}=await build({
 stdin:{contents:`
   export * from './src/engine/index';
   export * from './src/data/liveApi';
   export * from './src/visuals/ocean/sky';
 `,loader:'ts',resolveDir:process.cwd()},
 bundle:true,platform:'node',format:'esm',target:'node20',write:false,
});
const model=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'));
const nativeFetch=globalThis.fetch;
let received;
globalThis.fetch=async (url,options)=>{
 const response=await nativeFetch(url,options);
 if(new URL(url).hostname==='api.open-meteo.com'){
    if(!response.ok)console.error('Weather status',response.status);
    if(response.ok)received=await response.clone().json();
 }
 return response;
};
const beaches=['nai-harn','ya-nui','patong','bali-kuta','bali-uluwatu'].map(id=>model.BEACH_BY_ID[id]);
const data=await model.fetchAllBeachesSignals(beaches,{forceRefresh:true,timeoutMs:22000});
if(!received)throw Error('Live weather response unavailable');
let complete=0,partial=0,wind=0;
for(const [i,b] of beaches.entries()){
 const bundle=data[b.id];
 assert.equal(bundle.dataSource,'open_meteo_live');
 const weather=received[i].hourly;
 const times=weather.time.map(iso=>Date.parse(iso+'+07:00'));
 const index=model.findCurrentHourIndex(bundle.hourly);
 const samples=[];
 for(const raw of bundle.hourly){
  const n=times.indexOf(Date.parse(raw.timeIso));
  assert.ok(n!==-1);
  const scene=model.lighting(b,model.forecastBeachHour(b,raw));
  const layers=['low','mid','high'].map(layer=>weather['cloud_cover_'+layer]?.[n]);
  for(const [j,l] of layers.entries())if(l!=null)assert.ok(Math.abs(scene.uLayers.toArray()[j]*100-l)<.001);
  const cover=weather.cloud_cover[n];
  if(cover!=null)assert.ok(Math.abs(scene.uCloud*100-cover)<.51);
  for(const [j,v] of [scene.uCloudWind,scene.uMidWind,scene.uHighWind].entries()){
    const pressure=[850,600,300][j];
    const speed=weather['wind_speed_'+pressure+'hPa'][n];
    const bearing=weather['wind_direction_'+pressure+'hPa'][n];
    if(speed==null||bearing==null)continue;
    assert.ok(Math.abs(v.length()*3.6-speed)<.01);
    const heading=(bearing+180-b.facingDeg)*Math.PI/180;
    assert.ok(Math.abs(v.x*3.6-speed*Math.sin(heading))<.01);
    assert.ok(Math.abs(v.z*3.6+speed*Math.cos(heading))<.01);
    wind++;
  }
  if(cover!=null&&layers.every(l=>l!=null))complete++;else partial++;
  if(n===index||n===index+12)samples.push({hour:raw.timeIso,cover,layers,solarW:raw.beamWm2});
 }
 console.log(b.nameRu,JSON.stringify(samples));
}
console.log({complete,partial,wind});
