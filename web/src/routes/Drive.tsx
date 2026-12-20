import {
  allPhraseKeys,
  buildSnapIndex,
  getProfile,
  signText,
  type LangPref,
  type RoadFile,
  type SnapIndex,
} from '@kk/geo';
import { useEffect, useReducer, useRef, useState } from 'react';
import { wsUrl } from '../config/ws';
import { DriveEngine } from '../drive/engine';
import { Sign } from '../drive/Sign';
import { Connection } from '../drive/socket';
import { onVirtualRoad, phoneSource, SimulatedCar, simulatedSource, type Source } from '../drive/sources';
import { Studs } from '../drive/Studs';
import { Voice } from '../drive/voice';
import { useReducedMotion } from '../lib/useReducedMotion';
import '../drive/drive.css';

const ROADS = ['YEW-S', 'YEW-N', 'EPE-S', 'EPE-N'];
/** m on YEW-S: open road, clear of tolls and interchanges. */
const DEMO_START_M = 46_000;
const LOT_GAP_M = 300;

/**
 * `?sim=1&km=46&speed=75&road=YEW-S` drives a simulated car.
 * `?lot=front` / `?lot=back` is for two phones in a closed lot.
 */
function readOptions() {
  const q = new URLSearchParams(location.search);
  const num = (k: string, fallback: number, min: number, max: number) => {
    const v = Number(q.get(k) ?? NaN);
    return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
  };
  const lot = q.get('lot');
  return {
    sim: q.get('sim') === '1',
    lot: lot === 'front' || lot === 'back' ? lot : null,
    road: ROADS.includes(q.get('road') ?? '') ? q.get('road')! : 'YEW-S',
    startM: num('km', DEMO_START_M / 1000, 0, 165) * 1000,
    speedKmh: num('speed', 75, 10, 120),
    testBrake: q.get('dev') === '1',
  };
}

async function loadRoads(): Promise<SnapIndex> {
  return buildSnapIndex(
    await Promise.all(ROADS.map((id) => fetch(`/roads/${id}.json`).then((r) => r.json() as Promise<RoadFile>))),
  );
}

type Options = ReturnType<typeof readOptions>;
type Session = { engine: DriveEngine; stop: () => void; brake?: () => void };

function startSession(
  index: SnapIndex,
  pref: LangPref,
  o: Options,
  changed: () => void,
  onError: (m: string) => void,
): Session {
  const demo = o.sim || o.lot !== null;
  const voice = new Voice(pref);
  voice.preload(allPhraseKeys());
  const profile = demo ? 'demo' : 'highway';
  const url = `${wsUrl}?role=driver&lang=${encodeURIComponent(pref)}&profile=${profile}`;

  let connection: Connection | null = null;
  const engine = new DriveEngine({
    index,
    // The simulated car drives at highway speed, so it uses the highway rules.
    profile: getProfile(o.lot ? 'demo' : 'highway'),
    deviceId: crypto.randomUUID(),
    send: (m) => connection?.send(m) ?? false,
    speak: (key) => void voice.say(key),
    changed,
  });
  connection = new Connection(url, {
    status: (open) => engine.setOnline(open, Date.now()),
    message: (m) => engine.onMessage(m, Date.now()),
  });

  const road = index.byId.get(o.road)!;
  let source: Source;
  if (o.sim) {
    source = simulatedSource(
      new SimulatedCar(road, o.startM, o.speedKmh),
      (f) => engine.onFix(f),
      () => engine.state.sign !== null,
    );
  } else {
    const start = o.startM - (o.lot === 'back' ? LOT_GAP_M : 0);
    source = phoneSource(o.lot ? onVirtualRoad(road, start, (f) => engine.onFix(f)) : (f) => engine.onFix(f), onError);
  }

  const onDeviceMotion = (e: DeviceMotionEvent) => {
    const a = e.accelerationIncludingGravity;
    if (a && a.x !== null && a.y !== null && a.z !== null) {
      engine.onAcceleration({ x: a.x, y: a.y, z: a.z }, Date.now());
    }
  };
  if (!o.sim) window.addEventListener('devicemotion', onDeviceMotion);

  let lock: { release: () => Promise<void> } | null = null;
  const keepAwake = () =>
    navigator.wakeLock?.request('screen').then(
      (l) => {
        lock = l;
      },
      () => undefined,
    );
  void keepAwake();
  let wasHidden = false;
  const onVisibility = () => {
    if (document.hidden) {
      wasHidden = true;
    } else if (wasHidden) {
      wasHidden = false;
      void keepAwake();
      if (!o.sim) {
        onError('Kohra Kavach paused while the app was in the background. It is on again.');
        void voice.say('online');
      }
    }
  };
  document.addEventListener('visibilitychange', onVisibility);

  const timer = setInterval(() => engine.tick(Date.now()), 200);
  void voice.say('online');

  return {
    engine,
    brake: source.brake,
    stop: () => {
      clearInterval(timer);
      source.stop();
      connection.close();
      voice.close();
      window.removeEventListener('devicemotion', onDeviceMotion);
      document.removeEventListener('visibilitychange', onVisibility);
      void lock?.release();
    },
  };
}

/** iOS asks for motion access, and only from a tap. Elsewhere it is simply available. */
async function askForMotion(): Promise<boolean> {
  const api = globalThis.DeviceMotionEvent as unknown as { requestPermission?: () => Promise<string> } | undefined;
  if (!api?.requestPermission) return true;
  return api.requestPermission().then(
    (r) => r === 'granted',
    () => false,
  );
}

const LANGUAGES: { pref: LangPref; title: string; sample: string; lang: string }[] = [
  { pref: 'hi+en', title: 'हिंदी + English', sample: 'धीरे चलें / Slow down', lang: 'hi' },
  { pref: 'en', title: 'English only', sample: 'Slow down', lang: 'en' },
  { pref: 'hi', title: 'सिर्फ़ हिंदी', sample: 'धीरे चलें', lang: 'hi' },
];

export function Drive() {
  const [options, setOptions] = useState(readOptions);
  const [pref, setPref] = useState<LangPref | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const roads = useRef<Promise<SnapIndex> | null>(null);
  const reducedMotion = useReducedMotion();

  useEffect(() => () => session?.stop(), [session]);

  if (!pref) {
    return (
      <main className="dr">
        <div className="dr-setup">
          <h1>Choose your language</h1>
          {LANGUAGES.map((l) => (
            <button key={l.pref} className="dr-choice" lang={l.lang} onClick={() => setPref(l.pref)}>
              {l.title}
              <span>{l.sample}</span>
            </button>
          ))}
        </div>
      </main>
    );
  }

  if (!session) {
    const start = async (o: Options) => {
      setStarting(true);
      setOptions(o);
      // Both must be asked for during the tap itself.
      const motion = o.sim ? Promise.resolve(true) : askForMotion();
      const index = (roads.current ??= loadRoads());
      try {
        const ready = await index;
        if (!(await motion)) setNotice('Motion is off, so hard braking is noticed from GPS speed only.');
        setSession(startSession(ready, pref, o, refresh, setNotice));
      } catch {
        roads.current = null;
        setNotice('Could not load the road map. Check your connection, then tap Start again.');
      }
      setStarting(false);
    };
    return (
      <main className="dr">
        <div className="dr-setup">
          <h1>Mount your phone, then tap Start</h1>
          <p>You won't need to touch it again. Warnings are spoken.</p>
          <ul>
            <li>
              Location<span>To know which side of the expressway you are on</span>
            </li>
            <li>
              Motion<span>To notice hard braking</span>
            </li>
            <li>
              Charger<span>The screen stays on while you drive</span>
            </li>
          </ul>
          {notice && <p role="alert">{notice}</p>}
          <button className="dr-primary" disabled={starting} onClick={() => void start(options)}>
            {starting ? 'Starting' : options.sim ? 'Start simulated drive' : 'Start'}
          </button>
          {!options.sim && !options.lot && (
            <button className="dr-choice" disabled={starting} onClick={() => void start({ ...options, sim: true })}>
              Not in a car?
              <span>Try a simulated drive on the Yamuna Expressway</span>
            </button>
          )}
        </div>
      </main>
    );
  }

  const s = session.engine.state;
  const speed = Math.round(s.speedKmh ?? 0);
  const road = s.roadName === undefined ? 'Finding your road' : (s.roadName ?? 'Not on a covered expressway');
  const spoken = s.sign && signText(s.sign.level, pref);
  return (
    <main className="dr">
      <Studs speedKmh={s.roadName ? speed : 0} still={reducedMotion} />
      <div className="dr-tags">
        {options.sim && <span className="dr-tag">Simulated drive</span>}
        {options.lot && <span className="dr-tag">Demo thresholds</span>}
      </div>
      {s.sign ? (
        <>
          {s.sign.level === 'DANGER' && <div className="dr-strip" />}
          <div className="dr-gantry" key={s.sign.hazardId}>
            <Sign level={s.sign.level} distanceM={s.sign.distanceM} pref={pref} />
            <p className="dr-ahead num">Ahead on your side{' \u00b7 '}
              {speed} km/h</p>
          </div>
        </>
      ) : (
        <div className="dr-calm">
          <h1>Kohra Kavach is on</h1>
          <p>{road}</p>
          <p className="num">{speed} km/h</p>
          <p className="dr-status">
            {s.reported ? 'Hard braking noticed and reported' : s.online ? 'Connected' : 'Reconnecting'}
          </p>
        </div>
      )}
      {/* Announced once per hazard and level, not on every metre. */}
      <div className="dr-sr" role="alert">
        {spoken && `${spoken.message}. ${spoken.instruction}.`}
      </div>
      {notice && <p className="dr-note">{notice}</p>}
      {options.sim && options.testBrake && (
        <div className="dr-controls">
          <button onClick={() => session.brake?.()}>Test brake</button>
        </div>
      )}
    </main>
  );
}
