import { describe, expect, it } from 'vitest';
import { SIM } from '@kk/geo';
import { TheaterRunner } from './runner';

describe('TheaterRunner', () => {
  it('real time: 1 s of frames gives 60 steps and both sims stay in lockstep', () => {
    const r = new TheaterRunner({}, 30);
    for (let i = 0; i < 60; i++) r.advance(1 / 60);
    expect(r.t).toBeCloseTo(1, 6);
    expect(r.on.t).toBe(r.off.t);
  });

  it('a long stall is capped (no catch-up freeze)', () => {
    const r = new TheaterRunner({}, 30);
    expect(r.advance(5)).toBe(TheaterRunner.MAX_STEPS);
    expect(r.advance(0)).toBe(0);
  });

  it('fixed clock: exactly one step per call', () => {
    const r = new TheaterRunner({}, 30);
    for (let i = 0; i < 90; i++) r.advance(123, 'fixed');
    expect(r.t).toBeCloseTo(90 * SIM.dt, 9);
  });

  it('manual clock: advance() does nothing, step(n) moves exactly n steps', () => {
    const r = new TheaterRunner({}, 30);
    expect(r.advance(1, 'manual')).toBe(0);
    expect(r.t).toBe(0);
    expect(r.step(120)).toBe(120);
    expect(r.t).toBeCloseTo(2, 9);
    expect(r.on.t).toBe(r.off.t);
  });

  it('stops at the end of the run and resets with new options', () => {
    const r = new TheaterRunner({}, 1);
    for (let i = 0; i < 200; i++) r.advance(0, 'fixed');
    expect(r.finished).toBe(true);
    expect(r.t).toBeCloseTo(1, 6);
    r.reset({ visibilityM: 80 });
    expect(r.t).toBe(0);
    expect(r.off.opts.visibilityM).toBe(80);
    expect(r.off.opts.network).toBe(false);
    expect(r.on.opts.network).toBe(true);
  });
});
