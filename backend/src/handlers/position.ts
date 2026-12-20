/**
 * position: keep the connection's segment current and clear hazards that cars drive
 * past at speed (SPEC §5, §6). Most messages cause no write.
 */
import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ABUSE, CLUSTER, hasProofOfMovement, registerPass, segmentOf, type PositionLog } from '@kk/geo';
import { isOnCarriageway } from '../lib/carriageways';
import {
  broadcast,
  connectionsBehind,
  connectionTtl,
  getConnection,
  isConditionFailure,
  observers,
} from '../lib/connections';
import { lambdaContext, OK, type Ctx, type WsEvent, type WsResult } from '../lib/context';
import { activeHazards, addPasser, deleteHazard } from '../lib/hazards';
import { log } from '../lib/log';
import { parsePosition, type PositionMsg } from '../lib/messages';
import { keyFor } from '../lib/realm';
import { addStats } from '../lib/stats';

/** ms. Concurrent Lambdas may handle two messages out of order by this much. */
const REORDER_MS = 10_000;

/**
 * The log to store, or null if nothing needs writing. Uses the phone's own clock
 * throughout, because messages held up by a weak signal arrive in bursts.
 */
export function nextLog(prev: readonly PositionLog[], m: PositionMsg): PositionLog[] | null {
  const entry: PositionLog = { carriagewayId: m.carriagewayId, chainage: m.chainage, ts: m.ts };
  const last = prev[prev.length - 1];
  if (!last) return [entry];
  const dt = m.ts - last.ts;
  if (dt <= 0) return dt < -REORDER_MS ? [entry] : null; // the phone's clock was corrected, or an old message
  const fresh = prev.filter((p) => m.ts - p.ts <= ABUSE.proofWindowS * 1000).length;
  const everyS = fresh < ABUSE.proofPositions ? ABUSE.positionLogFirstS : ABUSE.positionLogIntervalS;
  const moved = last.carriagewayId !== m.carriagewayId || segmentOf(last.chainage) !== segmentOf(m.chainage);
  if (!moved && dt < everyS * 1000) return null;
  return [...prev, entry].slice(-ABUSE.positionLogMax);
}

async function clearPassedHazards(ctx: Ctx, realm: string, from: PositionLog, m: PositionMsg): Promise<void> {
  // Clearing removes a warning, so the distance covered must agree with the claimed speed.
  const averageKmh = ((m.chainage - from.chainage) / ((m.ts - from.ts) / 1000)) * 3.6;
  const speedKmh = Math.min(m.speedKmh, averageKmh);
  if (speedKmh <= CLUSTER.clearPassSpeedKmh) return;

  const key = keyFor(realm, m.carriagewayId);
  for (const h of await activeHazards(ctx, key)) {
    const pass = {
      deviceId: m.deviceId,
      carriagewayId: m.carriagewayId,
      fromCh: from.chainage,
      toCh: m.chainage,
      speedKmh,
      ts: ctx.now(),
    };
    if (registerPass(h, pass).hazard === h) continue; // did not cross it, or already counted
    const passers = await addPasser(ctx, key, h.hazardId, m.deviceId);
    if (!passers || passers.length < CLUSTER.clearPassCount) continue;
    if (!(await deleteHazard(ctx, key, h.hazardId))) continue;

    const falseClear = ctx.now() - h.firstTs <= CLUSTER.falseClearWindowS * 1000;
    const [behind, obs] = await Promise.all([connectionsBehind(ctx, key, h.chainage), observers(ctx)]);
    const ids = [...behind, ...obs].map((c) => c.connectionId);
    await broadcast(ctx, ids, { type: 'hazard_clear', hazardId: h.hazardId });
    await addStats(ctx, realm, { falseClears: falseClear ? 1 : 0 });
    log.info('hazard cleared', { hazardId: h.hazardId, falseClear });
  }
}

export async function position(ctx: Ctx, event: WsEvent): Promise<WsResult> {
  const m = parsePosition(event.body);
  if (!m || !isOnCarriageway(m.carriagewayId, m.chainage)) return OK;
  const { connectionId } = event.requestContext;
  const conn = await getConnection(ctx, connectionId);
  if (!conn || conn.role === 'observer') return OK;

  const prev = conn.log ?? [];
  const next = nextLog(prev, m);
  if (!next) return OK;

  const now = ctx.now();
  try {
    await ctx.ddb.send(
      new UpdateCommand({
        TableName: ctx.tables.connections,
        Key: { connectionId },
        UpdateExpression:
          'SET deviceId = if_not_exists(deviceId, :d), carriagewayId = :c, #s = :s, lastChainage = :ch, #log = :log, updatedAt = :now, #ttl = :ttl',
        // Never bring back a connection that disconnected while this ran.
        ConditionExpression: 'attribute_exists(connectionId)',
        ExpressionAttributeNames: { '#s': 'segment', '#log': 'log', '#ttl': 'ttl' },
        ExpressionAttributeValues: {
          ':d': m.deviceId,
          ':c': keyFor(conn.realm, m.carriagewayId),
          ':s': segmentOf(m.chainage),
          ':ch': m.chainage,
          ':log': next,
          ':now': now,
          ':ttl': connectionTtl(now),
        },
      }),
    );
  } catch (e) {
    if (isConditionFailure(e)) return OK;
    throw e;
  }

  const from = prev[prev.length - 1];
  if (from?.carriagewayId === m.carriagewayId && hasProofOfMovement(next, m.carriagewayId, m.ts)) {
    await clearPassedHazards(ctx, conn.realm, from, { ...m, deviceId: conn.deviceId ?? m.deviceId });
  }
  return OK;
}

export const handler = (event: WsEvent) => position(lambdaContext(), event);
