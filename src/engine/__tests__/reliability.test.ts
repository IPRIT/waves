import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearLiveApiCache, fetchAllBeachesSignals, findCurrentHourIndex, generatePhysicalFallback } from '../../data/liveApi';
import { parseCommunitySignal } from '../../data/signalParser';
import { THAILAND_BEACHES, BEACH_BY_ID } from '../beaches';
import { computePhysicsIntermediate, forecastBeachHour } from '../physics';
import { applyBayesianObservation, computeCalibrationMetrics,createInitialPosteriorStore,exportPosteriorsJson,importPosteriorsJson } from '../learning';
import { currentHazard, quieterHours,swimming } from '../conditions';
import { makeBrief,printBrief } from '../brief';

const beach=BEACH_BY_ID['nai-harn'];
const now=new Date('2026-12-15T16:57:00+07:00');
const hours=generatePhysicalFallback(beach,now).hourly;
const signal={...hours[168],incomplete:false,waveHeightM:.68,swellHeightM:.5,secondarySwellHeightM:.32,windWaveHeightM:.24};

afterEach(()=>{vi.unstubAllGlobals();clearLiveApiCache();});
describe('Time, coverage and variance',()=>{
  it('uses the ongoing hour even at hh:57, with exact ±7 day endpoints',()=>{
    expect(findCurrentHourIndex(hours,now)).toBe(168);
    expect(hours.length).toBe(337);
    expect(hours[0].timeIso).toBe('2026-12-08T16:00:00+07:00');
    expect(hours[336].timeIso).toBe('2026-12-22T16:00:00+07:00');
  });
  it('counts unexplained spectral energy only once and scales overfull partitions',()=>{
    for(const waveHeightM of [.45,.68,1.83]){
      const p=computePhysicsIntermediate(beach,{...signal,waveHeightM});
      expect(p.offshoreCombinedM).toBeCloseTo(waveHeightM,6);
    }
  });
  it('does not silently copy another beach when the second marine cell is missing',async()=>{
    const time=hours.map(h=>h.timeIso.slice(0,16));
    const series=(v:number)=>time.map(()=>v);
    const marine={time,wave_height:series(.77),wave_direction:series(252),wave_period:series(8)};
    const weather={time,wind_speed_10m:series(8),wind_direction_10m:series(55),cloud_cover_high:series(45)};
    const requests:string[]=[];
    vi.stubGlobal('fetch',async(url:string)=>{
      requests.push(url);
      const data=url.includes('marine-api')?[marine,{time,wave_height:time.map(()=>null)}]:[weather,weather];
      return new Response(JSON.stringify(data.map(hourly=>({hourly}))));
    });
    const data=await fetchAllBeachesSignals([beach,BEACH_BY_ID.kata],{forceRefresh:true});
    expect(requests).toHaveLength(2);
    expect(requests[0]).toContain('forecast_hours=169');
    expect(data[beach.id].dataSource).toBe('open_meteo_live');
    expect(data[beach.id].hourly[0].cloudHighPct).toBe(45);
    expect(data[beach.id].hourly[0].missingSecondary).toBe(true);
    expect(data.kata.dataSource).toBe('physical_fallback');
    expect(data.kata.hourly[168].incomplete).toBe(true);
  });
  it('does not treat a chat message with only a location or wind speed as a wave observation',()=>{
    for(const text of ['Привет, Най Харн','Kata beach, 10 km/h','На Най Харне красный флаг']){
      expect(parseCommunitySignal(text,THAILAND_BEACHES).checkInPayload).toBeNull();
    }
    const report=parseCommunitySignal('На Най Харне волны 0,9 метра, слабый ветер',THAILAND_BEACHES);
    expect(report.checkInPayload?.beachId).toBe(beach.id);
    expect(report.estimatedHeightM).toBe(.9);
  });
});

describe('Swimming, warnings and calibration',()=>{
  const f=forecastBeachHour(beach,signal);
  it('does not infer permission to swim in an offline, simulated or incomplete forecast',()=>{
    expect(swimming(f,'physical_fallback').tone).toBe('unknown');
    expect(swimming(f,'open_meteo_live',true).tone).toBe('unknown');
    expect(swimming({...f,raw:{...signal,incomplete:true}},'cached_live').tone).toBe('unknown');
    expect(swimming({...f,raw:{...signal,weatherCode:95}},'open_meteo_live').tone).toBe('avoid');
    expect(swimming({...f,p50M:2},'open_meteo_live').tone).toBe('avoid');
  });
  it('never promotes a missing beach in a brief or an all-offline period',()=>{
    const offline=forecastBeachHour(beach,hours[168]);
    const b=makeBrief([beach],{[beach.id]:offline},now);
    expect(b.calm).toHaveLength(0);
    expect(b.surf).toHaveLength(0);
    expect(quieterHours([offline,offline,offline],0)).toBe(-1);
    expect(printBrief(b)).toContain('сезонные оценки');
  });
  it('scores the prediction made before updating the model, including after a JSON round trip',()=>{
    const {nextStore,result}=applyBayesianObservation(createInitialPosteriorStore(),{
      beachId:beach.id,regime:'choppy',heightClass:'large',wind:'breeze',
      observedHeightM:1.55,timestampIso:now.toISOString(),tags:['Красные флаги'],
    },signal,{persist:false});
    const restored=importPosteriorsJson(exportPosteriorsJson(nextStore),THAILAND_BEACHES,false);
    const metrics=computeCalibrationMetrics(restored);
    expect(metrics.evaluatedCount).toBe(1);
    expect(metrics.calibratedMaeM).toBeCloseTo(Math.abs(1.55-result.beforeForecast.p50M),3);
    expect(metrics.improvementPct).toBe(0);
    expect(currentHazard(restored[beach.id],+now+40000)?.tone).toBe('avoid');
    expect(currentHazard(restored[beach.id],+now+3601000)).toBeUndefined();
  });
  it('rejects invalid imports instead of silently clearing a model',()=>{
    expect(()=>importPosteriorsJson('{}',THAILAND_BEACHES,false)).toThrow();
    expect(()=>importPosteriorsJson('{"posteriors":{"kata":{"weights":[0]}}}',THAILAND_BEACHES,false)).toThrow();
  });
});
