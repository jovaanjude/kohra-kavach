/** $connect: validate the query string and store the connection (SPEC §7, §14). */
import { PutCommand } from '@aws-sdk/lib-dynamodb';
import { ABUSE } from '@kk/geo';
import { connectionTtl, isConditionFailure, type Connection } from '../lib/connections';
import { lambdaContext, OK, type Ctx, type WsEvent, type WsResult } from '../lib/context';
import { verifyGhostToken } from '../lib/ghost';
import { log } from '../lib/log';

/** s. A ghost slot frees itself after this if $disconnect never arrives. A run lasts 2 minutes. */
const GHOST_SLOT_S = 300;

/**
 * Caps ghosts without a shared counter: there are only `maxGhosts` slot items, and a
 * conditional put lets one connection hold each.
 */
async function takeGhostSlot(ctx: Ctx, connectionId: string): Promise<string | null> {
  const nowS = Math.floor(ctx.now() / 1000);
  const first = Math.floor(Math.random() * ABUSE.maxGhosts);
  for (let i = 0; i < ABUSE.maxGhosts; i++) {
    const slot = `ghost-slot#${(first + i) % ABUSE.maxGhosts}`;
    try {
      await ctx.ddb.send(
        new PutCommand({
          TableName: ctx.tables.connections,
          Item: { connectionId: slot, owner: connectionId, ttl: nowS + GHOST_SLOT_S },
          ConditionExpression: 'attribute_not_exists(connectionId) OR #ttl < :now',
          ExpressionAttributeNames: { '#ttl': 'ttl' },
          ExpressionAttributeValues: { ':now': nowS },
        }),
      );
      return slot;
    } catch (e) {
      if (!isConditionFailure(e)) throw e;
    }
  }
  return null;
}

export async function connect(ctx: Ctx, event: WsEvent): Promise<WsResult> {
  const { connectionId } = event.requestContext;
  const q = event.queryStringParameters ?? {};
  const refuse = (statusCode: number, reason: string) => {
    log.warn('connect refused', { reason });
    return { statusCode };
  };

  const role = q.role ?? 'driver';
  const lang = q.lang ?? 'hi';
  const profile = q.profile ?? 'highway';
  if (role !== 'driver' && role !== 'observer' && role !== 'ghost') return refuse(400, 'role');
  // A "+" in a query string may arrive as a space.
  if (!/^(hi|en|hi[+ ]en)$/.test(lang)) return refuse(400, 'lang');
  if (profile !== 'highway' && profile !== 'demo') return refuse(400, 'profile');

  let realm = profile === 'demo' ? 'demo' : '';
  let ghostSlot: string | undefined;
  if (role === 'ghost') {
    if (!/^[a-z0-9]{6,20}$/.test(q.run ?? '')) return refuse(400, 'run');
    if (!verifyGhostToken(q.token ?? '', ctx.ghostSecret, ctx.now())) return refuse(403, 'token');
    ghostSlot = (await takeGhostSlot(ctx, connectionId)) ?? undefined;
    if (!ghostSlot) return refuse(429, 'ghosts full');
    realm = `sim-${q.run}`;
  }

  const now = ctx.now();
  const item: Connection = {
    connectionId,
    role,
    lang: lang.replace(' ', '+'),
    realm,
    connectedAt: now,
    updatedAt: now,
    ttl: connectionTtl(now),
    ghostSlot,
  };
  await ctx.ddb.send(new PutCommand({ TableName: ctx.tables.connections, Item: item }));
  log.info('connected', { role, realm });
  return OK;
}

export const handler = (event: WsEvent) => connect(lambdaContext(), event);
