import type { RoadPoint } from './geometry';

export type SuppressKind = 'toll' | 'interchange' | 'calming';

/** A zone where braking is normal (toll plaza, interchange, speed bump), so no report is sent. */
export interface SuppressZone {
  /** m along the carriageway */
  chainage: number;
  /** m either side of `chainage` */
  radius: number;
  kind: SuppressKind;
}

/**
 * One carriageway (one direction of travel) of an expressway.
 * Chainage increases in the direction of travel.
 * Written by scripts/build-roads.ts to web/public/roads/<id>.json.
 */
export interface RoadFile {
  id: string;
  name: string;
  /** Short label for drivers, e.g. "Yamuna Expwy → Agra" */
  shortName: string;
  /** Expressway the carriageway belongs to, e.g. "YEW" */
  road: string;
  /** Id of the opposite carriageway */
  oppositeId: string;
  lengthM: number;
  /**
   * Roadside km boards count from one end of the expressway for both directions.
   * true: this carriageway runs towards km 0, so board km = (lengthM - chainage) / 1000.
   */
  kmFromEnd: boolean;
  points: RoadPoint[];
  suppress: SuppressZone[];
  /** Data source and licence, shown wherever the geometry is displayed. */
  attribution: string;
}

export interface RoadIndexEntry {
  id: string;
  name: string;
  shortName: string;
  road: string;
  oppositeId: string;
  lengthM: number;
  kmFromEnd: boolean;
}

export interface RoadIndex {
  generatedAt: string;
  attribution: string;
  roads: RoadIndexEntry[];
}

export function isInSuppressZone(road: Pick<RoadFile, 'suppress'>, chainage: number): SuppressZone | null {
  for (const z of road.suppress) {
    if (Math.abs(chainage - z.chainage) <= z.radius) return z;
  }
  return null;
}
