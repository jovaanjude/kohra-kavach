/** Server-side checks that make reports hard to fake without logins (SPEC §5, §7, §14). */
import { ABUSE, CLUSTER, FANOUT } from './config';
import { distanceM } from './geometry';
import type { SnapResult } from './snap';

/** At most ABUSE.maxReportsPerWindow brake reports per connection per window. */
export function rateLimitOk(previousReportTs: readonly number[], nowMs: number): boolean {
  const from = nowMs - ABUSE.reportWindowS * 1000;
  return previousReportTs.filter((t) => t > from && t <= nowMs).length < ABUSE.maxReportsPerWindow;
}

export interface PositionLog {
  carriagewayId: string;
  chainage: number;
  ts: number;
}

/**
 * Proof of movement: at least ABUSE.proofPositions positions on this carriageway in the
 * last ABUSE.proofWindowS, moving forward at a plausible speed.
 */
export function hasProofOfMovement(log: readonly PositionLog[], carriagewayId: string, nowMs: number): boolean {
  const from = nowMs - ABUSE.proofWindowS * 1000;
  const pts = log
    .filter((p) => p.carriagewayId === carriagewayId && p.ts >= from && p.ts <= nowMs)
    .sort((a, b) => a.ts - b.ts);
  if (pts.length < ABUSE.proofPositions) return false;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    const dCh = b.chainage - a.chainage;
    if (dCh < -ABUSE.backwardsToleranceM) return false;
    const dt = (b.ts - a.ts) / 1000;
    if (dt <= 0 || Math.abs(dCh) / dt > ABUSE.maxPlausibleSpeedMs) return false;
  }
  return pts[pts.length - 1]!.chainage - pts[0]!.chainage >= 0;
}

/** Spoofing guard: drop reports that jump faster than CLUSTER.maxJumpSpeedMs from the last position. */
export function isPlausibleJump(
  prev: { lon: number; lat: number; ts: number } | null,
  next: { lon: number; lat: number; ts: number },
): boolean {
  if (!prev) return true;
  const dt = (next.ts - prev.ts) / 1000;
  if (dt <= 0) return false;
  return distanceM([prev.lon, prev.lat], [next.lon, next.lat]) / dt <= CLUSTER.maxJumpSpeedMs;
}

/** The server's own snap must agree with what the client claimed (SPEC §7). */
export function resnapAgrees(
  claimed: { carriagewayId: string; chainage: number },
  server: Pick<SnapResult, 'carriagewayId' | 'chainage'> | null,
): boolean {
  return (
    server !== null &&
    server.carriagewayId === claimed.carriagewayId &&
    Math.abs(server.chainage - claimed.chainage) <= FANOUT.maxResnapDiffM
  );
}
