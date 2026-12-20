/** What every handler needs from the outside world. Tests pass their own. */
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { apiGatewayPoster, type Poster } from './poster';

export interface Tables {
  connections: string;
  reports: string;
  hazards: string;
}

export interface Ctx {
  ddb: DynamoDBDocumentClient;
  tables: Tables;
  post: Poster;
  now: () => number;
  ghostSecret: string;
}

/** The parts of an API Gateway WebSocket event we use. */
export interface WsEvent {
  requestContext: { connectionId: string };
  queryStringParameters?: Record<string, string | undefined> | null;
  body?: string | null;
}

export interface WsResult {
  statusCode: number;
}

export const OK: WsResult = { statusCode: 200 };

export function documentClient(client: DynamoDBClient): DynamoDBDocumentClient {
  return DynamoDBDocumentClient.from(client, { marshallOptions: { removeUndefinedValues: true } });
}

let cached: Ctx | undefined;

/** Built on first use and reused while the Lambda stays warm. */
export function lambdaContext(): Ctx {
  const env = process.env;
  return (cached ??= {
    ddb: documentClient(new DynamoDBClient({})),
    tables: {
      connections: env.TABLE_CONNECTIONS ?? '',
      reports: env.TABLE_REPORTS ?? '',
      hazards: env.TABLE_HAZARDS ?? '',
    },
    post: apiGatewayPoster(env.WS_ENDPOINT),
    now: Date.now,
    ghostSecret: env.GHOST_SECRET ?? '',
  });
}
