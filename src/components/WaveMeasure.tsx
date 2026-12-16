import { useEffect, useRef,type RefObject } from 'react';
import { Vector3 } from 'three';
import type { BeachScene } from '../visuals/ocean/scene';

/** A metre bracket on the current transect. Render labels at CSS resolution
 * while keeping both endpoints on the moving profile. */
export function WaveMeasure({scene}:{scene:RefObject<BeachScene|null>}){
  const root=useRef<HTMLDivElement>(null);
  const number=useRef<HTMLSpanElement>(null);
  useEffect(()=>{
    const node=root.current!,text=number.current!;
    const p=new Vector3(),q=new Vector3();
    let id=0,last=0;
    const frame=(now:number)=>{
      id=requestAnimationFrame(frame);
      if(now-last<28)return;
      last=now;
      const w=scene.current,m=w?.sectionMeter;
      if(!w||!m?.visible){node.hidden=true;return;}
      p.set(0,m.high,m.crestZ).project(w.camera);
      q.set(0,m.low,m.troughZ).project(w.camera);
      if(Math.abs(p.x)>.78||Math.abs(q.x)>.94||q.y>=p.y){node.hidden=true;return;}
      node.hidden=false;
      node.style.left=(50+50*p.x)+'%';
      node.style.top=(50-50*p.y)+'%';
      node.style.height=(50*(p.y-q.y))+'%';
      node.style.setProperty('--width',(.5*Math.abs(q.x-p.x)*node.parentElement!.clientWidth)+'px');
      text.textContent=(m.high-m.low).toFixed(2).replace('.',',')+' м';
    };
    id=requestAnimationFrame(frame);
    return ()=>cancelAnimationFrame(id);
  },[scene]);
  return <div ref={root} hidden className="wave-measure hud">
    <i/><span>Эта волна <b ref={number}/></span>
  </div>;
}
