/** Validates client messages (SPEC §7). Anything malformed becomes null and is dropped. */
import type { BrakeKind } from '@kk/geo';

export interface PositionMsg {
  deviceId: string;
  carriagewayId: string;
  chainage: number;
  speedKmh: number;
  ts: number;
}

export interface BrakeMsg extends PositionMsg {
  kind: BrakeKind;
  lon: number;
  lat: number;
  heading: number | null;
  accuracyM: number;
}

const KINDS: readonly unknown[] = ['HARD_BRAKE', 'SEVERE_BRAKE', 'STOPPED_IN_LANE'] satisfies BrakeKind[];

type Obj = Record<string, unknown>;

const inRange = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;

function parse(body: string | null | undefined): Obj | null {
  try {
    const v: unknown = JSON.parse(body ?? '');
    return typeof v === 'object' && v !== null ? (v as Obj) : null;
  } catch {
    return null;
  }
}

function position(o: Obj): PositionMsg | null {
  if (typeof o.deviceId !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(o.deviceId)) return null;
  if (typeof o.carriagewayId !== 'string') return null;
  if (!inRange(o.chainage, 0, 1e7) || !inRange(o.speedKmh, 0, 400) || !inRange(o.ts, 1e12, 1e13)) return null;
  return {
    deviceId: o.deviceId,
    carriagewayId: o.carriagewayId,
    chainage: o.chainage,
    speedKmh: o.speedKmh,
    ts: o.ts,
  };
}

export function parsePosition(body: string | null | undefined): PositionMsg | null {
  const o = parse(body);
  return o && position(o);
}

export function parseBrake(body: string | null | undefined): BrakeMsg | null {
  const o = parse(body);
  const base = o && position(o);
  if (!o || !base || !KINDS.includes(o.kind)) return null;
  if (!inRange(o.lon, -180, 180) || !inRange(o.lat, -90, 90) || !inRange(o.accuracyM, 0, 1e5)) return null;
  // Phones report no heading while stopped.
  if (o.heading != null && !inRange(o.heading, 0, 360)) return null;
  return {
    ...base,
    kind: o.kind as BrakeKind,
    lon: o.lon,
    lat: o.lat,
    heading: (o.heading as number | null | undefined) ?? null,
    accuracyM: o.accuracyM,
  };
}
