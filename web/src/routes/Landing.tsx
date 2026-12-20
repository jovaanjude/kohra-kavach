import { Link } from 'react-router';
import { useReducedMotion } from '../lib/useReducedMotion';
import { stoppingDistance } from '../theater/math';
import '../design/sign.css';
import './landing.css';

const SPEED_KMH = 75;
const SEE_M = 30;
/** px per metre in the stopping-distance drawing */
const PX = 15;

function StoppingDistance() {
  const stop = Math.round(stoppingDistance(SPEED_KMH).totalM);
  return (
    <svg className="ld-diagram" viewBox="0 0 1000 190" role="img" aria-label={`At ${SPEED_KMH} km/h you need ${stop} m to stop, but you can see only ${SEE_M} m`}>
      <defs>
        <linearGradient id="ld-fog">
          <stop offset="0" stopColor="#D3DAD7" stopOpacity="0" />
          <stop offset="0.45" stopColor="#D3DAD7" stopOpacity="0.28" />
          <stop offset="1" stopColor="#D3DAD7" stopOpacity="0.42" />
        </linearGradient>
      </defs>
      <rect width="1000" height="190" fill="url(#ld-fog)" />
      <rect x="20" y="30" width={SEE_M * PX} height="50" fill="#F0A23B" />
      <text x="36" y="64" fontSize="26" fontWeight="700" fill="#232B30">
        You can see {SEE_M} m
      </text>
      <rect x="20" y="104" width={stop * PX} height="50" fill="#D3DAD7" />
      <text x="36" y="138" fontSize="26" fontWeight="700" fill="#232B30">
        You need {stop} m to stop
      </text>
    </svg>
  );
}

function Car({ x, y, warned, label }: { x: number; y: number; warned?: boolean; label?: string }) {
  return (
    <g>
      <rect x={x} y={y} width="54" height="26" rx="5" fill={warned ? '#D3DAD7' : '#5E6B70'} />
      {label && (
        <text x={x + 27} y={y - 10} fontSize="19" fill="#D3DAD7" textAnchor="middle">
          {label}
        </text>
      )}
    </g>
  );
}

function SameSide() {
  return (
    <svg className="ld-diagram" viewBox="0 0 1000 300" role="img" aria-label="Cars behind the braking car on the same side are warned. Cars ahead of it, and cars on the other side of the road, are not.">
      <rect y="50" width="1000" height="80" fill="#2F393F" />
      <rect y="180" width="1000" height="80" fill="#2F393F" />
      <line x1="0" x2="1000" y1="155" y2="155" stroke="#5E6B70" strokeWidth="6" />
      <text x="16" y="32" fontSize="19" fill="#8E9A9E">To Agra →</text>
      <text x="984" y="288" fontSize="19" fill="#8E9A9E" textAnchor="end">← To Noida</text>
      <Car x={90} y={77} warned label="warned" />
      <Car x={270} y={77} warned label="warned" />
      <Car x={450} y={77} warned label="warned" />
      <Car x={700} y={77} label="brakes hard" />
      <rect x="696" y="79" width="7" height="22" fill="#E03A2F" />
      <Car x={880} y={77} label="not warned" />
      <Car x={240} y={207} />
      <Car x={620} y={207} label="not warned" />
    </svg>
  );
}

export function Landing() {
  const reducedMotion = useReducedMotion();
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
        <div className="kk-sign" aria-hidden="true">
          <span>Braking ahead</span>
          <strong>800 m</strong>
          <span lang="hi">धीरे चलें</span>
        </div>
        <span className="ld-tag">Simulation</span>
      </header>
      <main>
        <div className="ld-lead">
          <h1>Your phone warns you when traffic ahead brakes in fog, before you can see it.</h1>
          <div className="ld-actions">
            <Link to="/theater">Watch the fog simulation</Link>
            <Link to="/drive">Try Driver Mode</Link>
          </div>
        </div>

        <section>
          <h2>Why pile-ups happen</h2>
          <p>
            In dense fog, drivers can't stop for what they can see. At {SPEED_KMH} km/h, {SEE_M} metres of visibility is
            about a second and a half. A warning from 800 metres ahead is about 38 seconds.
          </p>
          <div className="ld-scroll">
            <StoppingDistance />
          </div>
        </section>

        <section>
          <h2>Only the cars behind you, on your side</h2>
          <p>
            A phone in the car ahead notices hard braking. The server measures distance along the road, not in a circle,
            so it warns the cars that are driving towards the danger and nobody else. The warning is spoken in Hindi or
            English, so no one has to touch a screen.
          </p>
          <div className="ld-scroll">
            <SameSide />
          </div>
        </section>

        <section>
          <h2>Built on AWS</h2>
          <p>There are no servers to keep running. Each part is used only when a car needs it.</p>
          <div className="ld-scroll">
            <table>
              <tbody>
                <tr>
                  <th scope="row">API Gateway</th>
                  <td>Holds the live WebSocket connection to every phone</td>
                </tr>
                <tr>
                  <th scope="row">Lambda</th>
                  <td>Checks each brake report, confirms the hazard and finds the cars behind</td>
                </tr>
                <tr>
                  <th scope="row">DynamoDB</th>
                  <td>Knows which 500 m of road each car is on, and which hazards are active</td>
                </tr>
                <tr>
                  <th scope="row">Polly</th>
                  <td>Recorded the Hindi and English warnings, once, when the app was built</td>
                </tr>
                <tr>
                  <th scope="row">S3 and CloudFront</th>
                  <td>Serve the app, road maps and voice</td>
                </tr>
              </tbody>
            </table>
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
