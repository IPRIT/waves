import {describe,expect,it,vi,afterEach} from 'vitest';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {BEACHES,BEACH_BY_ID,THAILAND_BEACHES} from '../beaches';
import {forecastBeachHour} from '../physics';
import {clearLiveApiCache,fetchAllBeachesSignals,generatePhysicalFallback} from '../../data/liveApi';
import {swimming} from '../conditions';
import { lighting } from '../../visuals/ocean/sky';
import { PHUKET,nearestSector,changeFrame,localToLngLat,flightSector,coastalProfile,relativePoint } from '../../visuals/ocean/sectors';
import { sectorGrid,sectorMetres } from '../../visuals/ocean/field';
import { arrivalOffset,breakProgress,crestSlope,frontOffset,peelDelay,setEnvelope,WaveTrain } from '../../visuals/ocean/waveTrain';

const nai=BEACH_BY_ID['nai-harn'];
const kuta=BEACH_BY_ID['bali-kuta'];
const epoch=new Date('2026-12-15T16:30:00+07:00');
const wave=new WaveTrain({tide:.4,terrace:true,slope:.058,height:1.9,period:9.5,incidence:.07});

afterEach(()=>{vi.unstubAllGlobals();clearLiveApiCache();});
describe('Geographic frame hand-off',()=>{
  it('covers the Phuket frame catalogue with packed fields, roads, buildings and local imagery',()=>{
    const entries=Object.entries(PHUKET);
    expect(entries.length).toBeGreaterThan(300);
    for(const [id,p] of entries){
      const base='public/phuket/'+id;
      const field=gunzipSync(readFileSync(base+'.bin'));
      expect(field.toString('ascii',0,4),id).toBe('SW06');
      expect(field.byteLength,id).toBe(4+577*577*5);
      const sites=JSON.parse(gunzipSync(readFileSync(base+'.sites')).toString());
      expect(sites.length,id).toBe(5);
      expect(readFileSync(base+'.webp').toString('ascii',8,12),id).toBe('WEBP');
      expect(nearestSector(p[0],p[1]).id,id).toBe(id);
      if(id==='nai-harn'){
        expect(sites[1].length).toBeGreaterThan(250);
        expect(sites[1].some((r:number[])=>r[0]===2)).toBe(true);
        expect(sites[2]).toHaveLength(1);
      }
    }
  },18000);
  it('inverts the 577 sample grid and retains detail through the handoff',()=>{
    for(let i=-287;i<=287;i++)expect(sectorGrid(sectorMetres(i))).toBeCloseTo(i+288,6);
    expect(sectorMetres(190)).toBe(380);
    expect(sectorMetres(250)-sectorMetres(249)).toBeLessThan(22);
  });
  it('preserves geographic eye and heading even if the next shore faces the other way',()=>{
    const pose={x:2153,z:-600,y:242,yaw:1.67,pitch:.42,fov:57};
    for(const id of ['kata-noi','bang-tao','pk025','pk252','ya-nui']){
      const other=coastalProfile(id,nai);
      const frame=changeFrame(pose,nai,other);
      const [x,z]=relativePoint(nai,...localToLngLat(other,frame.x,frame.z));
      expect(x).toBeCloseTo(pose.x,5);expect(z).toBeCloseTo(pose.z,5);
      expect(frame.y).toBe(pose.y);expect(frame.fov).toBe(pose.fov);
      expect(Math.cos(frame.yaw+other.facingDeg*Math.PI/180)).toBeCloseTo(Math.cos(pose.yaw+nai.facingDeg*Math.PI/180),8);
    }
    const [lon,lat]=PHUKET['kata-noi'];
    const [x,z]=relativePoint(nai,lon,lat);
    expect(flightSector(nai,{...pose,x,z})?.forecastId).toBe('kata-noi');
    expect(flightSector(nai,{...pose,x:290,z:0})).toBeUndefined();
    expect(flightSector(kuta,pose)).toBeUndefined();
  });
});

describe('Breaking phase and depth',()=>{
  it('separates adjacent groups and preserves longshore phase derivatives',()=>{
    expect(setEnvelope(0,0)-setEnvelope(0,100)).toBeGreaterThan(.38);
    for(let t=0;t<75;t+=1.3){
      const x=t*5;
      expect((frontOffset(x+.001,t)-frontOffset(x-.001,t))/.002).toBeCloseTo(crestSlope(x,t),6);
    }
    expect(Math.abs(peelDelay(wave,24,0)-peelDelay(wave,-24,0))).toBeGreaterThan(1.5);
    expect(arrivalOffset(wave,0,0)).toBeCloseTo(0,12);
    expect(arrivalOffset(wave,-23,0)).toBeGreaterThan(0);
    expect(arrivalOffset(wave,23,0)).toBeLessThan(0);
  });
  it('limits the developing lip to the depth of a breaking crest',()=>{
    const phase=wave.at(wave.breaker);
    expect(breakProgress(wave,0,10,phase,1,wave.depthAtBreak*1.95)).toBeLessThan(-1);
    expect(breakProgress(wave,0,10,phase,1,.12)).toBeGreaterThan(2);
  });
});

describe('Per-site weather, forecast availability and bathing information',()=>{
  it('uses the same moment in Bali and Thailand and independent weather-layer winds',()=>{
    expect(THAILAND_BEACHES.length).toBe(37);expect(BEACHES.length).toBe(54);
    const th=generatePhysicalFallback(nai,epoch).hourly[168];
    const id=generatePhysicalFallback(kuta,epoch).hourly[168];
    expect(Date.parse(id.timeIso)).toBe(Date.parse(th.timeIso));
    expect(id.timeIso).toContain('T17:00:00+08:00');
    const f=forecastBeachHour(nai,{...th,incomplete:false,cloudCoverPct:87,cloudLowPct:0,cloudMidPct:4,cloudHighPct:84,
      cloudSpeedKmh:18,cloudDirectionDeg:0,cloudMidSpeedKmh:36,cloudMidDirectionDeg:180,cloudHighSpeedKmh:72,cloudHighDirectionDeg:270});
    const sky=lighting(nai,f);
    expect(sky.uLayers.toArray()).toEqual([0,.04,.84]);
    expect(sky.uCloudWind.length()).toBeCloseTo(5,5);
    expect(sky.uMidWind.length()).toBeCloseTo(10,5);
    expect(sky.uHighWind.length()).toBeCloseTo(20,5);
    expect(sky.uMidWind.dot(sky.uCloudWind)).toBeCloseTo(-50,5);
    expect(swimming({...f,solarElevationDeg:-9},'open_meteo_live').tone).toBe('avoid');
  });
  it('recovers after a transient 503 without turning a missed signal into a green light',async()=>{
    const hour=generatePhysicalFallback(nai,epoch).hourly;
    const time=hour.map(r=>r.timeIso.slice(0,16));
    let weatherCalls=0;
    vi.stubGlobal('fetch',async (url:string)=>{
      if(url.includes('marine-api'))return new Response(JSON.stringify({hourly:{time,wave_height:time.map(()=>.8),wave_period:time.map(()=>9),wave_direction:time.map(()=>257)}}));
      if(!weatherCalls++)return new Response(null,{status:503});
      return new Response(JSON.stringify({hourly:{time,wind_speed_10m:time.map(()=>9),wind_direction_10m:time.map(()=>90)}}));
    });
    const data=await fetchAllBeachesSignals([nai],{forceRefresh:true});
    const raw=data[nai.id].hourly[168];
    expect(weatherCalls).toBe(2);expect(raw.windSpeedKmh).toBe(9);
    expect(raw.missingGust).toBe(true);expect(raw.missingClouds).toBe(true);
    const f=forecastBeachHour(nai,raw);
    expect(swimming({...f,p50M:.17,p90M:.34,ripRisk01:0},'open_meteo_live').tone).toBe('unknown');
  });
});
