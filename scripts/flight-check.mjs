/** Test the normal camera/flight code. Instrument the local Vite response in
 * an isolated test page, without adding a debug API to the public app. */
import { chromium } from 'playwright-core';
import { mkdir,writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { parseArgs } from 'node:util';
const {values}=parseArgs({options:{out:{type:'string',default:'.playwright/flight'},url:{type:'string',default:'http://127.0.0.1:5187/'}}});
const dir=resolve(values.out);
await mkdir(dir,{recursive:true});
const browser=await chromium.launch({channel:'chromium',headless:true,args:['--enable-webgl','--ignore-gpu-blocklist','--enable-unsafe-swiftshader']});
const report={errors:[],routes:[]};
try{
 const ctx=await browser.newContext({locale:'ru-RU',timezoneId:'Asia/Bangkok',viewport:{width:1360,height:800}});
 const page=await ctx.newPage();page.setDefaultTimeout(20000);
 page.on('console',e=>{if(e.type()==='error'||e.type()==='warning')report.errors.push(e.text().slice(-440));});
 page.on('pageerror',e=>report.errors.push(e.message));
 page.on('response',r=>{if(r.status()>=400)report.errors.push(r.url().slice(0,123)+' '+r.status());});
 await page.route(/\/ocean\/scene.ts(?:\?.*)?$/,async route=>{
   const response=await route.fetch();
   const body=(await response.text()).replace('this.pilot = new Pilot','window.ocean=this; this.pilot = new Pilot');
   await route.fulfill({response,body});
 });
 for(const route of [['nai-harn','kata-noi'],['bang-tao','pk025'],['nai-harn','ya-nui']]){
   const [start,end]=route;
   await page.goto(values.url+'?hour=13&view=fly&beach='+start,{waitUntil:'domcontentloaded'});
   await page.waitForFunction(()=>window.ocean&&document.querySelector('.ocean-view canvas')?.style.opacity==='1');
   await page.waitForTimeout(1400);
   const target=await page.evaluate(async end=>{
     const {PHUKET,relativePoint,localToLngLat}=await import('/src/visuals/ocean/sectors.ts');
     const w=window.ocean;
     // Approach from the sea, avoiding canopy clearance above the ridge.
     const [lon,lat,heading]=PHUKET[end];
     const dst=localToLngLat({lon,lat,facingDeg:heading},0,-155);
     const [x,z]=relativePoint(w.beach,...dst);
     const yaw=Math.atan2(x,-z);
     const pose={x:0,z:0,y:246,pitch:.68,fov:57,yaw};
     w.pilot.guided=false;
     Object.assign(w.pilot.target,pose);Object.assign(w.pilot.pose,pose);
     const log=window.log=[];
     const deltas=window.framesSeen=[];
     let last=0;
     let id='';
     const watch=(stamp)=>{
       if(last)deltas.push(stamp-last);
       last=stamp;
       const o=window.ocean,cam=o.pilot.pose;
       const pos=localToLngLat(o.beach,cam.x,cam.z);
       const [dx,dz]=relativePoint({lon:dst[0],lat:dst[1],facingDeg:0},...pos);
       const d=Math.hypot(dx,dz);
       if(id!==o.beach.id){id=o.beach.id;log.push({id,d:Math.round(d),heading:(cam.yaw*180/Math.PI+o.beach.facingDeg+360)%360,t:performance.now()});}
       if(d<112){window.arrived=true;return}
       requestAnimationFrame(watch);
     };
     requestAnimationFrame(watch);
     return Math.round(Math.hypot(x,z));
   },end);
   await page.keyboard.down('Shift');await page.keyboard.down('w');
   await page.waitForFunction(()=>window.arrived===true,null,{timeout:27000}).catch(()=>{});
   await page.keyboard.up('w');await page.keyboard.up('Shift');await page.waitForTimeout(850);
   const stats=await page.evaluate(()=>{
     const w=window.ocean;
     const log=window.log;
     const pose=w.pilot.pose;
     const times=window.framesSeen.slice().sort((a,b)=>a-b);
     const stats={frames:times.length,p95:times[Math.floor(times.length*.95)],max:times.at(-1),slow:times.filter(n=>n>80).length};
     return {stats,log,station:w.station.id,sector:w.beach.id,position:[pose.x,pose.z],arrived:window.arrived??false,
       label:document.querySelector('.place').textContent};
   });
   report.routes.push({start,end,target,...stats});
   console.log(start,end,stats.sector,stats.label,stats.stats,'passed through',stats.log.map(x=>x.id).join(','));
   await page.screenshot({path:dir+'/'+end+'-flight.jpg',quality:94});
   await page.evaluate(()=>{
     const o=window.ocean;
     const camera={x:58,y:155,z:-254,yaw:-2.95,pitch:.51,fov:51};
     Object.assign(o.pilot.target,camera);Object.assign(o.pilot.pose,camera);
   });
   await page.waitForTimeout(900);await page.screenshot({path:dir+'/'+end+'-coast.jpg',quality:94});
   if(!stats.arrived||stats.sector!==end)report.errors.push({route,stats});
   if(stats.log.some(x=>Math.abs(x.heading-stats.log[0].heading)>.025))report.errors.push('Heading changed during '+end);
 }
}finally{
 await browser.close();await writeFile(dir+'/flight.json',JSON.stringify(report,null,2));
}
assert.equal(report.errors.length,0,JSON.stringify(report.errors.slice(0,4)));
