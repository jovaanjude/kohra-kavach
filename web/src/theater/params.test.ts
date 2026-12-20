import { describe, expect, it } from 'vitest';
import { parseParams } from './params';

describe('parseParams', () => {
  it('defaults: seed 2612, drone shot, 30 m fog, 75 km/h, real time, both panes', () => {
    expect(parseParams('')).toEqual({ seed: 2612, shot: 'drone', visibilityM: 30, speedKmh: 75, clock: 'realtime', pane: 'both', live: false });
  });
  it.each<[string, Partial<ReturnType<typeof parseParams>>]>([
    ['?shot=chase&seed=7', { shot: 'chase', seed: 7 }],
    ['?vis=5', { visibilityM: 20 }],
    ['?vis=1000', { visibilityM: 200 }],
    ['?speed=abc', { speedKmh: 75 }],
    ['?speed=100&clock=fixed&pane=off', { speedKmh: 100, clock: 'fixed', pane: 'off' }],
    ['?shot=<script>&pane=x', { shot: 'drone', pane: 'both' }],
    ['?clock=manual', { clock: 'manual' }],
    ['?clock=evil', { clock: 'realtime' }],
  ])('%s', (search, want) => {
    expect(parseParams(search)).toMatchObject(want);
  });
});
