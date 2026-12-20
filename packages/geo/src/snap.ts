/**
 * Snap a GPS fix to a carriageway and chainage (SPEC §3).
 * The single implementation used by Driver Mode, Fog Theater and the brake Lambda.
 */
import { SNAP } from './config';
import { angleDiffDeg, localFrame } from './geometry';
import type { RoadFile } from './roads';

/**
 * Grid cell size in degrees. Both are ≥ SNAP.maxDistanceM in metres for latitudes
 * below ~37° N (all of India's expressways), so a 3×3 neighbourhood finds every
 * road point within the snapping distance.
 */
const CELL_LAT = 0.0006; // ≈ 66.7 m
const CELL_LON = 0.0007; // ≈ 68 m at 29° N, ≈ 62 m at 37° N
const PT_BITS = 2 ** 20; // point index < 1,048,576 per road

export interface SnapIndex {
  roads: RoadFile[];
  byId: Map<string, RoadFile>;
  cells: Map<string, number[]>;
}

export interface SnapOptions {
  /** Device heading, degrees clockwise from north; null if unknown. */
  headingDeg?: number | null;
  /** km/h; heading is trusted only above SNAP.minSpeedForHeadingKmh. */
  speedKmh?: number | null;
  /** Previous match; kept when heading is unreliable (slow or stopped). */
  prev?: Pick<SnapResult, 'carriagewayId'> | null;
}

export interface SnapResult {
  carriagewayId: string;
  /** m along the carriageway */
  chainage: number;
  /** m from the carriageway centreline */
  offsetM: number;
  /** degrees, direction of travel of the carriageway here */
  bearing: number;
  /**
   * false when neither a reliable heading nor a previous match chose the direction,
   * so the result may be the opposite carriageway. Never report a hazard from such a fix.
   */
  confident: boolean;
}

const cellKey = (i: number, j: number) => `${i},${j}`;

export function buildSnapIndex(roads: RoadFile[]): SnapIndex {
  const cells = new Map<string, number[]>();
  roads.forEach((road, r) => {
    road.points.forEach((p, k) => {
      const key = cellKey(Math.floor(p[1] / CELL_LAT), Math.floor(p[0] / CELL_LON));
      const list = cells.get(key);
      const packed = r * PT_BITS + k;
      if (list) list.push(packed);
      else cells.set(key, [packed]);
    });
  });
  return { roads, byId: new Map(roads.map((r) => [r.id, r])), cells };
}

export function snap(index: SnapIndex, lon: number, lat: number, opts: SnapOptions = {}): SnapResult | null {
  const heading = opts.headingDeg;
  const useHeading =
    heading != null && Number.isFinite(heading) && (opts.speedKmh ?? 0) > SNAP.minSpeedForHeadingKmh;
  const onlyRoad = !useHeading && opts.prev ? opts.prev.carriagewayId : null;

  const ci = Math.floor(lat / CELL_LAT);
  const cj = Math.floor(lon / CELL_LON);
  const frame = localFrame([lon, lat]);
  const seen = new Set<number>();
  let best: SnapResult | null = null;

  for (let di = -1; di <= 1; di++) {
    for (let dj = -1; dj <= 1; dj++) {
      for (const packed of index.cells.get(cellKey(ci + di, cj + dj)) ?? []) {
        const r = Math.floor(packed / PT_BITS);
        const k = packed % PT_BITS;
        const road = index.roads[r]!;
        if (onlyRoad && road.id !== onlyRoad) continue;
        const pts = road.points;
        // The point belongs to the segments before and after it.
        for (const s of [k - 1, k]) {
          if (s < 0 || s + 1 >= pts.length) continue;
          const segKey = r * PT_BITS + s;
          if (seen.has(segKey)) continue;
          seen.add(segKey);
          const a = pts[s]!;
          const b = pts[s + 1]!;
          if (useHeading && angleDiffDeg(a[3], heading) > SNAP.maxHeadingDiffDeg) continue;
          const [ax, ay] = frame.toXY([a[0], a[1]]);
          const [bx, by] = frame.toXY([b[0], b[1]]);
          const dx = bx - ax;
          const dy = by - ay;
          const len2 = dx * dx + dy * dy;
          const t = len2 === 0 ? 0 : Math.min(1, Math.max(0, (-ax * dx - ay * dy) / len2));
          const d = Math.hypot(ax + t * dx, ay + t * dy);
          if (d > SNAP.maxDistanceM) continue;
          if (!best || d < best.offsetM) {
            best = {
              carriagewayId: road.id,
              chainage: a[2] + t * (b[2] - a[2]),
              offsetM: d,
              bearing: a[3],
              confident: useHeading || onlyRoad !== null,
            };
          }
        }
      }
    }
  }
  return best;
}
