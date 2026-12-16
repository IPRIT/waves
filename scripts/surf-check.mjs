#!/usr/bin/env node
/**
 * A virtual wave gauge. Render the production water vertex shader to an
 * RGBA32F transect. No sky, HUD, screenshots or computed UI heights involved.
 * A grid vertex at the estimated breaking contour samples surface elevation
 * over time. One sample every 1/20 s, four or five actual shallow-water steps.
 * Requires the same locally running Vite server as the browser tests.
 */
import { chromium } from 'playwright-core';
import { build } from 'esbuild';
import { parseArgs } from 'node:util';
import { writeFile } from 'node:fs/promises';
const {values}=parseArgs({options:{
  url:{type:'string',default:'http://127.0.0.1:5187/'},
  out:{type:'string'},seconds:{type:'string',default:'180'},
  beaches:{type:'string',default:'nai-harn'},
  tsunami:{type:'boolean'},control:{type:'boolean'},
  scenarios:{type:'string',default:'0/0.4,0.7/0.4,0.7/-1,1.9/0.4,1.9/-0.88,6/0.4'},
}});
const config={tsunami:!!values.tsunami,control:!!values.control,beaches:values.beaches.split(','),seconds:Number(values.seconds),cases:values.scenarios.split(',').map(p=>p.split('/').map(Number))};
const {outputFiles}=await build({
  stdin:{contents:`
    import * as THREE from 'three';
    import { BEACH_BY_ID } from './src/engine/beaches';
    import { BeachScene, shortWaveAmplitude } from './src/visuals/ocean/scene';
    import { TIDE_STATIONS } from './src/engine/tides';
    import { generatePhysicalFallback } from './src/data/liveApi';
    import { forecastBeachHour } from './src/engine/physics';
    import { residualPhase } from './src/visuals/ocean/waveTrain';
    import { surgeHead } from './src/visuals/ocean/inundation';
    window.runTest=async ({seconds,cases,beaches,tsunami,control})=>{
      const results=[];
      for(const id of beaches){
      const beach=BEACH_BY_ID[id];
      const now=new Date('2026-12-15T13:00:00+07:00');
      const raw=generatePhysicalFallback(beach,now).hourly[168];
      const fc=forecastBeachHour(beach,{...raw,incomplete:false,waveHeightM:1.9});
      const canvas=document.createElement('canvas');
      document.body.appendChild(canvas);
      const renderer=new THREE.WebGLRenderer({canvas});
      const gl=renderer.getContext();
      if(!renderer.extensions.has('EXT_color_buffer_float'))throw Error('Required WebGL float targets unavailable');
      const [coast,sites,tex,local,volume]=await BeachScene.prepare(beach);
      // Include the full backwash and the tall-wave stress cases. Stop at
      // the first sustained dry interval so lakes cannot count as run-up.
      // Include the offshore trough as well as the inland flood. A 10 cm
      // interval keeps the longer transect under an 8192 px texture limit.
      const step=tsunami?.1:.05;
      const first=tsunami?-220:-30;
      const lastDistance=tsunami?340:125;
      const width=2+Math.round((lastDistance-first)/step);
      const buffer=new Float32Array(width*4);
      const rt=new THREE.WebGLRenderTarget(width,1,{depthBuffer:false,type:THREE.FloatType});
      const methods={fly(){},exit(){},home(){},perf(){}};
      for(const [height,tide,period=9.5] of cases){
        const f={...fc,tsunami:tsunami&&!control,p50M:height,effectivePeriodS:period,effectiveDirectionDeg:beach.facingDeg+(tsunami?0:2),
          tide:{...fc.tide,heightM:TIDE_STATIONS[beach.tideStationId].meanLevelM+tide},
          raw:{...fc.raw,windSpeedKmh:tsunami?68:height?18:0,secondarySwellHeightM:height*.12,windWaveHeightM:height*.1}};
        const w=new BeachScene(renderer,coast,sites,tex,local,volume,f,'aerial','high',methods);
        const t=w.train,u=w.u;
        const line=t.line;
        const z=coast.shoreAt(0,line+t.breaker);
        const pos=new Float32Array(width*3);
        // Pixel 0 is the break gauge. The other pixels locate the landward edge.
        pos[2]=z;
        const start=coast.shoreAt(0,line);
        for(let i=1;i<width;i++)pos[3*i+2]=start+first+(i-1)*step;
        const g=new THREE.BufferGeometry();
        g.setAttribute('position',new THREE.BufferAttribute(pos,3));
        const source=w.water.material.vertexShader.replace('surfaceAt(gridLocation());','surfaceAt(position.xz);');
        const shader=source.slice(0,source.lastIndexOf('gl_Position='))+
          'gl_Position=vec4((float(gl_VertexID)+.5)*2./'+width+'.-1.,0.,0.,1.);gl_PointSize=1.;}';
        const material=new THREE.ShaderMaterial({vertexShader:shader,uniforms:u,depthTest:false,
          fragmentShader:'varying vec3 vWorld;void main(){gl_FragColor=vec4(vWorld,1.);}'});
        const instrument=new THREE.Scene();
        const point=new THREE.Points(g,material);point.frustumCulled=false;instrument.add(point);
        u.uAnchor.value.set(0,0);u.uChop.value=shortWaveAmplitude(t.height,u.uWind.value);
        const cam=new THREE.PerspectiveCamera();cam.position.set(0,9,z+8);
        const series=[],uprush=[];
        // Fixed Z gauges along the central transect. Interpolate between
        // displaced neighbours instead of tracking their original indices.
        const stations=[5,10,20].map(m=>({m,readings:[]}));
        let edgeClipped=0;
        for(let j=0;j<seconds*20+100;j++){
          const elapsed=j*.05;
          u.uTime.value=elapsed;u.uClock.value=t.omega*elapsed+residualPhase(elapsed);
          u.uSurgeHead.value=surgeHead(t,u.uClock.value);
          u.uShortPhase.value=t.omega*elapsed*1.36;
          w.flow?.update(renderer,.025,true);
          w.flow?.update(renderer,.025,true);
          renderer.setRenderTarget(rt);renderer.render(instrument,cam);
          renderer.readRenderTargetPixels(rt,0,0,width,1,buffer);
          if(buffer[3]!==1||!Number.isFinite(buffer[1]))throw Error('Invalid water vertex');
          if(j<100)continue;
          series.push(buffer[1]-tide);
          let cursor=1;
          for(let index=stations.length-1;index>=0;index--){
            const gauge=stations[index];
            const atZ=start-gauge.m;
            while(cursor<width-2&&buffer[cursor*4+6]<atZ)cursor++;
            const i=cursor*4;
            const weight=Math.max(0,Math.min(1,(atZ-buffer[i+2])/Math.max(.0001,buffer[i+6]-buffer[i+2])));
            gauge.readings.push(buffer[i+1]+weight*(buffer[i+5]-buffer[i+1])-tide);
          }
          let last=first,dry=0;
          for(let k=1;k<width;k++){
            const x=buffer[4*k],y=buffer[4*k+1],z=buffer[4*k+2];
            if(y-coast.sample(x,z,1)>.023){
              last=Math.max(last,z-start);dry=0;
            }else if(++dry*step>2)break;
          }
          if(last===first||last>=lastDistance-step)edgeClipped++;
          uprush.push(last);
        }
        const heights=[],periods=[];
        let at=-1;
        for(let i=1;i<series.length;i++)if(series[i]>=0&&series[i-1]<0&&i-at>t.period*10){
          if(at>0){
            const wave=series.slice(at,i);
            heights.push(Math.max(...wave)-Math.min(...wave));periods.push(.05*(i-at));
          }
          at=i;
        }
        const mean=a=>a.length?a.reduce((s,n)=>s+n,0)/a.length:0;
        const round=v=>Math.round(1000*v)/1000;
        heights.sort((a,b)=>a-b);
        const shoreline=stations.map(({m,readings})=>{
          const cycle=Math.round(t.period*20),waves=[];
          for(let offset=0;offset+cycle<readings.length;offset+=cycle){
            const values=readings.slice(offset,offset+cycle);
            waves.push(Math.max(...values)-Math.min(...values));
          }
          waves.sort((a,b)=>a-b);
          return {metresFromShore:m,medianRangeM:round(waves[Math.floor(waves.length/2)]??0),peakRangeM:round(waves.at(-1)??0)};
        });
        // Measure the moving water edge, including the resolved sheet. A
        // four-frame offset filters aliasing at the spatial sampling interval.
        const speeds=[];
        for(let i=4;i<uprush.length;i++){
          const speed=(uprush[i]-uprush[i-4])/.2;
          if(speed>.2&&uprush[i]>0)speeds.push(speed);
        }
        speeds.sort((a,b)=>a-b);
        const speedAt=q=>round(speeds[Math.floor(speeds.length*q)]??0);
        const uprushMps={median:speedAt(.5),p90:speedAt(.9),p99:speedAt(.99)};
        const record={beach:id,...(tsunami?{tsunami:!control,edgeBySecond:uprush.filter((_,i)=>!(i%20)).map(round)}:{}),height,tide,visualM:round(t.height),shoreline,uprushMps,requestedPeriodS:period,effectivePeriodS:round(t.period),samples:series.length,waves:heights.length,period:round(mean(periods)),
          depthM:round(t.depthAtBreak),breakerM:round(t.breaker),travelSeconds:round(t.breakTime),last5mSpeedMps:round(5*t.omega/t.at(5)),significantM:round(mean(heights.slice(-Math.ceil(heights.length/3)))),
          minM:round(heights[0]??0),maxM:round(heights.at(-1)??0),runupRangeM:[round(Math.min(...uprush)),round(Math.max(...uprush))],edgeClipped,gl:gl.getError()};
        console.log('probe',JSON.stringify(record));results.push(record);
        renderer.setRenderTarget(null);g.dispose();material.dispose();w.dispose();
      }
      rt.dispose();renderer.dispose();renderer.forceContextLoss();canvas.remove();
      }
      return results;
    };
  `,loader:'ts',resolveDir:process.cwd()},define:{'import.meta.env.BASE_URL':'"/"','import.meta.url':'"data:"'},
  bundle:true,platform:'browser',format:'iife',target:'es2022',write:false,
});
const browser=await chromium.launch({channel:'chromium',headless:true,
  args:['--enable-webgl','--ignore-gpu-blocklist','--enable-unsafe-swiftshader']});
try {
 const page=await browser.newPage();
 const errors=[];
 page.on('console',e=>{if(e.text().startsWith('probe'))console.log(e.text());if(e.type()==='error')errors.push(e.text().slice(-800))});
 await page.route('**/probe.html',route=>route.fulfill({contentType:'text/html',body:'<!DOCTYPE html><body></body>'}));
 await page.route('https://**/*',route=>route.abort());
 await page.goto(new URL('/probe.html',values.url).href);
 await page.addScriptTag({content:outputFiles[0].text});
 const records=await page.evaluate(input=>window.runTest(input),config);
 if(values.out)await writeFile(values.out,JSON.stringify(records,null,2)+'\n');
 if(errors.some(e=>/WebGL|shader|GL_INVALID|GLSL/i.test(e))||records.some(r=>r.gl!==0))throw Error(errors.join('\n').slice(-1000));
}finally{
 await browser.close();
}
