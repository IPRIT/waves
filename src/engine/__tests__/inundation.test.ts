import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { BEACH_BY_ID } from '../beaches';
import { Coast } from '../../visuals/ocean/field';
import { inlandThresholds, surgeHead, surgeRise } from '../../visuals/ocean/inundation';
import { gradeRoads } from '../../visuals/ocean/roadProfile';
import { TAU, WaveTrain } from '../../visuals/ocean/waveTrain';

const options={height:15,tide:.565,period:22,slope:.058,incidence:0};
const tsunami=new WaveTrain({...options,tsunami:true});
const peak=surgeHead(tsunami,TAU*.48);

describe('Tsunami visual preset',()=>{
  it('only adds an inland bore on explicit selection and drains it before the next crest',()=>{
    const ordinary=new WaveTrain(options);
    const cycle=Array.from({length:200},(_,i)=>surgeHead(tsunami,i*TAU/200));
    expect(cycle.every(Number.isFinite)).toBe(true);
    expect(Math.max(...cycle)).toBeGreaterThan(13);
    expect(Math.min(...cycle)).toBe(0);
    expect(surgeHead(tsunami,-.05*TAU)).toBeCloseTo(surgeHead(tsunami,TAU*.95),6);
    expect(surgeHead(tsunami,0)).toBeCloseTo(surgeHead(tsunami,TAU),6);
    expect(surgeHead(ordinary,.48*TAU)).toBe(0);
    ordinary.reset({...options,tsunami:true});
    expect(surgeHead(ordinary,.48*TAU)).toBe(peak);
    ordinary.reset({...options,height:18});
    expect(surgeHead(ordinary,.48*TAU)).toBe(0);
  });

  it('does not fill an isolated low cell through rock or diagonally touching barriers',()=>{
    const axis=new Float32Array([-6,-3,0,3,6]),data=new Float32Array(4*25);
    for(let i=0;i<25;i++){
      data[4*i]=i<5?2:-2;
      data[4*i+1]=i<5?-1:.3;
    }
    for(const i of [7,11,13,17])data[i*4+1]=23;
    const closed=inlandThresholds({data,axis});
    expect(closed[12]).toBeGreaterThan(peak);
    expect(surgeRise(tsunami,peak,closed[12],6)).toBe(0);
    data[7*4+1]=2;
    const open=inlandThresholds({data,axis});
    expect(open[12]).toBeGreaterThanOrEqual(open[7]);
    expect(surgeRise(tsunami,peak,open[12],6)).toBeGreaterThan(2);
  });

  it.each(['nai-harn','kata','karon','bang-tao'])('runs past the sand, then recedes on %s',id=>{
    const prefix='public/phuket/'+id;
    const coast=new Coast(BEACH_BY_ID[id],Uint8Array.from(gunzipSync(readFileSync(prefix+'.bin'))).buffer);
    gradeRoads(coast,JSON.parse(gunzipSync(readFileSync(prefix+'.sites')).toString())[1]);
    const barriers=inlandThresholds(coast);
    const n=coast.axis.length;
    expect(barriers.every(Number.isFinite)).toBe(true);
    const i=coast.cellIndex(100)*n+((n-1)>>1);
    const bed=coast.data[4*i+1];
    const d=-coast.data[4*i];
    const surface=(head:number)=>tsunami.tide+surgeRise(tsunami,head,barriers[i],d);
    expect(surface(0)).toBeLessThan(bed);
    expect(surface(peak)).toBeGreaterThan(bed+.25);
    expect(surface(surgeHead(tsunami,.912*TAU))).toBeLessThan(bed);
  });
});
