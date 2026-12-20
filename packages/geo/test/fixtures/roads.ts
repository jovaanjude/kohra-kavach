import { localFrame, resample, type LonLat } from '../../src/geometry';
import type { RoadFile } from '../../src/roads';

/** Origin of the synthetic test road (near Jewar, on the Yamuna Expressway corridor). */
export const ORIGIN: LonLat = [77.55, 28.1];
export const frame = localFrame(ORIGIN);
export const at = (eastM: number, northM: number): LonLat => frame.toLonLat(eastM, northM);

/**
 * Two straight carriageways 5 km long, 22 m apart (the real median on the Yamuna Expressway):
 *  - T-N runs north at x = +11 m (left-hand traffic: northbound on the west would be wrong,
 *    but the side does not matter for these tests)
 *  - T-S runs south at x = -11 m
 * T-N has a toll plaza at chainage 2000 (radius 350).
 */
export function testRoads(): RoadFile[] {
  const north = resample([at(11, 0), at(11, 5000)], 10);
  const south = resample([at(-11, 5000), at(-11, 0)], 10);
  const base = { road: 'T', lengthM: 5000, attribution: 'test' };
  return [
    {
      ...base,
      id: 'T-N',
      name: 'Test northbound',
      shortName: 'Test → N',
      oppositeId: 'T-S',
      kmFromEnd: false,
      points: north,
      suppress: [{ chainage: 2000, radius: 350, kind: 'toll' }],
    },
    {
      ...base,
      id: 'T-S',
      name: 'Test southbound',
      shortName: 'Test → S',
      oppositeId: 'T-N',
      kmFromEnd: true,
      points: south,
      suppress: [],
    },
  ];
}
