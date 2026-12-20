import { describe, expect, it } from 'vitest';
import {
  angleDiffDeg,
  bearingDeg,
  distanceM,
  lengthM,
  localFrame,
  normalizeDeg,
  resample,
  type LonLat,
} from '../src/geometry';

describe('distanceM', () => {
  it.each<[string, LonLat, LonLat, number, number]>([
    ['same point', [77.5, 28.4], [77.5, 28.4], 0, 1e-9],
    ['0.001° latitude ≈ 111.2 m', [77.5, 28.4], [77.5, 28.401], 111.19, 0.05],
    ['0.001° longitude at 28.4° ≈ 97.8 m', [77.5, 28.4], [77.501, 28.4], 97.84, 0.05],
    ['1° of latitude = πR/180 ≈ 111195.08 m', [77.5, 27.5], [77.5, 28.5], 111_195.08, 0.01],
  ])('%s', (_n, a, b, want, tol) => {
    expect(Math.abs(distanceM(a, b) - want)).toBeLessThanOrEqual(tol);
  });
});

describe('bearingDeg', () => {
  it.each<[string, LonLat, number]>([
    ['north', [77.5, 28.41], 0],
    ['east', [77.51, 28.4], 90],
    ['south', [77.5, 28.39], 180],
    ['west', [77.49, 28.4], 270],
  ])('%s', (_n, b, want) => {
    expect(angleDiffDeg(bearingDeg([77.5, 28.4], b), want)).toBeLessThan(0.01);
  });
});

describe('angles', () => {
  it.each([
    [10, 350, 20],
    [0, 180, 180],
    [90, 90, 0],
    [-10, 10, 20],
    [720, 0, 0],
  ])('angleDiffDeg(%d, %d) = %d', (a, b, want) => {
    expect(angleDiffDeg(a, b)).toBeCloseTo(want, 9);
  });

  it('normalizeDeg wraps into [0, 360)', () => {
    expect(normalizeDeg(-90)).toBe(270);
    expect(normalizeDeg(360)).toBe(0);
    expect(normalizeDeg(725)).toBe(5);
  });
});

describe('localFrame', () => {
  it('round-trips and matches great-circle distance nearby', () => {
    const f = localFrame([77.5, 28.4]);
    const p: LonLat = [77.53, 28.42];
    const [x, y] = f.toXY(p);
    const back = f.toLonLat(x, y);
    expect(back[0]).toBeCloseTo(p[0], 9);
    expect(back[1]).toBeCloseTo(p[1], 9);
    expect(Math.abs(Math.hypot(x, y) - distanceM([77.5, 28.4], p))).toBeLessThan(2);
  });
});

describe('resample', () => {
  const line: LonLat[] = [
    [77.5, 28.4],
    [77.5, 28.401], // ~111 m north
    [77.501, 28.401], // ~98 m east
  ];

  it('emits a point every 10 m with increasing chainage, ending at the last vertex', () => {
    const pts = resample(line, 10);
    const total = lengthM(line);
    expect(pts[0]![2]).toBe(0);
    expect(pts.at(-1)![2]).toBeCloseTo(total, 6);
    expect(pts.at(-1)![0]).toBeCloseTo(77.501, 9);
    for (let i = 1; i < pts.length - 1; i++) {
      expect(pts[i]![2] - pts[i - 1]![2]).toBeCloseTo(10, 9);
    }
  });

  it('carries the segment bearing', () => {
    const pts = resample(line, 10);
    expect(angleDiffDeg(pts[1]![3], 0)).toBeLessThan(0.1);
    expect(angleDiffDeg(pts.at(-2)![3], 90)).toBeLessThan(0.1);
  });

  it('skips duplicate vertices and rejects bad input', () => {
    expect(resample([line[0]!, line[0]!, line[1]!], 50).length).toBe(4); // 0, 50, 100, 111
    expect(() => resample([line[0]!], 10)).toThrow();
    expect(() => resample(line, 0)).toThrow();
  });
});
