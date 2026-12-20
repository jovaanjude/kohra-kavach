# Detection replay traces

Recordings from real low-speed tests (private lot, passenger holding the phone).
Every file here must keep producing the same events; `test/replay.test.ts` checks them.

Format (`<date>-<what>.json`):

```json
{
  "description": "Lot test, 20 km/h stop, phone in vent mount",
  "profile": "demo",
  "gps": [{ "t": 0, "speedKmh": 19.6, "accuracyM": 6, "snapped": true, "suppressed": false }],
  "motion": [{ "t": 0, "decelMs2": 0.1 }],
  "expected": ["HARD_BRAKE"]
}
```

`motion` is the longitudinal deceleration after `motionStep` (packages/geo/src/motion.ts),
as logged by Driver Mode's recorder (`?dev=1`). Times are milliseconds from the start.
