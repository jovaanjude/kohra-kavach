/**
 * Keeps three kinds of traffic apart in the same tables, so a simulated or
 * low-threshold hazard can never reach a driver on the real expressway:
 *   ''          real drivers (highway profile)
 *   'demo'      phones using the demo thresholds in a closed lot
 *   'sim-<run>' one Fog Theater Live run; runs do not see each other either
 * Partition keys are `<realm>:<carriagewayId>`, or the plain id for real drivers.
 */
export type Source = 'live' | 'demo' | 'sim';

export const keyFor = (realm: string, carriagewayId: string) => (realm ? `${realm}:${carriagewayId}` : carriagewayId);

export const carriagewayOf = (key: string) => key.slice(key.indexOf(':') + 1);

export function sourceOf(realm: string): Source {
  if (realm === 'demo') return 'demo';
  return realm.startsWith('sim-') ? 'sim' : 'live';
}
