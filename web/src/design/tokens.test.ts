import { describe, expect, it } from 'vitest';
import { color } from './tokens';

function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!;
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

// [foreground, background, minimum ratio, where it is used]
const pairs: [string, string, number, string][] = [
  [color.mist, color.fogNight, 4.5, 'primary text, night'],
  [color.fogVeilText, color.fogNight, 4.5, 'muted text, night'],
  [color.studWhite, color.signGreen, 4.5, 'sign board text'],
  [color.sodium, color.fogNight, 3, 'focus ring / large highlight, night'],
  [color.reflectorRed, color.fogNight, 3, 'large hazard counters only (≥ 24 px)'],
  [color.dayInk, color.dayPaper, 4.5, 'primary text, day'],
  [color.dayInkMuted, color.dayPaper, 4.5, 'muted text, day'],
  [color.sodiumDay, color.dayPaper, 3, 'focus ring, day'],
];

describe('colour contrast (WCAG AA)', () => {
  it.each(pairs)('%s on %s ≥ %d (%s)', (fg, bg, min) => {
    expect(contrast(fg, bg)).toBeGreaterThanOrEqual(min);
  });

  it('documents that fog-veil is not a text colour', () => {
    expect(contrast(color.fogVeil, color.fogNight)).toBeLessThan(3);
  });
});
