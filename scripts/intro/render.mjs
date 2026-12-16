/** Offline frame-by-frame capture. Chromium reads the workspace's public/ through
 * interception. No API data, cached sessions, external imagery or dev server. */
import { chromium } from 'playwright-core';
import { build } from 'esbuild';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
const {values:o}=parseArgs({options:{
  out:{type:'string',default:'.playwright/intro'},scale:{type:'string',default:'1'},
  fps:{type:'string',default:'60'},samples:{type:'string',default:'2'},at:{type:'string'},film:{type:'string',default:'intro'},
  start:{type:'string',default:'0'},end:{type:'string',default:'30'},clean:{type:'boolean'},
}});
const width=1080,height=1920;
const fps=Number(o.fps),scale=Number(o.scale);
const start=Number(o.start),end=Number(o.end);
if(!(fps>0&&fps<=120&&scale>0&&scale<=2&&end>start))throw Error('Invalid capture parameters');
const at=o.at?o.at.split(',').map(Number):null;
if(!Number.isInteger(+o.samples)||+o.samples<1||+o.samples>8||start<0||end>30||
  at?.some(t=>!(t>=0&&t<30)))throw Error('Invalid sample count or time range');
const times=at??Array.from({length:Math.round((end-start)*fps)},(_,i)=>start+i/fps);
const {outputFiles}=await build({
  entryPoints:['scripts/intro/studio.js'],bundle:true,platform:'browser',format:'iife',target:'es2022',
  write:false,define:{'import.meta.env.BASE_URL':'"/"','import.meta.url':'"data:"'},
});
const root=resolve('public')+sep;
await mkdir(o.out,{recursive:true});
const browser=await chromium.launch({channel:'chromium',headless:true,
  args:['--enable-webgl','--ignore-gpu-blocklist','--enable-unsafe-swiftshader']});
const errors=[];
try {
  const page=await browser.newPage({locale:'ru-RU',timezoneId:'Asia/Bangkok',viewport:{width,height}});
  page.on('pageerror',err=>errors.push(err.message));
  page.on('console',e=>{
    if(e.type()==='log')console.log(e.text());
    if(e.type()==='error'&&!/net::ERR_FAILED/.test(e.text()))errors.push(e.text().slice(-1250));
  });
  const origin='http://waveorbis.local';
  await page.route('**/*',async r=>{
    const url=new URL(r.request().url());
    if(url.origin!==origin)return r.abort();
    if(url.pathname==='/')return r.fulfill({contentType:'text/html',body:'<!DOCTYPE html><html lang="ru"><meta charset="UTF-8"><body style="margin:0"></body></html>'});
    const path=resolve(root,'.'+url.pathname);
    if(!path.startsWith(root))return r.abort();
    return r.fulfill({path});
  });
  await page.goto(origin);
  await page.addScriptTag({content:outputFiles[0].text});
  await page.evaluate(input=>window.prepare(input),{width,height,scale,film:o.film,clean:o.clean,
    fps,samples:at?1:Number(o.samples)});
  const started=Date.now();
  for(let i=0;i<times.length;i++){
    const t=times[i];
    const data=await page.evaluate(t=>window.shoot(t),t);
    if(errors.length)throw Error(errors.join('\n'));
    const name=at?t.toFixed(3):String(Math.round(t*fps)).padStart(5,'0');
    await writeFile(join(o.out,name+'.jpg'),Buffer.from(data,'base64'));
    if(i===0||(i+1)%90===0||i===times.length-1)
      console.log(i+1+'/'+times.length,'at',t.toFixed(2),((Date.now()-started)/1000).toFixed(1)+'s');
  }
}finally{await browser.close()}
