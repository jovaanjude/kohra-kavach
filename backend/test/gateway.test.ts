/** End to end over real WebSockets and the real @connections client, in real time. */
import { pointAt } from '@kk/geo';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { snapIndex } from '../src/lib/roads';
import { SECRET, startDynamo, startGateway } from '../dev/localStack';

let dynamo: Awaited<ReturnType<typeof startDynamo>>;
let gw: Awaited<ReturnType<typeof startGateway>>;
/** Moves the server clock past the minimum connection age without waiting for it. */
let skewMs = 0;

beforeAll(async () => {
  dynamo = await startDynamo();
  gw = await startGateway({
    ddb: dynamo.ddb,
    tables: await dynamo.createTables(),
    now: () => Date.now() + skewMs,
    ghostSecret: SECRET,
  });
});
afterAll(async () => {
  await gw.stop();
  await dynamo.stop();
});

async function client(query: string) {
  const ws = new WebSocket(`${gw.url}?${query}`);
  const received: { type?: string; message?: string; source?: string }[] = [];
  ws.on('message', (d) => received.push(JSON.parse(String(d)) as (typeof received)[number]));
  await new Promise((resolve, reject) => ws.once('open', resolve).once('error', reject));
  return { ws, received, send: (m: object) => ws.send(JSON.stringify(m)) };
}
type Client = Awaited<ReturnType<typeof client>>;

const until = async (cond: () => boolean) => {
  for (let i = 0; i < 400 && !cond(); i++) await new Promise((r) => setTimeout(r, 10));
  expect(cond()).toBe(true);
};

it('a brake travels from one phone to the phone behind, and not to the other carriageway', async () => {
  const H = 46_000;
  const north = snapIndex.byId.get('YEW-N')!.lengthM - H;
  const [lead, behind, opposite, obs] = await Promise.all([
    client('role=driver&lang=hi'),
    client('role=driver&lang=en'),
    client('role=driver'),
    client('role=observer'),
  ]);
  obs.send({ action: 'observe' });
  await until(() => obs.received.some((m) => m.type === 'stats'));

  const t0 = Date.now();
  for (const s of [30, 20, 10, 0]) {
    const pos = (c: Client, deviceId: string, carriagewayId: string, at: number) =>
      c.send({ action: 'position', deviceId, carriagewayId, chainage: at - 20 * s, speedKmh: 72, ts: t0 - s * 1000 });
    pos(lead, 'device-lead', 'YEW-S', H);
    pos(behind, 'device-behind', 'YEW-S', H - 800);
    pos(opposite, 'device-opposite', 'YEW-N', north - 300);
    await new Promise((r) => setTimeout(r, 30));
    await gw.idle();
  }

  skewMs = 15_000;
  const p = pointAt(snapIndex.byId.get('YEW-S')!, H);
  lead.send({
    action: 'brake',
    deviceId: 'device-lead',
    kind: 'SEVERE_BRAKE',
    lon: p.lon,
    lat: p.lat,
    heading: p.bearing,
    speedKmh: 25,
    accuracyM: 6,
    carriagewayId: 'YEW-S',
    chainage: H,
    ts: t0,
  });
  await until(() => behind.received.some((m) => m.type === 'hazard') && obs.received.some((m) => m.type === 'hazard'));
  await gw.idle();
  expect(lead.received).toEqual([]);
  expect(opposite.received).toEqual([]);
  expect(gw.errors).toEqual([]);
});

it('refuses a bad handshake and answers an unknown action with an error', async () => {
  await expect(client('role=admin')).rejects.toThrow(/400/);
  await expect(client('role=ghost&run=run001&token=nope')).rejects.toThrow(/403/);
  const c = await client('role=driver');
  c.send({ action: 'launch' });
  await until(() => c.received.length === 1);
  expect(c.received[0]!.message).toBe('Forbidden');
});
