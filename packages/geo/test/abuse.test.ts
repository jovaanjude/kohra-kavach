import { describe, expect, it } from 'vitest';
import { hasProofOfMovement, isPlausibleJump, rateLimitOk, resnapAgrees, type PositionLog } from '../src/abuse';

const T = 1_766_217_000_000;

describe('rate limit: 3 reports per 5 minutes', () => {
  it.each<[number[], boolean]>([
    [[], true],
    [[T - 60_000, T - 30_000], true],
    [[T - 200_000, T - 60_000, T - 30_000], false],
    [[T - 400_000, T - 350_000, T - 30_000], true],
  ])('%j → %s', (prev, ok) => expect(rateLimitOk(prev, T)).toBe(ok));
});

describe('proof of movement (SPEC §14)', () => {
  const log = (cwy: string, ...pts: [number, number][]): PositionLog[] =>
    pts.map(([dtS, ch]) => ({ carriagewayId: cwy, chainage: ch, ts: T + dtS * 1000 }));

  it.each<[string, PositionLog[], boolean]>([
    ['3 positions at 75 km/h', log('YEW-S', [-30, 1000], [-20, 1208], [-10, 1416]), true],
    ['3 positions at 20 km/h (demo)', log('YEW-S', [-30, 100], [-20, 156], [-10, 211]), true],
    ['only 2 positions', log('YEW-S', [-20, 1000], [-10, 1208]), false],
    ['positions older than 2 minutes', log('YEW-S', [-200, 1000], [-190, 1208], [-180, 1416]), false],
    ['other carriageway', log('YEW-N', [-30, 1000], [-20, 1208], [-10, 1416]), false],
    ['teleporting (5 km in 10 s)', log('YEW-S', [-30, 1000], [-20, 6000], [-10, 6200]), false],
    ['driving backwards', log('YEW-S', [-30, 2000], [-20, 1800], [-10, 1600]), false],
    ['GPS jitter of 10 m backwards is tolerated', log('YEW-S', [-30, 1000], [-20, 990], [-10, 1100]), true],
  ])('%s → %s', (_n, l, ok) => expect(hasProofOfMovement(l, 'YEW-S', T)).toBe(ok));
});

describe('spoofing and re-snap checks', () => {
  it('rejects jumps faster than 150 m/s', () => {
    const a = { lon: 77.6, lat: 28.2, ts: T };
    expect(isPlausibleJump(null, a)).toBe(true);
    expect(isPlausibleJump(a, { lon: 77.6, lat: 28.201, ts: T + 1000 })).toBe(true); // 111 m/s
    expect(isPlausibleJump(a, { lon: 77.6, lat: 28.21, ts: T + 1000 })).toBe(false); // 1.1 km/s
  });

  it('server snap must match the claimed carriageway within 100 m', () => {
    const claim = { carriagewayId: 'YEW-S', chainage: 18240 };
    expect(resnapAgrees(claim, { carriagewayId: 'YEW-S', chainage: 18300 })).toBe(true);
    expect(resnapAgrees(claim, { carriagewayId: 'YEW-S', chainage: 18400 })).toBe(false);
    expect(resnapAgrees(claim, { carriagewayId: 'YEW-N', chainage: 18240 })).toBe(false);
    expect(resnapAgrees(claim, null)).toBe(false);
  });
});
