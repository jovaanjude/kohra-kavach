import { describe, expect, it } from 'vitest';
import { createMotionState, forwardAxisKnown, gpsAccel, motionStep, type Vec3 } from '../src/motion';

/** Rotation from world (x east, y forward, z up) to a tilted, turned phone. */
function rotation(yaw: number, pitch: number, roll: number) {
  const [cy, sy, cp, sp, cr, sr] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch), Math.cos(roll), Math.sin(roll)];
  // R = Rz(yaw) · Rx(pitch) · Ry(roll); device reading = Rᵀ · world
  const R = [
    [cy * cr - sy * sp * sr, -sy * cp, cy * sr + sy * sp * cr],
    [sy * cr + cy * sp * sr, cy * cp, sy * sr - cy * sp * cr],
    [-cp * sr, sp, cp * cr],
  ];
  return (w: Vec3): Vec3 => ({
    x: R[0]![0]! * w.x + R[1]![0]! * w.y + R[2]![0]! * w.z,
    y: R[0]![1]! * w.x + R[1]![1]! * w.y + R[2]![1]! * w.z,
    z: R[0]![2]! * w.x + R[1]![2]! * w.y + R[2]![2]! * w.z,
  });
}

/** Accelerometer reading (specific force) for a car accelerating at `aFwd` m/s². */
const reading = (toDevice: (w: Vec3) => Vec3, aFwd: number, aUp = 0): Vec3 =>
  toDevice({ x: 0, y: aFwd, z: 9.81 + aUp });

function drive(toDevice: (w: Vec3) => Vec3, phases: [seconds: number, aFwd: number][]) {
  const st = createMotionState();
  const out: { t: number; aFwd: number; decel: number | null }[] = [];
  let t = 0;
  for (const [secs, aFwd] of phases) {
    for (let i = 0; i < secs * 60; i++) {
      t += 1000 / 60;
      out.push({ t, aFwd, decel: motionStep(st, reading(toDevice, aFwd), t, aFwd) });
    }
  }
  return { st, out };
}

describe('motion: deceleration along the direction of travel', () => {
  it.each([
    ['flat on the dashboard', 0, 0, 0],
    ['portrait in a vent mount, tilted back 70°', 0.3, 1.2, 0.1],
    ['landscape, turned 90° and tilted', Math.PI / 2, 0.9, -0.4],
  ])('%s: learns the forward axis and measures braking', (_n, yaw, pitch, roll) => {
    const { st, out } = drive(rotation(yaw, pitch, roll), [
      [3, 0], // cruise: gravity calibration
      [6, 1.5], // gentle acceleration: forward axis learned
      [2, -5], // braking
    ]);
    expect(forwardAxisKnown(st)).toBe(true);
    const braking = out.filter((o) => o.aFwd === -5).slice(30);
    for (const b of braking) expect(b.decel!).toBeCloseTo(5, 1);
  });

  it('returns null until gravity is calibrated', () => {
    const toDevice = rotation(0, 0.5, 0);
    const { out } = drive(toDevice, [[1, 0]]);
    expect(out.every((o) => o.decel === null)).toBe(true);
  });

  it('before the axis is known, counts horizontal force only while GPS says we are slowing', () => {
    const toDevice = rotation(1, 0.8, 0.2);
    const st = createMotionState();
    let t = 0;
    for (let i = 0; i < 180; i++) motionStep(st, reading(toDevice, 0), (t += 16.7), 0);
    expect(forwardAxisKnown(st)).toBe(false);
    // Braking at 5 m/s², GPS agrees → ~5
    expect(motionStep(st, reading(toDevice, -5), (t += 16.7), -5)).toBeCloseTo(5, 1);
    // Same horizontal jolt while GPS shows steady speed (e.g. a pothole) → 0
    expect(motionStep(st, reading(toDevice, -5), (t += 16.7), 0)).toBe(0);
  });

  it('vertical jolts (speed bumps) do not count as braking', () => {
    const toDevice = rotation(0.2, 1.0, 0);
    const { st } = drive(toDevice, [
      [3, 0],
      [6, 1.5],
    ]);
    const d = motionStep(st, reading(toDevice, 0, 6), 99_999, 0);
    expect(Math.abs(d!)).toBeLessThan(0.05);
  });
});

describe('gpsAccel', () => {
  it('is the speed change between the last two fixes', () => {
    expect(gpsAccel([{ t: 0, speedKmh: 72 }, { t: 1000, speedKmh: 54 }])).toBeCloseTo(-5, 6);
    expect(gpsAccel([{ t: 0, speedKmh: 72 }])).toBeNull();
    expect(gpsAccel([{ t: 0, speedKmh: 72 }, { t: 5000, speedKmh: 54 }])).toBeNull();
  });
});
