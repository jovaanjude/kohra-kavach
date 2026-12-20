/** Hourly counters for the Control Room (SPEC §15), kept in kk-hazards under PK "STATS". */
import { QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ABUSE } from '@kk/geo';
import { carriagewayIds } from './carriageways';
import { connectionsOn } from './connections';
import type { Ctx } from './context';
import { keyFor, sourceOf } from './realm';

const COUNTERS = ['hazards', 'reportsAccepted', 'reportsRejected', 'carsWarned', 'falseClears'] as const;
export type Counters = Record<(typeof COUNTERS)[number], number>;

const PK = 'STATS';
const HOUR_MS = 3_600_000;
const TTL_S = 7 * 86_400;

/** e.g. "hour#2026122006" (UTC) */
const hourKey = (ms: number) => `hour#${new Date(ms).toISOString().slice(0, 13).replace(/[-T]/g, '')}`;

/** Simulated runs are never counted: the Control Room shows phones, not animations. */
export async function addStats(ctx: Ctx, realm: string, add: Partial<Counters>): Promise<void> {
  const entries = Object.entries(add).filter(([, n]) => n > 0);
  if (sourceOf(realm) === 'sim' || entries.length === 0) return;
  const now = ctx.now();
  await ctx.ddb.send(
    new UpdateCommand({
      TableName: ctx.tables.hazards,
      Key: { carriagewayId: PK, hazardId: hourKey(now) },
      UpdateExpression: `SET #ttl = :ttl ADD ${entries.map(([k]) => `${k} :${k}`).join(', ')}`,
      ExpressionAttributeNames: { '#ttl': 'ttl' },
      ExpressionAttributeValues: {
        ':ttl': Math.floor(now / 1000) + TTL_S,
        ...Object.fromEntries(entries.map(([k, n]) => [`:${k}`, n])),
      },
    }),
  );
}

/** Seen within the proof window; a phone that lost signal without disconnecting is not "connected". */
export const isFresh = (c: { updatedAt: number }, nowMs: number) => nowMs - c.updatedAt <= ABUSE.proofWindowS * 1000;

/** The `stats` message. `warnedLastHour` covers the current clock hour. */
export async function statsMessage(ctx: Ctx) {
  const now = ctx.now();
  const keys = ['', 'demo'].flatMap((realm) => carriagewayIds.map((id) => keyFor(realm, id)));
  const [hours, conns] = await Promise.all([
    ctx.ddb.send(
      new QueryCommand({
        TableName: ctx.tables.hazards,
        KeyConditionExpression: 'carriagewayId = :p AND hazardId >= :from',
        ExpressionAttributeValues: { ':p': PK, ':from': hourKey(now - HOUR_MS) },
      }),
    ),
    Promise.all(keys.map((k) => connectionsOn(ctx, k))),
  ]);
  const read = (key: string) => {
    const item = hours.Items?.find((i) => i.hazardId === key);
    return Object.fromEntries(COUNTERS.map((c) => [c, (item?.[c] as number | undefined) ?? 0])) as Counters;
  };
  const currentHour = read(hourKey(now));
  return {
    type: 'stats',
    connected: conns.flat().filter((c) => isFresh(c, now)).length,
    warnedLastHour: currentHour.carsWarned,
    currentHour,
    previousHour: read(hourKey(now - HOUR_MS)),
  } as const;
}
