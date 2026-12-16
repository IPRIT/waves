/** Visual checks for near-water views, curves, weather and the named error cases. */
import { chromium } from 'playwright-core';
import { mkdir,writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import assert from 'node:assert/strict';

const {values}=parseArgs({options:{
  url:{type:'string',default:'http://127.0.0.1:4187/'},out:{type:'string',default:'.playwright/details'},
  phone:{type:'boolean'},quick:{type:'boolean'},
}});
const report={errors:[],warnings:[],failed:[],views:[],bounds:[]};
const browser=await chromium.launch({channel:'chromium',headless:true,
  args:['--enable-webgl','--ignore-gpu-blocklist','--enable-unsafe-swiftshader']});
const dir=join(values.out,values.phone?'phone':'desktop');
await mkdir(dir,{recursive:true});
try{
 const page=await browser.newPage({locale:'ru-RU',timezoneId:'Asia/Bangkok',
  isMobile:!!values.phone,hasTouch:!!values.phone,deviceScaleFactor:values.phone?2:1,
  viewport:values.phone?{width:390,height:844}:{width:1440,height:900}});
 page.setDefaultTimeout(15500);
 page.on('console',e=>{if(e.type()==='error')report.errors.push(e.text().slice(-440));
   if(e.type()==='warning')report.warnings.push(e.text().slice(-260));});
 page.on('pageerror',e=>report.errors.push(e.message));
 page.on('response',r=>{if(r.status()>=400)report.failed.push([r.status(),r.url().split('?')[0]]);});
 const click=label=>page.getByRole('button',{name:label,exact:true}).first().click();
 const pause=ms=>page.waitForTimeout(ms);
 const shot=async(name,delay=140)=>{
    await pause(delay);
    const bad=await page.evaluate(()=>{
      const items=[...document.querySelectorAll('.topline .place,.pilot .fly-readout,.view-finder,.camera-hud,.depth-readout,.map-actions,.time-dock,.simulation-status')].map(e=>{
        const {x,y,right,bottom,width,height}=e.getBoundingClientRect();
        return {key:e.className,x,y,right,bottom,width,height,opacity:getComputedStyle(e).opacity};
      }).filter(r=>r.width>0&&r.height>0&&Number(r.opacity)>.01);
      const issues=[];
      for(let i=0;i<items.length;i++){
        const a=items[i];
        if(a.x<-.5||a.right>innerWidth+.5||a.y<-.5||a.bottom>innerHeight+.5)issues.push(a);
        for(let j=0;j<i;j++){
          const b=items[j];
          if(a.x<b.right-.5&&a.right>b.x+.5&&a.y<b.bottom-.5&&a.bottom>b.y+.5)issues.push([a.key,b.key]);
        }
      }
      return issues;
    });
    if(bad.length)report.bounds.push({name,bad});
    await page.screenshot({path:join(dir,name+'.jpg'),quality:95,scale:'css'});
    report.views.push(name);
 };
 const go=async query=>{
   await page.goto(values.url+'?'+query,{waitUntil:'domcontentloaded'});
   await page.waitForFunction(()=>document.querySelector('.ocean-view canvas')?.style.opacity==='1',undefined,{timeout:27000});
   await page.getByText('Обновляем прогноз',{exact:true}).waitFor({state:'hidden',timeout:22000});
   await pause(1740);
 };
 await go('hour=13');
 await shot('drone');
 await click('Прогноз');
 const chart=page.locator('svg').filter({has:page.locator('linearGradient[id^="p90Grad"]')}).first();
 await chart.scrollIntoViewIfNeeded();
 await shot('forecast',480);
 report.bands=await chart.evaluate(svg=>Array.from(svg.querySelectorAll('path[fill^="url(#p9"],path[fill^="url(#p7"]')).map(p=>{
   const coords=[...p.getAttribute('d').matchAll(/[ML](-?[.\d]+),(-?[.\d]+)/g)].map(m=>[+m[1],+m[2]]);
   const quarter=coords.length/2;
   return {points:coords.length,matched:coords.slice(0,quarter).every(([x,y],i)=>{
     const [mirror,low]=coords.at(-1-i);
     return mirror===x&&low>=y;
   })};
 }));
 assert.equal(report.bands.length,2);
 assert.ok(report.bands.every(p=>p.matched&&p.points===674));
 await click('Расчёт');
 const text=page.locator('.verification').filter({has:page.getByRole('heading',{name:'Проверка в открытом море'})});
 await text.scrollIntoViewIfNeeded();await shot('validation',350);
 assert.match(await text.innerText(),/51 прол/);
 await click('Закрыть прогноз');
 await click('Полёт');await pause(400);await click('Ракурсы');await shot('fly-menu',330);
 await click('Смотровая у ветряка');await shot('hill',2300);
 await click('Ракурсы');await click('Отель на склоне');await shot('terraces',2220);
 await click('Ракурсы');await click('Протока');await shot('inlet',2160);
 await click('Ракурсы');await page.getByRole('checkbox',{name:'Инверсия обзора'}).click();await click('Ракурсы');
 await click('Вернуться к пляжу');await pause(1300);
 await go('hour=13&height=1.9&period=9.5&view=cross_section');
 await shot('wave-height',610);
 await go('hour=13&height=1.9&period=9.5&view=surf&wind=18&tide=2.2');
 await shot('break',420);
 await click('Ракурсы');await shot('surf-menu',220);
 await click('Перед волной');await shot('face',2380);
 if(!values.quick){
   for(const [name,q] of [
    ['above','hour=13&view=bay'],['shore','hour=13&view=shore'],
    ['ebb','hour=13&view=inlet&tide=1&height=0.25'],['flood','hour=13&view=inlet&tide=2.8&height=0.25'],
    ['bottom','hour=13&view=bottom&height=0.23&wind=7'],['whitewater','hour=13&view=bottom&height=1.9&wind=18'],
    ['sunset','hour=18'],['cloudy','hour=13&clouds=99&rain=9'],['blue','hour=13&clouds=0&rain=0'],
    ['yanui','hour=13&beach=ya-nui'],['bali','hour=13&beach=bali-kuta'],
   ]){
     await go(q);
     await shot(name,name==='whitewater'?5200:380);
   }
 }
}finally{
 await writeFile(join(dir,'report.json'),JSON.stringify(report,null,2));
 await browser.close();console.log(dir,report.views.length,JSON.stringify({errors:report.errors.slice(0,2),warnings:report.warnings.slice(0,2),failed:report.failed.slice(0,2),bounds:report.bounds.slice(0,4)}));
}
if(report.bounds.length||report.errors.length||report.failed.length||report.warnings.some(w=>/WebGL|shader|texture units/i.test(w)))process.exitCode=1;
