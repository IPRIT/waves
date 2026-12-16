import { buildings } from '../../visuals/ocean/settlement';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe,expect,it } from 'vitest';
import { BEACH_BY_ID,BEACHES } from '../beaches';
import { Coast, grid, HALF, localToLngLat, metres } from '../../visuals/ocean/coast';
import { portal, projectPose } from '../../visuals/ocean/portal';
import { bedElevation, forecastSetup, setEnvelope, TAU, WaveClock, WaveTrain } from '../../visuals/ocean/waveTrain';
import { depthAt } from '../../visuals/ocean/section';
import { strandHistory } from '../../visuals/ocean/strand';
import { TIDE_STATIONS, computeTideAt, computeTideHeightRaw } from '../tides';
import { generatePhysicalFallback } from '../../data/liveApi';
import { forecastBeachHour } from '../physics';
import { getWaveWasmBytes } from '../wasmKernel';

const beach=BEACH_BY_ID['nai-harn'];
const raw=generatePhysicalFallback(beach,new Date('2026-12-15T16:27+07:00')).hourly[168];
const fc=forecastBeachHour(beach,{...raw,incomplete:false,waveHeightM:.82});
const profile=forecastSetup(beach,fc);
const field=(id:string)=>new Coast(BEACH_BY_ID[id],Uint8Array.from(gunzipSync(readFileSync('public/coasts/'+id+'.bin'))).buffer);

describe('The regional catalogue and the 3D terrain use the same metre frame',()=>{
  it('inverts the mesh stretch, including both changes of spacing',()=>{
    for(let i=-HALF+1;i<HALF;i++)expect(grid(metres(i))).toBeCloseTo(HALF+i,6);
  });
  it('packs a real coastline, relief and footprint set for every selectable beach',()=>{
    for(const b of BEACHES){
      const coast=field(b.id);
      expect(Math.abs(coast.sample(0,0)),b.id).toBeLessThan(.45);
      expect(coast.sample(0,5),b.id).toBeLessThan(-2);
      expect(coast.sample(0,-5),b.id).toBeGreaterThan(2);
      expect(coast.sample(0,-7,1),b.id).toBeLessThan(0);
      expect(coast.data.every(Number.isFinite),b.id).toBe(true);
      const features=JSON.parse(gunzipSync(readFileSync('public/coasts/'+b.id+'.sites')).toString());
      expect(features.length).toBe(3);
      expect(readFileSync('public/atlas/'+b.id+'.webp').length,b.id).toBeGreaterThan(5000);
    }
  },15000);
  it('recognises Nai Harn Lake, the island south of the bay and the intervening sea',()=>{
    const coast=field('nai-harn');
    function at(lon:number,lat:number,layer:number) {
      const e=(lon-beach.lon)*111319.49*Math.cos(beach.lat*Math.PI/180);
      const n=(lat-beach.lat)*111319.49;
      const t=beach.facingDeg*Math.PI/180;
      return coast.sample(e*Math.cos(t)-n*Math.sin(t),-e*Math.sin(t)-n*Math.cos(t),layer);
    }
    expect(at(98.3092,7.7773,3)).toBeGreaterThan(.7);
    expect(at(98.3009,7.76554,0)).toBeLessThan(-20);
    expect(at(98.3019,7.771,0)).toBeGreaterThan(150);
  });
  it('steps both Nai Harn hotel wings across the actual slope without a giant exposed plinth',()=>{
    const coast=field('nai-harn');
    const data=JSON.parse(gunzipSync(readFileSync('public/coasts/nai-harn.sites')).toString());
    const hotels=data[0].filter((e:number[])=>e[1]===1);
    expect(hotels).toHaveLength(2);
    for(const hotel of hotels){
      const mesh=buildings(coast,[[hotel],[],[]],{});
      const {position,aSite}=mesh.geometry.attributes;
      const levels=new Set<number>();
      let height=0;
      for(let i=0;i<position.count;i++){
        if(aSite.getZ(i)===0)height=Math.max(height,aSite.getY(i));
        if(aSite.getZ(i)<0&&aSite.getY(i)===0)levels.add(position.getY(i));
      }
      expect(levels.size).toBeGreaterThan(3);
      expect(height).toBeLessThan(11);
      mesh.geometry.dispose();mesh.material.dispose();
    }
  });
  it('matches MapLibre center, slant distance, direction and field of view',()=>{
    for(const b of BEACHES)for(const h of [390,844,1080]){
      const {eye,map}=portal(b,h);
      const frame=projectPose(b,h,eye);
      expect(frame.center[0]).toBeCloseTo(map.center[0],8);
      expect(frame.center[1]).toBeCloseTo(map.center[1],8);
      expect(frame.pitch).toBeCloseTo(map.pitch,6);
      expect(frame.zoom).toBeCloseTo(map.zoom,6);
      expect(frame.bearing).toBeCloseTo(map.bearing,6);
      expect(localToLngLat(b,0,0)).toEqual([b.lon,b.lat]);
    }
  });
});

describe('Wave propagation and intertidal profile',()=>{
  it('uses the same binary as the compiled WASM solver',()=>{
    expect(Buffer.from(getWaveWasmBytes()).equals(readFileSync('src/engine/wavePhysics.wasm'))).toBe(true);
  });
  it('advances one full cycle in the requested period at all display cadences',()=>{
    for(const fps of [15,30,60,90,120,144]){
      const train=new WaveTrain({...profile,height:.78,period:10});
      const clock=new WaveClock();
      let previous=Infinity;
      for(let i=0;i<=fps*10;i++){
        clock.tick(i*1000/fps,train.omega);
        const s=train.distanceAt(2*TAU-clock.radians);
        expect(s).toBeLessThan(previous);
        previous=s;
      }
      expect(clock.radians).toBeCloseTo(TAU,7);
      expect(train.at(previous)).toBeCloseTo(TAU,4);
    }
  });
  it('keeps phase increasing and kA bounded across the stress matrix',()=>{
    for(const height of [0,.08,.56,1.8,4.5,15,18])for(const period of [3,6,9,14,24]){
      const wave=new WaveTrain({...profile,height,period,incidence:.86});
      let max=0, step=Infinity;
      for(let j=0;j<wave.table.length/4;j++){
        const [phi,kz,a,d]=wave.table.subarray(j*4,j*4+4);
        max=Math.max(max,Math.hypot(wave.alongK,kz)*a);
        if(j)step=Math.min(step,phi-wave.table[j*4-4]);
        if(height===0&&a)throw new Error('flat setting has vertical displacement');
        if(!(d>=0&&Number.isFinite(d)))throw new Error('invalid depth');
      }
      expect(step).toBeGreaterThan(0);
      expect(max).toBeLessThan(.340001);
      expect(wave.period).toBeGreaterThanOrEqual(period);
    }
  });
  it('sends groups shoreward with real lulls instead of scaling a stationary crest',()=>{
    const series=Array.from({length:220},(_,s)=>setEnvelope(s));
    expect(Math.max(...series)).toBeGreaterThan(1.12);
    expect(Math.min(...series)).toBeLessThan(.34);
    expect(Math.max(...series) / Math.min(...series)).toBeGreaterThan(4);
    expect(setEnvelope(30,0,16)).toBe(setEnvelope(46,0,0));
    const wave=new WaveTrain({...profile,height:.81,period:9.6});
    expect(wave.at(1,1)).toBeGreaterThan(wave.at(40,1));
  });
  it('moves the wet line, shallow terrace and breaker without moving the bed',()=>{
    const low=new WaveTrain({...profile,height:.79,tide:-1.06});
    const high=new WaveTrain({...profile,height:.79,tide:.82});
    expect(depthAt(low,25)).toBeLessThan(.8);
    expect(depthAt(high,3)).toBeGreaterThan(.6);
    expect(low.line).toBeGreaterThan(high.line+14);
    expect(low.breaker).toBeGreaterThan(high.breaker*3);
    for(const wave of [low,high])expect(bedElevation(wave.line,wave.slope,true)).toBeCloseTo(wave.tide,3);
  });
  it('does not seed a high-tide stain from the future or from another scenario',()=>{
    const timeline=[1,2.4,.74,.62,3.8].map(heightM=>({...fc,tide:{...fc.tide,heightM}}));
    const past=strandHistory(beach,timeline,3,timeline[3],false);
    expect(past.age).toBe(2);
    expect(past.elevation).toBeGreaterThan(.36);
    const fresh=strandHistory(beach,timeline,3,timeline[3],true);
    expect(fresh.elevation).toBeCloseTo(.62-TIDE_STATIONS.phuket_west.meanLevelM,5);
  });
});

describe('Thai Hydrographic Department station checks',()=>{
  it('matches Phuket predictions on the afternoon of 15 Dec 2026 in local time',()=>{
    const station='phuket_west';
    const peak=computeTideHeightRaw(station,'2026-12-15T14:00:00+07:00');
    const ebb=computeTideAt(station,'2026-12-15T15:00:00+07:00');
    expect(peak.heightM).toBeGreaterThan(ebb.heightM);
    expect(Math.abs(ebb.heightM-2.5)).toBeLessThan(.12);
    expect(ebb.state).toBe('falling');
    expect(Math.abs(Date.parse(ebb.nextLowIso)-Date.parse('2026-12-15T20:00:00+07:00'))).toBeLessThan(45*60000);
  });
  it('uses all eight constituents and explicit validation results at twelve reference stations',()=>{
    expect(Object.keys(TIDE_STATIONS)).toHaveLength(16);
    for(const t of Object.values(TIDE_STATIONS)){
      expect(Object.keys(t.harmonics)).toHaveLength(8);
      if(t.id.startsWith('bali_'))continue;
      expect(t.validationMaeM).toBeGreaterThan(0);
      expect(t.validationMaeM).toBeLessThan(.08);
    }
  });
});

describe('Continuous Phuket coast',()=>{
  it('uses the rich grid stride for the sand, DEM and lagoon filters',()=>{
    const bytes=Uint8Array.from(gunzipSync(readFileSync('public/phuket/nai-harn.bin'))).buffer;
    const c=new Coast(beach,bytes);
    expect(c.axis.length).toBe(577);
    expect(c.sample(0,20,2)).toBeGreaterThan(.6);
    for(const x of [-702,-599,533,700])expect(c.sample(x,0,2)).toBeLessThan(.02);
    expect(c.sample(-242,6,3)).toBeLessThan(.02);
    expect(c.sample(-242,6,1)).toBeGreaterThan(0);
    expect(c.sample(-242,6,1)).toBeLessThan(.37);
  });
});

describe('Nai Harn low-tide regression',()=>{
  it('builds a crest and keeps the advancing front moving across the terrace',()=>{
    const w=new WaveTrain({...profile,terrace:true,tide:-.735,height:.7,period:9.2,incidence:.035});
    expect(w.at(w.breaker,2)).toBeGreaterThan(w.at(230,2)*1.25);
    expect(5*w.omega/w.at(5)).toBeGreaterThan(2.5);
    expect(w.breakTime).toBeLessThan(16);
    let previous=0;
    for(let d=0;d<=w.breaker+5;d+=.25){
      const speed=w.omega/w.at(d,1);
      expect(speed).toBeGreaterThanOrEqual(previous-1e-5);
      previous=speed;
    }
  });
  it('keeps mapped sand on the exposed seaward side of beach polygons',()=>{
    let checked=0;
    for(const b of BEACHES){
      const coast=field(b.id);
      for(let x=-100;x<=100;x+=10){
        const z=coast.shoreAt(x);
        if(coast.sample(x,z+3,2)<.85 || coast.sample(x,z,2)<.9)continue;
        for(const m of [3,6,9,12]){
          if(coast.sample(x,z-m)<m*.82 || coast.sample(x,z-m,3)>.02)continue;
          expect(coast.sample(x,z-m,2),b.id+' x='+x+' d='+m).toBeGreaterThan(.4);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(1000);
  },30000);
});
