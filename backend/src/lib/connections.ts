/** kk-connections (SPEC §8). */
import { DeleteCommand, GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { fanoutSegments, type PositionLog } from '@kk/geo';
import type { Ctx } from './context';

export type Role = 'driver' | 'observer' | 'ghost';

export interface Connection {
  connectionId: string;
  role: Role;
  lang: string;
  /** see realm.ts */
  realm: string;
  connectedAt: number;
  updatedAt: number;
  ttl: number;
  /** bound by the first position, so one connection cannot pose as two devices */
  deviceId?: string;
  /** GSI partition key: realm + carriageway, or OBSERVERS */
  carriagewayId?: string;
  segment?: number;
  lastChainage?: number;
  log?: PositionLog[];
  reportTs?: number[];
  /** increases with every accepted report, so two at once cannot both pass the limit */
  reportRev?: number;
  ghostSlot?: string;
}

/** What the GSI projects. */
export type Recipient = Pick<Connection, 'connectionId' | 'role' | 'lastChainage' | 'updatedAt'>;

export const OBSERVERS = '*';
const TTL_S = 2 * 3600;

export const connectionTtl = (nowMs: number) => Math.floor(nowMs / 1000) + TTL_S;

export const isConditionFailure = (e: unknown) => (e as Error).name === 'ConditionalCheckFailedException';

export async function getConnection(ctx: Ctx, connectionId: string): Promise<Connection | null> {
  const r = await ctx.ddb.send(
    new GetCommand({ TableName: ctx.tables.connections, Key: { connectionId }, ConsistentRead: true }),
  );
  return (r.Item as Connection | undefined) ?? null;
}

export async function deleteConnection(ctx: Ctx, connectionId: string): Promise<Connection | null> {
  const r = await ctx.ddb.send(
    new DeleteCommand({ TableName: ctx.tables.connections, Key: { connectionId }, ReturnValues: 'ALL_OLD' }),
  );
  return (r.Attributes as Connection | undefined) ?? null;
}

async function queryIndex(ctx: Ctx, key: string, segments?: [number, number]): Promise<Recipient[]> {
  const out: Recipient[] = [];
  let start: Record<string, unknown> | undefined;
  do {
    const r = await ctx.ddb.send(
      new QueryCommand({
        TableName: ctx.tables.connections,
        IndexName: 'bySegment',
        KeyConditionExpression: 'carriagewayId = :c' + (segments ? ' AND #s BETWEEN :a AND :b' : ''),
        ...(segments && { ExpressionAttributeNames: { '#s': 'segment' } }),
        ExpressionAttributeValues: { ':c': key, ...(segments && { ':a': segments[0], ':b': segments[1] }) },
        ExclusiveStartKey: start,
      }),
    );
    out.push(...((r.Items ?? []) as Recipient[]));
    start = r.LastEvaluatedKey;
  } while (start);
  return out;
}

/** Connections whose last known segment is at or behind the hazard (SPEC §6). */
export function connectionsBehind(ctx: Ctx, key: string, hazardChainage: number): Promise<Recipient[]> {
  const s = fanoutSegments(hazardChainage);
  return queryIndex(ctx, key, [s[0]!, s[s.length - 1]!]);
}

export const connectionsOn = (ctx: Ctx, key: string) => queryIndex(ctx, key);

export const observers = (ctx: Ctx) => connectionsOn(ctx, OBSERVERS);

/** Sends to many connections at once, deleting the ones that have gone. Returns the ids reached. */
export async function broadcast(ctx: Ctx, connectionIds: readonly string[], message: object): Promise<Set<string>> {
  const sent = new Set<string>();
  await Promise.allSettled(
    connectionIds.map(async (id) => {
      if ((await ctx.post(id, message)) === 'sent') sent.add(id);
      else await deleteConnection(ctx, id);
    }),
  );
  return sent;
}
