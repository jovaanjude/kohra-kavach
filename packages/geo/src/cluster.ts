/**
 * Confirming hazards in the cloud (SPEC §5). Pure functions used by the brake and
 * position Lambdas; DynamoDB access stays in the handlers.
 */
import { CLUSTER } from './config';
import type { BrakeKind } from './detect';

export type HazardLevel = 'CAUTION' | 'DANGER';

export interface BrakeReport {
  deviceId: string;
  kind: BrakeKind;
  carriagewayId: string;
  chainage: number;
  /** ms */
  ts: number;
}

export interface Hazard {
  hazardId: string;
  carriagewayId: string;
  /** most downstream (largest) chainage in the cluster */
  chainage: number;
  level: HazardLevel;
  reports: number;
  deviceIds: string[];
  firstTs: number;
  lastTs: number;
  /** devices that drove past the hazard at speed (early clearing) */
  passers: string[];
}

export type HazardChange = 'new' | 'upgraded' | 'updated';

const LEVEL_RANK: Record<HazardLevel, number> = { CAUTION: 1, DANGER: 2 };

/** 300 m chainage bucket used as the reports partition key. */
export function bucketOf(chainage: number): number {
  return Math.floor(chainage / CLUSTER.bucketM);
}

/** Buckets to read for a report: its own and both neighbours (SPEC §5). */
export function bucketsFor(chainage: number): number[] {
  const b = bucketOf(chainage);
  return b > 0 ? [b - 1, b, b + 1] : [b, b + 1];
}

export function hazardIdFor(carriagewayId: string, chainage: number, firstTs: number): string {
  return `${carriagewayId}#${Math.round(chainage)}#${Math.floor(firstTs / 1000)}`;
}

/** Reports that belong with `r`: same carriageway, within one bucket length, within the hazard lifetime. */
export function clusterFor(r: BrakeReport, recent: readonly BrakeReport[]): BrakeReport[] {
  const out = new Map<string, BrakeReport>();
  for (const x of [...recent, r]) {
    if (x.carriagewayId !== r.carriagewayId) continue;
    if (Math.abs(x.chainage - r.chainage) > CLUSTER.bucketM) continue;
    if (x.ts > r.ts || r.ts - x.ts > CLUSTER.hazardTtlS * 1000) continue;
    out.set(`${x.deviceId}#${x.ts}`, x);
  }
  return [...out.values()];
}

const isBrake = (k: BrakeKind) => k === 'HARD_BRAKE' || k === 'SEVERE_BRAKE';

/**
 * DANGER needs two independent devices (SPEC §5, §14):
 *  - two devices reporting within 300 m and 60 s of each other, or
 *  - a STOPPED_IN_LANE plus a brake report from another device within 90 s.
 * One device can therefore cause at most a CAUTION.
 */
export function levelOf(cluster: readonly BrakeReport[]): HazardLevel {
  for (let i = 0; i < cluster.length; i++) {
    for (let j = i + 1; j < cluster.length; j++) {
      const a = cluster[i]!;
      const b = cluster[j]!;
      if (a.deviceId === b.deviceId) continue;
      if (Math.abs(a.chainage - b.chainage) > CLUSTER.bucketM) continue;
      const dt = Math.abs(a.ts - b.ts);
      if (dt <= CLUSTER.dangerWindowS * 1000) return 'DANGER';
      const stoppedPlusBrake =
        (a.kind === 'STOPPED_IN_LANE' && isBrake(b.kind)) || (b.kind === 'STOPPED_IN_LANE' && isBrake(a.kind));
      if (stoppedPlusBrake && dt <= CLUSTER.stoppedCorroborationS * 1000) return 'DANGER';
    }
  }
  return 'CAUTION';
}

export function isExpired(h: Pick<Hazard, 'lastTs'>, nowMs: number): boolean {
  return nowMs > h.lastTs + CLUSTER.hazardTtlS * 1000;
}

/** Epoch seconds for the DynamoDB TTL attribute. */
export function hazardTtlEpochS(h: Pick<Hazard, 'lastTs'>): number {
  return Math.ceil((h.lastTs + CLUSTER.hazardTtlS * 1000) / 1000);
}

/**
 * Fold a new report into the hazards on its carriageway.
 * @param active hazards currently stored (expired ones are ignored)
 * @param recent recent reports from the same and neighbouring buckets
 * @returns the hazard to store, and whether it is new, upgraded (fan out) or just updated
 */
export function applyReport(
  active: readonly Hazard[],
  r: BrakeReport,
  recent: readonly BrakeReport[],
): { hazard: Hazard; change: HazardChange } {
  const cluster = clusterFor(r, recent);
  const level = levelOf(cluster);
  const maxCh = Math.max(...cluster.map((x) => x.chainage));
  const devices = new Set(cluster.map((x) => x.deviceId));

  const existing = active
    .filter((h) => h.carriagewayId === r.carriagewayId && !isExpired(h, r.ts))
    .filter((h) => r.chainage >= h.chainage - 2 * CLUSTER.bucketM && r.chainage <= h.chainage + CLUSTER.bucketM)
    .sort((a, b) => Math.abs(a.chainage - r.chainage) - Math.abs(b.chainage - r.chainage))[0];

  if (!existing) {
    const firstTs = Math.min(...cluster.map((x) => x.ts));
    return {
      change: 'new',
      hazard: {
        hazardId: hazardIdFor(r.carriagewayId, maxCh, firstTs),
        carriagewayId: r.carriagewayId,
        chainage: maxCh,
        level,
        reports: cluster.length,
        deviceIds: [...devices].sort(),
        firstTs,
        lastTs: r.ts,
        passers: [],
      },
    };
  }

  const newLevel = LEVEL_RANK[level] > LEVEL_RANK[existing.level] ? level : existing.level;
  const hazard: Hazard = {
    ...existing,
    chainage: Math.max(existing.chainage, maxCh),
    level: newLevel,
    reports: existing.reports + 1,
    deviceIds: [...new Set([...existing.deviceIds, ...devices])].sort(),
    lastTs: Math.max(existing.lastTs, r.ts),
  };
  return { hazard, change: newLevel !== existing.level ? 'upgraded' : 'updated' };
}

/**
 * A device moved from `fromCh` to `toCh`. If it crossed the hazard at speed, count it;
 * two such devices clear the hazard early (SPEC §5).
 */
export function registerPass(
  h: Hazard,
  pass: { deviceId: string; carriagewayId: string; fromCh: number; toCh: number; speedKmh: number; ts: number },
): { hazard: Hazard; cleared: boolean; falseClear: boolean } {
  const crossed =
    pass.carriagewayId === h.carriagewayId && pass.fromCh < h.chainage && pass.toCh >= h.chainage;
  if (!crossed || pass.speedKmh <= CLUSTER.clearPassSpeedKmh || h.passers.includes(pass.deviceId)) {
    return { hazard: h, cleared: false, falseClear: false };
  }
  const hazard = { ...h, passers: [...h.passers, pass.deviceId].sort() };
  const cleared = hazard.passers.length >= CLUSTER.clearPassCount;
  const falseClear = cleared && pass.ts - h.firstTs <= CLUSTER.falseClearWindowS * 1000;
  return { hazard, cleared, falseClear };
}
