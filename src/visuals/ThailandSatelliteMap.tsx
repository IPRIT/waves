import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { Map as MapLibreMap, setWorkerUrl } from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { Crosshair, Globe2, Layers, Minus, Mountain, Plus, Waves, X } from 'lucide-react';
import type { BeachHourForecast, BeachProfile, RegionId } from '../types/waves';
import { addAtlas, moveAtlas } from './atlas';
import { portal } from './ocean/portal';
import { FOV_MAP, type WaveClock } from './ocean/waveTrain';
import { buildThailandMapStyle, clamp, findNearestBeach, MapWaveOverlayRenderer,
  projectWebMercator, REGION_CAMERA_PRESETS, renderFallbackVectorBase, type SatelliteMapMode } from './mapWaveOverlay';

setWorkerUrl(maplibreWorkerUrl);

export interface ThailandSatelliteMapProps {
  beaches: BeachProfile[];
  forecastsByBeachId: Record<string, BeachHourForecast>;
  selectedBeachId: string;
  calibratedBeachIds: Set<string>;
  activeRegion: RegionId | 'all';
  onSelectBeach: (beachId: string) => void;
  onPositionPick?:(point:{lng:number;lat:number}|null)=>void;
  onEnter3DBeach: (beachId: string) => void;
  isInteractiveHero?: boolean;
  className?: string;
  controller?:RefObject<MapLibreMap|null>;
  active?:boolean;
  transferring?:boolean;
  split?:boolean;
  clock?:()=>WaveClock|undefined;
  onInit?:(map: MapLibreMap|null)=>void;
}

const regions: [RegionId|'all',string][]=[
  ['all','Таиланд'],['bali','Бали'],['phuket','Пхукет'],['khaolak_krabi','Краби'],['andaman_islands','Острова'],
  ['samui_gulf','Самуи'],['huahin_west','Хуахин'],['east_gulf','Восток'],
];
const basemaps:[SatelliteMapMode,string][]=[['satellite','Спутник'],['hybrid','Гибрид'],['ocean','Глубины']];
const reduce=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
function spaceZoom(w:number,h:number){
  return Math.log2(Math.min(w,h)*2.12/512);
}

function visitRegion(map:MapLibreMap,id:RegionId|'all',duration=1100){
  const area=REGION_CAMERA_PRESETS[id];
  const w=map.getContainer().clientWidth;
  const h=map.getContainer().clientHeight;
  const padX=Math.min(70,w*.1),padY=Math.min(136,h*.21);
  const target=map.cameraForBounds(area.bounds,{padding:{left:padX,right:padX,top:padY,bottom:padY},maxZoom:id==='all'?6.6:11.5});
  if(target)map.flyTo({...target,pitch:area.pitch,bearing:area.bearing,duration:reduce()?0:duration});
}

export function ThailandSatelliteMap(props:ThailandSatelliteMapProps){
  const root=useRef<HTMLDivElement>(null);
  const mount=useRef<HTMLDivElement>(null);
  const overlay=useRef<HTMLCanvasElement>(null);
  const internal=useRef<MapLibreMap|null>(null);
  const mapRef=props.controller??internal;
  const [style,setStyle]=useState<SatelliteMapMode>('satellite');
  const [still,setStill]=useState(false);
  const [travel,setTravel]=useState(false);
  const [waves,setWaves]=useState(true);
  const [menu,setMenu]=useState(false);
  const [auto,setAuto]=useState(true);
  const [offline,setOffline]=useState(false);
  const [available,setAvailable]=useState(true);
  const [near,setNear]=useState<BeachProfile>();
  const [space,setSpace]=useState(false);
  const [detail,setDetail]=useState(false);
  const [region,setRegion]=useState<RegionId|'all'>(props.selectedBeachId.startsWith('bali-')?'bali':props.activeRegion);
  const live=useRef({...props,auto,waves,available,style});
  live.current={...props,auto,waves,available,style};
  const previous=useRef(props.selectedBeachId);
  const prevRegion=useRef(props.activeRegion);
  const hovered=useRef<string|null>(null);
  const goTo=useCallback((b:BeachProfile)=>{
    const map=mapRef.current;
    if(!map)return;
    map.flyTo({center:[b.lon,b.lat],pitch:46,zoom:14.25,
      bearing:b.facingDeg+81,duration:reduce()?0:1480});
  },[mapRef]);
  const zoom=(step:number)=>mapRef.current?.zoomTo(clamp((mapRef.current?.getZoom()??0)+step,0,18),{duration:reduce()?0:330});
  useEffect(()=>{
    const parent=root.current!, canvas=overlay.current!, node=mount.current!;
    const ctx=canvas.getContext('2d');
    if(!ctx)return;
    const overlayRenderer=new MapWaveOverlayRenderer();
    let w=1,h=1,dpr=1,visible=true,frame=0,lastPaint=-100;
    let map:MapLibreMap|null=null;
    const input=live.current;
    const home=input.beaches.find(b=>b.id===input.selectedBeachId)!;
    let loaded=false,disposed=false,entered=false;
    const resize=()=>{
      w=Math.max(1,parent.clientWidth);h=Math.max(1,parent.clientHeight);
      dpr=Math.min(devicePixelRatio,2);
      canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);
      map?.resize();
    };
    resize();
    const update=(ms:number)=>{
      if(disposed||map?.isMoving()&&map?.isZooming()&&map?.getZoom()<4||live.current.active===false||live.current.transferring||document.hidden||!visible)return;
      const p=live.current;
      const pos=map?.getCenter();
      const bounds={centerLon:100,centerLat:9.6,zoom:Math.log2(Math.min(.83*w/4.7,.67*h/7.6)*360/256)};
      const project=(point:[number,number])=>map ? map.project(point):projectWebMercator(...point,bounds,w,h);
      overlayRenderer.render(ctx,{
        width:w,height:h,dpr,project,
        zoom:map?.getZoom()??bounds.zoom,pitch:map?.getPitch()??0,bearing:map?.getBearing()??0,
        centerLon:pos?.lng??100,centerLat:pos?.lat??9.6,
        beaches:p.beaches,forecastsByBeachId:p.forecastsByBeachId,
        selectedBeachId:p.selectedBeachId,calibratedBeachIds:p.calibratedBeachIds,
        activeRegion:p.activeRegion,hoveredBeachId:hovered.current,showWaveOverlay:p.waves,showDepths:p.style==='ocean',
        isMobile:w<680,timeSec:ms*.001,clock:p.clock?.(),
      });
      if(!map){
        ctx.save();ctx.globalCompositeOperation='destination-over';
        renderFallbackVectorBase(ctx,project,w,h);ctx.restore();
      }
      lastPaint=ms;
    };
    const stopHover=()=>{hovered.current=null;};
    const select=(x:number,y:number)=>{
      const id=overlayRenderer.hitTestBeach(x,y);
      if(!id)return;
      const p=live.current;
      const b=p.beaches.find(x=>x.id===id);
      if(!b)return;
      setMenu(false);
      if(p.isInteractiveHero&&!p.split) p.onEnter3DBeach(id);
      else {
        p.onSelectBeach(id);
        map?.flyTo({center:[b.lon,b.lat],zoom:14,pitch:45,bearing:b.facingDeg+81,duration:reduce()?0:1310});
      }
    };
    const fallback=(e:MouseEvent)=>{
      if(!map){
        const r=parent.getBoundingClientRect();
        select(e.clientX-r.left,e.clientY-r.top);
      }
    };
    node.addEventListener('click',fallback);
    try {
      map=new MapLibreMap({
        container:node,style:addAtlas(buildThailandMapStyle('satellite'),home),
        ...(input.isInteractiveHero&&!input.split?portal(home,h).map:{
          center:[home.lon,home.lat],pitch:input.split?40:0,zoom:input.split?13.7:5.7,
        }),
        minZoom:-.45,maxZoom:18,maxPitch:70,attributionControl:false,
        dragRotate:true,touchZoomRotate:true,touchPitch:true,pitchWithRotate:true,
        canvasContextAttributes:{antialias:true},maxTileCacheSize:165,fadeDuration:160,
      });
      const m=map;
      mapRef.current=m;
      m.setVerticalFieldOfView(FOV_MAP);
      m.setCenterClampedToGround(false);
      let goodTiles=0,errors=0;
      const terrain=()=>{
        if(!loaded)return;
        setDetail(m.getZoom()>12.5);
        if(m.getZoom()>11.0&&!m.getTerrain())m.setTerrain({source:'relief',exaggeration:1});
        if(m.getZoom()<10.5&&m.getTerrain())m.setTerrain(null);
      };
      m.on('movestart',()=>{setStill(false);setTravel(true);});
      m.on('moveend',()=>setTravel(false));
      m.on('idle',()=>{if(!disposed)setStill(true);});
      m.on('style.load',()=>{
        if(disposed)return;
        loaded=true;
        if(!input.isInteractiveHero)visitRegion(m,home.region==='bali'?'bali':input.activeRegion,0);
        terrain();
        live.current.onInit?.(m);
      });
      m.on('sourcedata',e=>{
        if(e.sourceId==='esri-imagery' && e.sourceDataType==='content' && e.tile){
          if(!goodTiles++)setOffline(false);
        }
      });
      m.on('error',()=>{
        if(++errors>2&&!goodTiles)setOffline(true);
      });
      const snap=()=>{
        const loc=m.getCenter(),level=m.getZoom();
        const closest=findNearestBeach(live.current.beaches,loc.lng,loc.lat);
        setNear(closest&&closest.distanceKm<3&&level>12 ? closest.beach:undefined);
        setSpace(level<4.4);
        setDetail(level>12.5);
        terrain();
        const state=live.current;
        if(level<15.15)entered=false;
        if(!state.onPositionPick && state.isInteractiveHero && state.auto && !state.split && !state.transferring &&
           !entered && state.active!==false && closest && closest.distanceKm<.98 && level>=15.55){
          entered=true;
          state.onEnter3DBeach(closest.beach.id);
        }
      };
      m.on('moveend',snap);
      m.on('zoomend',terrain);
      m.on('render',()=>{if(m.isMoving())update(performance.now());});
      m.on('mousemove',e=>{
        const hit=overlayRenderer.hitTestBeach(e.point.x,e.point.y);
        if(hovered.current!==hit){
          hovered.current=hit;
          m.getCanvas().style.cursor=hit?'pointer':'';
        }
      });
      m.on('mouseout',stopHover);
      m.on('dragstart',()=>{stopHover();setMenu(false);});
      m.on('click',e=>{
        if(live.current.onPositionPick)live.current.onPositionPick(e.lngLat);
        else select(e.point.x,e.point.y);
      });
    } catch {
      map?.remove();
      map=null;
      mapRef.current=null;
      setAvailable(false);
      setOffline(true);
      live.current.onInit?.(null);
    }
    const observer=new ResizeObserver(resize);
    observer.observe(parent);
    const intersection=new IntersectionObserver(events=>{visible=events[0].isIntersecting;});
    intersection.observe(parent);
    const loop=(t:number)=>{
      frame=requestAnimationFrame(loop);
      if(t-lastPaint>=(w<680?40:32))update(t);
    };
    frame=requestAnimationFrame(loop);
    return ()=>{
      disposed=true;
      cancelAnimationFrame(frame);
      node.removeEventListener('click',fallback);
      observer.disconnect();
      intersection.disconnect();
      mapRef.current=null;
      map?.remove();
    };
  },[mapRef]);

  useEffect(()=>{
    const map=mapRef.current;
    if(!map)return;
    const apply=()=>{
      const online=live.current.active!==false&&!live.current.transferring&&still;
      const base=online&&map.getZoom()>=8.25;
      for(const [key,visible] of Object.entries({
        'esri-imagery-layer':base&&style!=='ocean','esri-labels-layer':online&&style==='hybrid',
        'andaman-depth-layer':style==='ocean','bali-depth-layer':style==='ocean',
      })){
        if(map.getLayer(key))map.setLayoutProperty(key,'visibility',visible?'visible':'none');
      }
    };
    if(map.getLayer('planet-layer'))apply();
    else map.once('style.load',apply);
    return ()=>{map.off('style.load',apply);};
  },[style,mapRef,still,props.active,props.transferring]);
  useEffect(()=>{
    if(previous.current===props.selectedBeachId)return;
    previous.current=props.selectedBeachId;
    const beach=live.current.beaches.find(b=>b.id===live.current.selectedBeachId);
    if(beach&&mapRef.current){moveAtlas(mapRef.current,beach);setRegion(beach.region);}
    if(live.current.active===false||live.current.transferring)return;
    if(beach)goTo(beach);
  },[props.selectedBeachId,goTo,mapRef]);
  useEffect(()=>{
    if(prevRegion.current===props.activeRegion)return;
    prevRegion.current=props.activeRegion;
    setRegion(props.activeRegion);
    const m=mapRef.current;
    if(m&&live.current.active!==false&&!live.current.transferring)visitRegion(m,props.activeRegion);
  },[props.activeRegion,mapRef]);

  const selected=props.beaches.find(b=>b.id===props.selectedBeachId)!;
  const globe=()=>{
    const m=mapRef.current;
    if(m)m.flyTo({center:[100.1,10],pitch:0,bearing:0,
      zoom:spaceZoom(m.getContainer().clientWidth,m.getContainer().clientHeight),duration:reduce()?0:2320});
  };
  const visit=(id:RegionId|'all')=>{
    setRegion(id);
    if(mapRef.current)visitRegion(mapRef.current,id);
  };
  return <div ref={root} className={'satellite '+(travel?'cruising ':'')+(props.isInteractiveHero?'hero-map ':'inset-map ')+(props.className??'')}>
    <div className="map-host" ref={mount}/>
    <canvas className="map-fronts" ref={overlay} aria-hidden="true"/>
    <div className="map-widgets">
      {available&&<>
        <div className="map-actions mist">
          <button title="Слои карты" aria-label="Слои карты" onClick={()=>setMenu(!menu)}>{menu?<X/>:<Layers/>}</button>
          <button title="Наклонить карту" aria-label="Наклонить карту" onClick={()=>{
            const m=mapRef.current;
            if(m)m.easeTo({pitch:m.getPitch()<28?57:0,duration:reduce()?0:650});
          }}><Mountain/></button>
          <button title="Приблизить" aria-label="Приблизить" onClick={()=>zoom(1)}><Plus/></button>
          <button title="Отдалить" aria-label="Отдалить" onClick={()=>zoom(-1)}><Minus/></button>
          <button title="Весь мир" aria-label="Весь мир" onClick={globe}><Globe2/></button>
          <button title="Выбранный пляж" aria-label="Выбранный пляж" onClick={()=>goTo(selected)}><Crosshair/></button>
        </div>
        {menu&&<div className="map-menu mist glass-enter">
          {basemaps.map(([key,title])=><button key={key} aria-pressed={style===key} onClick={()=>{setStyle(key);setMenu(false);}}>{title}</button>)}
          <button aria-pressed={waves} onClick={()=>setWaves(!waves)}><Waves/>{waves?'Скрыть волны':'Показать волны'}</button>
          {props.isInteractiveHero&&!props.split&&<label><input type="checkbox" checked={auto} onChange={()=>setAuto(!auto)}/>Приближать до 3D</label>}
        </div>}
        <div className="map-locations mist no-scrollbar">
          {regions.map(([id,label])=><button key={id} aria-pressed={!space&&region===id} onClick={()=>visit(id)}>{label}</button>)}
        </div>
      </>}
      {props.onPositionPick&&<>
        {available&&<Crosshair className="location-target" aria-hidden="true"/>}
        <div className="map-land pin-actions mist">
          {available?<button onClick={()=>{
            const centre=mapRef.current?.getCenter();
            if(centre)props.onPositionPick?.(centre);
          }}>Искать от центра карты</button>:<span>Выберите пляж в списке</span>}
          <button aria-label="Отменить выбор точки" onClick={()=>props.onPositionPick?.(null)}><X/></button>
        </div>
      </>}
      {!props.onPositionPick&&(near||space)&&<button className="map-land mist" onClick={()=>props.onEnter3DBeach((near??selected).id)}>
        <Crosshair/> В 3D · {(near??selected).nameRu}
      </button>}
      {style==='ocean'&&!space&&<div className="depth-key mist" role="note">
        <b>{detail?'Глубины у пляжа · оценка':'Глубина моря, м'}</b>
        {!detail&&<><i/><span><span>0</span><span>10</span><span>50</span><span>200</span><span>1000+</span></span></>}
        <small>{detail?'Модель дна с учётом прилива':'NOAA ETOPO · шаг ≈ 460 м'}</small>
      </div>}
      {!props.onPositionPick&&offline&&style!=='ocean'&&<div className="map-offline mist">Доступен базовый слой карты</div>}
      <span className="credit">{style==='ocean'?'NOAA · NASA · ESA WorldCover':offline?'NASA · ESA WorldCover':'NASA · ESA WorldCover · Esri · Mapzen'}</span>
    </div>
  </div>;
}

export default ThailandSatelliteMap;
