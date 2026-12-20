/** kk-hazards and kk-reports (SPEC §5, §8). The rules themselves are in @kk/geo. */
import { DeleteCommand, PutCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import {
  applyReport,
  bucketOf,
  bucketsFor,
  CLUSTER,
  hazardTtlEpochS,
  isExpired,
  type BrakeReport,
  type Hazard,
  type HazardChange,
} from '@kk/geo';
import { isConditionFailure } from './connections';
import type { Ctx } from './context';
import { carriagewayOf, keyFor, sourceOf } from './realm';

const REPORT_TTL_S = 600;
const WRITE_ATTEMPTS = 5;

type StoredHazard = Omit<Hazard, 'passers'> & { passers?: Set<string>; rev: number };

/** Active hazards on one carriageway. TTL deletion can lag by days, so expiry is checked here. */
export async function activeHazards(ctx: Ctx, key: string, consistent = false): Promise<(Hazard & { rev: number })[]> {
  const r = await ctx.ddb.send(
    new QueryCommand({
      TableName: ctx.tables.hazards,
      KeyConditionExpression: 'carriagewayId = :c',
      ExpressionAttributeValues: { ':c': key },
      ConsistentRead: consistent,
    }),
  );
  return ((r.Items ?? []) as StoredHazard[])
    .filter((h) => !isExpired(h, ctx.now()))
    .map((h) => ({ ...h, carriagewayId: carriagewayOf(key), passers: [...(h.passers ?? [])] }));
}

async function saveReport(ctx: Ctx, key: string, r: BrakeReport, speedKmh: number): Promise<void> {
  await ctx.ddb.send(
    new PutCommand({
      TableName: ctx.tables.reports,
      Item: {
        ...r,
        pk: `${key}#${bucketOf(r.chainage)}`,
        sk: `${r.ts}#${r.deviceId}`,
        speedKmh,
        ttl: Math.floor(r.ts / 1000) + REPORT_TTL_S,
      },
    }),
  );
}

async function recentReports(ctx: Ctx, key: string, r: BrakeReport): Promise<BrakeReport[]> {
  const pages = await Promise.all(
    bucketsFor(r.chainage).map((b) =>
      ctx.ddb.send(
        new QueryCommand({
          TableName: ctx.tables.reports,
          KeyConditionExpression: 'pk = :p AND sk >= :from',
          ExpressionAttributeValues: { ':p': `${key}#${b}`, ':from': String(r.ts - CLUSTER.hazardTtlS * 1000) },
          ConsistentRead: true,
        }),
      ),
    ),
  );
  return pages.flatMap((p) => (p.Items ?? []) as BrakeReport[]);
}

/**
 * Stores a report and folds it into a hazard. `rev` stops one Lambda overwriting
 * another's update: on a conflict it re-reads and tries again.
 */
export async function recordReport(
  ctx: Ctx,
  realm: string,
  r: BrakeReport,
  speedKmh: number,
): Promise<{ hazard: Hazard; change: HazardChange }> {
  const key = keyFor(realm, r.carriagewayId);
  await saveReport(ctx, key, r, speedKmh);
  for (let attempt = 1; ; attempt++) {
    const [recent, active] = await Promise.all([recentReports(ctx, key, r), activeHazards(ctx, key, true)]);
    const result = applyReport(active, r, recent);
    const h = result.hazard;
    const rev = active.find((x) => x.hazardId === h.hazardId)?.rev;
    try {
      await ctx.ddb.send(
        new UpdateCommand({
          TableName: ctx.tables.hazards,
          Key: { carriagewayId: key, hazardId: h.hazardId },
          // `passers` is left alone: the position Lambda adds to it.
          UpdateExpression:
            'SET chainage = :ch, #l = :l, reports = :n, deviceIds = :d, firstTs = :f, lastTs = :t, #ttl = :ttl, rev = :rev',
          ConditionExpression: rev === undefined ? 'attribute_not_exists(hazardId)' : 'rev = :old',
          ExpressionAttributeNames: { '#l': 'level', '#ttl': 'ttl' },
          ExpressionAttributeValues: {
            ':ch': h.chainage,
            ':l': h.level,
            ':n': h.reports,
            ':d': h.deviceIds,
            ':f': h.firstTs,
            ':t': h.lastTs,
            ':ttl': hazardTtlEpochS(h),
            ':rev': (rev ?? 0) + 1,
            ...(rev !== undefined && { ':old': rev }),
          },
        }),
      );
      return result;
    } catch (e) {
      if (!isConditionFailure(e) || attempt >= WRITE_ATTEMPTS) throw e;
    }
  }
}

/** Adds a passing device; returns every device that has passed, or null if the hazard is gone. */
export async function addPasser(ctx: Ctx, key: string, hazardId: string, deviceId: string): Promise<string[] | null> {
  try {
    const r = await ctx.ddb.send(
      new UpdateCommand({
        TableName: ctx.tables.hazards,
        Key: { carriagewayId: key, hazardId },
        UpdateExpression: 'ADD passers :p',
        ConditionExpression: 'attribute_exists(hazardId)',
        ExpressionAttributeValues: { ':p': new Set([deviceId]) },
        ReturnValues: 'ALL_NEW',
      }),
    );
    return [...((r.Attributes as StoredHazard).passers ?? [])];
  } catch (e) {
    if (isConditionFailure(e)) return null;
    throw e;
  }
}

/** True for exactly one caller, so a clear is announced once. */
export async function deleteHazard(ctx: Ctx, key: string, hazardId: string): Promise<boolean> {
  const r = await ctx.ddb.send(
    new DeleteCommand({
      TableName: ctx.tables.hazards,
      Key: { carriagewayId: key, hazardId },
      ReturnValues: 'ALL_OLD',
    }),
  );
  return r.Attributes !== undefined;
}

/** The `hazard` message of SPEC §7, plus `lastTs`, and `source` so screens can label demo and simulated hazards. */
export function hazardMessage(h: Hazard, realm: string, nowMs: number) {
  return {
    type: 'hazard',
    hazardId: h.hazardId,
    carriagewayId: h.carriagewayId,
    chainage: Math.round(h.chainage),
    level: h.level,
    reports: h.reports,
    firstTs: h.firstTs,
    lastTs: h.lastTs,
    serverTs: nowMs,
    source: sourceOf(realm),
  } as const;
}
