/**
 * brake: check a report, turn it into a hazard, and warn the cars behind on the same
 * carriageway (SPEC §5–§7, §14).
 */
import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import {
  ABUSE,
  hasProofOfMovement,
  isBehind,
  isInSuppressZone,
  isPlausibleJump,
  pointAt,
  rateLimitOk,
  REPORT_GUARDS,
  resnapAgrees,
  snap,
  type BrakeReport,
} from '@kk/geo';
import {
  broadcast,
  connectionsBehind,
  getConnection,
  isConditionFailure,
  observers,
  type Connection,
} from '../lib/connections';
import { lambdaContext, OK, type Ctx, type WsEvent, type WsResult } from '../lib/context';
import { hazardMessage, recordReport } from '../lib/hazards';
import { log } from '../lib/log';
import { parseBrake, type BrakeMsg } from '../lib/messages';
import { keyFor } from '../lib/realm';
import { snapIndex } from '../lib/roads';
import { addStats, isFresh, statsMessage } from '../lib/stats';

/** m. The reporter hears about a hazard only if it is clearly further ahead than its own report. */
const OWN_HAZARD_M = 50;

type Check = { ok: true; chainage: number } | { ok: false; reason: string };

function check(ctx: Ctx, conn: Connection, m: BrakeMsg): Check {
  const no = (reason: string): Check => ({ ok: false, reason });
  const history = conn.log ?? [];
  const last = history[history.length - 1];
  const lastRoad = last && snapIndex.byId.get(last.carriagewayId);
  if (!last || !lastRoad || !conn.deviceId) return no('no position');
  if (ctx.now() - conn.connectedAt < ABUSE.minConnectionAgeS * 1000) return no('too new');
  if (m.accuracyM > REPORT_GUARDS.maxAccuracyM) return no('accuracy');

  // Below 15 km/h the heading is noise, so the direction comes from the server's own record.
  const here = snap(snapIndex, m.lon, m.lat, { headingDeg: m.heading, speedKmh: m.speedKmh, prev: last });
  if (!here?.confident || !resnapAgrees(m, here)) return no('resnap');
  const road = snapIndex.byId.get(here.carriagewayId)!;
  if (conn.realm !== 'demo' && isInSuppressZone(road, here.chainage)) return no('suppressed');

  // Two fixes moments apart can differ by GPS error alone, so allow at least a second.
  const before = { ...pointAt(lastRoad, last.chainage), ts: Math.min(last.ts, m.ts - 1000) };
  if (!isPlausibleJump(before, m)) return no('jump');
  if (!hasProofOfMovement(history, here.carriagewayId, m.ts)) return no('no movement');
  return { ok: true, chainage: here.chainage };
}

/** Counts this report against the connection's limit. False if over it, or if two reports raced. */
async function takeReportSlot(ctx: Ctx, conn: Connection): Promise<boolean> {
  const now = ctx.now();
  const { reportTs = [], reportRev } = conn;
  if (!rateLimitOk(reportTs, now)) return false;
  const kept = reportTs.filter((t) => t > now - ABUSE.reportWindowS * 1000);
  try {
    await ctx.ddb.send(
      new UpdateCommand({
        TableName: ctx.tables.connections,
        Key: { connectionId: conn.connectionId },
        UpdateExpression: 'SET reportTs = :new, reportRev = :rev',
        ConditionExpression:
          'attribute_exists(connectionId) AND ' + (reportRev ? 'reportRev = :old' : 'attribute_not_exists(reportRev)'),
        ExpressionAttributeValues: {
          ':new': [...kept, now],
          ':rev': (reportRev ?? 0) + 1,
          ...(reportRev && { ':old': reportRev }),
        },
      }),
    );
    return true;
  } catch (e) {
    if (isConditionFailure(e)) return false;
    throw e;
  }
}

export async function brake(ctx: Ctx, event: WsEvent): Promise<WsResult> {
  const startedAt = ctx.now();
  const { connectionId } = event.requestContext;
  const conn = await getConnection(ctx, connectionId);
  if (!conn || conn.role === 'observer') return OK;

  const reject = async (reason: string) => {
    log.warn('brake rejected', { reason, realm: conn.realm });
    await addStats(ctx, conn.realm, { reportsRejected: 1 });
    return OK;
  };
  const m = parseBrake(event.body);
  if (!m) return reject('malformed');
  const verdict = check(ctx, conn, m);
  if (!verdict.ok) return reject(verdict.reason);
  if (!(await takeReportSlot(ctx, conn))) return reject('rate limit');

  const report: BrakeReport = {
    deviceId: conn.deviceId!,
    kind: m.kind,
    carriagewayId: m.carriagewayId,
    chainage: verdict.chainage,
    ts: startedAt,
  };
  const { hazard, change } = await recordReport(ctx, conn.realm, report, m.speedKmh);

  // Cars hear about new and upgraded hazards; observers also follow the report count.
  const key = keyFor(conn.realm, hazard.carriagewayId);
  const [behind, obs] = await Promise.all([
    change === 'updated' ? [] : connectionsBehind(ctx, key, hazard.chainage),
    observers(ctx),
  ]);
  const targets = behind.filter(
    (c) => c.connectionId !== connectionId || hazard.chainage - report.chainage > OWN_HAZARD_M,
  );
  const obsIds = obs.map((c) => c.connectionId);
  const message = hazardMessage(hazard, conn.realm, ctx.now());
  const sent = await broadcast(ctx, [...targets.map((c) => c.connectionId), ...obsIds], message);

  const warned = targets.filter(
    (c) =>
      sent.has(c.connectionId) &&
      isFresh(c, startedAt) &&
      c.lastChainage !== undefined &&
      isBehind({ carriagewayId: hazard.carriagewayId, chainage: c.lastChainage }, hazard),
  ).length;
  log.info('hazard', {
    hazardId: hazard.hazardId,
    change,
    level: hazard.level,
    realm: conn.realm,
    fanout: sent.size,
    warned,
    durationMs: ctx.now() - startedAt,
  });

  await addStats(ctx, conn.realm, {
    reportsAccepted: 1,
    hazards: change === 'new' ? 1 : 0,
    // An upgrade mostly reaches cars that were already counted.
    carsWarned: change === 'new' ? warned : 0,
  });
  if (obsIds.length > 0) await broadcast(ctx, obsIds, await statsMessage(ctx));
  return OK;
}

export const handler = (event: WsEvent) => brake(lambdaContext(), event);
