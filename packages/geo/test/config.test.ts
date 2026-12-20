import { describe, expect, it } from 'vitest';
import { CLUSTER, FANOUT, PROFILES, SNAP, getProfile } from '../src/config';

describe('config', () => {
  it('demo profile is strictly more sensitive than highway', () => {
    const h = PROFILES.highway;
    const d = PROFILES.demo;
    expect(d.minSpeedKmh).toBeLessThan(h.minSpeedKmh);
    expect(d.hardSpeedDropKmh).toBeLessThan(h.hardSpeedDropKmh);
    expect(d.hardDecelMs2).toBeLessThan(h.hardDecelMs2);
  });

  it('severe thresholds are above hard thresholds in each profile', () => {
    for (const p of Object.values(PROFILES)) {
      expect(p.severeDecelMs2).toBeGreaterThan(p.hardDecelMs2);
      expect(p.severeSpeedDropKmh).toBeGreaterThan(p.hardSpeedDropKmh);
    }
  });

  it('grid cell is large enough for a 3x3 neighbourhood search', () => {
    expect(SNAP.gridCellM).toBeGreaterThanOrEqual(SNAP.maxDistanceM);
  });

  it('fan-out query covers the full warning range', () => {
    expect(FANOUT.queryBehindM).toBeGreaterThanOrEqual(FANOUT.warnRangeM + FANOUT.segmentM);
    expect(CLUSTER.bucketM).toBeGreaterThan(0);
  });

  it('unknown profile names fall back to highway', () => {
    expect(getProfile('demo').name).toBe('demo');
    expect(getProfile('nonsense').name).toBe('highway');
    expect(getProfile(undefined).name).toBe('highway');
  });
});
