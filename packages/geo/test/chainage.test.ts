import { describe, expect, it } from 'vitest';
import { distanceAhead, fanoutSegments, isBehind, markerKm, pointAt, segmentOf } from '../src/chainage';
import { distanceM } from '../src/geometry';
import { at, testRoads } from './fixtures/roads';

const [north, south] = testRoads() as [ReturnType<typeof testRoads>[number], ReturnType<typeof testRoads>[number]];

describe('isBehind (SPEC §3: same carriageway, 0 < H − B ≤ range)', () => {
  const H = { carriagewayId: 'T-N', chainage: 3000 };
  it.each<[string, string, number, boolean]>([
    ['800 m behind, same side', 'T-N', 2200, true],
    ['exactly 2000 m behind', 'T-N', 1000, true],
    ['2001 m behind', 'T-N', 999, false],
    ['already past the hazard', 'T-N', 3100, false],
    ['at the hazard', 'T-N', 3000, false],
    ['opposite carriageway, same spot', 'T-S', 2000, false],
  ])('%s', (_n, cwy, ch, want) => {
    expect(isBehind({ carriagewayId: cwy, chainage: ch }, H)).toBe(want);
  });

  it('distanceAhead is null across carriageways', () => {
    expect(distanceAhead({ carriagewayId: 'T-S', chainage: 0 }, H)).toBeNull();
    expect(distanceAhead({ carriagewayId: 'T-N', chainage: 2500 }, H)).toBe(500);
  });
});

describe('fan-out segments (SPEC §6)', () => {
  it.each<[number, number[]]>([
    [18240, [31, 32, 33, 34, 35, 36]],
    [1200, [0, 1, 2]],
    [0, [0]],
  ])('hazard at %d → %j', (H, want) => {
    expect(fanoutSegments(H)).toEqual(want);
    expect(segmentOf(H)).toBe(want.at(-1));
  });
});

describe('pointAt', () => {
  it('interpolates along the road and clamps at the ends', () => {
    const p = pointAt(north, 1234.5);
    expect(distanceM([p.lon, p.lat], at(11, 1234.5))).toBeLessThan(0.5);
    expect(p.bearing).toBeCloseTo(0, 0);
    const end = pointAt(north, 99999);
    expect(distanceM([end.lon, end.lat], at(11, 5000))).toBeLessThan(0.5);
  });
});

describe('markerKm', () => {
  it('counts from the same end for both directions', () => {
    expect(markerKm(north, 1500)).toBe(1.5);
    expect(markerKm(south, 1500)).toBe(3.5);
  });
});
