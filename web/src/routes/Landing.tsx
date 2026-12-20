import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useReducedMotion } from '../lib/useReducedMotion';
import { stoppingDistance } from '../theater/math';
import '../design/sign.css';
import './landing.css';

const SPEED_KMH = 75;
const SEE_M = 30;
const STOP_M = Math.round(stoppingDistance(SPEED_KMH).totalM);
const SIGN_FROM_M = 800;
const SIGN_TO_M = 200;

/** The sign counts down in 10 m steps at the speed a car would really cover them. */
function useCountdown(run: boolean) {
  const [metres, setMetres] = useState(SIGN_FROM_M);
  useEffect(() => {
    if (!run) return;
    const stepMs = (10 / (SPEED_KMH / 3.6)) * 1000;
    const id = setInterval(() => setMetres((m) => (m <= SIGN_TO_M ? SIGN_FROM_M : m - 10)), stepMs);
    return () => clearInterval(id);
  }, [run]);
  return run ? metres : SIGN_FROM_M;
}

/** px per metre, and where the car's front bumper is, in the stopping-distance drawing */
const PX = 14;
const CAR_FRONT = 170;

function StoppingDistance() {
  const see = SEE_M * PX;
  const stop = STOP_M * PX;
  return (
    <svg
      className="ld-diagram ld-stopping"
      viewBox="0 0 1200 400"
      role="img"
      aria-label={`At ${SPEED_KMH} km/h you need ${STOP_M} m to stop, but in dense fog you can see only ${SEE_M} m. A stopped truck appears too late.`}
    >
      <defs>
        <linearGradient id="ld-fog">
          <stop offset="0" stopColor="#E9ECEA" stopOpacity="0" />
          <stop offset="0.35" stopColor="#E9ECEA" stopOpacity="0.72" />
          <stop offset="1" stopColor="#E9ECEA" stopOpacity="0.95" />
        </linearGradient>
        <linearGradient id="ld-beam">
          <stop offset="0" stopColor="#F0A23B" stopOpacity="0.75" />
          <stop offset="1" stopColor="#F0A23B" stopOpacity="0" />
        </linearGradient>
      </defs>
      <rect y="172" width="1200" height="54" fill="#232B30" />
      <path d="M0 199H1200" stroke="#F5F7F2" strokeWidth="5" strokeDasharray="44 34" />
      <path d={`M${CAR_FRONT - 4} 140L${CAR_FRONT + see} 112V184L${CAR_FRONT - 4} 154Z`} fill="url(#ld-beam)" />
      {/* the car */}
      <path d="M22 168V138Q24 128 40 126L62 98Q66 92 76 92H112Q122 92 128 98L146 124L164 130Q170 133 170 142V168Z" fill="#0B6E4F" />
      <path d="M58 124L74 102H92V124ZM100 124V102H112Q118 102 122 106L134 124Z" fill="#D3DAD7" />
      <circle cx="56" cy="168" r="17" fill="#1E2528" />
      <circle cx="136" cy="168" r="17" fill="#1E2528" />
      <circle cx="56" cy="168" r="7" fill="#D3DAD7" />
      <circle cx="136" cy="168" r="7" fill="#D3DAD7" />
      {/* the stopped truck, just past what the driver can see */}
      <g transform={`translate(${CAR_FRONT + see + 12} 0)`}>
        <rect y="48" width="176" height="112" rx="4" fill="#5E6B70" />
        <path d="M184 160V82H222L246 118V160Z" fill="#4F5B60" />
        <circle cx="40" cy="166" r="18" fill="#1E2528" />
        <circle cx="86" cy="166" r="18" fill="#1E2528" />
        <circle cx="212" cy="166" r="18" fill="#1E2528" />
      </g>
      <rect x={CAR_FRONT + see - 170} width={1200 - (CAR_FRONT + see - 170)} height="226" fill="url(#ld-fog)" />
      <rect x={CAR_FRONT + see + 8} y="128" width="11" height="22" rx="2" fill="#E03A2F" />

      <rect x={CAR_FRONT} y="250" width={see} height="58" fill="#F0A23B" />
      <text x={CAR_FRONT + 18} y="289" fontSize="30" fontWeight="800" fill="#1E2528">
        You can see {SEE_M} m
      </text>
      <rect x={CAR_FRONT} y="322" width={stop} height="58" fill="#1E2528" />
      <text x={CAR_FRONT + 18} y="361" fontSize="30" fontWeight="800" fill="#F5F7F2">
        You need {STOP_M} m to stop
      </text>
      <path d={`M${CAR_FRONT + see} 226V322`} stroke="#1E2528" strokeWidth="3" strokeDasharray="8 7" />
    </svg>
  );
}

type Role = 'behind' | 'braking' | 'other';

/** A car seen from above, driving to the right. */
function Car({ x, y, role, braked, flip, colour }: { x: number; y: number; role: Role; braked: boolean; flip?: boolean; colour: string }) {
  const warned = role === 'behind' && braked;
  const label = !braked ? '' : role === 'behind' ? 'Warned' : role === 'braking' ? 'Brakes hard' : 'Not warned';
  return (
    <g transform={`translate(${x} ${y})`}>
      {warned && <ellipse cx="46" cy="22" rx="76" ry="42" fill="#0B6E4F" />}
      <g transform={flip ? 'rotate(180 46 22)' : undefined}>
        <path d="M92 8L190 -14V58L92 36Z" fill="url(#ld-head)" />
        <rect width="92" height="44" rx="11" fill={colour} />
        <path d="M60 6Q72 22 60 38L50 34V10ZM14 8L24 11V33L14 36Z" fill="#232B30" />
        {role === 'braking' && braked && (
          <>
            <circle cx="0" cy="22" r="44" fill="url(#ld-red)" />
            <rect x="-3" y="3" width="8" height="13" rx="2" fill="#E03A2F" />
            <rect x="-3" y="28" width="8" height="13" rx="2" fill="#E03A2F" />
          </>
        )}
      </g>
      {label && (
        <text x="46" y={flip ? 92 : -32} fontSize="25" fontWeight="700" fill="#F5F7F2" textAnchor="middle">
          {label}
        </text>
      )}
    </g>
  );
}

function BrakeDemo() {
  const [braked, setBraked] = useState(false);
  const audio = useRef<HTMLAudioElement | null>(null);
  const road = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // On a phone the drawing is wider than the screen: start at the car that brakes.
    const el = road.current;
    if (el) el.scrollLeft = (el.scrollWidth - el.clientWidth) * 0.55;
    return () => audio.current?.pause();
  }, []);

  const speak = (lang: 'hi' | 'en') => {
    audio.current?.pause();
    audio.current = new Audio(`/voice/${lang}/brake_800.mp3`);
    audio.current.play().catch(() => undefined);
  };

  return (
    <div>
      <div className="ld-scroll" ref={road}>
        <svg className={`ld-diagram ld-road${braked ? ' is-braked' : ''}`} viewBox="0 0 1200 400" role="img" aria-label="Two sides of an expressway seen from above. Three cars follow a car that can brake, one car is ahead of it, and two cars drive the other way.">
          <defs>
            <linearGradient id="ld-head">
              <stop offset="0" stopColor="#F5F7F2" stopOpacity="0.5" />
              <stop offset="1" stopColor="#F5F7F2" stopOpacity="0" />
            </linearGradient>
            <radialGradient id="ld-red">
              <stop offset="0" stopColor="#E03A2F" stopOpacity="0.85" />
              <stop offset="1" stopColor="#E03A2F" stopOpacity="0" />
            </radialGradient>
          </defs>
          <rect y="20" width="1200" height="160" fill="#39444A" />
          <rect y="220" width="1200" height="160" fill="#39444A" />
          <path d="M0 28H1200M0 172H1200M0 228H1200M0 372H1200" stroke="#F5F7F2" strokeWidth="4" />
          <path className="ld-dash" d="M-120 146H1320" stroke="#F5F7F2" strokeWidth="4" strokeDasharray="60 60" />
          <path className="ld-dash ld-dash-back" d="M-120 254H1320" stroke="#F5F7F2" strokeWidth="4" strokeDasharray="60 60" />
          <text x="20" y="206" fontSize="23" fontWeight="600" fill="#D3DAD7">To Agra →</text>
          <text x="1180" y="206" fontSize="23" fontWeight="600" fill="#D3DAD7" textAnchor="end">← To Noida</text>
          <Car x={70} y={88} role="behind" braked={braked} colour="#D3DAD7" />
          <Car x={290} y={88} role="behind" braked={braked} colour="#F0A23B" />
          <Car x={510} y={88} role="behind" braked={braked} colour="#D3DAD7" />
          <Car x={760} y={88} role="braking" braked={braked} colour="#F5F7F2" />
          <Car x={1030} y={88} role="other" braked={braked} colour="#8E9A9E" />
          <Car x={250} y={270} role="other" braked={braked} flip colour="#8E9A9E" />
          <Car x={800} y={270} role="other" braked={braked} flip colour="#8E9A9E" />
        </svg>
      </div>
      <div className="ld-actions">
        <button type="button" className="ld-primary" onClick={() => setBraked((b) => !b)}>
          {braked ? 'Drive again' : 'Brake hard'}
        </button>
        <button type="button" onClick={() => speak('hi')}>
          Hear it in Hindi
        </button>
        <button type="button" onClick={() => speak('en')}>
          Hear it in English
        </button>
      </div>
      <p className="ld-status" role="status">
        {braked
          ? 'The three cars behind are warned. The car ahead and the other side of the road hear nothing.'
          : 'Press the brake and see who gets the warning.'}
      </p>
    </div>
  );
}

const ROUTE = [
  ['API Gateway', 'Holds a live connection to every phone'],
  ['Lambda', 'Checks the brake report and finds the cars behind'],
  ['DynamoDB', 'Knows which stretch of road each car is on'],
  ['Polly', 'Recorded the Hindi and English voice in advance'],
  ['S3 and CloudFront', 'Serve the app, road maps and voice'],
] as const;

export function Landing() {
  const reducedMotion = useReducedMotion();
  const metres = useCountdown(!reducedMotion);
  return (
    <div className="ld">
      <header className="ld-hero">
        {reducedMotion ? (
          <img src="/hero/fog.jpg" alt="" />
        ) : (
          <video autoPlay muted loop playsInline poster="/hero/fog.jpg" aria-hidden="true">
            <source src="/hero/fog.webm" type="video/webm" />
            <source src="/hero/fog.mp4" type="video/mp4" />
          </video>
        )}
        <p className="ld-brand">Kohra Kavach</p>
        <div className="ld-lead">
          <h1>Know before you can see.</h1>
          <p>Your phone warns you when traffic ahead brakes in fog, before you can see it.</p>
          <div className="ld-actions">
            <Link className="ld-primary" to="/theater">
              Watch the fog simulation
            </Link>
            <Link to="/drive">Try Driver Mode</Link>
          </div>
        </div>
        <div className="kk-sign" aria-hidden="true">
          <span>Braking ahead</span>
          <strong className="num">{metres} m</strong>
          <span lang="hi">धीरे चलें</span>
        </div>
        <span className="ld-tag">Simulation</span>
      </header>

      <main>
        <section className="ld-day">
          <h2>In fog, you see the truck too late</h2>
          <p>
            At {SPEED_KMH} km/h, {SEE_M} metres of visibility is about a second and a half. A warning from 800 metres
            away gives you about 38 seconds.
          </p>
          <div className="ld-scroll">
            <StoppingDistance />
          </div>
        </section>

        <section>
          <h2>One car brakes. Every car behind it knows.</h2>
          <p>
            The phone in the braking car notices it. The warning goes to app users driving towards the danger on the
            same side, spoken aloud, so nobody has to touch a screen.
          </p>
          <BrakeDemo />
        </section>

        <section className="ld-compare" aria-labelledby="ld-compare-title">
          <h2 id="ld-compare-title">Same road, same fog, same truck</h2>
          <div className="ld-panes">
            <figure>
              <img src="/hero/without.jpg" alt="Simulation without warnings: cars piled up behind a stopped truck" loading="lazy" />
              <figcaption>
                <strong className="ld-hazard">18</strong> collisions without Kohra Kavach
              </figcaption>
            </figure>
            <figure>
              <img src="/hero/with.jpg" alt="Simulation with warnings: cars stopped safely behind the truck" loading="lazy" />
              <figcaption>
                <strong>0</strong> collisions with Kohra Kavach
              </figcaption>
            </figure>
          </div>
          <p>
            This is a simulation where every driver has the app. The typical driver was warned about 95 seconds before
            they would reach the truck.
          </p>
        </section>

        <section className="ld-aws">
          <h2>From one phone to the next, through AWS</h2>
          <dl className="ld-results">
            <div>
              <dt>cars behind warned</dt>
              <dd>60 of 60</dd>
            </div>
            <div>
              <dt>median, brake to warning</dt>
              <dd>68 ms</dd>
            </div>
            <div>
              <dt>cars ahead or across warned</dt>
              <dd>0</dd>
            </div>
          </dl>
          <p>Measured on AWS in Mumbai with simulated phones, 12 rounds. Range: 53 to 669 ms.</p>
          <ul className="ld-route">
            {ROUTE.map(([name, job]) => (
              <li key={name}>
                <strong>{name}</strong>
                <span>{job}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="ld-end">
          <h2>See the pile-up, then see it with a warning</h2>
          <div className="ld-actions">
            <Link className="ld-primary" to="/theater">
              Watch the fog simulation
            </Link>
            <Link to="/drive">Try Driver Mode</Link>
          </div>
          <p>
            It is an extra warning, not a replacement for slowing down. It helps only where enough drivers use it, and it
            has been tested in simulation, not on a live expressway.
          </p>
        </section>
      </main>
      <footer>Road geometry © OpenStreetMap contributors (ODbL)</footer>
    </div>
  );
}
