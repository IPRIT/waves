import type {HourlyRawSignal,WaveComponent} from '../types/waves';

const signed=(a:number,b:number)=>((b-a+540)%360)-180;
const arc=(a:number,b:number)=>Math.abs(signed(a,b));
const lerp=(a:number,b:number,t:number)=>a+(b-a)*t;
const azimuth=(a:number,b:number,t:number)=>(a+signed(a,b)*t+360)%360;
const squared=(n:number)=>n*n;

function components(r:HourlyRawSignal):[WaveComponent,WaveComponent]{
  return [
    {heightM:r.swellHeightM,periodS:r.swellPeriodS,dirDeg:r.swellDirectionDeg},
    {heightM:r.secondarySwellHeightM,periodS:r.secondarySwellPeriodS,dirDeg:r.secondarySwellDirectionDeg},
  ];
}

function distance(a:WaveComponent,b:WaveComponent){
  return squared(arc(a.dirDeg,b.dirDeg)/34)+squared(Math.log(b.periodS/a.periodS)/.7)
    +.18*squared(Math.log(b.heightM/a.heightM));
}

/**
 * MFWAM reports ranked partitions at 3 h cadence. When their order changes,
 * interpolating columns separately makes two directions converge toward a
 * direction neither system came from. Only repair the two intermediate cells
 * when the published angles show this specific linear interpolation pattern.
 * Original fields and all native three-hour snapshots stay untouched.
 */
export function alignPartitions(rows:HourlyRawSignal[]){
  for(let i=0;i+3<rows.length;i++){
    const stamp=Date.parse(rows[i].timeIso);
    if(stamp%10800000!==0)continue;
    const window=rows.slice(i,i+4);
    if(window.some((r,j)=>r.incomplete||r.missingSecondary||r.missingComponents||
      Math.min(r.swellHeightM,r.secondarySwellHeightM)<.085||
      Date.parse(r.timeIso)!==stamp+j*3600000))continue;
    const a=components(window[0]),b=components(window[3]);
    const direct=distance(a[0],b[0])+distance(a[1],b[1]);
    const swapped=distance(a[0],b[1])+distance(a[1],b[0]);
    if(swapped>.43*direct||direct<7||
      Math.max(arc(a[0].dirDeg,b[1].dirDeg),arc(a[1].dirDeg,b[0].dirDeg))>41)continue;
    const between=window.slice(1,3).map(components);
    if(between.some((pair,j)=>pair.some((v,k)=>
       arc(v.dirDeg,azimuth(a[k].dirDeg,b[k].dirDeg,(j+1)/3))>3)))continue;
    for(let j=1;j<=2;j++){
      const t=j/3,row=window[j];
      const energy=squared(row.swellHeightM)+squared(row.secondarySwellHeightM);
      const e0=lerp(squared(a[0].heightM),squared(b[1].heightM),t);
      const e1=lerp(squared(a[1].heightM),squared(b[0].heightM),t);
      const follow=(k:number,variance:number):WaveComponent=>({
        heightM:Math.sqrt(energy*variance/(e0+e1)),
        dirDeg:azimuth(a[k].dirDeg,b[1-k].dirDeg,t),
        periodS:lerp(a[k].periodS,b[1-k].periodS,t),
      });
      row.trackedSwell=[follow(0,e0),follow(1,e1)];
    }
  }
  return rows;
}
