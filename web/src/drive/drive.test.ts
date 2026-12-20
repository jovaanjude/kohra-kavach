import { readFileSync } from 'node:fs';
import { buildSnapIndex, getProfile, type PhraseKey, type RoadFile } from '@kk/geo';
import { beforeEach, describe, expect, it } from 'vitest';
import { DriveEngine, type Fix } from './engine';
import { backoffMs, type ServerMessage } from './socket';
import { onVirtualRoad, SimulatedCar } from './sources';

const load = (id: string) =>
  JSON.parse(readFileSync(new URL(`../../public/roads/${id}.json`, import.meta.url), 'utf8')) as RoadFile;
const south = load('YEW-S');
const index = buildSnapIndex([south, load('YEW-N')]);

const T0 = 1_797_000_000_000;
const H = 46_000;

let sent: Record<string, unknown>[];
let spoken: PhraseKey[];
let up: boolean;
let engine: DriveEngine;
let t: number;

beforeEach(() => {
  sent = [];
  spoken = [];
  up = true;
  t = T0;
  engine = new DriveEngine({
    index,
    profile: getProfile('highway'),
    deviceId: 'device-1',
    send: (m) => {
      if (up) sent.push(m as Record<string, unknown>);
      return up;
    },
    speak: (k) => spoken.push(k),
    changed: () => undefined,
  });
});

function run(car: SimulatedCar, seconds: number) {
  for (let i = 0; i < seconds; i++) {
    t += 1000;
    engine.onFix(car.step(1, false, t));
  }
}
const hazard = (over: Partial<Extract<ServerMessage, { type: 'hazard' }>> = {}): ServerMessage => ({
  type: 'hazard',
  hazardId: 'h1',
  carriagewayId: 'YEW-S',
  chainage: H,
  level: 'CAUTION',
  reports: 1,
  firstTs: t,
  lastTs: t,
  serverTs: t,
  source: 'demo',
  ...over,
});
const brakes = () => sent.filter((m) => m.action === 'brake');

describe('reports', () => {
  it('cruising sends positions only: quickly at first, then every 10 s or on a new segment', () => {
    run(new SimulatedCar(south, H - 2000, 75), 60);
    expect(brakes()).toHaveLength(0);
    expect(sent.length).toBeGreaterThanOrEqual(8);
    expect(sent.length).toBeLessThanOrEqual(12);
    expect(sent[0]).toMatchObject({ action: 'position', deviceId: 'device-1', carriagewayId: 'YEW-S' });
  });

  it('an emergency stop sends one SEVERE_BRAKE from the right place', () => {
    const car = new SimulatedCar(south, H - 600, 75);
    run(car, 25);
    car.brake();
    run(car, 5);
    expect(brakes()).toHaveLength(1);
    expect(brakes()[0]).toMatchObject({ kind: 'SEVERE_BRAKE', carriagewayId: 'YEW-S' });
    expect(engine.state.reported?.kind).toBe('SEVERE_BRAKE');
  });

  it('a report made offline is sent after reconnecting, position first; a stale one is dropped', () => {
    for (const waitS of [5, 40]) {
      sent = [];
      up = true;
      const car = new SimulatedCar(south, H - 600, 75);
      t += 120_000;
      run(car, 10);
      up = false;
      engine.setOnline(false, t);
      car.brake();
      run(car, 3);
      t += waitS * 1000;
      up = true;
      sent = [];
      engine.setOnline(true, t);
      expect(sent.map((m) => m.action)).toEqual(waitS === 5 ? ['position', 'brake'] : ['position']);
    }
  });
});

describe('warnings', () => {
  it('speaks, counts down, repeats near 500 m, upgrades, then says it has passed', () => {
    const car = new SimulatedCar(south, H - 900, 75);
    run(car, 1);
    engine.onMessage(hazard(), t);
    expect(spoken).toEqual(['brake_800']);
    expect(engine.state.sign).toMatchObject({ level: 'CAUTION', distanceM: 880 });
    run(car, 20);
    expect(spoken).toEqual(['brake_800', 'brake_300']);
    engine.onMessage(hazard({ level: 'DANGER' }), t);
    run(car, 6); // at most one phrase every 6 s
    expect(spoken.at(-1)).toMatch(/^stopped_/);
    run(car, 30);
    expect(spoken.at(-1)).toBe('passed');
    expect(engine.state.sign).toBeNull();
  });

  it.each([
    ['on the other carriageway', { carriagewayId: 'YEW-N' }],
    ['behind the car', { chainage: H - 1200 }],
    ['more than 2 km ahead', { chainage: H + 3000 }],
  ])('stays calm for a hazard %s', (_, over) => {
    run(new SimulatedCar(south, H - 900, 75), 1);
    engine.onMessage(hazard(over), t);
    expect(spoken).toEqual([]);
    expect(engine.state.sign).toBeNull();
  });

  it('expires 90 s after the last report, by the server clock', () => {
    const car = new SimulatedCar(south, H - 1500, 10);
    run(car, 1);
    const serverNow = t + 999_999_999; // the phone's clock is wrong
    engine.onMessage(hazard({ serverTs: serverNow, lastTs: serverNow - 60_000 }), t);
    run(car, 29);
    expect(engine.state.sign).not.toBeNull();
    run(car, 2);
    expect(engine.state.sign).toBeNull();
  });

  it('is removed when the server clears it', () => {
    run(new SimulatedCar(south, H - 900, 75), 1);
    engine.onMessage(hazard(), t);
    engine.onMessage({ type: 'hazard_clear', hazardId: 'h1' }, t);
    expect(engine.state.sign).toBeNull();
  });
});

it('a lot test moves along the virtual road at the phone’s real speed', () => {
  const out: Fix[] = [];
  const feed = onVirtualRoad(south, H, (f) => out.push(f));
  for (let i = 0; i <= 10; i++) feed({ t: T0 + i * 1000, lon: 73, lat: 19, headingDeg: null, speedKmh: 18, accuracyM: 5 });
  engine.onFix(out[10]!);
  expect(engine.state.roadName).toBe(south.shortName);
  expect(sent[0]!.chainage).toBeGreaterThan(H + 48);
  expect(sent[0]!.chainage).toBeLessThan(H + 52);
});

it('backs off from 1 s to 30 s', () => {
  expect([0, 1, 2, 3, 4, 5, 9].map((n) => backoffMs(n, 0))).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000]);
  expect(backoffMs(0, 1)).toBe(500);
});
