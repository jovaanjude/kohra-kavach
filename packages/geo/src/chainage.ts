/** Linear referencing helpers: positions along a carriageway (SPEC §3, §6). */
import { FANOUT } from './config';
import type { RoadFile } from './roads';

export interface Placed {
  carriagewayId: string;
  chainage: number;
}

/** Index of the last road point with chainage ≤ ch (binary search). */
function pointIndex(road: Pick<RoadFile, 'points'>, ch: number): number {
  const pts = road.points;
  let lo = 0;
  let hi = pts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (pts[mid]![2] <= ch) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Position and direction of travel at a chainage (clamped to the road). */
export function pointAt(
  road: Pick<RoadFile, 'points'>,
  chainage: number,
): { lon: number; lat: number; bearing: number } {
  const pts = road.points;
  const first = pts[0]!;
  const last = pts[pts.length - 1]!;
  if (chainage <= first[2]) return { lon: first[0], lat: first[1], bearing: first[3] };
  if (chainage >= last[2]) return { lon: last[0], lat: last[1], bearing: last[3] };
  const i = pointIndex(road, chainage);
  const a = pts[i]!;
  const b = pts[i + 1]!;
  const t = (chainage - a[2]) / (b[2] - a[2]);
  return { lon: a[0] + (b[0] - a[0]) * t, lat: a[1] + (b[1] - a[1]) * t, bearing: a[3] };
}

/** 500 m segment used to index connections for fan-out. */
export function segmentOf(chainage: number): number {
  return Math.floor(chainage / FANOUT.segmentM);
}

/** Segments whose connections may be behind a hazard at chainage H (SPEC §6). */
export function fanoutSegments(hazardChainage: number): number[] {
  const from = Math.max(0, segmentOf(hazardChainage - FANOUT.queryBehindM));
  const to = segmentOf(hazardChainage);
  const out: number[] = [];
  for (let s = from; s <= to; s++) out.push(s);
  return out;
}

/**
 * Metres from the car to the hazard, measured along the road, if both are on the same
 * carriageway; positive means the hazard is ahead. null on a different carriageway.
 */
export function distanceAhead(car: Placed, hazard: Placed): number | null {
  if (car.carriagewayId !== hazard.carriagewayId) return null;
  return hazard.chainage - car.chainage;
}

/** "Car B is behind hazard H": same carriageway and 0 < H − B ≤ range (SPEC §3). */
export function isBehind(car: Placed, hazard: Placed, rangeM: number = FANOUT.warnRangeM): boolean {
  const d = distanceAhead(car, hazard);
  return d !== null && d > 0 && d <= rangeM;
}

/** km as shown on the roadside boards (both directions count from the same end). */
export function markerKm(road: Pick<RoadFile, 'lengthM' | 'kmFromEnd'>, chainage: number): number {
  const m = road.kmFromEnd ? road.lengthM - chainage : chainage;
  return Math.max(0, m) / 1000;
}
