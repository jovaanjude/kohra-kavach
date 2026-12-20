import { describe, expect, it } from 'vitest';
import type { ProfileName } from '../src/config';
import type { BrakeKind } from '../src/detect';
import { detectAll, knots, streams, type Scenario } from './helpers/scenario';

const emergencyStop = knots([0, 80], [10, 80], [13.17, 0], [60, 0]); // 7 m/s² from 80 km/h

// [name, profile, scenario, expected events in order]
const cases: [string, ProfileName, Scenario, BrakeKind[]][] = [
  [
    'real emergency stop: severe brake, then stopped in lane',
    'highway',
    { durationS: 40, speed: emergencyStop },
    ['SEVERE_BRAKE', 'STOPPED_IN_LANE'],
  ],
  [
    'hard brake 80 → 55 km/h at 4.5 m/s²',
    'highway',
    { durationS: 20, speed: knots([0, 80], [10, 80], [11.54, 55], [20, 55]) },
    ['HARD_BRAKE'],
  ],
  [
    'GPS only, hard brake 80 → 55 km/h: hard, not severe',
    'highway',
    { durationS: 20, speed: knots([0, 80], [10, 80], [11.54, 55], [20, 55]), motion: false },
    ['HARD_BRAKE'],
  ],
  [
    'speed bump: 0.3 s jolt of 6 m/s², no GPS speed drop',
    'highway',
    { durationS: 20, speed: () => 60, jolt: (t) => (t > 10 && t < 10.3 ? 6 : 0) },
    [],
  ],
  [
    'toll plaza: full stop inside the suppression zone',
    'highway',
    { durationS: 40, speed: knots([0, 80], [10, 80], [14.4, 0], [40, 0]), suppressed: (t) => t >= 5 },
    [],
  ],
  [
    'gradual slowdown in traffic: 80 → 40 km/h over 30 s',
    'highway',
    { durationS: 45, speed: knots([0, 80], [10, 80], [40, 40], [45, 40]) },
    [],
  ],
  [
    'slow queue to a stop, no hard braking: stopped in lane only',
    'highway',
    { durationS: 45, speed: knots([0, 60], [5, 60], [25, 0], [45, 0]) },
    ['STOPPED_IN_LANE'],
  ],
  [
    'GPS accuracy 40 m: nothing is sent',
    'highway',
    { durationS: 40, speed: emergencyStop, accuracyM: 40 },
    [],
  ],
  [
    'not on a covered carriageway: nothing is sent',
    'highway',
    { durationS: 40, speed: emergencyStop, snapped: () => false },
    [],
  ],
  [
    'below 40 km/h on the highway profile: nothing is sent',
    'highway',
    { durationS: 40, speed: knots([0, 35], [10, 35], [11.6, 0], [40, 0]) },
    [],
  ],
  [
    'motion sensors unavailable: GPS speed drop alone still detects',
    'highway',
    { durationS: 20, speed: emergencyStop, motion: false },
    ['SEVERE_BRAKE'],
  ],
  [
    'two hard brakes 8 s apart: rate limit sends one',
    'highway',
    {
      durationS: 25,
      speed: knots([0, 90], [5, 90], [6.6, 65], [14, 65], [15.6, 40], [25, 40]),
    },
    ['HARD_BRAKE'],
  ],
  [
    'demo profile: 20 km/h stop in a private lot is detected',
    'demo',
    { durationS: 12, speed: knots([0, 20], [5, 20], [6.85, 0], [12, 0]) },
    ['HARD_BRAKE'],
  ],
  [
    'highway profile ignores the same 20 km/h stop',
    'highway',
    { durationS: 12, speed: knots([0, 20], [5, 20], [6.85, 0], [12, 0]) },
    [],
  ],
];

describe('brake detection (SPEC §4)', () => {
  it.each(cases)('%s', (_n, profile, scenario, expected) => {
    const events = detectAll(streams(scenario), profile);
    expect(events.map((e) => e.kind)).toEqual(expected);
  });

  it('an emergency stop is reported within 1.5 s of braking starting', () => {
    const [first] = detectAll(streams({ durationS: 20, speed: emergencyStop }), 'highway');
    expect(first!.t).toBeGreaterThan(10_000);
    expect(first!.t).toBeLessThan(11_500);
    expect(first!.speedKmh).toBeGreaterThan(40);
  });
});
