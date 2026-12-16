import { ACESFilmicToneMapping, WebGLRenderer } from 'three';
import { BeachScene } from '../../src/visuals/ocean/scene';
import { lighting } from '../../src/visuals/ocean/sky';
import { lineUp } from './storm';
import { BEACH_BY_ID, computeBeachTimeline } from '../../src/engine/index';
import { generatePhysicalFallback } from '../../src/data/liveApi';
import { smooth,forecastSetup } from '../../src/visuals/ocean/waveTrain';
import { story } from './story';
import { captions, prepareGraphics, mapFrame } from './titles';

let screen,gl,renderer,ctx,W,H,film,clean;
const tracks=new Map();
let samples,fps;
const anchor=new Date('2026-12-15T17:00:00Z');
const ids=['nai-harn','karon','kata','kata-noi','ya-nui','bang-tao'];
const curves={};

// A repeatable day for the product demo. One incoming swell applied to all
// beaches, with hourly values calculated by the app's local forecast model.
function makeDay(id){
  const beach=BEACH_BY_ID[id];
  const hours=generatePhysicalFallback(beach,anchor).hourly.slice(168,192);
  const input=hours.map((row,h)=>{
    const hk=.33+.35*Math.exp(-(((h-13)/3.2)**2))+.13*Math.cos(.45*h+4.4);
    const wind=7+11*smooth(8,13,h)-9*smooth(14,19,h);
    const period=9.2+.65*Math.sin(h*.41);
    return {...row,swellHeightM:hk,swellPeriodS:period,swellDirectionDeg:255,
      windSpeedKmh:wind,windGustsKmh:wind*1.25,windDirectionDeg:234,windWaveHeightM:wind*.013,
      windWavePeriodS:3.5,windWaveDirectionDeg:234,secondarySwellHeightM:.07,
      waveHeightM:Math.hypot(hk,.07,wind*.013),wavePeriodS:period,waveDirectionDeg:255,
      precipitationMm:0,cloudCoverPct:24};
  });
  return computeBeachTimeline(beach,input,undefined,anchor.toISOString());
}
function manual(id,h,metres=.6,tide=1.3,clouds=25){
  const b=BEACH_BY_ID[id],base=curves[id][Math.floor(h)];
  const iso=new Date(anchor.getTime()+h*3600000).toISOString();
  const raw={...base.raw,cloudCoverPct:clouds,windSpeedKmh:14,windDirectionDeg:b.facingDeg,
    windWaveHeightM:.21,secondarySwellHeightM:.06,timeIso:iso};
  return {...base,raw,p50M:metres,timeIso:iso,tide:{...base.tide,heightM:tide},effectivePeriodS:9.2,
    effectiveDirectionDeg:b.facingDeg};
}
window.prepare=async input=>{
  ({width:W,height:H,film,clean,samples,fps}=input);
  let seed=814;
  Math.random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  gl=document.createElement('canvas');
  screen=document.createElement('canvas');
  const w=Math.round(W*input.scale),h=Math.round(H*input.scale);
  screen.width=w;screen.height=h;
  ctx=screen.getContext('2d',{alpha:false});
  ctx.scale(w/W,h/H);
  document.body.appendChild(gl);
  gl.style.cssText='width:'+w+'px;height:'+h+'px';
  renderer=new WebGLRenderer({canvas:gl,antialias:true,alpha:false,powerPreference:'high-performance'});
  renderer.toneMapping=ACESFilmicToneMapping;
  renderer.setClearColor(0,0);
  for(const id of ids)curves[id]=makeDay(id);
  await prepareGraphics({W,H,ctx,curves,film});

};
// Moving from one forecast hour to the next must not reseed the surf or
// reapply the new wavelength to all of the distance already travelled.
// Interpolate adjacent samples in world space and keep the phase continuous
// at the inner break. Only the displayed digits snap to whole hours.
function scrub(s,scene){
  if(s.cursor==null||s.view==='cross_section')return;
  const series=curves[s.id],h=s.cursor,i=Math.floor(h);
  const sample=fn=>{
    const [a,b,c,d]=[i-1,i,i+1,i+2].map(j=>fn(series[j]));
    const u=h-i;
    return b+.5*u*(c-a+u*(2*a-5*b+4*c-d+u*(3*(b-c)+d-a)));
  };
  const wind=sample(f=>f.raw.windSpeedKmh),tide=sample(f=>f.tide.heightM);
  const iso=new Date(anchor.getTime()+h*3600000).toISOString();
  const f={...s.f,p50M:sample(f=>f.p50M),effectivePeriodS:sample(f=>f.effectivePeriodS),
    effectiveDirectionDeg:sample(f=>f.effectiveDirectionDeg),timeIso:iso,
    raw:{...s.f.raw,windSpeedKmh:wind,windWaveHeightM:sample(f=>f.raw.windWaveHeightM)},
    tide:{...s.f.tide,heightM:tide}};
  const w=scene.train;
  const ref=()=>w.at(16-w.line);
  const phase=ref();
  scene.forecast=f;
  scene.setup=forecastSetup(scene.beach,f);
  w.reset(scene.setup);
  const correction=phase-ref();
  scene.clock.radians+=correction;
  scene.shortPhase+=1.36*correction;
  scene.syncTrain();
  for(const [key,value] of Object.entries(lighting(scene.beach,f)))scene.u[key].value=value;
  scene.shadow.invalidate();
}
// Each layer owns its simulation clock and terrain, even in a split view.
async function draw(s,sub,count){
  let track=tracks.get(s.key);
  if(!track){
    const b=BEACH_BY_ID[s.id];
    const setup=await BeachScene.prepare(b);
    const fly=!['aerial','bay','shore','cross_section'].includes(s.view);
    const mode=fly?'fly':s.view;
    const scene=new BeachScene(renderer,...setup,s.f,mode,'ultra',{fly(){},exit(){},home(){},perf(){}});
    scene.pilot.viewpoint=fly?s.view:null;
    scene.pilot.select(mode,true);
    track={scene};
    tracks.set(s.key,track);
    const step=(s.speed??1)/Math.max(90,fps*count);
    if(scene.flow){
      scene.flow.step=step;
      scene.flow.mesh.material.uniforms.uStep.value=step;
      scene.flow.elapsed=.1*step;
    }
    const warm=46;
    const time=s.elapsed-warm*step;
    scene.clock.seconds=time;
    scene.clock.radians=time*scene.train.omega;
    scene.shortPhase=time*scene.train.omega*1.36;
    lineUp(s,scene);
    // Warm up foam, backwash and the reflected scene at a fixed timestep.
    for(let i=0;i<warm;i++){
      if(s.pose)scene.pilot.update=()=>s.pose(scene);
      scene.draw((100+time+i*step)*1000);
      if(!i&&!s.pose)scene.pilot.select(mode,true);
    }
    console.log('cut',s.key,s.id,s.view);
  }
  const {scene}=track;
  if(s.cursor!==track.cursor){scrub(s,scene);track.cursor=s.cursor;}
  scene.lastReflection=-Infinity;
  scene.bedTime=-Infinity;
  if(s.pose)scene.pilot.update=()=>s.pose(scene);
  scene.draw((s.elapsed+100)*1000);
  if(renderer.getContext().isContextLost())throw Error('WebGL context lost');
  ctx.save();
  if(s.clip){
    const [x,y,w,h]=s.clip;
    ctx.beginPath();ctx.rect(x,y,w,h);ctx.clip();
  }
  ctx.globalAlpha=(s.opacity??1)/(sub+1);
  ctx.drawImage(gl,0,s.shift??0,W,H);
  ctx.restore();
  s.world=scene;
}
window.shoot=async t=>{
  const seq=story(t,{W,H,film,curves,manual});
  const layers=seq.layers??[];
  for(const [key,track] of tracks)if(!layers.some(s=>s.key===key)){
    track.scene.dispose();tracks.delete(key);
  }
  if(seq.map)mapFrame(t,seq);
  for(const s of layers){
    const count=s.storm&&samples>1?5:samples;
    await draw(s,0,count);
    // Use fixed substeps, with extra samples for storm foam. Keep text
    // crisp, and never interpolate between different shots or beaches.
    for(let sub=1;sub<count&&(!seq.map);sub++){
      const t2=t+sub/(fps*count);
      const next=story(t2,{W,H,film,curves,manual}).layers?.find(i=>i.key===s.key);
      if(next)await draw({...next,clip:s.clip,shift:s.shift},sub,count);
    }
  }
  if(!clean)captions(t,seq);
  return screen.toDataURL('image/jpeg',.98).split(',')[1];
};
