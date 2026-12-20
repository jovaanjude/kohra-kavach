import { PROFILES, type ProfileName } from '../../src/config';
import { createDetector, onGps, onMotion, type BrakeEvent, type GpsSample, type MotionSample } from '../../src/detect';

/** A driving scenario described as functions of time (seconds). */
export interface Scenario {
  durationS: number;
  /** km/h at time t */
  speed: (t: number) => number;
  /** extra longitudinal deceleration (m/s²), e.g. a speed-bump jolt */
  jolt?: (t: number) => number;
  accuracyM?: number;
  snapped?: (t: number) => boolean;
  suppressed?: (t: number) => boolean;
  /** false = motion sensors unavailable (e.g. iOS permission denied) */
  motion?: boolean;
}

/** Piecewise-linear speed profile from [t, kmh] knots. */
export function knots(...pts: [number, number][]): (t: number) => number {
  return (t) => {
    if (t <= pts[0]![0]) return pts[0]![1];
    for (let i = 1; i < pts.length; i++) {
      const [t1, v1] = pts[i]!;
      const [t0, v0] = pts[i - 1]!;
      if (t <= t1) return v0 + ((v1 - v0) * (t - t0)) / (t1 - t0);
    }
    return pts[pts.length - 1]![1];
  };
}

/** Build the sample streams: GPS at 1 Hz, motion at 60 Hz. */
export function streams(s: Scenario): { gps: GpsSample[]; motion: MotionSample[] } {
  const gps: GpsSample[] = [];
  const motion: MotionSample[] = [];
  for (let k = 0; k <= s.durationS; k++) {
    // Small deterministic jitter, like a real receiver.
    const noise = Math.sin(k * 12.9898) * 0.4;
    gps.push({
      t: k * 1000 + 37,
      speedKmh: Math.max(0, s.speed(k) + noise),
      accuracyM: s.accuracyM ?? 8,
      snapped: s.snapped ? s.snapped(k) : true,
      suppressed: s.suppressed ? s.suppressed(k) : false,
    });
  }
  if (s.motion !== false) {
    const dt = 1 / 60;
    for (let i = 0; i * dt <= s.durationS; i++) {
      const t = i * dt;
      const dv = (s.speed(t + dt / 2) - s.speed(t - dt / 2)) / 3.6 / dt; // m/s²
      const vib = Math.sin(i * 1.7) * 0.3; // road vibration
      motion.push({ t: Math.round(t * 1000), decelMs2: -dv + (s.jolt?.(t) ?? 0) + vib });
    }
  }
  return { gps, motion };
}

/** Run a scenario through the detector in time order and collect events. */
export function detectAll(input: { gps: GpsSample[]; motion: MotionSample[] }, profile: ProfileName): BrakeEvent[] {
  const p = PROFILES[profile];
  const st = createDetector();
  const all: (['g', GpsSample] | ['m', MotionSample])[] = [
    ...input.gps.map((g) => ['g', g] as ['g', GpsSample]),
    ...input.motion.map((m) => ['m', m] as ['m', MotionSample]),
  ].sort((a, b) => a[1].t - b[1].t);
  const out: BrakeEvent[] = [];
  for (const [kind, sample] of all) {
    const ev = kind === 'g' ? onGps(st, sample, p) : onMotion(st, sample, p);
    if (ev) out.push(ev);
  }
  return out;
}
