/** Record the real WebGL canvas. The renderer and simulation use their own
 * normal clocks. The only post-processing here is browser video encoding. */
import { chromium } from 'playwright-core';
import { mkdir,writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
const {values}=parseArgs({options:{
  url:{type:'string',default:'http://127.0.0.1:4187/'},out:{type:'string',default:'.playwright/motion'},
  check:{type:'boolean'},name:{type:'string'},
}});
const list=[
 ['storm','?hour=13&beach=nai-harn&tide=1.3&height=18&period=16&wind=40&clouds=32',17],
 ['shorebreak','?hour=13&beach=nai-harn&tide=1.3&height=18&period=16&wind=40&clouds=32&view=shore',17],
 ['face','?hour=9&beach=nai-harn&tide=1.3&height=0.6&period=9.2&wind=16&clouds=32&view=face',12],
 ['offshore','?hour=9&beach=nai-harn&tide=1.3&height=0.6&period=9.2&wind=16&clouds=32&view=offshore',9],
 ['breaker','?hour=13&beach=nai-harn&view=shore&height=0.6&period=9.2&wind=16&tide=2.2',16],
 ['phuket','?hour=13&beach=kata&view=shore&height=0.6&period=9.2&wind=16&tide=2.2',14],
 ['wash','?hour=9&beach=nai-harn&tide=1.3&height=0.6&period=9.2&wind=16&clouds=32&view=wash',14],
 ['drone','?hour=13&beach=bang-tao&height=0.6&period=9.2&wind=16&tide=2.2',13],
];
const browser=await chromium.launch({channel:'chromium',headless:true,args:['--enable-webgl','--ignore-gpu-blocklist','--enable-unsafe-swiftshader']});
const page=await browser.newPage({locale:'ru-RU',timezoneId:'Asia/Bangkok',viewport:{width:1360,height:768}});
page.on('pageerror',err=>console.error(err.message));
page.on('console',e=>{if(e.type()==='error')console.error(e.text().slice(-460));});
try{
 const mime=await page.evaluate(()=>['video/mp4;codecs=avc1.42002a','video/mp4;codecs=avc1.4d4028','video/mp4;codecs=vp9','video/webm;codecs=vp9','video/webm;codecs=vp8'].filter(x=>MediaRecorder.isTypeSupported(x)));
 console.log(mime);
 if(!values.check){
   await mkdir(values.out,{recursive:true});
   const results=[];
   for(const [name,query,duration] of list){
     if(values.name&&name!==values.name)continue;
     await page.goto(values.url+query);
     await page.waitForFunction(()=>document.querySelector('.ocean-view canvas')?.style.opacity==='1');
     await page.waitForFunction(()=>!document.body.innerText.includes('Обновляем прогноз'));
     await page.waitForTimeout(480);
     const result=await page.evaluate(async({mime,duration})=>{
       const canvas=document.querySelector('.ocean-view canvas');
       // Adaptive resolution can change mid-recording. AVC needs a stable frame size.
       const frame=document.createElement('canvas');
       frame.width=1360;frame.height=768;
       const ctx=frame.getContext('2d');
       let next;
       const copy=()=>{
         ctx.drawImage(canvas,0,0,frame.width,frame.height);
         next=requestAnimationFrame(copy);
       };
       copy();
       const stream=frame.captureStream(30);
       const rec=new MediaRecorder(stream,{mimeType:mime,videoBitsPerSecond:5900000});
       const data=[];
       const saved=new Promise((resolve,reject)=>{
         rec.ondataavailable=({data:part})=>{if(part.size)data.push(part)};
         rec.onerror=()=>reject(Error('Video encoder error'));
         rec.onstop=resolve;
       });
       const start=performance.now();
       rec.start(500);
       await new Promise(resolve=>setTimeout(resolve,duration*1000));
       rec.stop();cancelAnimationFrame(next);await saved;
       const elapsed=performance.now()-start;
       for(const track of stream.getTracks())track.stop();
       const blob=new Blob(data,{type:mime});
       window.bytes=blob;
       const test=document.createElement('video');test.muted=true;
       test.src=URL.createObjectURL(blob);
       await new Promise((ok,err)=>{test.onloadeddata=ok;test.onerror=err;});
       const stats={size:blob.size,elapsed,width:test.videoWidth,height:test.videoHeight,mime};
       const link=test.src;test.removeAttribute('src');test.load();URL.revokeObjectURL(link);
       return stats;
     },{mime:mime[0],duration});
     const bytes=[];
     for(let i=0;i<result.size;i+=262144){
       const chars=await page.evaluate(async i=>{
         const arr=new Uint8Array(await window.bytes.slice(i,i+262144).arrayBuffer());
         let s='';
         for(let k=0;k<arr.length;k+=8192)s+=String.fromCharCode(...arr.subarray(k,k+8192));
         return btoa(s);
       },i);
       bytes.push(Buffer.from(chars,'base64'));
     }
     if(!result.size||!result.width)throw Error('Empty movie');
     const file=name+(mime[0].includes('mp4')?'.mp4':'.webm');
     await writeFile(join(values.out,file),Buffer.concat(bytes));
     console.log(file,result);
     results.push({file,query,...result});
   }
   await writeFile(join(values.out,'recordings.json'),JSON.stringify(results,null,2)+'\n');
 }
} finally{await browser.close();}
