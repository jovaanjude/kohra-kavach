/** observe: follow every carriageway, starting with the current hazards and stats (SPEC §9, §15). */
import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { carriagewayIds } from '../lib/carriageways';
import { connectionTtl, isConditionFailure, OBSERVERS } from '../lib/connections';
import { lambdaContext, OK, type Ctx, type WsEvent, type WsResult } from '../lib/context';
import { activeHazards, hazardMessage } from '../lib/hazards';
import { keyFor } from '../lib/realm';
import { statsMessage } from '../lib/stats';

export async function observe(ctx: Ctx, event: WsEvent): Promise<WsResult> {
  const { connectionId } = event.requestContext;
  const now = ctx.now();
  try {
    await ctx.ddb.send(
      new UpdateCommand({
        TableName: ctx.tables.connections,
        Key: { connectionId },
        UpdateExpression: 'SET carriagewayId = :all, #s = :zero, updatedAt = :now, #ttl = :ttl',
        // Only a connection opened as an observer: a driver must not drop out of the warnings.
        ConditionExpression: '#r = :observer',
        ExpressionAttributeNames: { '#r': 'role', '#s': 'segment', '#ttl': 'ttl' },
        ExpressionAttributeValues: {
          ':observer': 'observer',
          ':all': OBSERVERS,
          ':zero': 0,
          ':now': now,
          ':ttl': connectionTtl(now),
        },
      }),
    );
  } catch (e) {
    if (isConditionFailure(e)) return OK;
    throw e;
  }

  const snapshot = await Promise.all(
    ['', 'demo'].flatMap((realm) =>
      carriagewayIds.map(async (id) =>
        (await activeHazards(ctx, keyFor(realm, id))).map((h) => hazardMessage(h, realm, now)),
      ),
    ),
  );
  for (const message of [...snapshot.flat(), await statsMessage(ctx)]) {
    if ((await ctx.post(connectionId, message)) === 'gone') break;
  }
  return OK;
}

export const handler = (event: WsEvent) => observe(lambdaContext(), event);
