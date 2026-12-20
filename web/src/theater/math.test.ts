import { describe, expect, it } from 'vitest';
import { localFrame, resample, type LonLat } from '@kk/geo';
import { buildRoadFrame, fogDensity, laneLeftM, placeAt, stoppingDistance, timelinePoint } from './math';

const origin: LonLat = [77.55, 28.1];
const f = localFrame(origin);
const northRoad = { points: resample([f.toLonLat(0, 0), f.toLonLat(0, 2000)], 10) };
const eastRoad = { points: resample([f.toLonLat(0, 0), f.toLonLat(2000, 0)], 10) };

describe('placeAt', () => {
  it('a northbound road runs towards −z; left is west (−x)', () => {
    const rf = buildRoadFrame(northRoad, 0, 2000);
    const p = placeAt(rf, 500, 3.75);
    expect(p.z).toBeCloseTo(-500, 0);
    expect(p.x).toBeCloseTo(-3.75, 2);
    expect(p.dirZ).toBeCloseTo(-1, 6);
    expect(p.yaw).toBeCloseTo(0, 6);
  });

  it('an eastbound road: left is north (−z); yaw turns the −z model to face +x', () => {
    const rf = buildRoadFrame(eastRoad, 0, 2000);
    const p = placeAt(rf, 1234.5, 2);
    expect(p.x).toBeCloseTo(1234.5, 0);
    expect(p.z).toBeCloseTo(-2, 2);
    // rotating (0, 0, −1) by yaw about y gives (−sin yaw, 0, −cos yaw)
    expect(-Math.sin(p.yaw)).toBeCloseTo(1, 6);
    expect(-Math.cos(p.yaw)).toBeCloseTo(0, 6);
  });

  it('clamps outside the built range', () => {
    const rf = buildRoadFrame(northRoad, 100, 900, origin);
    expect(placeAt(rf, 0).z).toBeCloseTo(-100, 0);
    expect(placeAt(rf, 5000).z).toBeCloseTo(-900, 0);
  });
});

describe('lanes', () => {
  it('lane 0 is the leftmost, lane 1 the centre, lane 2 next to the median', () => {
    expect(laneLeftM(0)).toBe(3.75);
    expect(laneLeftM(1)).toBe(0);
    expect(laneLeftM(2)).toBe(-3.75);
  });
});

describe('fogDensity (UI.md)', () => {
  it.each([20, 30, 50, 200])('contrast is 2%% at V = %d m', (V) => {
    expect(Math.exp(-((fogDensity(V) * V) ** 2))).toBeCloseTo(0.02, 9);
  });
  it('≈ 1.98 / V', () => expect(fogDensity(30)).toBeCloseTo(1.978 / 30, 4));
});

describe('stoppingDistance (SPEC §1)', () => {
  it('75 km/h ≈ 31 m + 31 m ≈ 62 m', () => {
    const s = stoppingDistance(75);
    expect(s.reactionM).toBeCloseTo(31.25, 2);
    expect(s.brakingM).toBeCloseTo(31.0, 1);
    expect(Math.round(s.totalM)).toBe(62);
  });
  it('100 km/h ≈ 42 m + 55 m ≈ 97 m', () => {
    const s = stoppingDistance(100);
    expect(Math.round(s.reactionM)).toBe(42);
    expect(Math.round(s.brakingM)).toBe(55);
    expect(Math.round(s.totalM)).toBe(97);
  });
});

describe('timelinePoint', () => {
  it('maps the truck to the right edge and 2 km behind to the left', () => {
    expect(timelinePoint({ t: 12, x: 6000 }, 6000, 2000, 120)).toEqual({ u: 1, v: 0.1 });
    expect(timelinePoint({ t: 60, x: 4000 }, 6000, 2000, 120)).toEqual({ u: 0, v: 0.5 });
    expect(timelinePoint({ t: 60, x: 3000 }, 6000, 2000, 120)).toBeNull();
    expect(timelinePoint({ t: 60, x: 6500 }, 6000, 2000, 120)).toBeNull();
  });
});
