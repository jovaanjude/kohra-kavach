import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
import { describe, expect, it } from 'vitest';
import { buildSnapIndex, snap } from '../src/snap';
import { isInSuppressZone, type RoadFile } from '../src/roads';
import { at, testRoads } from './fixtures/roads';

const index = buildSnapIndex(testRoads());

describe('snap (synthetic carriageways 22 m apart)', () => {
  // [name, east m, north m, heading, speed km/h, prev, expected road or null, expected chainage]
  const cases: [string, number, number, number | null, number, string | null, string | null, number][] = [
    ['on northbound, heading north', 11, 1000, 0, 70, null, 'T-N', 1000],
    ['on southbound, heading south', -11, 1000, 180, 70, null, 'T-S', 4000],
    ['between them, heading north → northbound', 0, 2500, 5, 70, null, 'T-N', 2500],
    ['between them, heading south → southbound', 0, 2500, 175, 70, null, 'T-S', 2500],
    ['on southbound but heading north (GPS 20 m off) → northbound', -11, 3000, 0, 70, null, 'T-N', 3000],
    ['heading across the road (90°) → no match', 11, 1000, 90, 70, null, null, 0],
    ['200 m off-road → no match', 211, 1000, 0, 70, null, null, 0],
    ['55 m off the northbound → still matches', 66, 1000, 0, 70, null, 'T-N', 1000],
    ['slow, heading unreliable, previous match kept', -5, 1500, 0, 5, 'T-S', 'T-S', 3500],
    ['stopped, no heading, previous match kept', 5, 1500, null, 0, 'T-N', 'T-N', 1500],
  ];

  it.each(cases)('%s', (_n, e, n, heading, speed, prev, road, chainage) => {
    const [lon, lat] = at(e, n);
    const r = snap(index, lon, lat, { headingDeg: heading, speedKmh: speed, prev: prev ? { carriagewayId: prev } : null });
    if (road === null) {
      expect(r).toBeNull();
      return;
    }
    expect(r?.carriagewayId).toBe(road);
    expect(Math.abs(r!.chainage - chainage)).toBeLessThan(1);
    expect(r!.confident).toBe(true);
  });

  it('without heading or previous match, returns the nearest but marks it not confident', () => {
    const [lon, lat] = at(-8, 1000);
    const r = snap(index, lon, lat, { speedKmh: 3 });
    expect(r?.carriagewayId).toBe('T-S');
    expect(r?.confident).toBe(false);
  });

  it('a point near a toll plaza snaps and is inside the suppression zone', () => {
    const [lon, lat] = at(11, 2200);
    const r = snap(index, lon, lat, { headingDeg: 0, speedKmh: 40 })!;
    expect(r.carriagewayId).toBe('T-N');
    expect(isInSuppressZone(index.byId.get('T-N')!, r.chainage)?.kind).toBe('toll');
    const [lon2, lat2] = at(11, 2600);
    const r2 = snap(index, lon2, lat2, { headingDeg: 0, speedKmh: 40 })!;
    expect(isInSuppressZone(index.byId.get('T-N')!, r2.chainage)).toBeNull();
  });

  it('reports the offset from the centreline', () => {
    const [lon, lat] = at(31, 1000);
    expect(snap(index, lon, lat, { headingDeg: 0, speedKmh: 80 })!.offsetM).toBeCloseTo(20, 0);
  });
});

describe('snap (real Yamuna Expressway data)', () => {
  const load = (id: string) =>
    JSON.parse(readFileSync(resolve(here, '../../../web/public/roads', `${id}.json`), 'utf8')) as RoadFile;
  const yewS = load('YEW-S');
  const yewN = load('YEW-N');
  const real = buildSnapIndex([yewS, yewN]);

  it.each([0.1, 0.35, 0.6, 0.9])('a point %f of the way along YEW-S snaps back to itself', (frac) => {
    const p = yewS.points[Math.round(frac * (yewS.points.length - 1))]!;
    const r = snap(real, p[0], p[1], { headingDeg: p[3], speedKmh: 75 })!;
    expect(r.carriagewayId).toBe('YEW-S');
    expect(Math.abs(r.chainage - p[2])).toBeLessThan(1);
  });

  it.each([0.2, 0.5, 0.8])('the same spot heading the other way (%f) snaps to YEW-N', (frac) => {
    const p = yewS.points[Math.round(frac * (yewS.points.length - 1))]!;
    const r = snap(real, p[0], p[1], { headingDeg: (p[3] + 180) % 360, speedKmh: 75 })!;
    expect(r.carriagewayId).toBe('YEW-N');
    // YEW-N runs the other way, so its chainage here is roughly length − YEW-S chainage.
    expect(Math.abs(r.chainage - (yewN.lengthM - p[2]))).toBeLessThan(400);
  });
});
