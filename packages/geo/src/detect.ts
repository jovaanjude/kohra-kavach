/**
 * Brake detection on the phone (SPEC §4).
 *
 * Feed GPS fixes (~1 Hz) to `onGps` and longitudinal deceleration (~60 Hz, from
 * motion.ts) to `onMotion`. Each returns a BrakeEvent when a report should be sent.
 * All guards from SPEC §4 are applied here; the caller only has to send the event.
 *
 * The state object is plain data owned by the caller; time comes only from the samples,
 * so the same input always gives the same events (replay tests depend on this).
 */
import { DETECT, REPORT_GUARDS, type DetectionProfile } from './config';

export type BrakeKind = 'HARD_BRAKE' | 'SEVERE_BRAKE' | 'STOPPED_IN_LANE';

export interface GpsSample {
  /** ms */
  t: number;
  /** null when the phone gives no speed */
  speedKmh: number | null;
  accuracyM: number;
  /** snapped confidently to a covered carriageway */
  snapped: boolean;
  /** inside a toll / interchange / speed-bump zone */
  suppressed: boolean;
}

export interface MotionSample {
  /** ms */
  t: number;
  /** longitudinal deceleration, m/s², positive = slowing */
  decelMs2: number;
}

export interface BrakeEvent {
  kind: BrakeKind;
  /** ms */
  t: number;
  /** latest GPS speed when the event fired */
  speedKmh: number | null;
}

export interface DetectorState {
  gps: GpsSample[];
  lastMovingT: number;
  decelEma: number;
  emaT: number | null;
  hardSince: number | null;
  stoppedSince: number | null;
  stopReported: boolean;
  lastReportT: number;
}

export function createDetector(): DetectorState {
  return {
    gps: [],
    lastMovingT: -Infinity,
    decelEma: 0,
    emaT: null,
    hardSince: null,
    stoppedSince: null,
    stopReported: false,
    lastReportT: -Infinity,
  };
}

function latestGps(state: DetectorState): GpsSample | undefined {
  return state.gps[state.gps.length - 1];
}

/** Guards from SPEC §4: fresh accurate fix, snapped, not suppressed, rate limit. */
function guardsPass(state: DetectorState, t: number, p: DetectionProfile): boolean {
  const g = latestGps(state);
  if (!g || t - g.t > DETECT.gpsFreshMs) return false;
  if (g.accuracyM > REPORT_GUARDS.maxAccuracyM) return false;
  if (!g.snapped) return false;
  if (g.suppressed && !p.ignoreSuppression) return false;
  return t - state.lastReportT >= REPORT_GUARDS.minIntervalS * 1000;
}

function wasFast(state: DetectorState, t: number, p: DetectionProfile): boolean {
  const from = t - DETECT.wasFastLookbackS * 1000;
  return state.gps.some((g) => g.t >= from && g.t <= t && g.speedKmh !== null && g.speedKmh >= p.minSpeedKmh);
}

function emit(state: DetectorState, kind: BrakeKind, t: number): BrakeEvent {
  state.lastReportT = t;
  return { kind, t, speedKmh: latestGps(state)?.speedKmh ?? null };
}

export function onGps(state: DetectorState, s: GpsSample, p: DetectionProfile): BrakeEvent | null {
  state.gps.push(s);
  const keepFrom = s.t - DETECT.gpsHistoryS * 1000;
  while (state.gps.length > 0 && state.gps[0]!.t < keepFrom) state.gps.shift();

  const v = s.speedKmh;
  if (v === null) return null;
  if (v >= p.minSpeedKmh) state.lastMovingT = s.t;

  // Stopped in lane: slow for long enough while on a carriageway, after having driven.
  const inLane = s.snapped && (p.ignoreSuppression || !s.suppressed);
  if (v < p.stoppedSpeedKmh && inLane) {
    state.stoppedSince ??= s.t;
    const longEnough = s.t - state.stoppedSince >= p.stoppedForS * 1000;
    const droveRecently = s.t - state.lastMovingT <= p.stoppedRequiresMovingWithinS * 1000;
    if (longEnough && droveRecently && !state.stopReported && guardsPass(state, s.t, p)) {
      state.stopReported = true;
      return emit(state, 'STOPPED_IN_LANE', s.t);
    }
  } else {
    state.stoppedSince = null;
    if (v >= p.minSpeedKmh) state.stopReported = false;
  }

  // GPS speed drop within the window, starting from at least minSpeedKmh.
  // Severity is decided now rather than after waiting: a drop that is already hard,
  // and is still falling at the severe pace (severe drop / window) over the latest fix,
  // counts as severe.
  const from = s.t - p.speedDropWindowS * 1000 - DETECT.gpsWindowSlackMs;
  const prev = state.gps[state.gps.length - 2];
  const latestRate =
    prev && prev.speedKmh !== null && s.t > prev.t ? (prev.speedKmh - v) / ((s.t - prev.t) / 1000) : 0;
  const stillSevere = latestRate >= p.severeSpeedDropKmh / p.speedDropWindowS;
  let kind: BrakeKind | null = null;
  for (const g of state.gps) {
    if (g === s || g.t < from || g.speedKmh === null || g.speedKmh < p.minSpeedKmh) continue;
    const drop = g.speedKmh - v;
    if (drop < p.hardSpeedDropKmh) continue;
    if (drop >= p.severeSpeedDropKmh || stillSevere) {
      kind = 'SEVERE_BRAKE';
      break;
    }
    kind = 'HARD_BRAKE';
  }
  if (kind && guardsPass(state, s.t, p)) return emit(state, kind, s.t);
  return null;
}

export function onMotion(state: DetectorState, s: MotionSample, p: DetectionProfile): BrakeEvent | null {
  // Low-pass filter (exponential moving average with a fixed time constant).
  if (state.emaT === null) {
    state.decelEma = s.decelMs2;
  } else {
    const dt = Math.max(0, (s.t - state.emaT) / 1000);
    const alpha = 1 - Math.exp(-dt / DETECT.decelSmoothingS);
    state.decelEma += alpha * (s.decelMs2 - state.decelEma);
  }
  state.emaT = s.t;
  const d = state.decelEma;

  if (d >= p.hardDecelMs2) state.hardSince ??= s.t;
  else state.hardSince = null;

  // Once braking has been sustained, classify by how hard it is right now, so a
  // severe stop is not reported late (or blocked by the rate limit) as a hard one.
  const sustainMs = p.decelSustainS * 1000;
  const sustained = state.hardSince !== null && s.t - state.hardSince >= sustainMs;
  const kind: BrakeKind | null = sustained ? (d >= p.severeDecelMs2 ? 'SEVERE_BRAKE' : 'HARD_BRAKE') : null;
  if (kind && wasFast(state, s.t, p) && guardsPass(state, s.t, p)) return emit(state, kind, s.t);
  return null;
}
