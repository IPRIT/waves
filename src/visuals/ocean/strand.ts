import { TIDE_STATIONS } from '../../engine/tides';
import type { BeachProfile,BeachHourForecast } from '../../types/waves';
import { clamp } from './waveTrain';

export interface StrandHistory {
  /** Tide datum in the same frame as the bed and level of the wet front. */
  elevation:number;
  age:number;
}

/** Starting stain left by the last tidal cycle. Use earlier hours only.
 * Approximate run-up from height and foreshore slope, not a tide-gauge reading.
 * On a fresh manual scenario there is no prior beach state. The live GPU
 * mask records the actual maximum excursion of each following bore. */
export function strandHistory(beach:BeachProfile, timeline:BeachHourForecast[],index:number,
  current:BeachHourForecast, simulated:boolean):StrandHistory {
  const base=TIDE_STATIONS[beach.tideStationId].meanLevelM;
  let elevation=current.tide.heightM-base;
  let age=0;
  if(!simulated&&!current.raw.incomplete){
    const len=current.tide.regime==='semidiurnal'?13:25;
    for(let i=Math.max(0,index-len);i<index;i++){
      const hour=timeline[i];
      if(hour.raw.incomplete)continue;
      const runup=clamp(.19*hour.effectivePeriodS*Math.sqrt(hour.p50M*beach.tanBeta),0,1.8);
      const mark=hour.tide.heightM-base+runup;
      if(mark>elevation){elevation=mark;age=index-i;}
    }
  }
  return {elevation,age};
}
