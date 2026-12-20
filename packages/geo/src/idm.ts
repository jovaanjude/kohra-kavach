/**
 * Fog Theater traffic simulation (SPEC §11): Intelligent Driver Model per car,
 * 3 lanes, no lane changes, fog-limited perception, driver reaction delay, a truck
 * that breaks down, and (optionally) Kohra Kavach warnings.
 *
 * Deterministic: a seeded PRNG is used only while setting up, so a "network off" and a
 * "network on" run with the same seed are identical until the first warning arrives.
 *
 * `stepSim` mutates the state in place for speed (200 cars at 60 Hz in the browser);
 * everything else is pure.
 */
import { FANOUT, SIM } from './config';

// ---------------------------------------------------------------- IDM core

export interface IdmParams {
  /** m/s² max acceleration */
  a: number;
  /** m/s² comfortable deceleration */
  b: number;
  /** s safe time headway */
  T: number;
  /** m minimum jam gap */
  s0: number;
  delta: number;
}

export const DEFAULT_IDM: IdmParams = { a: SIM.a, b: SIM.b, T: SIM.T, s0: SIM.s0, delta: SIM.delta };

/**
 * IDM acceleration.
 * @param v own speed (m/s)
 * @param v0 desired speed (m/s)
 * @param gap bumper-to-bumper gap to the obstacle ahead (m), or null for an empty road
 * @param dv approach rate v − v_leader (m/s)
 *
 * When the driver is above the desired speed (e.g. after a warning lowers v0), the
 * free-road term is limited to the comfortable deceleration b instead of the very hard
 * braking plain IDM would give.
 */
export function idmAccel(v: number, v0: number, gap: number | null, dv: number, p: IdmParams = DEFAULT_IDM): number {
  const free = v <= v0 ? p.a * (1 - (v / v0) ** p.delta) : Math.max(-p.b, p.a * (1 - (v / v0) ** p.delta));
  if (gap === null) return free;
  const sStar = p.s0 + Math.max(0, v * p.T + (v * dv) / (2 * Math.sqrt(p.a * p.b)));
  return free - p.a * (sStar / Math.max(gap, 0.01)) ** 2;
}

/** Small, fast, seedable PRNG (mulberry32). */
export function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- simulation

export interface SimOptions {
  seed: number;
  /** Kohra Kavach warnings on/off */
  network: boolean;
  /** m */
  visibilityM: number;
  /** km/h desired speed before the ± spread */
  v0Kmh: number;
  /** ms, network latency from detection to phones behind */
  latencyMs: number;
  cars: number;
}

export function defaultSimOptions(over: Partial<SimOptions> = {}): SimOptions {
  return {
    seed: SIM.seed,
    network: false,
    visibilityM: SIM.visibilityM,
    v0Kmh: SIM.v0Kmh,
    latencyMs: SIM.latencyMs,
    cars: SIM.cars,
    ...over,
  };
}

export interface SimCar {
  id: number;
  lane: number;
  /** m, front bumper, along the simulated stretch */
  x: number;
  /** m/s */
  v: number;
  /** m/s², applied this step */
  a: number;
  /** m/s², own desired speed */
  v0: number;
  lengthM: number;
  truck: boolean;
  crashed: boolean;
  exited: boolean;
  /** the breakdown truck, once it has started braking */
  brokenDown: boolean;
  /** s, when the phone received the hazard */
  warnedAt: number | null;
  /** m ahead to the hazard when warned */
  warnDistanceM: number | null;
  /** s, distance-to-hazard / speed when warned (SPEC §1: 800 m at 75 km/h ≈ 38 s) */
  warnLeadS: number | null;
  brakeOn: boolean;
  /** reaction-delay ring buffer of desired accelerations */
  buf: Float64Array;
  bufPos: number;
}

export interface SimEvent {
  /** s */
  t: number;
  /** m along the stretch */
  x: number;
  lane: number;
  carId: number;
}

export interface SimState {
  opts: SimOptions;
  /** s */
  t: number;
  cars: SimCar[];
  /** per lane, car indices ordered front (largest x) to back */
  lanes: number[][];
  triggerId: number;
  /** s when phones behind receive the hazard; null without network */
  hazardPostedAt: number | null;
  /** m, hazard position as reported by the truck's phone */
  hazardX: number | null;
  collisions: SimEvent[];
  brakeLights: SimEvent[];
  /** s, smallest time-to-collision seen between any car and its leader */
  minTtcS: number;
}

export interface SimMetrics {
  t: number;
  collisions: number;
  carsWarned: number;
  medianWarnLeadS: number | null;
  minTtcS: number | null;
  brakeLightEvents: number;
}

const kmh = (v: number) => v / 3.6;

export function createSim(opts: SimOptions): SimState {
  const rng = mulberry32(opts.seed);
  const lanesN = SIM.lanes;
  const delaySteps = Math.max(1, Math.round(SIM.reactionS / SIM.dt));
  const cars: SimCar[] = [];
  const lanes: number[][] = Array.from({ length: lanesN }, () => []);

  for (let lane = 0; lane < lanesN; lane++) {
    const n = Math.floor(opts.cars / lanesN) + (lane < opts.cars % lanesN ? 1 : 0);
    const spacing = SIM.roadLengthM / n;
    // Desired speeds, fastest at the front so platoons spread out rather than bunch up
    // before the breakdown (keeps the pre-trigger road calm and comparable).
    const v0s = Array.from({ length: n }, () => kmh(opts.v0Kmh) * (1 + SIM.v0Spread * (2 * rng() - 1))).sort(
      (a, b) => b - a,
    );
    let prevTail = Infinity;
    for (let k = 0; k < n; k++) {
      const truck = rng() < SIM.truckShare;
      const lengthM = truck ? SIM.truckLengthM : SIM.carLengthM;
      const jitter = (rng() - 0.5) * 0.7 * spacing;
      let x = SIM.roadLengthM - (k + 0.5) * spacing + jitter;
      x = Math.min(x, prevTail - SIM.minInitialGapM);
      prevTail = x - lengthM;
      const v0 = v0s[k]!;
      const car: SimCar = {
        id: cars.length,
        lane,
        x,
        v: v0,
        a: 0,
        v0,
        lengthM,
        truck,
        crashed: false,
        exited: false,
        brokenDown: false,
        warnedAt: null,
        warnDistanceM: null,
        warnLeadS: null,
        brakeOn: false,
        buf: new Float64Array(delaySteps),
        bufPos: 0,
      };
      lanes[lane]!.push(car.id);
      cars.push(car);
    }
  }

  // The breakdown truck: the vehicle in the trigger lane nearest the trigger position.
  const triggerLane = lanes[SIM.triggerLane]!;
  let triggerId = triggerLane[0]!;
  for (const id of triggerLane) {
    if (Math.abs(cars[id]!.x - SIM.triggerXM) < Math.abs(cars[triggerId]!.x - SIM.triggerXM)) triggerId = id;
  }
  const truck = cars[triggerId]!;
  truck.truck = true;
  truck.lengthM = SIM.truckLengthM;

  return {
    opts,
    t: 0,
    cars,
    lanes,
    triggerId,
    hazardPostedAt: opts.network ? SIM.triggerAtS + SIM.detectDelayS + opts.latencyMs / 1000 : null,
    hazardX: null,
    collisions: [],
    brakeLights: [],
    minTtcS: Infinity,
  };
}

/** Real chainage on YEW-S for a position on the simulated stretch. */
export function simChainage(x: number): number {
  return SIM.startChainageM + x;
}

/** Advance the simulation by one fixed step (SIM.dt). Mutates `s`. */
export function stepSim(s: SimState): void {
  const dt = SIM.dt;
  const { cars, opts } = s;
  const V = opts.visibilityM;
  const truck = cars[s.triggerId]!;

  // The truck's phone reports the hazard where the truck is when detection completes.
  if (s.hazardX === null && s.t >= SIM.triggerAtS + SIM.detectDelayS) s.hazardX = truck.x;

  // Warnings reach every phone within 2 km behind the hazard, on this carriageway.
  if (s.hazardPostedAt !== null && s.t >= s.hazardPostedAt && s.hazardX !== null) {
    for (const c of cars) {
      if (c.warnedAt !== null || c.exited || c.crashed || c.id === s.triggerId) continue;
      const d = s.hazardX - c.x;
      if (d > 0 && d <= FANOUT.warnRangeM) {
        c.warnedAt = s.t;
        c.warnDistanceM = d;
        c.warnLeadS = d / Math.max(c.v, 0.1);
      }
    }
  }

  // 1. Decide accelerations (with reaction delay) for each lane, front to back.
  for (const lane of s.lanes) {
    let leader: SimCar | null = null;
    for (const id of lane) {
      const c = cars[id]!;
      if (c.exited) continue;
      if (c.crashed) {
        c.a = 0;
        leader = c;
        continue;
      }
      if (c.id === s.triggerId && s.t >= SIM.triggerAtS) {
        c.brokenDown = true;
        c.a = c.v > 0 ? -SIM.triggerDecelMs2 : 0;
        leader = c;
        continue;
      }

      const v0 = c.warnedAt !== null ? Math.min(c.v0, kmh(SIM.warnedV0Kmh)) : c.v0;
      let desired = idmAccel(c.v, v0, null, 0);

      if (leader) {
        const gap = leader.x - leader.lengthM - c.x;
        // Fog: the car ahead is only seen inside the visibility distance.
        if (gap < V) desired = Math.min(desired, idmAccel(c.v, v0, gap, c.v - leader.v));
        const closing = c.v - leader.v;
        if (closing > 0 && gap > 0) s.minTtcS = Math.min(s.minTtcS, gap / closing);
      }

      // Warned drivers treat the hazard as a stopped obstacle until they can see for themselves.
      if (c.warnedAt !== null && s.hazardX !== null) {
        const gapV = s.hazardX - SIM.truckLengthM - c.x;
        if (gapV >= V) desired = Math.min(desired, idmAccel(c.v, v0, gapV, c.v));
      }

      // Reaction delay: apply what the driver decided SIM.reactionS ago.
      const delayed = c.buf[c.bufPos]!;
      c.buf[c.bufPos] = desired;
      c.bufPos = (c.bufPos + 1) % c.buf.length;
      c.a = Math.max(-SIM.maxBrakeMs2, delayed);
      leader = c;
    }
  }

  // 2. Integrate.
  for (const c of cars) {
    if (c.exited || c.crashed) continue;
    const vNew = Math.max(0, c.v + c.a * dt);
    c.x += ((c.v + vNew) / 2) * dt;
    c.v = vNew;
    if (c.v === 0 && c.a < 0) c.a = 0;
    if (c.x > SIM.roadLengthM + 50) c.exited = true;
  }

  // 3. Collisions and brake lights.
  for (const lane of s.lanes) {
    let leader: SimCar | null = null;
    for (const id of lane) {
      const c = cars[id]!;
      if (c.exited) continue;
      if (leader && !c.crashed && leader.x - leader.lengthM - c.x < 0) {
        c.crashed = true;
        c.v = 0;
        c.a = 0;
        c.x = leader.x - leader.lengthM;
        if (!leader.crashed && leader.id !== s.triggerId) {
          leader.crashed = true;
          leader.v = 0;
          leader.a = 0;
        }
        s.collisions.push({ t: s.t, x: c.x, lane: c.lane, carId: c.id });
      }
      const on = !c.crashed && c.a < -SIM.brakeLightMs2;
      if (on && !c.brakeOn) s.brakeLights.push({ t: s.t, x: c.x, lane: c.lane, carId: c.id });
      c.brakeOn = on;
      leader = c;
    }
  }

  s.t += dt;
}

function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const v = [...xs].sort((a, b) => a - b);
  const m = v.length >> 1;
  return v.length % 2 ? v[m]! : (v[m - 1]! + v[m]!) / 2;
}

export function simMetrics(s: SimState): SimMetrics {
  const leads = s.cars.filter((c) => c.warnLeadS !== null).map((c) => c.warnLeadS!);
  return {
    t: s.t,
    collisions: s.collisions.length,
    carsWarned: leads.length,
    medianWarnLeadS: median(leads),
    minTtcS: Number.isFinite(s.minTtcS) ? s.minTtcS : null,
    brakeLightEvents: s.brakeLights.length,
  };
}

/** Run a whole simulation headless (tests, README numbers). */
export function runSim(opts: SimOptions, durationS: number = SIM.durationS): { state: SimState; metrics: SimMetrics } {
  const state = createSim(opts);
  const steps = Math.round(durationS / SIM.dt);
  for (let i = 0; i < steps; i++) stepSim(state);
  return { state, metrics: simMetrics(state) };
}
