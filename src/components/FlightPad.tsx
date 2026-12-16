import { useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react';
import { ArrowDown, ArrowUp, Move, RotateCcw, Binoculars, X } from 'lucide-react';
import { viewpoints } from '../visuals/ocean/flight';
import { localToLngLat, relativePoint } from '../visuals/ocean/sectors';
import type { BeachScene } from '../visuals/ocean/scene';

export function FlightPad({scene,onHome}:{scene:RefObject<BeachScene|null>;onHome:()=>void}){
  const [menu,setMenu]=useState(false);
  const [inverted,setInverted]=useState(false);
  const [station,setStation]=useState('');
  const button=useRef<HTMLButtonElement>(null);
  const panel=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(!menu)return;
    const close=(e:globalThis.PointerEvent)=>{if(!panel.current?.contains(e.target as Node)&&!button.current?.contains(e.target as Node))setMenu(false);};
    const esc=(e:KeyboardEvent)=>{if(e.key==='Escape')setMenu(false);};
    document.addEventListener('pointerdown',close);
    document.addEventListener('keydown',esc);
    return ()=>{document.removeEventListener('pointerdown',close);document.removeEventListener('keydown',esc);};
  },[menu]);
  const dot=useRef<HTMLSpanElement>(null);
  const altitude=useRef<HTMLSpanElement>(null);
  const distance=useRef<HTMLSpanElement>(null);
  const compass=useRef<HTMLSpanElement>(null);
  useEffect(()=>{
    const world=scene.current;
    const id=window.setInterval(()=>{
      const camera=scene.current?.pilot.pose;
      if(!camera||!altitude.current||!distance.current)return;
      altitude.current.textContent=Math.max(0,Math.round(camera.y))+' м';
      if(compass.current&&scene.current){
        const heading=Math.round((camera.yaw*180/Math.PI+scene.current.beach.facingDeg)%360+360)%360;
        compass.current.textContent=String(heading).padStart(3,'0')+'°';
      }
      const world=scene.current;
      const d=world?Math.hypot(...relativePoint(world.station,...localToLngLat(world.beach,camera.x,camera.z))):0;
      distance.current.textContent=d<1000?Math.round(d)+' м':(d*.001).toFixed(1).replace('.',',')+' км';
    },120);
    return ()=>{
      clearInterval(id);
      if(world)Object.assign(world.pilot.stick,{forward:0,right:0,up:0});
    };
  },[scene]);
  const control=(e:PointerEvent<HTMLButtonElement>)=>{
    const stick=scene.current?.pilot.stick;
    if(!stick||!dot.current)return;
    const {left,top,width,height}=e.currentTarget.getBoundingClientRect();
    const x=(e.clientX-left)/width-.5,y=(e.clientY-top)/height-.5;
    const r=Math.max(.31,Math.hypot(x,y));
    stick.forward=-y/r;stick.right=x/r;
    dot.current.style.transform=`translate(${x/r*26}px,${y/r*26}px)`;
  };
  const reset=()=>{
    if(scene.current)Object.assign(scene.current.pilot.stick,{right:0,forward:0});
    if(dot.current)dot.current.style.transform='';
  };
  const lift=(up:number)=>{if(scene.current)scene.current.pilot.stick.up=up;};
  return <div className="pilot hud">
    <div className="fly-readout mist">
      <span aria-label="Курс" ref={compass}/><span>Высота <b ref={altitude}/></span><span>До пляжа <b ref={distance}/></span>
      <button ref={button} className="views-button" title="Ракурсы" aria-label="Ракурсы" aria-expanded={menu}
        onClick={()=>{
          const world=scene.current;
          setInverted(world?.pilot.inverted??false);
          setStation(world?.beach.id??'');
          setMenu(!menu);
        }}>{menu?<X/>:<Binoculars/>}</button>
      <button onClick={onHome} aria-label="Вернуться к пляжу"><RotateCcw/>К пляжу</button>
    </div>
    {menu&&<div ref={panel} className="view-finder mist glass-enter">
      {viewpoints.map(([id,label])=>['yacht','inlet','hotel','hill','temple'].includes(id)&&station!=='nai-harn'?null:
        <button key={id} onClick={()=>{scene.current?.pilot.lookAt(id);setMenu(false);}}>{label}</button>)}
      <label><input type="checkbox" checked={inverted} onChange={e=>{
        const next=e.currentTarget.checked;
        setInverted(next);
        if(scene.current)scene.current.pilot.inverted=next;
        try{localStorage.setItem('waveorbis:invert',String(next));}catch{ /* local preference only */ }
      }}/> Инверсия обзора</label>
    </div>}
    <div className="keys mist">WASD · полёт <span>Q / E · высота</span> Shift · быстрее</div>
    <button className="joystick mist" aria-label="Джойстик полёта" onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);control(e);}}
      onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))control(e);}}
      onLostPointerCapture={reset} onPointerCancel={reset} onPointerUp={reset}><span ref={dot}><Move/></span></button>
    <div className="lift mist">{[1,-1].map(n=><button key={n}
      aria-label={n===1?'Подняться':'Снизиться'} onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);lift(n);}}
      onPointerUp={()=>lift(0)} onPointerCancel={()=>lift(0)} onLostPointerCapture={()=>lift(0)}>
      {n===1?<ArrowUp/>:<ArrowDown/>}
    </button>)}</div>
  </div>;
}
