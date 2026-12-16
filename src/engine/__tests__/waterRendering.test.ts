import { describe, expect, it } from 'vitest';
import { AdaptivePerformanceGovernor, type DeviceProfile } from '../../visuals/performanceGovernor';
import { BEACHES } from '../beaches';
import { gridMesh } from '../../visuals/ocean/water';
import { rollerProfile, surfHeight, WaveTrain } from '../../visuals/ocean/waveTrain';

describe('Manual quality and surf profiles', () => {
  it('reserves resolution scaling for Auto, even after sustained frame pressure', () => {
    for (const mobile of [false, true])
      for (const nativeDpr of [1, 1.5, 2, 2.5]) {
        const device: DeviceProfile = {
          isMobile: mobile,
          isSoftwareRenderer: false,
          deviceMemoryGb: 8,
          hardwareConcurrency: 8,
          nativeDpr,
          recommendedInitialTier: 'ultra',
        };
        const g = new AdaptivePerformanceGovernor(device);
        g.setViewport(1720, 1005);
        for (let n = 0; n < 200; n++) g.recordFrame(27);
        let previous = 0;
        for (const tier of ['eco', 'balanced', 'high', 'ultra'] as const) {
          g.setMode(tier);
          const ratio = g.getEffectiveDpr();
          expect(ratio).toBeGreaterThanOrEqual(previous);
          for (let n = 0; n < 200; n++) g.recordFrame(34);
          expect(g.getEffectiveDpr()).toBe(ratio);
          expect(g.getConfig().tier).toBe(tier);
          previous = ratio;
        }
      }
  });
  it('keeps the forecast separate from the local Phuket shorebreak scale', () => {
    const phuket=BEACHES.filter(b=>b.region==='phuket');
    expect(phuket.length).toBe(12);
    for(const b of BEACHES){
      const o={slope:b.tanBeta, phuket:b.region==='phuket',terrace:b.id==='nai-harn',
        height:.6,period:9.2,tide:.165,incidence:.03};
      const w=new WaveTrain(o);
      expect(w.sourceHeight).toBe(.6);
      if(o.phuket)expect(w.height).toBeGreaterThan(1);
      else expect(w.height).toBe(.6);
      expect(surfHeight({...o,height:0})).toBe(0);
      expect(surfHeight({...o,height:18})).toBe(18);
      let prev=-1;
      for(let j=0;j<=65;j++){
        const h=surfHeight({...o,height:j*.05});
        expect(h).toBeGreaterThan(prev);
        prev=h;
      }
    }
  });
  it('matches run-up distance to the beach profile and keeps the front moving',()=>{
    for(const tide of [-.735, .165, .65]) {
      const w=new WaveTrain({terrace:true,phuket:true,height:.6,period:9.2,slope:.058,tide,incidence:.03});
      expect(5*w.omega/w.at(5)).toBeGreaterThan(3.8);
      expect(w.entrySpeed).toBeGreaterThan(4);
      expect(w.runReach).toBeGreaterThan(2);
      expect(w.runReach).toBeLessThan(12);
    }
  });
  it('retains the rolling head in very shallow water and tapers into dry sand', () => {
    const w = new WaveTrain({
      terrace: true,
      tide: -0.735,
      height: 0.7,
      period: 9.2,
      incidence: 0.035,
      slope: 0.058,
    });
    const depth = w.at(10, 3);
    const k = w.at(10, 1);
    expect(rollerProfile(0.7, 1, depth / w.depthAtBreak, 0, k)).toBeGreaterThan(0.39);
    expect(rollerProfile(0.7, 1, 0, 0, k)).toBe(0);
    expect(rollerProfile(0, 1, 0.6, 0, k)).toBe(0);
    expect(rollerProfile(18, 1, 0.025, 0, 0.03, 25)).toBeGreaterThan(7);
    expect(rollerProfile(18, 1, 0, 0, 0.03, 0)).toBe(0);
    expect(rollerProfile(1, 1, 0.65, Math.PI, k)).toBe(0);
  });
  it('covers the entire core and six annuli without triangles across the centre', () => {
    const x = 48,
      z = 96;
    const geo = gridMesh(x, z);
    expect(geo.index!.count / 6).toBe(4 * x * z + 6 * 3 * x * z + 4 * (x + z) + 4);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      if (pos.getY(i) > 1 && Math.abs(pos.getX(i)) < x / 2 && Math.abs(pos.getZ(i)) < z / 2)
        throw new Error('Overlapping rings');
    }
    geo.dispose();
  });
});
