/**
 * Where GPS fixes come from:
 *  - the phone (real driving),
 *  - a simulated drive along the real road, for trying the app at a desk,
 *  - a lot test: real speed from the phone, placed on a virtual stretch of road,
 *    because a closed lot is not on any covered expressway.
 * The last two always use the demo profile, so the server keeps them away from real drivers.
 */
import { pointAt, type RoadFile } from '@kk/geo';
import type { Fix } from './engine';

export interface Source {
  stop: () => void;
  /** simulated drive only */
  brake?: () => void;
}

/** m/s². An emergency stop. */
const SIM_BRAKE_MS2 = 7;
/** km/h the simulated driver slows to after a warning, and how gently (m/s²). */
const SIM_WARNED_KMH = 40;
const SIM_SLOW_MS2 = 1.5;

export class SimulatedCar {
  private braking = false;

  constructor(
    private readonly road: RoadFile,
    public chainage: number,
    public speedKmh: number,
  ) {}

  brake() {
    this.braking = true;
  }

  /** Advance by dt seconds. `warned` makes the simulated driver slow down, as a real one should. */
  step(dt: number, warned: boolean, t: number): Fix {
    const v0 = this.speedKmh / 3.6;
    let v = v0;
    if (this.braking) v = Math.max(0, v0 - SIM_BRAKE_MS2 * dt);
    else if (warned && this.speedKmh > SIM_WARNED_KMH) v = Math.max(SIM_WARNED_KMH / 3.6, v0 - SIM_SLOW_MS2 * dt);
    this.chainage += ((v0 + v) / 2) * dt;
    this.speedKmh = v * 3.6;
    const p = pointAt(this.road, this.chainage);
    return { t, lon: p.lon, lat: p.lat, headingDeg: p.bearing, speedKmh: this.speedKmh, accuracyM: 6 };
  }
}

export function simulatedSource(
  car: SimulatedCar,
  onFix: (f: Fix) => void,
  isWarned: () => boolean,
): Source {
  let last = Date.now();
  const tick = () => {
    const now = Date.now();
    onFix(car.step((now - last) / 1000, isWarned(), now));
    last = now;
  };
  const timer = setInterval(tick, 1000);
  tick();
  return { stop: () => clearInterval(timer), brake: () => car.brake() };
}

export function phoneSource(onFix: (f: Fix) => void, onError: (message: string) => void): Source {
  const id = navigator.geolocation.watchPosition(
    ({ coords, timestamp }) =>
      onFix({
        t: timestamp,
        lon: coords.longitude,
        lat: coords.latitude,
        headingDeg: coords.heading !== null && Number.isFinite(coords.heading) ? coords.heading : null,
        speedKmh: coords.speed === null ? null : coords.speed * 3.6,
        accuracyM: coords.accuracy,
      }),
    (e) =>
      onError(
        e.code === e.PERMISSION_DENIED
          ? 'Location is off. Turn it on in Settings so we know which side of the expressway you are on.'
          : 'Waiting for a GPS signal. Keep the phone near the windscreen.',
      ),
    { enableHighAccuracy: true, maximumAge: 0, timeout: 15_000 },
  );
  return { stop: () => navigator.geolocation.clearWatch(id) };
}

/** Lot test: keep the phone's real speed and accuracy, and move along `road` from `startM`. */
export function onVirtualRoad(road: RoadFile, startM: number, onFix: (f: Fix) => void): (f: Fix) => void {
  let chainage = startM;
  let last: Fix | null = null;
  return (f) => {
    if (last) chainage += ((f.speedKmh ?? 0) / 3.6) * Math.min(5, Math.max(0, (f.t - last.t) / 1000));
    last = f;
    const p = pointAt(road, chainage);
    onFix({ ...f, lon: p.lon, lat: p.lat, headingDeg: p.bearing });
  };
}
