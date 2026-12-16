import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { BEACH_BY_ID } from '../beaches';
import { Coast } from '../../visuals/ocean/field';
import { terrainDirectory } from '../../visuals/ocean/sectors';
import { gradeRoads } from '../../visuals/ocean/roadProfile';
import { feet, loungerLayout } from '../../visuals/ocean/loungers';

function gradedBeach(id: string) {
  const base = `public/${terrainDirectory(id)}/${id}`;
  const terrain = gunzipSync(readFileSync(base + '.bin'));
  const sites = JSON.parse(gunzipSync(readFileSync(base + '.sites')).toString());
  const coast = new Coast(BEACH_BY_ID[id], Uint8Array.from(terrain).buffer);
  gradeRoads(coast, sites[1]);
  return coast;
}

describe('Beach furniture on the mapped sand', () => {
  it('keeps Nai Harn’s outlet and the opening between the two sunbed blocks clear', () => {
    const beach = gradedBeach('nai-harn');
    const seats = loungerLayout(beach, () => true);
    expect(new Set(seats.map((s) => s.section))).toEqual(new Set([-82, 146]));
    for (const { x, z } of seats) {
      expect((x > -82 && x < -34) || (x > 146 && x < 196)).toBe(true);
      const distance = z - beach.shoreAt(x);
      expect(distance).toBeGreaterThanOrEqual(x < 0 ? 29 : 26);
      expect(distance).toBeLessThan(34);
    }
    expect(loungerLayout(beach, (x) => x > 0).every((s) => s.x > 0)).toBe(true);
  });

  it('keeps the open middle of Bang Tao and unverified sites clear', () => {
    const groups = loungerLayout(gradedBeach('bang-tao'), () => true);
    expect(groups.length).toBeGreaterThan(0);
    expect(groups.every((s) => s.x < -196 || s.x > 170)).toBe(true);
    for (const id of ['ya-nui', 'hua-hin', 'bali-jimbaran', 'bali-seminyak']) {
      expect(
        loungerLayout(gradedBeach(id), () => true),
        id,
      ).toHaveLength(0);
    }
  });

  it('anchors every foot in dry sand even before excluding paths and buildings', () => {
    for (const id of [
      'nai-harn',
      'bang-tao',
      'kata',
      'kata-noi',
      'karon',
      'patong',
      'kamala',
      'samui-chaweng',
      'samui-lamai',
      'cha-am',
      'jomtien-pattaya',
      'bali-kuta',
      'bali-nusa-dua',
      'bali-sanur',
    ]) {
      const beach = gradedBeach(id);
      const groups = loungerLayout(beach, () => true);
      expect(groups.length, id).toBeGreaterThan(0);
      for (const { beds } of groups) {
        expect(beds, id).toHaveLength(2);
        for (const bed of beds)
          for (const [x, z] of feet) {
            const p = new Vector3(x, -0.13, z).applyMatrix4(bed);
            const ground = beach.groundAt(p.x, p.z);
            expect(ground, id).toBeGreaterThan(1.54);
            expect(ground - p.y, id).toBeGreaterThan(0.01);
            expect(ground - p.y, id).toBeLessThan(0.224);
            expect(beach.sample(p.x, p.z, 2), id).toBeGreaterThanOrEqual(0.65);
            expect(beach.sample(p.x, p.z, 3), id).toBeLessThanOrEqual(0.02);
          }
      }
    }
  }, 15000);
});
