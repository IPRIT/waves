import {describe,expect,it} from 'vitest';
import {alignPartitions} from '../../data/swellTracks';
import {generatePhysicalFallback} from '../../data/liveApi';
import {BEACH_BY_ID} from '../beaches';
import {computePhysicsIntermediate} from '../physics';

const site=BEACH_BY_ID['nai-harn'];
const reference=generatePhysicalFallback(site,new Date('2026-12-16T22:00:00+07:00')).hourly[168];
// Seven adjacent hours around a rank exchange in MFWAM on 16–17 December.
function crossing(){
  return [[.84,249,9.6,.22,137,3.85],[.82,212,9.1,.28,168,4.2],[.78,174,8.45,.32,198,4.6],
    [.76,137,8.15,.38,229,4.8],[.72,174,8.45,.38,189,4.55],[.68,212,9.1,.36,148,4.1],
    [.64,249,9.6,.36,108,3.7]].map(([h,d,t,h2,d2,t2],i)=>({
    ...reference,incomplete:false,missingSecondary:false,
    timeIso:new Date(Date.parse(reference.timeIso)+3600000*i).toISOString(),
    windWaveDirectionDeg:86,windWaveHeightM:.39,swellHeightM:.42,waveHeightM:h,
    swellDirectionDeg:d,swellPeriodS:t,secondarySwellHeightM:h2,
    secondarySwellDirectionDeg:d2,secondarySwellPeriodS:t2,
  }));
}
describe('Ranked swell systems',()=>{
  it('keeps observations and three-hour anchors, and conserves the published variance',()=>{
    const source=crossing();
    const rows=alignPartitions(source.map(x=>({...x})));
    expect(rows.filter(x=>x.trackedSwell)).toHaveLength(4);
    for(const [i,r] of rows.entries()){
      expect(r.swellDirectionDeg).toBe(source[i].swellDirectionDeg);
      if(i%3===0)expect(r).toEqual(source[i]);
      else{
        const [a,b]=r.trackedSwell!;
        expect(a.heightM**2+b.heightM**2).toBeCloseTo(r.swellHeightM**2+r.secondarySwellHeightM**2,10);
        expect(Math.max(a.dirDeg,b.dirDeg)).toBeGreaterThan(220);
        expect(computePhysicsIntermediate(site,r).offshoreCombinedM).toBeCloseTo(r.waveHeightM,5);
      }
    }
  });
  it('does not erase actual wind turns or extrapolate through missing inputs',()=>{
    const rows=crossing();
    rows[1].swellDirectionDeg=261;
    rows[4].missingSecondary=true;
    expect(alignPartitions(rows).every(r=>!r.trackedSwell)).toBe(true);
  });
});
