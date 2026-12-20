import { useEffect, useRef } from 'react';

const SPACING_M = 9;
const VIEW_M = 110;
/** Higher than a real driver's eye, so several rows of studs are visible below the text. */
const EYE_M = 4;
const HORIZON = 0.5;
const LANES_M = [-5.2, -1.75, 1.75, 5.2];

/** Road studs drifting towards the driver at the car's own speed: the app is working. */
export function Studs({ speedKmh, still }: { speedKmh: number; still: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const speed = useRef(speedKmh);
  useEffect(() => {
    speed.current = speedKmh;
  }, [speedKmh]);

  useEffect(() => {
    const el = canvas.current!;
    const g = el.getContext('2d')!;
    let offset = 0;
    let last = performance.now();
    let frame = 0;
    const draw = (now: number) => {
      const scale = Math.min(2, devicePixelRatio);
      const w = el.clientWidth * scale;
      const h = el.clientHeight * scale;
      if (el.width !== w || el.height !== h) {
        el.width = w;
        el.height = h;
      }
      if (!still) offset = (offset + (speed.current / 3.6) * ((now - last) / 1000)) % SPACING_M;
      last = now;
      g.clearRect(0, 0, w, h);
      const focal = h * 0.9;
      for (let d = VIEW_M - offset; d > 4; d -= SPACING_M) {
        const y = h * HORIZON + (EYE_M * focal) / d;
        if (y > h) continue;
        g.globalAlpha = Math.min(1, (1 - d / VIEW_M) ** 1.5 * 1.2);
        for (const lane of LANES_M) {
          const x = w / 2 + (lane * focal) / d;
          const r = Math.max(0.8 * scale, (0.07 * focal) / d);
          const glow = g.createRadialGradient(x, y, 0, x, y, r * 4);
          glow.addColorStop(0, '#F5F7F2');
          glow.addColorStop(0.25, 'rgba(245,247,242,0.75)');
          glow.addColorStop(1, 'rgba(245,247,242,0)');
          g.fillStyle = glow;
          g.fillRect(x - r * 4, y - r * 4, r * 8, r * 8);
        }
      }
      if (!still) frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [still]);

  return <canvas ref={canvas} className="dr-studs" aria-hidden="true" />;
}
