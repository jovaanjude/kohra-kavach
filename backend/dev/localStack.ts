/**
 * A local stand-in for the AWS side, so the real handlers can be tested without an
 * account: DynamoDB is emulated by dynalite, and `startGateway` imitates an API
 * Gateway WebSocket API (routing on `action`, and the @connections callback URL).
 */
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { CreateTableCommand, DescribeTableCommand, DynamoDBClient } from '@aws-sdk/client-dynamodb';
import dynalite from 'dynalite';
import { WebSocketServer, type WebSocket } from 'ws';
import { brake } from '../src/handlers/brake';
import { connect } from '../src/handlers/connect';
import { disconnect } from '../src/handlers/disconnect';
import { observe } from '../src/handlers/observe';
import { position } from '../src/handlers/position';
import { documentClient, type Ctx, type Tables, type WsEvent } from '../src/lib/context';
import { apiGatewayPoster } from '../src/lib/poster';

const credentials = { accessKeyId: 'local', secretAccessKey: 'local' };
const region = 'ap-south-1';

export const SECRET = 'test-secret';

const port = (s: Server) => (s.address() as AddressInfo).port;

export async function startDynamo() {
  const server: Server = dynalite({ createTableMs: 0 });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const client = new DynamoDBClient({ endpoint: `http://127.0.0.1:${port(server)}`, region, credentials });

  /** Fresh tables with the same keys as infra/dynamodb.tf. */
  async function createTables(): Promise<Tables> {
    const id = randomUUID().slice(0, 8);
    const t: Tables = { connections: `c-${id}`, reports: `r-${id}`, hazards: `h-${id}` };
    await client.send(
      new CreateTableCommand({
        TableName: t.connections,
        BillingMode: 'PAY_PER_REQUEST',
        AttributeDefinitions: [
          { AttributeName: 'connectionId', AttributeType: 'S' },
          { AttributeName: 'carriagewayId', AttributeType: 'S' },
          { AttributeName: 'segment', AttributeType: 'N' },
        ],
        KeySchema: [{ AttributeName: 'connectionId', KeyType: 'HASH' }],
        GlobalSecondaryIndexes: [
          {
            IndexName: 'bySegment',
            KeySchema: [
              { AttributeName: 'carriagewayId', KeyType: 'HASH' },
              { AttributeName: 'segment', KeyType: 'RANGE' },
            ],
            Projection: { ProjectionType: 'INCLUDE', NonKeyAttributes: ['role', 'lastChainage', 'updatedAt'] },
          },
        ],
      }),
    );
    for (const [TableName, pk, sk] of [
      [t.reports, 'pk', 'sk'],
      [t.hazards, 'carriagewayId', 'hazardId'],
    ] as const) {
      await client.send(
        new CreateTableCommand({
          TableName,
          BillingMode: 'PAY_PER_REQUEST',
          AttributeDefinitions: [
            { AttributeName: pk, AttributeType: 'S' },
            { AttributeName: sk, AttributeType: 'S' },
          ],
          KeySchema: [
            { AttributeName: pk, KeyType: 'HASH' },
            { AttributeName: sk, KeyType: 'RANGE' },
          ],
        }),
      );
    }
    for (const TableName of Object.values(t) as string[]) {
      while ((await client.send(new DescribeTableCommand({ TableName }))).Table?.TableStatus !== 'ACTIVE') {
        await new Promise((r) => setTimeout(r, 5));
      }
    }
    return t;
  }

  return {
    ddb: documentClient(client),
    createTables,
    stop: () =>
      new Promise<void>((r) => {
        client.destroy();
        server.close(() => r());
        server.closeAllConnections();
      }),
  };
}

const routes = { position, brake, observe } as const;

/** `ctx.post` is replaced by the real ApiGatewayManagementApi client, pointed at this server. */
export async function startGateway(base: Omit<Ctx, 'post'>, listenPort = 0) {
  const sockets = new Map<string, WebSocket>();
  const errors: unknown[] = [];
  const pending = new Set<Promise<unknown>>();
  const run = (p: Promise<unknown>) => {
    const tracked = p.catch((e) => errors.push(e)).finally(() => pending.delete(tracked));
    pending.add(tracked);
  };

  const http = createServer((req, res) => {
    const id = /\/@connections\/(.+)$/.exec(req.url ?? '')?.[1];
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const ws = sockets.get(decodeURIComponent(id ?? ''));
      if (!ws) {
        res.writeHead(410, { 'x-amzn-errortype': 'GoneException', 'content-type': 'application/json' });
        res.end('{}');
        return;
      }
      ws.send(Buffer.concat(chunks).toString());
      res.writeHead(200).end();
    });
  });
  const wss = new WebSocketServer({ noServer: true });
  await new Promise<void>((r) => http.listen(listenPort, '127.0.0.1', r));
  const ctx: Ctx = {
    ...base,
    post: apiGatewayPoster(`http://127.0.0.1:${port(http)}/prod`, { region, credentials }),
  };

  http.on('upgrade', (req, socket, head) => {
    const connectionId = randomUUID();
    const event: WsEvent = {
      requestContext: { connectionId },
      queryStringParameters: Object.fromEntries(new URL(req.url ?? '/', 'http://x').searchParams),
    };
    connect(ctx, event).then(({ statusCode }) => {
      if (statusCode !== 200) {
        socket.end(`HTTP/1.1 ${statusCode} Refused\r\nConnection: close\r\n\r\n`);
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        sockets.set(connectionId, ws);
        ws.on('message', (data) => {
          const body = String(data);
          let action: unknown;
          try {
            action = (JSON.parse(body) as { action?: unknown }).action;
          } catch {
            /* unroutable, like API Gateway without a $default route */
          }
          const route = routes[action as keyof typeof routes];
          if (route) run(route(ctx, { requestContext: { connectionId }, body }));
          else ws.send(JSON.stringify({ message: 'Forbidden', connectionId }));
        });
        ws.on('close', () => {
          sockets.delete(connectionId);
          run(disconnect(ctx, { requestContext: { connectionId } }));
        });
      });
    }, errors.push.bind(errors));
  });

  return {
    url: `ws://127.0.0.1:${port(http)}/prod`,
    errors,
    /** Waits until every handler that has started is done. */
    idle: async () => {
      while (pending.size > 0) await Promise.all(pending);
    },
    stop: async () => {
      for (const ws of sockets.values()) ws.terminate();
      await new Promise((r) => setTimeout(r, 20));
      while (pending.size > 0) await Promise.all(pending);
      await new Promise<void>((r) => {
        http.close(() => r());
        http.closeAllConnections();
      });
    },
  };
}
