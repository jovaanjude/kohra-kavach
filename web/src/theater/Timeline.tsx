/**
 * Brake-light timeline (UI.md): a space-time diagram. x = distance behind the truck,
 * y = time; each car whose brake lights come on is a red tick. Without the network the
 * wave is a late, steep streak; with it, an early, shallow one.
 */
import { useEffect, useRef } from 'react';
import type { SimState } from '@kk/geo';
import { color } from '../design/tokens';
import { timelinePoint } from './math';

const RANGE_M = 2000;

export function Timeline({ sim, durationS, tick, title }: { sim: () => SimState; durationS: number; tick: number; title: string }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth;
    const h = cv.clientHeight;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
    }
    const g = cv.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);

    const padL = 44;
    const padR = 12;
    const padT = 8;
    const padB = 22;
    const pw = w - padL - padR;
    const ph = h - padT - padB;

    // Axes and labels (plain, sentence case).
    g.strokeStyle = color.fogVeil;
    g.lineWidth = 1;
    g.strokeRect(padL + 0.5, padT + 0.5, pw, ph);
    g.fillStyle = color.fogVeilText;
    g.font = '12px "Overpass Variable", sans-serif';
    g.textBaseline = 'top';
    g.textAlign = 'left';
    g.fillText('2 km behind', padL, padT + ph + 5);
    g.textAlign = 'right';
    g.fillText('Truck', padL + pw, padT + ph + 5);
    g.textAlign = 'center';
    g.fillText('Distance behind the truck', padL + pw / 2, padT + ph + 5);
    g.textAlign = 'right';
    g.textBaseline = 'middle';
    g.fillText('Time', padL - 6, padT + 6);
    for (const t of [30, 60, 90, 120].filter((t) => t <= durationS)) {
      g.fillText(`${t} s`, padL - 6, padT + (t / durationS) * ph);
    }

    const s = sim();
    const truckX = s.cars[s.triggerId]!.x;
    // "Now" line.
    const yNow = padT + Math.min(1, s.t / durationS) * ph;
    g.strokeStyle = color.fogVeil;
    g.setLineDash([3, 4]);
    g.beginPath();
    g.moveTo(padL, yNow + 0.5);
    g.lineTo(padL + pw, yNow + 0.5);
    g.stroke();
    g.setLineDash([]);

    g.fillStyle = color.reflectorRed;
    for (const e of s.brakeLights) {
      const p = timelinePoint(e, truckX, RANGE_M, durationS);
      if (p) g.fillRect(padL + p.u * pw - 1, padT + p.v * ph - 1, 3, 3);
    }
    // Collisions: bigger crosses.
    g.strokeStyle = color.reflectorRed;
    g.lineWidth = 2;
    for (const e of s.collisions) {
      const p = timelinePoint(e, truckX, RANGE_M, durationS);
      if (!p) continue;
      const x = padL + p.u * pw;
      const y = padT + p.v * ph;
      g.beginPath();
      g.moveTo(x - 4, y - 4);
      g.lineTo(x + 4, y + 4);
      g.moveTo(x + 4, y - 4);
      g.lineTo(x - 4, y + 4);
      g.stroke();
    }
  }, [sim, durationS, tick]);

  return <canvas ref={ref} className="kk-timeline" role="img" aria-label={title} />;
}
