/**
 * Pure helpers for Fog Theater: placing things on the real road in scene metres,
 * fog density, stopping distance (physics card) and the brake-light timeline mapping.
 * Scene axes: x = east, y = up, z = south (three.js right-handed, y up).
 */
import { localFrame, type LonLat, type RoadFile } from '@kk/geo';

/** m, Indian expressway lane width. */
export const LANE_W = 3.75;

/** A stretch of carriageway resampled every 10 m, in scene coordinates. */
export interface RoadFrame {
  startCh: number;
  stepM: number;
  n: number;
  px: Float64Array;
  pz: Float64Array;
  /** unit direction of travel */
  dx: Float64Array;
  dz: Float64Array;
}

/** Scene position of a lon/lat around a fixed origin. */
export function sceneXZ(origin: LonLat, p: LonLat): [number, number] {
  const [e, n] = localFrame(origin).toXY(p);
  return [e, -n];
}

/**
 * Build the scene frame for chainage [fromCh, toCh] of a road.
 * Road points are 10 m apart, so index = (chainage − startCh) / 10.
 */
export function buildRoadFrame(road: Pick<RoadFile, 'points'>, fromCh: number, toCh: number, origin?: LonLat): RoadFrame {
  const pts = road.points.filter((p) => p[2] >= fromCh && p[2] <= toCh);
  if (pts.length < 2) throw new Error('road range too short');
  const o: LonLat = origin ?? [pts[0]![0], pts[0]![1]];
  const frame = localFrame(o);
  const n = pts.length;
  const px = new Float64Array(n);
  const pz = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const [e, nn] = frame.toXY([pts[i]![0], pts[i]![1]]);
    px[i] = e;
    pz[i] = -nn;
  }
  const dx = new Float64Array(n);
  const dz = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 1);
    const b = Math.min(n - 1, i + 1);
    const vx = px[b]! - px[a]!;
    const vz = pz[b]! - pz[a]!;
    const len = Math.hypot(vx, vz) || 1;
    dx[i] = vx / len;
    dz[i] = vz / len;
  }
  return { startCh: pts[0]![2], stepM: pts[1]![2] - pts[0]![2], n, px, pz, dx, dz };
}

export interface Placement {
  x: number;
  z: number;
  dirX: number;
  dirZ: number;
  /** rotation.y for an object whose forward axis is −z */
  yaw: number;
}

/**
 * Point at a chainage, shifted `leftM` metres to the driver's left
 * (negative = right, towards the median on Indian left-hand-traffic roads).
 */
export function placeAt(rf: RoadFrame, chainage: number, leftM = 0): Placement {
  const f = Math.min(rf.n - 1.000001, Math.max(0, (chainage - rf.startCh) / rf.stepM));
  const i = Math.floor(f);
  const t = f - i;
  const x = rf.px[i]! + (rf.px[i + 1]! - rf.px[i]!) * t;
  const z = rf.pz[i]! + (rf.pz[i + 1]! - rf.pz[i]!) * t;
  let dirX = rf.dx[i]! + (rf.dx[i + 1]! - rf.dx[i]!) * t;
  let dirZ = rf.dz[i]! + (rf.dz[i + 1]! - rf.dz[i]!) * t;
  const len = Math.hypot(dirX, dirZ) || 1;
  dirX /= len;
  dirZ /= len;
  // Left of travel direction d = (dx, dz) with y up is (dz, −dx).
  return { x: x + dirZ * leftM, z: z - dirX * leftM, dirX, dirZ, yaw: Math.atan2(-dirX, -dirZ) };
}

/** Lateral offset (to the left) of a lane centre; lane 0 is the leftmost (slow) lane. */
export function laneLeftM(lane: number, lanes = 3): number {
  return ((lanes - 1) / 2 - lane) * LANE_W;
}

/**
 * three.js FogExp2 uses exp(−(density·d)²). For contrast to fall to 2% at V metres,
 * density = sqrt(ln 50) / V ≈ 1.98 / V (UI.md).
 */
export function fogDensity(visibilityM: number): number {
  return Math.sqrt(Math.log(50)) / visibilityM;
}

/** Stopping distance (SPEC §1): reaction distance + braking distance. */
export function stoppingDistance(speedKmh: number, reactionS = 1.5, decelMs2 = 7): {
  reactionM: number;
  brakingM: number;
  totalM: number;
} {
  const v = speedKmh / 3.6;
  const reactionM = v * reactionS;
  const brakingM = (v * v) / (2 * decelMs2);
  return { reactionM, brakingM, totalM: reactionM + brakingM };
}

/**
 * Map a brake-light event to the space-time chart: u = 0 at `rangeM` behind the truck,
 * u = 1 at the truck; v = 0 at t = 0, v = 1 at `durationS`. null if off the chart.
 */
export function timelinePoint(
  e: { t: number; x: number },
  truckX: number,
  rangeM: number,
  durationS: number,
): { u: number; v: number } | null {
  const behind = truckX - e.x;
  if (behind < -20 || behind > rangeM || e.t > durationS) return null;
  return { u: Math.min(1, 1 - behind / rangeM), v: e.t / durationS };
}
