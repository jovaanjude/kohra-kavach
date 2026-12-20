/** Fog Theater URL parameters, so every take is repeatable (?seed=2612&shot=drone&vis=30). */
import { SIM } from '@kk/geo';
import type { ClockMode } from './runner';
import type { Shot } from './Scene';

export type PaneMode = 'both' | 'off' | 'on';

export interface TheaterParams {
  seed: number;
  shot: Shot;
  visibilityM: number;
  speedKmh: number;
  clock: ClockMode;
  pane: PaneMode;
  /** send the truck's brake through the real backend */
  live: boolean;
}

export const VIS_RANGE = { min: 20, max: 200, step: 5 } as const;
export const SPEED_RANGE = { min: 50, max: 120, step: 5 } as const;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function num(q: URLSearchParams, key: string): number | null {
  const raw = q.get(key);
  if (raw === null || raw.trim() === '') return null;
  const v = Number(raw);
  return Number.isFinite(v) ? v : null;
}

export function parseParams(search: string): TheaterParams {
  const q = new URLSearchParams(search);
  const shot = q.get('shot');
  const pane = q.get('pane');
  return {
    seed: Math.trunc(num(q, 'seed') ?? SIM.seed),
    shot: shot === 'chase' ? 'chase' : 'drone',
    visibilityM: clamp(num(q, 'vis') ?? SIM.visibilityM, VIS_RANGE.min, VIS_RANGE.max),
    speedKmh: clamp(num(q, 'speed') ?? SIM.v0Kmh, SPEED_RANGE.min, SPEED_RANGE.max),
    clock: q.get('clock') === 'fixed' ? 'fixed' : q.get('clock') === 'manual' ? 'manual' : 'realtime',
    pane: pane === 'off' || pane === 'on' ? pane : 'both',
    live: q.get('net') === 'live',
  };
}
