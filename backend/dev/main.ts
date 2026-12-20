import { mintGhostToken } from '../src/lib/ghost';
import { startDynamo, startGateway } from './localStack';

const PORT = Number(process.env.PORT ?? 8787);
const secret = 'local-only';

const dynamo = await startDynamo();
const gateway = await startGateway(
  { ddb: dynamo.ddb, tables: await dynamo.createTables(), now: Date.now, ghostSecret: secret },
  PORT,
);
console.log(`Local backend (emulated DynamoDB, not AWS): ${gateway.url}`);
console.log(`Ghost token for Fog Theater Live mode: ${mintGhostToken(secret, Date.now() / 1000 + 86_400)}`);
setInterval(() => {
  for (const e of gateway.errors.splice(0)) console.error(e);
}, 1000);
