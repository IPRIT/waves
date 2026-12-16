import { useEffect, useRef, useState } from 'react';
import type { Map as LibreMap } from 'maplibre-gl';
import type { BeachProfile, CameraMode } from '../types/waves';
import type { BeachScene } from '../visuals/ocean/scene';
import { portal, projectPose } from '../visuals/ocean/portal';
import type { HeroStageMode } from './HeroWaveStage';

type View = { map:boolean; water:boolean; moving:boolean; split:boolean };
function settled(mode:HeroStageMode):View{
  return {map:mode!=='3d',water:mode!=='satellite',moving:false,split:mode==='split'};
}

/** Only one renderer is in motion at a time near the seam. Keep both mounted,
 * wait for valid terrain/imagery and overlap at a single geographical pose.
 * A new command cancels the previous flight at its current position. */
export function useDescent(mode:HeroStageMode,beach:BeachProfile,camera:CameraMode,space:boolean){
  const scene=useRef<BeachScene|null>(null);
  const map=useRef<LibreMap|null>(null);
  const [view,setView]=useState<View>(()=>settled(mode));
  const [opened,setOpened]=useState(mode!=='3d');
  const previous=useRef(mode);
  const current=useRef(mode);
  const fallback=useRef(false);
  const latestCamera=useRef(camera);
  latestCamera.current=camera;
  const keep=useRef<{center:[number,number];pitch:number;bearing:number;zoom:number} | undefined>(undefined);
  useEffect(()=>{
    const from=previous.current;
    previous.current=mode;
    if(mode!=='3d')setOpened(true);
    if(from===mode && current.current===mode)return;
    const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
    if(from==='split'||mode==='split'||reduced||fallback.current){
      current.current=mode;
      setView(settled(mode));
      const m=map.current;
      if(mode==='split'&&m){
        m.stop();
        m.jumpTo({center:[beach.lon,beach.lat],zoom:13.45,pitch:40,bearing:beach.facingDeg+81});
      }
      if(mode!=='satellite')scene.current?.pilot.fromMap(latestCamera.current,0);
      return;
    }
    const entering=mode==='3d';
    setView({split:false,map:entering,water:true,moving:true});
    const start=performance.now();
    let tick=0,cancelled=false;
    const next=(fn:()=>void)=>{
      if(!cancelled)tick=requestAnimationFrame(fn);
    };
    const done=()=>{
      if(cancelled)return;
      setView(settled(mode));
      current.current=mode;
    };
    const ready=()=>{
      const world=scene.current,m=map.current;
      if(!world||world.station.id!==beach.id||!m||!m.getStyle()?.projection){
        if(fallback.current||performance.now()-start>4200){
          scene.current?.pilot.fromMap(latestCamera.current,0);
          done();
        }else next(ready);
        return;
      }
      m.stop();
      m.resize();
      const el=m.getContainer();
      const frame=world.beach;
      const bridge=portal(frame,el.clientHeight);
      const startFlight=performance.now();
      const track=()=>{
        // Keep the map plane and the displaced sea in the same frustum while
        // their opacity changes. Do not pause at the handoff height.
        m.jumpTo(projectPose(frame,el.clientHeight,world.pilot.pose));
      };
      if(entering){
        keep.current={center:m.getCenter().toArray(),zoom:m.getZoom(),pitch:m.getPitch(),bearing:m.getBearing()};
        world.pilot.toMap(0);
        const zoom=m.getZoom();
        const length=zoom<4.2?2800:zoom<10?2010:zoom<14.4?1240:780;
        const dst={...bridge.map,duration:length};
        if(zoom<11.5)m.flyTo({...dst,curve:1.04});
        else m.easeTo(dst);
        const aligned=()=>{
          if((m.isMoving()||Math.abs(m.getZoom()-bridge.map.zoom)>.02)&&performance.now()-startFlight<length+280){
            next(aligned);return;
          }
          m.jumpTo(bridge.map);
          setView({map:false,water:true,split:false,moving:true});
          world.pilot.fromMap(latestCamera.current,1680);
          const time=performance.now();
          const descend=()=>{
            const elapsed=performance.now()-time;
            if(elapsed<393)track();
            if(elapsed>1680)done();
            else next(descend);
          };
          next(descend);
        };
        next(aligned);
      }else{
        m.jumpTo(bridge.map);
        const duration=world.pilot.pose.y>450?852:1690;
        let handoff=0;
        world.pilot.toMap(duration);
        const aligned=()=>{
          const elapsed=performance.now()-startFlight;
          if(elapsed>=duration-414&&world.pilot.pose.y>740){
            track();
            if(!handoff){
              setView({map:true,water:true,moving:true,split:false});
              handoff=performance.now();
            }
          }
          if(!handoff&&elapsed<duration+350||handoff&&performance.now()-handoff<395){
            next(aligned);return;
          }
          const saved=keep.current;
            const destination=space ? {center:[100,10] as [number,number],zoom:Math.log2(Math.min(el.clientHeight,el.clientWidth)*2.12/512),pitch:0,bearing:0}
              : saved && saved.zoom<14.8 && saved.zoom>4.5 && Math.abs(saved.center[0]-beach.lon)<3 ? saved : {center:[beach.lon,beach.lat] as [number,number],zoom:11.2,bearing:0,pitch:28};
            m.flyTo({...destination,duration:space?2710:1390,curve:1.04});
            done();
        };
        next(aligned);
      }
    };
    next(ready);
    return ()=>{
      cancelled=true;
      cancelAnimationFrame(tick);
    };
  },[mode,beach,space]);

  return {scene,map,opened:opened||mode!=='3d',view,onInit:(m:LibreMap|null)=>{fallback.current=m===null;}};
}
