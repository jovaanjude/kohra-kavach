import { describe, expect, it } from 'vitest';
import { FANOUT, SIM } from '../src/config';
import { DEFAULT_IDM, createSim, defaultSimOptions, idmAccel, mulberry32, runSim, simChainage, stepSim } from '../src/idm';

const v75 = 75 / 3.6;

describe('idmAccel', () => {
  const { a, b, T, s0, delta } = DEFAULT_IDM;
  it.each<[string, number, number, number | null, number, (x: number) => boolean]>([
    ['standing start on an empty road accelerates at a', 0, v75, null, 0, (x) => Math.abs(x - a) < 1e-9],
    ['cruising at v0 on an empty road: no acceleration', v75, v75, null, 0, (x) => Math.abs(x) < 1e-9],
    ['above v0 (warned): slows at no more than b', v75, 40 / 3.6, null, 0, (x) => Math.abs(x + b) < 1e-9],
    ['stopped truck 30 m ahead at 75 km/h: far beyond max braking', v75, v75, 30, v75, (x) => x < -SIM.maxBrakeMs2],
    ['same speed as the leader, big gap: almost free road', v75, v75 * 1.1, 500, 0, (x) => x > 0 && x < a],
  ])('%s', (_n, v, v0, gap, dv, ok) => {
    expect(ok(idmAccel(v, v0, gap, dv))).toBe(true);
  });

  it('equilibrium gap gives zero acceleration', () => {
    const v = 20;
    const v0 = 25;
    const sEq = (s0 + v * T) / Math.sqrt(1 - (v / v0) ** delta);
    expect(idmAccel(v, v0, sEq, 0)).toBeCloseTo(0, 9);
  });
});

describe('mulberry32', () => {
  it('is deterministic per seed and in [0, 1)', () => {
    const a = mulberry32(2612);
    const b = mulberry32(2612);
    const xs = Array.from({ length: 1000 }, () => a());
    expect(xs).toEqual(Array.from({ length: 1000 }, () => b()));
    expect(xs.every((x) => x >= 0 && x < 1)).toBe(true);
    expect(mulberry32(1)()).not.toBe(mulberry32(2)());
  });
});

describe('simulation setup', () => {
  const s = createSim(defaultSimOptions());
  it('places 200 vehicles in 3 lanes, front to back, without overlaps', () => {
    expect(s.cars).toHaveLength(200);
    expect(s.lanes.map((l) => l.length)).toEqual([67, 67, 66]);
    for (const lane of s.lanes) {
      for (let i = 1; i < lane.length; i++) {
        const lead = s.cars[lane[i - 1]!]!;
        const c = s.cars[lane[i]!]!;
        expect(lead.x - lead.lengthM - c.x).toBeGreaterThanOrEqual(SIM.minInitialGapM - 1e-9);
      }
    }
  });
  it('the breakdown truck is in lane 2 near 6 km, on real YEW-S chainage', () => {
    const t = s.cars[s.triggerId]!;
    expect(t.truck).toBe(true);
    expect(t.lane).toBe(SIM.triggerLane);
    expect(Math.abs(t.x - SIM.triggerXM)).toBeLessThan(SIM.roadLengthM / 67);
    expect(simChainage(t.x)).toBeCloseTo(SIM.startChainageM + t.x, 9);
  });
});

describe('simulation runs (seed 2612, fog 30 m)', () => {
  const off = runSim(defaultSimOptions({ network: false }));
  const on = runSim(defaultSimOptions({ network: true }));

  it('is deterministic', () => {
    const again = runSim(defaultSimOptions({ network: false }));
    expect(again.metrics).toEqual(off.metrics);
    expect(again.state.cars.map((c) => c.x)).toEqual(off.state.cars.map((c) => c.x));
  });

  it('network off and on are identical until the warning arrives', () => {
    const a = createSim(defaultSimOptions({ network: false }));
    const b = createSim(defaultSimOptions({ network: true }));
    while (b.t < b.hazardPostedAt! - SIM.dt / 2) {
      stepSim(a);
      stepSim(b);
    }
    expect(b.cars.map((c) => [c.x, c.v])).toEqual(a.cars.map((c) => [c.x, c.v]));
  });

  it('nobody brakes before the truck breaks down', () => {
    expect(off.state.brakeLights.filter((e) => e.t < SIM.triggerAtS)).toEqual([]);
    expect(on.state.brakeLights.filter((e) => e.t < SIM.triggerAtS)).toEqual([]);
  });

  it('without the network the fog causes a chain of collisions in the truck lane', () => {
    expect(off.metrics.collisions).toBeGreaterThanOrEqual(5);
    expect(off.metrics.carsWarned).toBe(0);
    expect(off.state.collisions.every((c) => c.lane === SIM.triggerLane)).toBe(true);
  });

  it('with the network there are fewer collisions (none in this scenario)', () => {
    expect(on.metrics.collisions).toBeLessThan(off.metrics.collisions);
    expect(on.metrics.collisions).toBe(0);
  });

  it('only cars within 2 km behind the hazard are warned', () => {
    const warned = on.state.cars.filter((c) => c.warnedAt !== null);
    expect(warned.length).toBeGreaterThan(0);
    for (const c of warned) {
      expect(c.warnDistanceM!).toBeGreaterThan(0);
      expect(c.warnDistanceM!).toBeLessThanOrEqual(FANOUT.warnRangeM);
      expect(c.warnedAt!).toBeGreaterThanOrEqual(on.state.hazardPostedAt!);
    }
    expect(on.metrics.medianWarnLeadS!).toBeGreaterThan(0);
  });

  it('in clear weather (100 m) drivers stop in time even without warnings', () => {
    expect(runSim(defaultSimOptions({ network: false, visibilityM: 100 })).metrics.collisions).toBe(0);
  });

  it('no car brakes harder than the physical limit (the truck brakes at 8 m/s²)', () => {
    const s = createSim(defaultSimOptions({ network: true }));
    let worst = 0;
    for (let i = 0; i < 60 / SIM.dt; i++) {
      stepSim(s);
      for (const c of s.cars) if (c.id !== s.triggerId) worst = Math.min(worst, c.a);
    }
    expect(worst).toBeGreaterThanOrEqual(-SIM.maxBrakeMs2);
  });
});
