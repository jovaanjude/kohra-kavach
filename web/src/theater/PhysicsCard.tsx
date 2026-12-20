/** "Why pile-ups happen": stopping distance against fog visibility (SPEC §1). */
import { useEffect, useRef } from 'react';
import { stoppingDistance } from './math';

export function PhysicsCard({ open, onClose, speedKmh, visibilityM }: { open: boolean; onClose: () => void; speedKmh: number; visibilityM: number }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  const s = stoppingDistance(speedKmh);
  const max = Math.max(s.totalM, visibilityM) * 1.1;
  const pct = (m: number) => `${(m / max) * 100}%`;
  const eyesS = visibilityM / (speedKmh / 3.6);

  return (
    <dialog ref={ref} className="kk-physics" onClose={onClose} aria-labelledby="kk-physics-title">
      <h2 id="kk-physics-title">Why pile-ups happen</h2>
      <p>
        At <span className="num">{speedKmh} km/h</span> a driver needs about{' '}
        <strong className="num">{Math.round(s.totalM)} m</strong> to stop:{' '}
        <span className="num">{Math.round(s.reactionM)} m</span> before the foot reaches the brake (1.5 s) and{' '}
        <span className="num">{Math.round(s.brakingM)} m</span> of braking (7 m/s²).
      </p>
      <div className="kk-bars" aria-hidden>
        <div className="kk-bar-row">
          <span>Stopping distance</span>
          <div className="kk-bar kk-bar-stop" style={{ width: pct(s.totalM) }}>
            <span className="num">{Math.round(s.totalM)} m</span>
          </div>
        </div>
        <div className="kk-bar-row">
          <span>What you can see</span>
          <div className="kk-bar kk-bar-see" style={{ width: pct(visibilityM) }}>
            <span className="num">{visibilityM} m</span>
          </div>
        </div>
      </div>
      <p>
        In fog with <span className="num">{visibilityM} m</span> visibility your eyes give you{' '}
        <strong className="num">{eyesS.toFixed(1)} s</strong>. A warning from the cars ahead, 800 m away, gives you{' '}
        <strong className="num">{Math.round(800 / (speedKmh / 3.6))} s</strong>.
      </p>
      <form method="dialog">
        <button type="submit" className="kk-btn">
          Close
        </button>
      </form>
    </dialog>
  );
}
