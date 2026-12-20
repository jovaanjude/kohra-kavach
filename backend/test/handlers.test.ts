/** The real handlers against an emulated DynamoDB, with a fake clock and a recording poster. */
import { GetCommand, QueryCommand, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { ABUSE, isInSuppressZone, pointAt, type BrakeKind } from '@kk/geo';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { brake } from '../src/handlers/brake';
import { connect } from '../src/handlers/connect';
import { disconnect } from '../src/handlers/disconnect';
import { observe } from '../src/handlers/observe';
import { position } from '../src/handlers/position';
import type { Ctx } from '../src/lib/context';
import { mintGhostToken } from '../src/lib/ghost';
import { snapIndex } from '../src/lib/roads';
import { SECRET, startDynamo } from '../dev/localStack';

type Msg = Record<string, unknown> & { type: string };

const T0 = Date.UTC(2026, 11, 20, 6, 10);
const KMH = 1 / 3.6;
const H = 46_000; // open road, checked below

let dynamo: Awaited<ReturnType<typeof startDynamo>>;
let ctx: Ctx;
let now: number;
let inbox: Map<string, Msg[]>;
let gone: Set<string>;

beforeAll(async () => {
  dynamo = await startDynamo();
});
afterAll(() => dynamo.stop());

beforeEach(async () => {
  now = T0;
  inbox = new Map();
  gone = new Set();
  ctx = {
    ddb: dynamo.ddb,
    tables: await dynamo.createTables(),
    now: () => now,
    ghostSecret: SECRET,
    post: async (id, message) => {
      if (gone.has(id)) return 'gone';
      inbox.set(id, [...(inbox.get(id) ?? []), JSON.parse(JSON.stringify(message)) as Msg]);
      return 'sent';
    },
  };
});

const ev = (connectionId: string, body?: object) => ({
  requestContext: { connectionId },
  body: body ? JSON.stringify(body) : null,
});
const open = (id: string, q: Record<string, string> = {}) =>
  connect(ctx, { requestContext: { connectionId: id }, queryStringParameters: q });
const hazardsTo = (id: string) => (inbox.get(id) ?? []).filter((m) => m.type === 'hazard');
const conn = async (id: string) =>
  (await ctx.ddb.send(new GetCommand({ TableName: ctx.tables.connections, Key: { connectionId: id } }))).Item;

const sendPos = (id: string, ch: number, speedKmh: number, cwy = 'YEW-S', deviceId = `device-${id}`, ts = now) =>
  position(ctx, ev(id, { action: 'position', deviceId, carriagewayId: cwy, chainage: ch, speedKmh, ts }));

interface Car {
  id: string;
  /** chainage at the end of the drive */
  at: number;
  cwy?: string;
  speed?: number;
}

/** Connects cars and drives them for 30 s, sending a position every 10 s. Leaves `now` at the end. */
async function drive(cars: Car[], q: Record<string, string> = {}) {
  for (const c of cars) expect(await open(c.id, q)).toEqual({ statusCode: 200 });
  for (const s of [30, 20, 10, 0]) {
    now += s === 30 ? 0 : 10_000;
    for (const c of cars) {
      const v = c.speed ?? 75;
      await sendPos(c.id, c.at - v * KMH * s, v, c.cwy);
    }
  }
}

function brakeMsg(id: string, ch: number, over: Record<string, unknown> = {}, cwy = 'YEW-S') {
  const p = pointAt(snapIndex.byId.get(cwy)!, ch);
  return {
    action: 'brake',
    deviceId: `device-${id}`,
    kind: 'HARD_BRAKE' as BrakeKind,
    lon: p.lon,
    lat: p.lat,
    heading: p.bearing,
    speedKmh: 30,
    accuracyM: 8,
    carriagewayId: cwy,
    chainage: ch,
    ts: now,
    ...over,
  };
}
const sendBrake = (id: string, ch: number, over: Record<string, unknown> = {}, cwy = 'YEW-S') =>
  brake(ctx, ev(id, brakeMsg(id, ch, over, cwy)));

async function stats() {
  const r = await ctx.ddb.send(
    new QueryCommand({
      TableName: ctx.tables.hazards,
      KeyConditionExpression: 'carriagewayId = :s',
      ExpressionAttributeValues: { ':s': 'STATS' },
    }),
  );
  return r.Items?.[0] ?? {};
}

it('the test chainage is open road', () => {
  expect(isInSuppressZone(snapIndex.byId.get('YEW-S')!, H)).toBeNull();
});

describe('connect', () => {
  it.each([
    [{}, 200],
    [{ role: 'driver', lang: 'en', profile: 'demo' }, 200],
    [{ lang: 'hi en' }, 200],
    [{ role: 'observer' }, 200],
    [{ role: 'admin' }, 400],
    [{ lang: 'fr' }, 400],
    [{ profile: 'x' }, 400],
    [{ role: 'ghost', run: 'run001' }, 403],
    [{ role: 'ghost', run: 'run001', token: `${'9'.repeat(10)}.${'0'.repeat(64)}` }, 403],
    [{ role: 'ghost', run: 'run001', token: mintGhostToken('wrong', T0 / 1000 + 60) }, 403],
    [{ role: 'ghost', run: 'run001', token: mintGhostToken(SECRET, T0 / 1000 - 1) }, 403],
    [{ role: 'ghost', run: 'run001', token: mintGhostToken(SECRET, T0 / 1000 + 60) }, 200],
    [{ role: 'ghost', run: 'a:b', token: mintGhostToken(SECRET, T0 / 1000 + 60) }, 400],
  ] as [Record<string, string>, number][])('%j -> %i', async (q, status) => {
    expect((await open('x', q)).statusCode).toBe(status);
    expect((await conn('x')) !== undefined).toBe(status === 200);
  });

  it('holds at most 12 ghosts, even when they all connect at once; slots free up again', async () => {
    const q = { role: 'ghost', run: 'run001', token: mintGhostToken(SECRET, T0 / 1000 + 3600) };
    const codes = await Promise.all(Array.from({ length: 15 }, (_, i) => open(`g${i}`, q)));
    expect(codes.filter((c) => c.statusCode === 200)).toHaveLength(ABUSE.maxGhosts);
    expect(codes.filter((c) => c.statusCode === 429)).toHaveLength(3);

    const winner = codes.findIndex((c) => c.statusCode === 200);
    await disconnect(ctx, ev(`g${winner}`));
    expect((await open('late', q)).statusCode).toBe(200);
    expect((await open('later', q)).statusCode).toBe(429);
    now += 301_000; // $disconnect never arrived: the slots expire
    expect((await open('much-later', q)).statusCode).toBe(200);
  });
});

describe('position', () => {
  it('writes far less often than it is called', async () => {
    await open('a');
    let writes = 0;
    let before = 0;
    for (let s = 0; s <= 300; s += 10) {
      now = T0 + s * 1000;
      await sendPos('a', 40_000 + 75 * KMH * s, 75);
      const c = await conn('a');
      if (c?.updatedAt !== before) writes++;
      before = c?.updatedAt as number;
    }
    expect((await conn('a'))?.segment).toBe(92); // 46 250 m
    expect(writes).toBeLessThanOrEqual(18); // 31 messages
  });

  it('does not bring back a connection that has gone', async () => {
    await open('a');
    await disconnect(ctx, ev('a'));
    await sendPos('a', 40_000, 70);
    expect(await conn('a')).toBeUndefined();
  });

  it.each([
    ['unknown road', { carriagewayId: 'NH-1' }],
    ['beyond the end', { chainage: 999_999 }],
    ['text as a number', { chainage: '40000' }],
    ['realm injection', { carriagewayId: 'demo:YEW-S' }],
    ['short device id', { deviceId: 'a' }],
  ])('ignores %s', async (_, bad) => {
    await open('a');
    const good = { deviceId: 'device-a', carriagewayId: 'YEW-S', chainage: 40_000, speedKmh: 70, ts: now };
    await position(ctx, ev('a', { ...good, ...bad }));
    expect((await conn('a'))?.carriagewayId).toBeUndefined();
  });
});

describe('brake fan-out', () => {
  it('warns the cars behind on the same carriageway, and nobody else', async () => {
    await drive([
      { id: 'lead', at: H },
      { id: 'near', at: H - 300 },
      { id: 'far', at: H - 1900 },
      { id: 'ahead', at: H + 1200 },
      { id: 'tooFar', at: H - 4000 },
      { id: 'opposite', at: snapIndex.byId.get('YEW-N')!.lengthM - H - 300, cwy: 'YEW-N' },
    ]);
    await sendBrake('lead', H, { kind: 'SEVERE_BRAKE' });

    expect(hazardsTo('near')).toHaveLength(1);
    expect(hazardsTo('near')[0]).toMatchObject({
      type: 'hazard',
      carriagewayId: 'YEW-S',
      level: 'CAUTION',
      reports: 1,
      firstTs: now,
      source: 'live',
    });
    expect(Math.abs((hazardsTo('near')[0]!.chainage as number) - H)).toBeLessThan(2);
    expect(hazardsTo('far')).toHaveLength(1);
    for (const id of ['lead', 'ahead', 'tooFar', 'opposite']) expect(hazardsTo(id), id).toHaveLength(0);
    expect(await stats()).toMatchObject({ hazards: 1, reportsAccepted: 1, carsWarned: 2 });
  });

  it('a second device upgrades the hazard to DANGER and sends again; a third only updates it', async () => {
    await drive([
      { id: 'a', at: H },
      { id: 'b', at: H - 120 },
      { id: 'c', at: H - 200 },
      { id: 'behind', at: H - 900 },
    ]);
    await sendBrake('a', H);
    now += 4000;
    await sendBrake('b', H - 60);
    now += 4000;
    await sendBrake('c', H - 90);
    expect(hazardsTo('behind').map((m) => m.level)).toEqual(['CAUTION', 'DANGER']);
    expect(new Set(hazardsTo('behind').map((m) => m.hazardId)).size).toBe(1);
    // b is told about the hazard ahead of it
    expect(hazardsTo('b').at(-1)?.level).toBe('DANGER');
    expect(await stats()).toMatchObject({ hazards: 1, reportsAccepted: 3 });
  });

  it('simultaneous reports still end in one DANGER hazard that the cars behind hear', async () => {
    const reporters = ['a', 'b', 'c', 'd'];
    await drive([...reporters.map((id, i) => ({ id, at: H - i * 40 })), { id: 'behind', at: H - 900 }]);
    await Promise.all(reporters.map((id, i) => sendBrake(id, H - i * 40)));
    expect(hazardsTo('behind').at(-1)?.level).toBe('DANGER');
    const active = (await ctx.ddb.send(new ScanCommand({ TableName: ctx.tables.hazards }))).Items!.filter(
      (i) => i.carriagewayId === 'YEW-S',
    );
    expect(active).toHaveLength(1);
    expect(active[0]!.deviceIds).toHaveLength(4);
  });

  it('deletes connections that answer 410 and still reaches the rest', async () => {
    await drive([
      { id: 'lead', at: H },
      { id: 'dead', at: H - 300 },
      { id: 'alive', at: H - 600 },
    ]);
    gone.add('dead');
    await sendBrake('lead', H);
    expect(await conn('dead')).toBeUndefined();
    expect(hazardsTo('alive')).toHaveLength(1);
    expect(await stats()).toMatchObject({ carsWarned: 1 });
  });

  it('accepts a stopped car with no heading', async () => {
    await drive([
      { id: 'lead', at: H },
      { id: 'behind', at: H - 500 },
    ]);
    now += 12_000;
    await sendBrake('lead', H + 40, { kind: 'STOPPED_IN_LANE', speedKmh: 0, heading: null });
    expect(hazardsTo('behind')).toHaveLength(1);
  });

  it('accepts a slow car, which crosses few segments', async () => {
    await open('slow');
    await open('behind');
    for (let s = 0; s <= 180; s += 10) {
      now = T0 + s * 1000;
      await sendPos('slow', H - 400 + 5 * KMH * s, 5);
      await sendPos('behind', H - 900, 5);
    }
    await sendBrake('slow', H - 150, { speedKmh: 2 });
    expect(hazardsTo('behind')).toHaveLength(1);
  });

  it('accepts a report when a weak signal delivers the positions in one burst', async () => {
    await open('lead');
    await open('behind');
    await sendPos('lead', H - 1200, 75);
    now += 60_000;
    await sendPos('behind', H - 700, 75);
    for (const s of [45, 30, 15, 5]) await sendPos('lead', H - 75 * KMH * s, 75, 'YEW-S', 'device-lead', now - s * 1000);
    await sendBrake('lead', H);
    expect(hazardsTo('behind')).toHaveLength(1);
  });
});

describe('late arrivals', () => {
  it('a car that reaches the area after the alert is warned, and counted once', async () => {
    await drive([
      { id: 'lead', at: H },
      { id: 'late', at: H - 3200 },
    ]);
    await sendBrake('lead', H);
    expect(hazardsTo('late')).toHaveLength(0);
    for (const ahead of [2450, 1990, 1450]) {
      now += 25_000;
      await sendPos('late', H - ahead, 75);
    }
    const got = hazardsTo('late');
    expect(got.length).toBeGreaterThanOrEqual(2);
    expect(new Set(got.map((m) => m.hazardId)).size).toBe(1);
    expect(await stats()).toMatchObject({ carsWarned: 1 });
  });

  it('a phone that connects near an active hazard hears about it at once', async () => {
    await drive([{ id: 'lead', at: H }]);
    await sendBrake('lead', H);
    await open('new');
    await sendPos('new', H - 700, 75);
    expect(hazardsTo('new')).toHaveLength(1);
  });

  it('cars past it, on the other side, or after it expires hear nothing', async () => {
    await drive([{ id: 'lead', at: H }]);
    await sendBrake('lead', H);
    for (const id of ['past', 'opposite', 'tooLate']) await open(id);
    await sendPos('past', H + 100, 75);
    await sendPos('opposite', snapIndex.byId.get('YEW-N')!.lengthM - H - 700, 75, 'YEW-N');
    now += 91_000;
    await sendPos('tooLate', H - 700, 75);
    for (const id of ['past', 'opposite', 'tooLate']) expect(hazardsTo(id), id).toHaveLength(0);
  });
});

describe('brake rejections', () => {
  const rejected = async (act: () => Promise<unknown>) => {
    await drive([
      { id: 'lead', at: H },
      { id: 'behind', at: H - 500 },
    ]);
    await act();
    expect(hazardsTo('behind')).toHaveLength(0);
    expect(await stats()).toMatchObject({ reportsRejected: 1 });
  };
  const toll = snapIndex.byId.get('YEW-S')!.suppress.find((z) => z.kind === 'toll')!;

  it.each([
    ['poor GPS accuracy', { accuracyM: 40 }],
    ['the opposite carriageway claimed', { carriagewayId: 'YEW-N' }],
    ['a claimed chainage 150 m off', { chainage: H + 150 }],
    ['heading the wrong way', { heading: (pointAt(snapIndex.byId.get('YEW-S')!, H).bearing + 180) % 360 }],
    ['an unknown kind', { kind: 'BOOM' }],
    ['a position off the road', { lon: 77.0, lat: 28.0 }],
  ])('%s', (_, over) => rejected(() => sendBrake('lead', H, over)));

  it('a jump of 10 km', () => rejected(() => sendBrake('lead', H + 10_000)));

  it('braking at a toll plaza', async () => {
    await drive([{ id: 'lead', at: toll.chainage }]);
    await sendBrake('lead', toll.chainage);
    expect(await stats()).toMatchObject({ reportsRejected: 1 });
  });

  it('a connection that never moved', async () => {
    await open('spoof');
    now += 60_000;
    await sendBrake('spoof', H);
    expect(await stats()).toMatchObject({ reportsRejected: 1 });
  });

  it('a history invented in one burst right after connecting', async () => {
    await open('spoof');
    for (const s of [30, 20, 10, 0]) await sendPos('spoof', H - 20 * s, 75, 'YEW-S', 'device-spoof', now - s * 1000);
    await sendBrake('spoof', H);
    expect(await stats()).toMatchObject({ reportsRejected: 1 });
  });

  it('the fourth report in five minutes', async () => {
    await drive([{ id: 'a', at: H }]);
    for (let i = 0; i < 4; i++) {
      now += 1000;
      await sendBrake('a', H);
    }
    expect(await stats()).toMatchObject({ reportsAccepted: 3, reportsRejected: 1 });
  });

  it('one connection using two device ids stays at CAUTION', async () => {
    await drive([
      { id: 'a', at: H },
      { id: 'behind', at: H - 500 },
    ]);
    await sendBrake('a', H);
    now += 5000;
    await sendBrake('a', H, { deviceId: 'someone-else' });
    expect(hazardsTo('behind').map((m) => m.level)).toEqual(['CAUTION']);
  });
});

describe('realms', () => {
  it('a simulated or demo hazard never reaches a real driver, or another run', async () => {
    const ghost = (run: string) => ({ role: 'ghost', run, token: mintGhostToken(SECRET, T0 / 1000 + 3600) });
    await drive([{ id: 'real', at: H - 500 }]);
    now = T0;
    await drive([{ id: 'demoA', at: H }, { id: 'demoB', at: H - 500 }], { profile: 'demo' });
    now = T0;
    await drive([{ id: 'other', at: H - 500 }], ghost('run002'));
    now = T0;
    await drive([{ id: 'truck', at: H }, { id: 'follower', at: H - 500 }], ghost('run001'));

    await sendBrake('truck', H, { kind: 'SEVERE_BRAKE' });
    expect(hazardsTo('follower')[0]?.source).toBe('sim');
    expect(await stats()).toEqual({}); // simulations are not counted

    await sendBrake('demoA', H);
    expect(hazardsTo('demoB')[0]?.source).toBe('demo');
    expect(hazardsTo('real')).toHaveLength(0);
    expect(hazardsTo('other')).toHaveLength(0);

    // A second run straight after starts with a clean road.
    await sendBrake('real', H - 500);
    expect((await stats()).hazards).toBe(2);
  });
});

describe('clearing', () => {
  async function pass(id: string, speed: number) {
    const start = now;
    await open(id);
    for (const s of [-30, -20, -10, 5]) {
      now = start + (s + 30) * 1000;
      await sendPos(id, H + speed * KMH * s, speed);
    }
  }

  it('two cars passing at speed clear the hazard once, for drivers and observers', async () => {
    await drive([
      { id: 'lead', at: H },
      { id: 'behind', at: H - 800, speed: 5 },
    ]);
    await open('obs', { role: 'observer' });
    await observe(ctx, ev('obs'));
    await sendBrake('lead', H);
    await pass('p1', 80);
    expect(inbox.get('behind')!.some((m) => m.type === 'hazard_clear')).toBe(false);
    await pass('p2', 80);
    for (const id of ['behind', 'obs']) {
      expect(inbox.get(id)!.filter((m) => m.type === 'hazard_clear')).toEqual([
        { type: 'hazard_clear', hazardId: hazardsTo('behind')[0]!.hazardId },
      ]);
    }
    expect((await stats()).falseClears).toBeUndefined(); // took longer than 20 s
  });

  it('cars crawling past do not clear it', async () => {
    await drive([
      { id: 'lead', at: H },
      { id: 'behind', at: H - 800, speed: 5 },
    ]);
    await sendBrake('lead', H);
    await pass('p1', 30);
    await pass('p2', 30);
    expect(inbox.get('behind')!.some((m) => m.type === 'hazard_clear')).toBe(false);
  });

  it('claiming a high speed while barely moving does not clear it', async () => {
    await drive([
      { id: 'lead', at: H },
      { id: 'behind', at: H - 800, speed: 5 },
    ]);
    await sendBrake('lead', H);
    for (const id of ['x1', 'x2']) {
      await open(id);
      for (const ch of [H - 30, H - 20, H - 10, H + 5]) {
        await sendPos(id, ch, 100);
        now += 4000;
      }
    }
    expect(inbox.get('behind')!.some((m) => m.type === 'hazard_clear')).toBe(false);
  });
});

describe('observe', () => {
  it('sends current hazards and stats, then live ones; expired hazards are left out', async () => {
    await drive([
      { id: 'lead', at: H },
      { id: 'behind', at: H - 500 },
    ]);
    await sendBrake('lead', H);
    await open('obs', { role: 'observer' });
    await observe(ctx, ev('obs'));
    expect(inbox.get('obs')!.map((m) => m.type)).toEqual(['hazard', 'stats']);
    expect(inbox.get('obs')![1]).toMatchObject({ connected: 2, warnedLastHour: 1 });

    inbox.clear();
    now += 5000;
    await sendBrake('behind', H - 30);
    expect(inbox.get('obs')!.map((m) => m.type)).toEqual(['hazard', 'stats']);
    expect(inbox.get('obs')![0]!.level).toBe('DANGER');

    inbox.clear();
    now += 91_000;
    await observe(ctx, ev('obs'));
    expect(inbox.get('obs')!.map((m) => m.type)).toEqual(['stats']);
  });

  it('cannot turn a driver into an observer', async () => {
    await drive([{ id: 'a', at: H }]);
    await observe(ctx, ev('a'));
    expect(inbox.get('a')).toBeUndefined();
    expect((await conn('a'))?.carriagewayId).toBe('YEW-S');
  });
});
