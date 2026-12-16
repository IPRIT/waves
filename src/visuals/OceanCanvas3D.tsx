import { useEffect, useRef, useState, type RefObject } from 'react';
import { ACESFilmicToneMapping, WebGLRenderer } from 'three';
import type { BeachHourForecast, BeachProfile, CameraMode, PerformanceTelemetry, QualityTier } from '../types/waves';
import type { StrandHistory } from './ocean/strand';
import { BEACH_BY_ID } from '../engine/beaches';
import { coastalProfile, flightSector } from './ocean/sectors';
import { freeAssets } from './ocean/instances';
import { BeachScene } from './ocean/scene';

export interface OceanCanvas3DProps {
  forecast: BeachHourForecast;
  history:StrandHistory;
  beach: BeachProfile;
  forecasts?:Record<string,BeachHourForecast>;
  onFlightBeach?:(id:string)=>void;
  simulated?:boolean;
  navigating?:boolean;
  cameraMode: CameraMode;
  onCameraModeChange?: (mode:CameraMode)=>void;
  qualityTier:QualityTier;
  onPerformanceUpdate: (stats:PerformanceTelemetry)=>void;
  arrivalTrigger?:number;
  className?:string;
  active?:boolean;
  onExit?:()=>void;
  onReady?:(beach:string)=>void;
  sceneRef?:RefObject<BeachScene|null>;
}

export function OceanCanvas3D(props:OceanCanvas3DProps) {
  const canvas=useRef<HTMLCanvasElement>(null);
  const scene=useRef<BeachScene|null>(null);
  const request=useRef<(source:BeachProfile,sector?:string)=>void>(()=>{});
  const renderer=useRef<WebGLRenderer|null>(null);
  const live=useRef(props);
  live.current=props;
  const [unavailable,setUnavailable]=useState(false);
  const [retry,setRetry]=useState(0);
  const [ready,setReady]=useState(false);

  useEffect(()=>{
    const target=canvas.current!;
    const out=live.current.sceneRef;
    let visible=true;
    let frame=0,serial=0,lastCheck=-1000;
    let pending=false;
    const load=(source:BeachProfile,sector?:string)=>{
      const ticket=++serial;
      pending=true;
      const frame=sector?coastalProfile(sector,source):source;
      void BeachScene.prepare(frame,true).then(async ([coast,sites,textures,local,volume])=>{
        if(ticket!==serial||lost)return;
        const p=live.current;
        const previous=scene.current;
        if(sector&&(!previous||p.cameraMode!=='fly'||p.active===false||p.navigating))return;
        if(!renderer.current){
          const r=new WebGLRenderer({canvas:target,alpha:false,antialias:devicePixelRatio<=1.5,powerPreference:'high-performance'});
          r.setClearColor(0,0);
          r.toneMapping=ACESFilmicToneMapping;
          renderer.current=r;
        }
        const abandoned=()=>ticket!==serial||lost||live.current.cameraMode!=='fly'||live.current.active===false||!!live.current.navigating;
        const stage=sector?await BeachScene.prepareFlight(renderer.current,coast,sites,local,abandoned):undefined;
        if(sector&&(!stage||abandoned()))return;
        const f=sector&&!p.simulated?p.forecasts?.[source.id]??p.forecast:p.forecast;
        const world=new BeachScene(renderer.current,coast,sites,textures,local,volume,f,p.cameraMode,p.qualityTier,{
          fly:()=>live.current.onCameraModeChange?.('fly'),
          exit:()=>live.current.onExit?.(),
          home:()=>live.current.onCameraModeChange?.('aerial'),
          perf:stats=>live.current.onPerformanceUpdate(stats),
        },stage);
        world.station=source;
        if(sector&&previous)world.continueFlight(previous);
        world.strand(p.history);
        world.draw(performance.now());
        // Keep the old scene until the new meshes, shader programs and the
        // first completed frame exist. No blank canvas at a sector seam.
        scene.current=world;
        if(p.sceneRef)p.sceneRef.current=world;
        previous?.dispose();
        target.dataset.sector=coast.beach.id;
        setReady(true);setUnavailable(false);
        if(sector&&source.id!==p.beach.id)p.onFlightBeach?.(source.id);
        p.onReady?.(source.id);
      }).catch(error=>{
        if(ticket===serial){
          console.warn('3D rendering unavailable',error);
          if(!scene.current)setUnavailable(true);
        }
      }).finally(()=>{if(ticket===serial)pending=false;});
    };
    request.current=load;
    let lost=false;
    const draw=(ms:number)=>{
      frame=requestAnimationFrame(draw);
      const world=scene.current;
      if(!world||lost)return;
      if(document.hidden||!visible||live.current.active===false){
        if(world.pilot.enabled)world.suspend();
        if(visible&&!document.hidden)world.clock.tick(ms,world.train.omega);
        else world.clock.suspend();
        return;
      }
      world.pilot.enabled=true;
      world.draw(ms);
      const p=live.current;
      if(p.cameraMode==='fly'&&world.pilot.free&&!pending&&!p.navigating&&ms-lastCheck>145){
        lastCheck=ms;
        const next=flightSector(world.beach,world.pilot.pose);
        if(next)load(BEACH_BY_ID[next.forecastId],next.id);
      }
    };
    const cleanup=()=>{
      serial++;
      request.current=()=>{};
      cancelAnimationFrame(frame);
      scene.current?.dispose();
      scene.current=null;
      if(out)out.current=null;
      freeAssets();
      renderer.current?.dispose();
      renderer.current=null;
    };
    const observer=new ResizeObserver(()=>scene.current?.resize());
    const view=new IntersectionObserver(entries=>{visible=entries[0].isIntersecting;});
    const lose=(e:Event)=>{e.preventDefault();lost=true;};
    const restore=()=>{lost=false;setRetry(n=>n+1);};
    target.addEventListener('webglcontextlost',lose);
    target.addEventListener('webglcontextrestored',restore);
    observer.observe(target);
    view.observe(target);
    frame=requestAnimationFrame(draw);
    return ()=>{
      target.removeEventListener('webglcontextlost',lose);
      target.removeEventListener('webglcontextrestored',restore);
      observer.disconnect();
      view.disconnect();
      cleanup();
    };
  },[retry]);

  useEffect(()=>{
    const current=scene.current;
    if(current?.station.id!==props.beach.id||props.cameraMode!=='fly'&&current.beach.id!==props.beach.id){
      request.current(props.beach);
    }
  },[props.beach,props.cameraMode,retry]);

  useEffect(()=>{
    const world=scene.current;
    if(world?.station.id===props.beach.id){
      world.forecastChanged(props.forecast);
      world.strand(props.history);
    }
  },[props.forecast,props.beach.id,props.history]);
  useEffect(()=>{
    scene.current?.select(props.cameraMode);
  },[props.cameraMode,props.arrivalTrigger]);
  useEffect(()=>scene.current?.setQuality(props.qualityTier),[props.qualityTier]);

  return <div className={'ocean-view '+(props.className??'')}>
    <canvas ref={canvas} tabIndex={0} aria-label="Вид на пляж. WASD — полёт, Q и E — высота, R — вернуться к пляжу."
      className="block h-full w-full touch-none cursor-grab active:cursor-grabbing"
      style={{opacity:ready ? 1:0,transition:'opacity .35s',outline:'none'}}/>
    {unavailable && <div className="absolute inset-0 grid place-items-center">
      <div className="apple-glass rounded-[24px] p-5 text-center">
        <p>Не удалось открыть 3D-вид</p>
        <button className="apple-cta mt-3 rounded-full px-4 py-2" onClick={()=>setRetry(n=>n+1)}>Попробовать ещё раз</button>
      </div>
    </div>}
  </div>;
}
export default OceanCanvas3D;
