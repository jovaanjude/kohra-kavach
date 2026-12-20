import { describe, expect, it } from 'vitest';
import {
  applyReport,
  bucketOf,
  bucketsFor,
  clusterFor,
  hazardTtlEpochS,
  isExpired,
  levelOf,
  registerPass,
  type BrakeReport,
  type Hazard,
} from '../src/cluster';
import type { BrakeKind } from '../src/detect';

const T0 = 1_766_217_000_000;
const rep = (deviceId: string, kind: BrakeKind, chainage: number, dtS: number, cwy = 'YEW-S'): BrakeReport => ({
  deviceId,
  kind,
  carriagewayId: cwy,
  chainage,
  ts: T0 + dtS * 1000,
});

describe('levelOf (SPEC §5 table)', () => {
  it.each<[string, BrakeReport[], 'CAUTION' | 'DANGER']>([
    ['one HARD_BRAKE', [rep('a', 'HARD_BRAKE', 18000, 0)], 'CAUTION'],
    ['one SEVERE_BRAKE', [rep('a', 'SEVERE_BRAKE', 18000, 0)], 'CAUTION'],
    ['two devices, 200 m and 30 s apart', [rep('a', 'HARD_BRAKE', 18000, 0), rep('b', 'HARD_BRAKE', 18200, 30)], 'DANGER'],
    ['two devices, 70 s apart', [rep('a', 'HARD_BRAKE', 18000, 0), rep('b', 'HARD_BRAKE', 18100, 70)], 'CAUTION'],
    ['two devices, 400 m apart', [rep('a', 'HARD_BRAKE', 18000, 0), rep('b', 'HARD_BRAKE', 18400, 10)], 'CAUTION'],
    ['same device twice', [rep('a', 'HARD_BRAKE', 18000, 0), rep('a', 'SEVERE_BRAKE', 18050, 25)], 'CAUTION'],
    [
      'stopped in lane + other device braking 80 s later',
      [rep('a', 'STOPPED_IN_LANE', 18000, 0), rep('b', 'HARD_BRAKE', 17900, 80)],
      'DANGER',
    ],
    [
      'stopped in lane + other device braking 100 s later',
      [rep('a', 'STOPPED_IN_LANE', 18000, 0), rep('b', 'HARD_BRAKE', 17900, 100)],
      'CAUTION',
    ],
    [
      'stopped in lane corroborated only by its own brake (one bad actor)',
      [rep('a', 'SEVERE_BRAKE', 18000, 0), rep('a', 'STOPPED_IN_LANE', 18020, 30)],
      'CAUTION',
    ],
  ])('%s → %s', (_n, reports, want) => {
    expect(levelOf(reports)).toBe(want);
  });
});

describe('clusterFor', () => {
  it('keeps the same carriageway, nearby, recent reports only', () => {
    const r = rep('a', 'HARD_BRAKE', 18000, 100);
    const recent = [
      rep('b', 'HARD_BRAKE', 18250, 90), // in
      rep('c', 'HARD_BRAKE', 18000, 5), // 95 s old: out
      rep('d', 'HARD_BRAKE', 18000, 95, 'YEW-N'), // opposite side: out
      rep('e', 'HARD_BRAKE', 17600, 99), // 400 m: out
    ];
    expect(clusterFor(r, recent).map((x) => x.deviceId).sort()).toEqual(['a', 'b']);
  });

  it('buckets are 300 m and neighbours are read', () => {
    expect(bucketOf(18240)).toBe(60);
    expect(bucketsFor(18240)).toEqual([59, 60, 61]);
    expect(bucketsFor(100)).toEqual([0, 1]);
  });
});

describe('applyReport', () => {
  it('first report creates a CAUTION hazard at its chainage', () => {
    const { hazard, change } = applyReport([], rep('a', 'HARD_BRAKE', 18240, 1.2), []);
    expect(change).toBe('new');
    expect(hazard).toMatchObject({ level: 'CAUTION', chainage: 18240, reports: 1, deviceIds: ['a'] });
    expect(hazard.hazardId).toBe('YEW-S#18240#1766217001');
  });

  it('a second device upgrades it to DANGER and the most downstream chainage wins', () => {
    const r1 = rep('a', 'HARD_BRAKE', 18240, 0);
    const first = applyReport([], r1, []).hazard;
    const r2 = rep('b', 'SEVERE_BRAKE', 18320, 20);
    const { hazard, change } = applyReport([first], r2, [r1]);
    expect(change).toBe('upgraded');
    expect(hazard).toMatchObject({ hazardId: first.hazardId, level: 'DANGER', chainage: 18320, reports: 2 });
    expect(hazard.deviceIds).toEqual(['a', 'b']);
  });

  it('a later report from the queue behind just updates (no new fan-out)', () => {
    const r1 = rep('a', 'HARD_BRAKE', 18240, 0);
    const r2 = rep('b', 'HARD_BRAKE', 18200, 10);
    let h = applyReport([], r1, []).hazard;
    h = applyReport([h], r2, [r1]).hazard;
    const r3 = rep('c', 'HARD_BRAKE', 17800, 20);
    const res = applyReport([h], r3, [r1, r2]);
    expect(res.change).toBe('updated');
    expect(res.hazard.chainage).toBe(18240);
    expect(res.hazard.lastTs).toBe(r3.ts);
  });

  it('an expired hazard is not reused', () => {
    const r1 = rep('a', 'HARD_BRAKE', 18240, 0);
    const old = applyReport([], r1, []).hazard;
    const res = applyReport([old], rep('b', 'HARD_BRAKE', 18240, 200), [r1]);
    expect(res.change).toBe('new');
  });

  it('the opposite carriageway never merges', () => {
    const h = applyReport([], rep('a', 'HARD_BRAKE', 18240, 0), []).hazard;
    expect(applyReport([h], rep('b', 'HARD_BRAKE', 18240, 5, 'YEW-N'), []).change).toBe('new');
  });
});

describe('lifetime and clearing', () => {
  const h: Hazard = applyReport([], rep('a', 'HARD_BRAKE', 18240, 0), []).hazard;

  it('lives 90 s after its latest report', () => {
    expect(isExpired(h, h.lastTs + 90_000)).toBe(false);
    expect(isExpired(h, h.lastTs + 90_001)).toBe(true);
    expect(hazardTtlEpochS(h)).toBe(Math.ceil((h.lastTs + 90_000) / 1000));
  });

  const pass = (deviceId: string, speedKmh: number, dtS: number, fromCh = 18000, toCh = 18500) => ({
    deviceId,
    carriagewayId: 'YEW-S',
    fromCh,
    toCh,
    speedKmh,
    ts: T0 + dtS * 1000,
  });

  it('two devices passing above 50 km/h clear it', () => {
    let r = registerPass(h, pass('x', 70, 40));
    expect(r.cleared).toBe(false);
    r = registerPass(r.hazard, pass('x', 70, 45)); // same device again: no
    expect(r.cleared).toBe(false);
    r = registerPass(r.hazard, pass('y', 65, 50));
    expect(r.cleared).toBe(true);
    expect(r.falseClear).toBe(false);
  });

  it('slow passes or passes that do not cross do not count', () => {
    expect(registerPass(h, pass('x', 40, 30)).hazard.passers).toEqual([]);
    expect(registerPass(h, pass('x', 80, 30, 17000, 18000)).hazard.passers).toEqual([]);
  });

  it('a clear within 20 s of creation is a false clear', () => {
    const r = registerPass(registerPass(h, pass('x', 90, 5)).hazard, pass('y', 90, 10));
    expect(r.cleared).toBe(true);
    expect(r.falseClear).toBe(true);
  });
});
