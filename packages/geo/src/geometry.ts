/**
 * Geometry primitives on the WGS84 sphere. Pure functions, used by the road builder,
 * snapping (web + Lambda) and the simulation.
 */

/** [longitude, latitude] in degrees. */
export type LonLat = readonly [number, number];

/** Mean Earth radius (m), IUGG. Good to ~0.3% for the short distances we use. */
export const EARTH_RADIUS_M = 6_371_008.8;

const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;

/** Great-circle distance in metres. */
export function distanceM(a: LonLat, b: LonLat): number {
  const dLat = (b[1] - a[1]) * RAD;
  const dLon = (b[0] - a[0]) * RAD;
  const s =
    Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Initial bearing from a to b, degrees clockwise from north in [0, 360). */
export function bearingDeg(a: LonLat, b: LonLat): number {
  const φ1 = a[1] * RAD;
  const φ2 = b[1] * RAD;
  const Δλ = (b[0] - a[0]) * RAD;
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return normalizeDeg(Math.atan2(y, x) * DEG);
}

/** Normalise any angle to [0, 360). */
export function normalizeDeg(d: number): number {
  const r = d % 360;
  return r < 0 ? r + 360 : r;
}

/** Smallest absolute difference between two bearings, in [0, 180]. */
export function angleDiffDeg(a: number, b: number): number {
  const d = Math.abs(normalizeDeg(a) - normalizeDeg(b));
  return d > 180 ? 360 - d : d;
}

/** Linear interpolation between two points (fine for segments of a few hundred metres). */
export function lerpLonLat(a: LonLat, b: LonLat, t: number): [number, number] {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/**
 * Local planar frame (equirectangular) around an origin: x east, y north, in metres.
 * Accurate to well under 1 m within ~20 km of the origin, which is all snapping needs.
 */
export interface LocalFrame {
  origin: LonLat;
  toXY(p: LonLat): [number, number];
  toLonLat(x: number, y: number): [number, number];
}

export function localFrame(origin: LonLat): LocalFrame {
  const kx = EARTH_RADIUS_M * RAD * Math.cos(origin[1] * RAD);
  const ky = EARTH_RADIUS_M * RAD;
  return {
    origin,
    toXY: (p) => [(p[0] - origin[0]) * kx, (p[1] - origin[1]) * ky],
    toLonLat: (x, y) => [origin[0] + x / kx, origin[1] + y / ky],
  };
}

/** A resampled road point: [lon, lat, chainage m, bearing deg]. */
export type RoadPoint = [number, number, number, number];

/**
 * Resample a polyline to points every `spacingM` metres along it.
 * Chainage starts at 0 at the first vertex; bearing is the direction of travel at that point.
 * The final vertex is always included.
 */
export function resample(line: readonly LonLat[], spacingM: number): RoadPoint[] {
  if (line.length < 2) throw new Error('resample needs at least 2 points');
  if (!(spacingM > 0)) throw new Error('spacingM must be > 0');

  const out: RoadPoint[] = [];
  let travelled = 0; // chainage at the start of the current segment
  let next = 0; // chainage of the next point to emit

  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i]!;
    const b = line[i + 1]!;
    const len = distanceM(a, b);
    if (len === 0) continue;
    const brg = bearingDeg(a, b);
    while (next <= travelled + len) {
      const p = lerpLonLat(a, b, (next - travelled) / len);
      out.push([p[0], p[1], next, brg]);
      next += spacingM;
    }
    travelled += len;
  }

  const last = line[line.length - 1]!;
  const tail = out[out.length - 1]!;
  if (travelled - tail[2] > 1e-6) {
    out.push([last[0], last[1], travelled, tail[3]]);
  }
  return out;
}

/** Total length of a polyline in metres. */
export function lengthM(line: readonly LonLat[]): number {
  let s = 0;
  for (let i = 0; i < line.length - 1; i++) s += distanceM(line[i]!, line[i + 1]!);
  return s;
}
