import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import type { RoadFile } from '@kk/geo';
import { SIM } from '@kk/geo';
import { backendName, ghostToken, wsUrl } from '../config/ws';
import { LiveRun, liveText } from '../theater/live';
import { buildRoadFrame, type RoadFrame } from '../theater/math';
import { parseParams, SPEED_RANGE, VIS_RANGE, type TheaterParams } from '../theater/params';
import { PhysicsCard } from '../theater/PhysicsCard';
import { TheaterRunner } from '../theater/runner';
import { Pane, type Shot, type Which } from '../theater/Scene';
import { Timeline } from '../theater/Timeline';
import '../theater/theater.css';
import { useReducedMotion } from '../lib/useReducedMotion';

/** Load the real YEW-S geometry for the simulated stretch, origin at the breakdown truck. */
function useRoadFrame(): { rf: RoadFrame | null; road: RoadFile | null; error: string | null } {
  const [road, setRoad] = useState<RoadFile | null>(null);
  const [rf, setRf] = useState<RoadFrame | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    fetch('/roads/YEW-S.json')
      .then((r) => (r.ok ? (r.json() as Promise<RoadFile>) : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((road) => {
        const originCh = SIM.startChainageM + SIM.triggerXM;
        const o = road.points.find((p) => p[2] >= originCh)!;
        if (!alive) return;
        setRoad(road);
        setRf(buildRoadFrame(road, SIM.startChainageM - 1000, SIM.startChainageM + SIM.roadLengthM + 1000, [o[0], o[1]]));
      })
      .catch((e: unknown) => alive && setError(`Could not load the road: ${String(e)}`));
    return () => {
      alive = false;
    };
  }, []);
  return { rf, road, error };
}

function Counters({ runner, which, tick }: { runner: React.MutableRefObject<TheaterRunner>; which: Which; tick: number }) {
  void tick;
  const s = runner.current[which];
  const collisions = s.collisions.length;
  const warned = s.cars.filter((c) => c.warnedAt !== null);
  const leads = warned.map((c) => c.warnLeadS!).sort((a, b) => a - b);
  const median = leads.length ? leads[Math.floor((leads.length - 1) / 2)]! : null;
  return (
    <dl className="kk-counters">
      <div>
        <dt>Collisions</dt>
        <dd className={`num ${collisions > 0 ? 'kk-danger' : ''}`}>{collisions}</dd>
      </div>
      <div>
        <dt>Warned</dt>
        <dd className="num">{warned.length}</dd>
      </div>
      {which === 'on' && (
        <div>
          <dt>Typical warning time</dt>
          <dd className="num">{median === null ? '–' : `${Math.round(median)} s`}</dd>
        </div>
      )}
    </dl>
  );
}

export function Theater() {
  const [params, setParams] = useState<TheaterParams>(() => parseParams(window.location.search));
  const [physicsOpen, setPhysicsOpen] = useState(false);
  const [tick, setTick] = useState(0);
  const reducedMotion = useReducedMotion();
  const { rf, road, error } = useRoadFrame();
  // Lazy: `useRef(new TheaterRunner())` would build two simulations on every render.
  const runner = useRef<TheaterRunner>(null!);
  if (runner.current === null) {
    runner.current = new TheaterRunner({ seed: params.seed, visibilityM: params.visibilityM, v0Kmh: params.speedKmh });
  }

  // Live mode: one set of real connections per run. Replay changes `run`.
  const [run, setRun] = useState(0);
  const live = useRef<LiveRun | null>(null);
  const isLive = params.live && ghostToken !== undefined;
  useEffect(() => {
    if (!isLive || !road) return;
    const l = new LiveRun(wsUrl, ghostToken!, road, runner.current.on);
    live.current = l;
    return () => {
      l.close();
      live.current = null;
    };
  }, [isLive, road, run]);

  // Manual clock: expose a stepper for frame-perfect captures (only with ?clock=manual).
  useEffect(() => {
    if (params.clock !== 'manual') return;
    const w = window as unknown as { kkTheater?: { step: (n: number) => number; t: () => number } };
    w.kkTheater = {
      step: (n) => {
        const k = runner.current.step(n);
        setTick((x) => x + 1);
        return k;
      },
      t: () => runner.current.t,
    };
    return () => {
      delete w.kkTheater;
    };
  }, [params.clock]);

  // Drive both simulations on one clock; refresh the HTML overlay at 10 Hz.
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let lastUi = 0;
    const loop = (now: number) => {
      // In Live mode the clock waits for the cars to connect.
      const hold = isLive && (live.current?.holding ?? true);
      if (!hold) runner.current.advance((now - last) / 1000, params.clock);
      live.current?.update();
      last = now;
      if (now - lastUi > 100) {
        lastUi = now;
        setTick((t) => t + 1);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [params.clock, isLive]);

  const restart = useCallback((next: TheaterParams) => {
    setParams(next);
    runner.current.reset({ seed: next.seed, visibilityM: next.visibilityM, v0Kmh: next.speedKmh });
    setRun((n) => n + 1);
    const q = new URLSearchParams(window.location.search);
    q.set('vis', String(next.visibilityM));
    q.set('speed', String(next.speedKmh));
    q.set('shot', next.shot);
    if (next.live) q.set('net', 'live');
    else q.delete('net');
    window.history.replaceState(null, '', `?${q.toString()}`);
  }, []);

  const t = runner.current.t;
  const panes: { which: Which; title: string }[] = [
    { which: 'off' as const, title: 'Without Kohra Kavach' },
    { which: 'on' as const, title: 'With Kohra Kavach' },
  ].filter((p) => params.pane === 'both' || params.pane === p.which);

  return (
    <div className="kk-theater">
      <header className="kk-theater-top">
        <Link to="/" className="kk-home">
          Kohra Kavach
        </Link>
        <span className="kk-tag">Simulation</span>
        {isLive && live.current && (
          <span className="num kk-live" role="status">
            {liveText(live.current.status, backendName)}
          </span>
        )}
        <span className="num kk-clock" aria-live="off">
          {t < SIM.triggerAtS ? `Truck breaks down in ${Math.ceil(SIM.triggerAtS - t)} s` : `t = ${t.toFixed(0)} s`}
        </span>
      </header>

      <main className={`kk-panes kk-panes-${panes.length}`}>
        {error && <p role="alert">{error}</p>}
        {panes.map((p) => (
          <section key={p.which} className="kk-pane" aria-label={p.title}>
            <h2 className="kk-pane-title">{p.title}</h2>
            <div className="kk-canvas">
              {rf && (
                <Pane
                  runner={runner}
                  which={p.which}
                  rf={rf}
                  shot={params.shot}
                  visibilityM={params.visibilityM}
                  reducedMotion={reducedMotion}
                  label={`${p.title}: 3D view of traffic in fog`}
                />
              )}
            </div>
            <Counters runner={runner} which={p.which} tick={tick} />
            <Timeline
              sim={p.which === 'off' ? () => runner.current.off : () => runner.current.on}
              durationS={runner.current.durationS}
              tick={tick}
              title={`${p.title}: brake lights over time and distance`}
            />
          </section>
        ))}
      </main>

      <footer className="kk-controls">
        <button type="button" className="kk-btn" onClick={() => restart(params)}>
          ▶ Replay
        </button>
        <label className="kk-slider">
          <span>Visibility</span>
          <input
            type="range"
            min={VIS_RANGE.min}
            max={VIS_RANGE.max}
            step={VIS_RANGE.step}
            value={params.visibilityM}
            onChange={(e) => restart({ ...params, visibilityM: Number(e.target.value) })}
          />
          <span className="num">{params.visibilityM} m</span>
        </label>
        <label className="kk-slider">
          <span>Speed</span>
          <input
            type="range"
            min={SPEED_RANGE.min}
            max={SPEED_RANGE.max}
            step={SPEED_RANGE.step}
            value={params.speedKmh}
            onChange={(e) => restart({ ...params, speedKmh: Number(e.target.value) })}
          />
          <span className="num">{params.speedKmh} km/h</span>
        </label>
        <fieldset className="kk-toggle">
          <legend>Camera</legend>
          {(['drone', 'chase'] as Shot[]).map((s) => (
            <label key={s}>
              <input type="radio" name="shot" checked={params.shot === s} onChange={() => restart({ ...params, shot: s })} />
              {s === 'drone' ? 'From above' : 'Behind a driver'}
            </label>
          ))}
        </fieldset>
        <fieldset className="kk-toggle">
          <legend>Network</legend>
          <label>
            <input type="radio" name="mode" checked={!isLive} onChange={() => restart({ ...params, live: false })} />
            Simulated
          </label>
          <label title={ghostToken ? undefined : 'Available once the backend is deployed'}>
            <input
              type="radio"
              name="mode"
              disabled={!ghostToken}
              checked={isLive}
              onChange={() => restart({ ...params, live: true })}
            />
            Live via AWS
          </label>
        </fieldset>
        <button type="button" className="kk-btn kk-btn-text" onClick={() => setPhysicsOpen(true)}>
          Why pile-ups happen
        </button>
      </footer>

      <PhysicsCard
        open={physicsOpen}
        onClose={() => setPhysicsOpen(false)}
        speedKmh={params.speedKmh}
        visibilityM={params.visibilityM}
      />
    </div>
  );
}
