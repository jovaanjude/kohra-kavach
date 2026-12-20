/**
 * Driver Mode without the screen: GPS fixes and motion in, server messages in;
 * reports, phrases and the state to show out (SPEC §4, §6, §10, §13).
 */
import {
  CLIENT,
  CLUSTER,
  createDetector,
  createMotionState,
  createSpeechState,
  FANOUT,
  gpsAccel,
  isInSuppressZone,
  motionStep,
  nextPhrase,
  onGps,
  onMotion,
  segmentOf,
  signDistanceM,
  snap,
  type BrakeEvent,
  type DetectionProfile,
  type HazardLevel,
  type PhraseKey,
  type SnapIndex,
  type SnapResult,
  type Vec3,
} from '@kk/geo';
import type { ServerMessage } from './socket';

export interface Fix {
  /** ms */
  t: number;
  lon: number;
  lat: number;
  headingDeg: number | null;
  speedKmh: number | null;
  accuracyM: number;
}

export interface SignState {
  hazardId: string;
  level: HazardLevel;
  distanceM: number;
}

export interface DriveState {
  online: boolean;
  /** null off-road, undefined before the first fix */
  roadName: string | null | undefined;
  speedKmh: number | null;
  sign: SignState | null;
  /** this phone's own last report */
  reported: { kind: BrakeEvent['kind']; t: number } | null;
}

interface Known {
  level: HazardLevel;
  carriagewayId: string;
  chainage: number;
  expiresAt: number;
}

export interface EngineDeps {
  index: SnapIndex;
  profile: DetectionProfile;
  deviceId: string;
  /** false if the connection is down */
  send: (message: object) => boolean;
  speak: (key: PhraseKey) => void;
  changed: () => void;
}

/** m. Keep a passed hazard this long so "Hazard passed" can be spoken. */
const KEEP_BEHIND_M = 400;
/** Positions sent quickly at first, so a new connection can soon prove it is moving. */
const FIRST_POSITIONS = 4;
const FIRST_INTERVAL_MS = 3000;

export class DriveEngine {
  state: DriveState = { online: false, roadName: undefined, speedKmh: null, sign: null, reported: null };

  private detector = createDetector();
  private motion = createMotionState();
  private speech = createSpeechState();
  private hazards = new Map<string, Known>();
  private queue: { message: object; t: number }[] = [];
  private place: SnapResult | null = null;
  private fix: Fix | null = null;
  private sentAt = -Infinity;
  private sentSegment: string | null = null;
  private sentCount = 0;

  constructor(private readonly deps: EngineDeps) {}

  private set(patch: Partial<DriveState>) {
    this.state = { ...this.state, ...patch };
    this.deps.changed();
  }

  /** Where the car is now: the last fix moved on by its speed, so the distance counts down smoothly. */
  private chainageAt(now: number): number | null {
    if (!this.place || !this.fix) return null;
    const dt = Math.min(Math.max(0, now - this.fix.t), 3000) / 1000;
    return this.place.chainage + ((this.fix.speedKmh ?? 0) / 3.6) * dt;
  }

  setOnline(online: boolean, now: number) {
    this.set({ online });
    if (!online) return;
    // The server forgot us: send the position again at once, then anything queued that is still fresh.
    this.sentAt = -Infinity;
    this.sentCount = 0;
    this.sendPosition(now);
    for (const q of this.queue) {
      if (now - q.t <= CLIENT.offlineQueueMaxAgeS * 1000) this.deps.send(q.message);
    }
    this.queue = [];
  }

  onMessage(m: ServerMessage, now: number) {
    if (m.type === 'hazard') {
      // Remaining life by the server's clock, so a wrong phone clock does not matter.
      const left = CLUSTER.hazardTtlS * 1000 - (m.serverTs - m.lastTs);
      this.hazards.set(m.hazardId, {
        level: m.level,
        carriagewayId: m.carriagewayId,
        chainage: m.chainage,
        expiresAt: now + left,
      });
    } else if (m.type === 'hazard_clear') {
      this.hazards.delete(m.hazardId);
    }
    this.tick(now);
  }

  onFix(fix: Fix) {
    this.fix = fix;
    this.place = snap(this.deps.index, fix.lon, fix.lat, {
      headingDeg: fix.headingDeg,
      speedKmh: fix.speedKmh,
      prev: this.place,
    });
    const road = this.place && this.deps.index.byId.get(this.place.carriagewayId);
    const event = onGps(
      this.detector,
      {
        t: fix.t,
        speedKmh: fix.speedKmh,
        accuracyM: fix.accuracyM,
        snapped: this.place?.confident ?? false,
        suppressed: !!road && !!isInSuppressZone(road, this.place!.chainage),
      },
      this.deps.profile,
    );
    this.set({ speedKmh: fix.speedKmh, roadName: road?.shortName ?? null });
    this.sendPosition(fix.t);
    if (event) this.report(event);
    this.tick(fix.t);
  }

  /** One accelerometer sample (`accelerationIncludingGravity`, m/s²). */
  onAcceleration(a: Vec3, t: number) {
    const decel = motionStep(this.motion, a, t, gpsAccel(this.detector.gps));
    if (decel === null) return;
    const event = onMotion(this.detector, { t, decelMs2: decel }, this.deps.profile);
    if (event) this.report(event);
  }

  private base(now: number) {
    return {
      deviceId: this.deps.deviceId,
      carriagewayId: this.place!.carriagewayId,
      chainage: Math.round(this.place!.chainage),
      speedKmh: Math.round(this.fix!.speedKmh ?? 0),
      ts: Math.round(now),
    };
  }

  private sendPosition(now: number) {
    if (!this.place?.confident) return;
    const segment = `${this.place.carriagewayId}#${segmentOf(this.place.chainage)}`;
    const every = this.sentCount < FIRST_POSITIONS ? FIRST_INTERVAL_MS : CLIENT.positionIntervalS * 1000;
    if (segment === this.sentSegment && now - this.sentAt < every) return;
    if (!this.deps.send({ action: 'position', ...this.base(now) })) return;
    this.sentAt = now;
    this.sentSegment = segment;
    this.sentCount++;
  }

  private report(event: BrakeEvent) {
    const fix = this.fix!;
    const message = {
      action: 'brake',
      ...this.base(event.t),
      kind: event.kind,
      lon: fix.lon,
      lat: fix.lat,
      heading: fix.headingDeg,
      accuracyM: fix.accuracyM,
    };
    if (!this.deps.send(message)) {
      this.queue = [...this.queue, { message, t: event.t }].slice(-CLIENT.offlineQueueMax);
    }
    this.set({ reported: { kind: event.kind, t: event.t } });
  }

  /** Call several times a second: updates the distance, expires hazards and decides what to say. */
  tick(now: number) {
    const ch = this.chainageAt(now);
    const here: { hazardId: string; level: HazardLevel; distanceM: number }[] = [];
    for (const [hazardId, h] of this.hazards) {
      if (now > h.expiresAt) {
        this.hazards.delete(hazardId);
        continue;
      }
      if (ch === null || h.carriagewayId !== this.place!.carriagewayId) continue;
      const distanceM = h.chainage - ch;
      if (distanceM < -KEEP_BEHIND_M) this.hazards.delete(hazardId);
      else here.push({ hazardId, level: h.level, distanceM });
    }

    const phrase = nextPhrase(this.speech, here, now);
    if (phrase) this.deps.speak(phrase.key);

    const next = here
      .filter((h) => h.distanceM > 0 && h.distanceM <= FANOUT.warnRangeM)
      .sort((a, b) => a.distanceM - b.distanceM)[0];
    const sign = next ? { ...next, distanceM: signDistanceM(next.distanceM) } : null;
    const old = this.state.sign;
    if (
      sign?.hazardId !== old?.hazardId ||
      sign?.level !== old?.level ||
      sign?.distanceM !== old?.distanceM
    ) {
      this.set({ sign });
    }
  }
}
