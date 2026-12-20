/**
 * Every tunable threshold in Kohra Kavach lives here.
 * Each value carries its unit and the reason it was chosen.
 *
 * Two profiles:
 *  - `highway`: real expressway driving.
 *  - `demo`:    safe low-speed tests in a closed private lot (passenger holds the phone).
 */

export type ProfileName = 'highway' | 'demo';

export interface DetectionProfile {
  name: ProfileName;
  /** km/h. Below this the car is not "driving", so a slowdown is not a hard brake. */
  minSpeedKmh: number;
  /** km/h drop within `speedDropWindowS` that counts as HARD_BRAKE. */
  hardSpeedDropKmh: number;
  /** km/h drop within `speedDropWindowS` that counts as SEVERE_BRAKE. */
  severeSpeedDropKmh: number;
  /** s. Window for the GPS speed-drop rule. */
  speedDropWindowS: number;
  /** m/s². Sustained longitudinal deceleration that counts as HARD_BRAKE. */
  hardDecelMs2: number;
  /** m/s². Sustained longitudinal deceleration that counts as SEVERE_BRAKE. */
  severeDecelMs2: number;
  /** s. How long the deceleration must be sustained (filters pothole/speed-bump spikes). */
  decelSustainS: number;
  /** km/h. Below this the car counts as stopped. */
  stoppedSpeedKmh: number;
  /** s. How long a car must be stopped in lane before STOPPED_IN_LANE. */
  stoppedForS: number;
  /** When true, toll/speed-bump/interchange suppression zones are ignored. */
  ignoreSuppression: boolean;
  /** s. STOPPED_IN_LANE only if the car was driving (≥ minSpeedKmh) this recently, so a phone started in a parked car stays quiet. */
  stoppedRequiresMovingWithinS: number;
}

export const PROFILES: Record<ProfileName, DetectionProfile> = {
  highway: {
    name: 'highway',
    // 40 km/h: urban-speed slowdowns near expressway ends are not pile-up risks.
    minSpeedKmh: 40,
    // 20 km/h in 3 s ≈ 1.85 m/s² average; normal traffic slowdowns are gentler (SPEC §4).
    hardSpeedDropKmh: 20,
    // 35 km/h in 3 s ≈ 3.2 m/s² average, an emergency stop.
    severeSpeedDropKmh: 35,
    speedDropWindowS: 3,
    // 4.0 m/s²: comfortable braking is ~2–3 m/s²; 4+ is clearly a hard stop.
    hardDecelMs2: 4.0,
    // 6.5 m/s²: near the tyre limit on dry asphalt (~7–8 m/s²).
    severeDecelMs2: 6.5,
    // 0.8 s: a speed bump spike lasts ~0.2–0.4 s.
    decelSustainS: 0.8,
    // 5 km/h: GPS speed noise when parked is typically 0–3 km/h.
    stoppedSpeedKmh: 5,
    // 8 s: longer than a brief crawl in a jam, short enough to warn quickly.
    stoppedForS: 8,
    ignoreSuppression: false,
    // 2 min: a car that stopped in the lane was moving shortly before.
    stoppedRequiresMovingWithinS: 120,
  },
  demo: {
    name: 'demo',
    // Low speeds so tests stay safe (~20 km/h max in a private lot).
    minSpeedKmh: 10,
    hardSpeedDropKmh: 8,
    severeSpeedDropKmh: 14,
    speedDropWindowS: 2,
    hardDecelMs2: 2.5,
    severeDecelMs2: 4.0,
    decelSustainS: 0.5,
    stoppedSpeedKmh: 3,
    stoppedForS: 6,
    // Lots have no toll plazas; demo roads have no suppression data.
    ignoreSuppression: true,
    stoppedRequiresMovingWithinS: 120,
  },
};

/** Snapping and road matching (SPEC §3). */
export const SNAP = {
  /** m. Candidate road points must be within this distance. Phone GPS is usually 5–15 m off. */
  maxDistanceM: 60,
  /** degrees. Reject road points whose bearing differs more than this from the device heading. */
  maxHeadingDiffDeg: 45,
  /** km/h. Below this, GPS heading is unreliable, so the last match is kept. */
  minSpeedForHeadingKmh: 15,
  /** m. Spacing of resampled road points. */
  pointSpacingM: 10,
  /** m. Grid cell size for the spatial index; ≥ maxDistanceM so a 3×3 search is enough. */
  gridCellM: 60,
} as const;

/** Guards that every brake report must pass on the phone (SPEC §4). */
export const REPORT_GUARDS = {
  /** m. GPS accuracy worse than this is rejected. */
  maxAccuracyM: 25,
  /** s. One report per device per this many seconds. */
  minIntervalS: 20,
} as const;

/** Signal processing for detection (SPEC §4). */
export const DETECT = {
  /** s. Time constant of the low-pass filter on longitudinal deceleration (60 Hz input). Smooths vibration without hiding a 0.8 s stop. */
  decelSmoothingS: 0.15,
  /** ms. Slack on the GPS speed-drop window, because 1 Hz fixes arrive with jitter. */
  gpsWindowSlackMs: 250,
  /** ms. A GPS fix older than this is too stale to vouch for a motion event. */
  gpsFreshMs: 2500,
  /** s. "Speed was ≥ minSpeedKmh" looks back this far. */
  wasFastLookbackS: 5,
  /** s. GPS samples kept in memory. */
  gpsHistoryS: 15,
} as const;

/** Phone orientation handling (SPEC §4: project acceleration onto the direction of travel). */
export const MOTION = {
  /** s. Gravity is averaged over this window while cruising. */
  calibrationS: 2,
  /** m/s². Cruising = GPS speed changing less than this. */
  cruiseMaxAccelMs2: 0.3,
  /** Evidence (Σ |horizontal accel| × |GPS accel|, m²/s⁴ × samples) needed before trusting the learned forward axis. */
  forwardEvidence: 40,
  /** 0–1. How consistent the samples must be (|Σ v| / Σ |v|) before trusting the forward axis. */
  forwardConsistency: 0.6,
  /** m/s². Without a learned axis, horizontal acceleration counts as braking only while GPS says we are slowing at least this much. */
  fallbackSlowingMs2: 0.5,
} as const;

/** Hazard confirmation in the cloud (SPEC §5). */
export const CLUSTER = {
  /** m. Chainage bucket size; neighbouring bucket is also checked. */
  bucketM: 300,
  /** s. Two distinct devices within this window → DANGER. */
  dangerWindowS: 60,
  /** s. STOPPED_IN_LANE needs a brake report within this window to become DANGER. */
  stoppedCorroborationS: 90,
  /** s. A hazard expires this long after its latest report. */
  hazardTtlS: 90,
  /** Devices that must pass a hazard at speed to clear it early. */
  clearPassCount: 2,
  /** km/h. Passing speed that counts towards clearing. */
  clearPassSpeedKmh: 50,
  /** m/s. Position jumps faster than this are spoofed (≈ 540 km/h). */
  maxJumpSpeedMs: 150,
  /** s. A clear within this time of creation counts as a "false clear" (SPEC §15). */
  falseClearWindowS: 20,
} as const;

/** Fan-out and warning range (SPEC §6, §10). */
export const FANOUT = {
  /** m. Segment size used to index connections. */
  segmentM: 500,
  /** m. How far behind a hazard the server looks for connections. */
  queryBehindM: 2500,
  /** m. Client speaks only when 0 < distance ≤ this. */
  warnRangeM: 2000,
  /** m. Server rejects a brake report whose re-snapped chainage differs by more than this. */
  maxResnapDiffM: 100,
} as const;

/** Abuse protection (SPEC §14). */
export const ABUSE = {
  /** Max brake reports per connection per window. */
  maxReportsPerWindow: 3,
  /** s. Window for the rate limit above. */
  reportWindowS: 300,
  /** Position updates needed in `proofWindowS` before a brake report is accepted. */
  proofPositions: 3,
  /** s. Window for proof of movement. */
  proofWindowS: 120,
  /** s. A connection must be at least this old (server clock) before it can report, so a movement history cannot be sent in one burst. Fog Theater's truck brakes 12 s in. */
  minConnectionAgeS: 10,
  /** s. Positions are stored this often while the 500 m segment is unchanged: four per proof window, so slow cars can still prove movement. */
  positionLogIntervalS: 25,
  /** s. Until a connection has `proofPositions` stored, store them this far apart. */
  positionLogFirstS: 2,
  /** Positions kept per connection; covers the proof window even at top speed. */
  positionLogMax: 16,
  /** Max ghost connections at a time (Fog Theater Live mode). */
  maxGhosts: 12,
  /** m/s. Proof of movement: consecutive positions must imply a speed below this (≈ 250 km/h). */
  maxPlausibleSpeedMs: 70,
  /** m. GPS jitter allowed backwards between consecutive positions. */
  backwardsToleranceM: 30,
} as const;

/** Driver Mode client behaviour (SPEC §10, §13). */
export const CLIENT = {
  /** s. Position is sent at least this often (also on segment change). Keeps proof of movement working at low speed. */
  positionIntervalS: 10,
  /** s. Heartbeat ceiling so API Gateway's 10 min idle timeout never fires. */
  heartbeatS: 60,
  /** m. Voice distance buckets; the largest bucket ≤ actual distance is spoken. */
  voiceBucketsM: [200, 300, 500, 800, 1000, 1500, 2000] as const,
  /** m. Repeat the warning once when distance crosses this. */
  repeatAtM: 500,
  /** s. Never more than one phrase per this interval. */
  minPhraseGapS: 6,
  /** Reconnect backoff: first delay and cap, in seconds. */
  reconnectBaseS: 1,
  reconnectMaxS: 30,
  /** Offline brake queue: max items, max age (s). A stale hazard is worse than none. */
  offlineQueueMax: 3,
  offlineQueueMaxAgeS: 30,
  /** km/h. Below this, motion sampling drops to 20 Hz to save battery. */
  lowPowerBelowKmh: 20,
} as const;

/** Fog Theater simulation (SPEC §11). */
export const SIM = {
  seed: 2612,
  lanes: 3,
  cars: 200,
  /** m. Length of simulated road. */
  roadLengthM: 8000,
  /** km/h desired speed, ± `v0Spread` fraction per driver. */
  v0Kmh: 75,
  v0Spread: 0.1,
  /** s. Safe time headway. */
  T: 1.4,
  /** m/s². Max comfortable acceleration. */
  a: 1.2,
  /** m/s². Comfortable deceleration. */
  b: 2.0,
  /** m. Minimum jam gap. */
  s0: 2,
  delta: 4,
  /** s. Driver reaction delay. */
  reactionS: 1.2,
  /** m/s². Physical braking limit for cars. */
  maxBrakeMs2: 7.5,
  /** m. Default fog visibility. */
  visibilityM: 30,
  /** s. When the trigger truck starts braking. */
  triggerAtS: 12,
  /** m/s². Trigger truck's braking (a breakdown; trucks are treated as able to brake this hard). */
  triggerDecelMs2: 8,
  /** ms. Default network latency in Simulated mode. */
  latencyMs: 400,
  /** km/h. Warned drivers lower their desired speed to this. */
  warnedV0Kmh: 40,
  /** s. Fixed simulation step (60 Hz, one step per rendered frame). */
  dt: 1 / 60,
  /** m. Real chainage on YEW-S where the simulated stretch starts (km 40–48, open straight road). */
  startChainageM: 40_000,
  /** m. Position of the trigger truck along the simulated stretch. */
  triggerXM: 6000,
  /** Lane of the trigger truck (0 = left). */
  triggerLane: 1,
  /** s. Time for the truck's phone to detect the brake (≈ 0.8 s sustain + filter lag). */
  detectDelayS: 1.0,
  /** m. Lengths used for gaps and collisions. */
  carLengthM: 4.5,
  truckLengthM: 12,
  /** Share of vehicles that are trucks (visual + length only). */
  truckShare: 0.15,
  /** m. Smallest initial bumper-to-bumper gap. */
  minInitialGapM: 25,
  /** m/s². Brake lights show when the applied deceleration exceeds this. */
  brakeLightMs2: 1.0,
  /** s. Default run length for metrics. */
  durationS: 120,
} as const;

export function getProfile(name: string | null | undefined): DetectionProfile {
  return name === 'demo' ? PROFILES.demo : PROFILES.highway;
}

/** Suppression zones where hard braking is normal (SPEC §3), used by build-roads and detection. */
export const SUPPRESS = {
  /** m either side of the feature. */
  radiusM: {
    // Toll plazas: cars brake from ~300 m before the booths and queue behind them.
    toll: 350,
    // Interchanges: merging and exiting traffic slows within a few hundred metres.
    interchange: 250,
    // Speed bumps / rumble strips: short, sharp braking right at the feature.
    calming: 80,
  },
  /** m. A feature counts for a carriageway only if it lies this close to it. */
  matchDistanceM: {
    // Toll booths sit on widened plaza lanes, up to ~60–80 m from the centreline.
    toll: 100,
    // Link roads must share an OSM node with the carriageway; the distance is only a sanity check.
    interchange: 30,
    calming: 25,
  },
} as const;
