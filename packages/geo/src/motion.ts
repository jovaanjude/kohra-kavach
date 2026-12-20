/**
 * Turn raw phone acceleration into longitudinal deceleration along the direction of
 * travel (SPEC §4), whatever way the phone is mounted.
 *
 * 1. Gravity: averaged from `accelerationIncludingGravity` over MOTION.calibrationS
 *    while cruising (GPS speed steady).
 * 2. Horizontal acceleration: the reading minus gravity, with any vertical part removed
 *    (speed bumps and potholes are mostly vertical).
 * 3. Forward axis: learned by correlating horizontal acceleration with the speed change
 *    GPS reports. Until it is learned, horizontal magnitude counts as braking only while
 *    GPS says the car is slowing.
 *
 * State objects are plain data owned by the caller; every function is deterministic.
 */
import { MOTION } from './config';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

const add = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const scale = (a: Vec3, k: number): Vec3 => ({ x: a.x * k, y: a.y * k, z: a.z * k });
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const norm = (a: Vec3) => Math.sqrt(dot(a, a));
const ZERO: Vec3 = { x: 0, y: 0, z: 0 };

export interface MotionState {
  /** Gravity estimate, null until calibrated. */
  gravity: Vec3 | null;
  calib: { sum: Vec3; n: number; startT: number | null };
  /** Σ horizontal accel × GPS accel: points forward once enough evidence piles up. */
  fwdSum: Vec3;
  /** Σ |horizontal accel × GPS accel| */
  fwdAbs: number;
}

export function createMotionState(): MotionState {
  return { gravity: null, calib: { sum: ZERO, n: 0, startT: null }, fwdSum: ZERO, fwdAbs: 0 };
}

/**
 * Feed one accelerometer sample.
 * @param a `accelerationIncludingGravity` in m/s² (device frame)
 * @param tMs sample time
 * @param gpsAccelMs2 latest speed change from GPS (m/s², negative = slowing), or null
 * @returns longitudinal deceleration in m/s² (positive = slowing), or null until calibrated
 */
export function motionStep(state: MotionState, a: Vec3, tMs: number, gpsAccelMs2: number | null): number | null {
  const cruising = gpsAccelMs2 !== null && Math.abs(gpsAccelMs2) < MOTION.cruiseMaxAccelMs2;

  // 1. Gravity calibration (and slow re-calibration while cruising, if the phone moves in its mount).
  if (cruising) {
    const c = state.calib;
    if (c.startT === null) c.startT = tMs;
    c.sum = add(c.sum, a);
    c.n++;
    if (tMs - c.startT >= MOTION.calibrationS * 1000 && c.n > 0) {
      state.gravity = scale(c.sum, 1 / c.n);
      state.calib = { sum: ZERO, n: 0, startT: null };
    }
  } else {
    state.calib = { sum: ZERO, n: 0, startT: null };
  }
  const g = state.gravity;
  if (!g) return null;

  // 2. Horizontal component of the non-gravity acceleration.
  const gHat = scale(g, 1 / norm(g));
  const lin = sub(a, g);
  const horiz = sub(lin, scale(gHat, dot(lin, gHat)));

  // 3. Learn the forward axis from GPS speed changes.
  if (gpsAccelMs2 !== null && Math.abs(gpsAccelMs2) >= MOTION.cruiseMaxAccelMs2) {
    state.fwdSum = add(state.fwdSum, scale(horiz, gpsAccelMs2));
    state.fwdAbs += norm(horiz) * Math.abs(gpsAccelMs2);
  }
  const fwdLen = norm(state.fwdSum);
  const axisKnown = state.fwdAbs >= MOTION.forwardEvidence && fwdLen / state.fwdAbs >= MOTION.forwardConsistency;
  if (axisKnown) {
    return -dot(horiz, scale(state.fwdSum, 1 / fwdLen));
  }
  // Fallback: count horizontal magnitude only while GPS confirms slowing.
  return gpsAccelMs2 !== null && gpsAccelMs2 <= -MOTION.fallbackSlowingMs2 ? norm(horiz) : 0;
}

export function forwardAxisKnown(state: MotionState): boolean {
  const fwdLen = norm(state.fwdSum);
  return state.fwdAbs >= MOTION.forwardEvidence && fwdLen / state.fwdAbs >= MOTION.forwardConsistency;
}

/** Speed change between the last two GPS fixes, m/s² (null if not enough data). */
export function gpsAccel(samples: readonly { t: number; speedKmh: number | null }[]): number | null {
  for (let i = samples.length - 1; i > 0; i--) {
    const b = samples[i]!;
    const a = samples[i - 1]!;
    if (a.speedKmh === null || b.speedKmh === null) continue;
    const dt = (b.t - a.t) / 1000;
    if (dt <= 0 || dt > 3) return null;
    return (b.speedKmh - a.speedKmh) / 3.6 / dt;
  }
  return null;
}
