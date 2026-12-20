/** $disconnect: delete the connection and free its ghost slot. */
import { DeleteCommand } from '@aws-sdk/lib-dynamodb';
import { deleteConnection, isConditionFailure } from '../lib/connections';
import { lambdaContext, OK, type Ctx, type WsEvent, type WsResult } from '../lib/context';

export async function disconnect(ctx: Ctx, event: WsEvent): Promise<WsResult> {
  const { connectionId } = event.requestContext;
  const old = await deleteConnection(ctx, connectionId);
  if (old?.ghostSlot) {
    try {
      await ctx.ddb.send(
        new DeleteCommand({
          TableName: ctx.tables.connections,
          Key: { connectionId: old.ghostSlot },
          // Only if still ours: an expired slot may have a new owner.
          ConditionExpression: '#o = :me',
          ExpressionAttributeNames: { '#o': 'owner' },
          ExpressionAttributeValues: { ':me': connectionId },
        }),
      );
    } catch (e) {
      if (!isConditionFailure(e)) throw e;
    }
  }
  return OK;
}

export const handler = (event: WsEvent) => disconnect(lambdaContext(), event);
