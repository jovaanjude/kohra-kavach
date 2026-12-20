/**
 * Drives simulated phones through a deployed backend and checks who is warned (SPEC §16).
 *   pnpm --filter scripts sim-devices [--url wss://…] [--behind 5] [--runs 3]
 * They connect with the demo profile, so real drivers never see these hazards.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pointAt, type RoadFile } from '@kk/geo';
import { WebSocket } from 'ws';
import { REPO_ROOT, ROADS_DIR } from './lib/paths';

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const url =
  arg('url') ??
  (JSON.parse(readFileSync(join(REPO_ROOT, 'web/src/config/aws.json'), 'utf8')) as { websocket_url: { value: string } })
    .websocket_url.value;
const behind = Math.min(10, Number(arg('behind') ?? 5));
const runs = Number(arg('runs') ?? 1);

const road = (id: string) => JSON.parse(readFileSync(join(ROADS_DIR, `${id}.json`), 'utf8')) as RoadFile;
const south = road('YEW-S');
const north = road('YEW-N');
const V = 75 / 3.6;
let retries = 0;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Phone {
  name: string;
  carriagewayId: string;
  startM: number;
  expectWarning: boolean;
  ws: WebSocket;
  deviceId: string;
  hazardAt: number | null;
}

type Plan = Omit<Phone, 'ws' | 'deviceId' | 'hazardAt'>;

/** Retries like the app does: a new AWS account runs at most 10 Lambdas at once. */
async function open(p: Plan): Promise<Phone> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await openOnce(p);
    } catch (e) {
      if (attempt === 4) throw e;
      retries++;
      await wait(500 * attempt);
    }
  }
}

async function openOnce(p: Plan): Promise<Phone> {
  const ws = new WebSocket(`${url}?role=driver&lang=en&profile=demo`);
  const phone: Phone = { ...p, ws, deviceId: crypto.randomUUID(), hazardAt: null };
  ws.on('message', (d) => {
    const m = JSON.parse(String(d)) as { type?: string };
    if (m.type === 'hazard') phone.hazardAt ??= performance.now();
  });
  await new Promise((resolve, reject) => ws.once('open', resolve).once('error', reject));
  return phone;
}

/** Each run uses a fresh stretch of road, so an earlier hazard cannot be mistaken for this one. */
async function run(n: number): Promise<{ ok: boolean; latencies: number[] }> {
  const at = 40_000 + (n % 8) * 6000 + Math.random() * 500;
  const plan = [
    { name: 'lead', carriagewayId: 'YEW-S', startM: at, expectWarning: false },
    ...Array.from({ length: behind }, (_, i) => ({
      name: `behind ${300 * (i + 1)} m`,
      carriagewayId: 'YEW-S',
      startM: at - 300 * (i + 1),
      expectWarning: true,
    })),
    { name: 'ahead', carriagewayId: 'YEW-S', startM: at + 1500, expectWarning: false },
    { name: 'opposite side', carriagewayId: 'YEW-N', startM: north.lengthM - at - 800, expectWarning: false },
  ];
  const phones: Phone[] = [];
  for (const p of plan) phones.push(await open(p));
  const t0 = performance.now();
  const chainage = (p: Phone) => p.startM + (V * (performance.now() - t0)) / 1000;
  const base = (p: Phone) => ({
    deviceId: p.deviceId,
    carriagewayId: p.carriagewayId,
    chainage: Math.round(chainage(p)),
    speedKmh: 75,
    ts: Date.now(),
  });

  for (let i = 0; i < 5; i++) {
    // Real phones do not all send in the same millisecond.
    for (const p of phones) {
      p.ws.send(JSON.stringify({ action: 'position', ...base(p) }));
      await wait(100);
    }
    await wait(2500);
  }
  const lead = phones[0]!;
  const here = pointAt(south, chainage(lead));
  const sentAt = performance.now();
  lead.ws.send(
    JSON.stringify({
      action: 'brake',
      ...base(lead),
      kind: 'SEVERE_BRAKE',
      lon: here.lon,
      lat: here.lat,
      heading: here.bearing,
      accuracyM: 6,
    }),
  );
  await wait(4000);

  let ok = true;
  const latencies: number[] = [];
  for (const p of phones) {
    const warned = p.hazardAt !== null;
    const right = warned === p.expectWarning;
    ok &&= right;
    if (warned && p.expectWarning) latencies.push(p.hazardAt! - sentAt);
    console.log(
      `  ${right ? 'ok  ' : 'FAIL'} ${p.name.padEnd(16)} ${warned ? `warned after ${Math.round(p.hazardAt! - sentAt)} ms` : 'not warned'}`,
    );
    p.ws.close();
    await wait(100);
  }
  return { ok, latencies };
}

console.log(`${url}\n${behind} cars behind, 1 ahead, 1 on the opposite side`);
const firstStretch = Math.floor(Math.random() * 8);
let allOk = true;
const all: number[] = [];
for (let n = 0; n < runs; n++) {
  console.log(`run ${n + 1}`);
  const r = await run(firstStretch + n);
  allOk &&= r.ok;
  all.push(...r.latencies);
}
all.sort((a, b) => a - b);
if (all.length > 0) {
  console.log(`brake sent -> warning received: median ${Math.round(all[all.length >> 1]!)} ms, slowest ${Math.round(all.at(-1)!)} ms, ${all.length} warnings`);
}
if (retries > 0) console.log(`${retries} connection attempts had to be repeated`);
console.log(allOk ? 'PASS' : 'FAIL');
process.exit(allOk ? 0 : 1);
