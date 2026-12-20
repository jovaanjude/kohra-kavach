/**
 * One Fog Theater pane: the real Yamuna Expressway geometry at night, in fog.
 * Vehicles are driven by the shared simulation (runner.ts); nothing here animates on
 * its own except the camera drift and the hazard blinkers, both tied to the sim clock.
 */
import { useLayoutEffect, useMemo, useRef, type MutableRefObject } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Bloom, EffectComposer, ToneMapping } from '@react-three/postprocessing';
import { ToneMappingMode } from 'postprocessing';
import * as THREE from 'three';
import { SIM, type SimState } from '@kk/geo';
import { color as tokens } from '../design/tokens';
import { fogDensity, laneLeftM, LANE_W, placeAt, type RoadFrame } from './math';
import type { TheaterRunner } from './runner';

export type Shot = 'chase' | 'drone';
export type Which = 'off' | 'on';

/** m between the two carriageway centrelines (measured median on YEW, see build-roads). */
const OPPOSITE_LEFT_M = -22;
const HALF_ROAD = 1.5 * LANE_W;
const LAMP_SPACING = 40;
const STUD_SPACING = 9;
const LAMP_HEIGHT = 10;
const NEAR_LIGHTS = 4;
const ONCOMING = 40;

const fogColor = new THREE.Color(tokens.fogNight).lerp(new THREE.Color(tokens.mist), 0.1);

// Emissive colours above 1.0 so bloom picks them up (half-float buffers keep them).
const C = {
  tailDim: new THREE.Color(1.6, 0.06, 0.04),
  tailBrake: new THREE.Color(tokens.reflectorRed).multiplyScalar(7),
  head: new THREE.Color(2.4, 2.2, 1.7),
  amber: new THREE.Color(tokens.sodium).multiplyScalar(5),
  off: new THREE.Color(0.05, 0.03, 0.02),
  stud: new THREE.Color(tokens.studWhite).multiplyScalar(1.3),
  lampGlow: new THREE.Color(tokens.sodium).multiplyScalar(2.6),
  glass: new THREE.Color('#10171b'),
  cargo: new THREE.Color('#d9822b'),
  truckCab: new THREE.Color('#2f6fb0'),
  beam: new THREE.Color('#ffe9b8').multiplyScalar(0.5),
  haloWarned: new THREE.Color('#22c98a').multiplyScalar(2.2),
  haloCrashed: new THREE.Color(tokens.reflectorRed).multiplyScalar(2.4),
};

/** Car paint, as seen on Indian roads: mostly white and silver, some red and blue. */
const PAINT = ['#e8ecec', '#c9d0d2', '#b8322a', '#e8ecec', '#2d5f94', '#8d979b', '#d6b23c'].map((c) => new THREE.Color(c));

function chainageOf(x: number): number {
  return SIM.startChainageM + x;
}

// ---------------------------------------------------------------- static geometry

/** Flat strip along the road between two lateral offsets (left positive). */
function ribbon(rf: RoadFrame, fromCh: number, toCh: number, leftA: number, leftB: number, y: number) {
  const pos: number[] = [];
  const idx: number[] = [];
  let k = 0;
  for (let ch = fromCh; ch <= toCh; ch += rf.stepM, k++) {
    const a = placeAt(rf, ch, leftA);
    const b = placeAt(rf, ch, leftB);
    pos.push(a.x, y, a.z, b.x, y, b.z);
    if (k > 0) {
      const i = 2 * k;
      idx.push(i - 2, i - 1, i, i - 1, i + 1, i);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  // Normals of a strip may point down depending on winding; force up.
  const n = g.getAttribute('normal') as THREE.BufferAttribute;
  for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
  return g;
}

/** Vertical strip (crash barrier) at a lateral offset. */
function wall(rf: RoadFrame, fromCh: number, toCh: number, left: number, y0: number, y1: number) {
  const pos: number[] = [];
  const idx: number[] = [];
  let k = 0;
  for (let ch = fromCh; ch <= toCh; ch += rf.stepM, k++) {
    const p = placeAt(rf, ch, left);
    pos.push(p.x, y0, p.z, p.x, y1, p.z);
    if (k > 0) {
      const i = 2 * k;
      idx.push(i - 2, i, i - 1, i - 1, i, i + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function points(rf: RoadFrame, fromCh: number, toCh: number, spacing: number, lefts: number[], y: number) {
  const pos: number[] = [];
  for (let ch = fromCh; ch <= toCh; ch += spacing) {
    for (const l of lefts) {
      const p = placeAt(rf, ch, l);
      pos.push(p.x, y, p.z);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return g;
}

/** Soft round sprite for lamp glows. */
function glowTexture(): THREE.Texture {
  const s = 64;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.45)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, s, s);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Painted lane dashes: 3 m long, every 9 m. */
function Dashes({ rf, from, to, lefts }: { rf: RoadFrame; from: number; to: number; lefts: number[] }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const per = Math.floor((to - from) / 9);
  useLayoutEffect(() => {
    const m = ref.current;
    if (!m) return;
    lefts.forEach((l, k) => {
      for (let i = 0; i < per; i++) {
        const p = placeAt(rf, from + i * 9, l);
        setBox(m, k * per + i, p.x, 0.02, p.z, p.yaw, 0.18, 0.02, 3);
      }
    });
    m.instanceMatrix.needsUpdate = true;
  }, [rf, from, lefts, per]);
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, per * lefts.length]} frustumCulled={false}>
      <boxGeometry />
      <meshStandardMaterial color="#e9ecea" roughness={0.7} />
    </instancedMesh>
  );
}

function Road({ rf }: { rf: RoadFrame }) {
  const studTex = useMemo(() => glowTexture(), []);
  const from = SIM.startChainageM - 500;
  const to = SIM.startChainageM + SIM.roadLengthM + 200;
  const geo = useMemo(() => {
    const ours = [HALF_ROAD + 1.6, -HALF_ROAD - 0.8] as const;
    const opp = [OPPOSITE_LEFT_M + HALF_ROAD + 0.8, OPPOSITE_LEFT_M - HALF_ROAD - 1.6] as const;
    const laneLines = [HALF_ROAD, LANE_W / 2, -LANE_W / 2, -HALF_ROAD];
    return {
      road: ribbon(rf, from, to, ours[0], ours[1], 0),
      opposite: ribbon(rf, from, to, opp[0], opp[1], 0),
      median: ribbon(rf, from, to, ours[1], opp[0], -0.02),
      ground: ribbon(rf, from, to, 400, -420, -0.06),
      barrierA: wall(rf, from, to, OPPOSITE_LEFT_M / 2 + 0.4, 0.3, 0.85),
      barrierB: wall(rf, from, to, OPPOSITE_LEFT_M / 2 - 0.4, 0.3, 0.85),
      edges: [HALF_ROAD - 0.15, -HALF_ROAD + 0.15, OPPOSITE_LEFT_M + HALF_ROAD - 0.15, OPPOSITE_LEFT_M - HALF_ROAD + 0.15].map((l) =>
        ribbon(rf, from, to, l + 0.1, l - 0.1, 0.02),
      ),
      dashes: [LANE_W / 2, -LANE_W / 2].flatMap((l) => [l, OPPOSITE_LEFT_M - l]),
      studs: points(rf, from, to, STUD_SPACING, [...laneLines, ...laneLines.map((l) => OPPOSITE_LEFT_M - l)], 0.05),
    };
  }, [rf, from, to]);

  return (
    <group>
      <mesh geometry={geo.ground}>
        <meshStandardMaterial color="#26342c" roughness={1} />
      </mesh>
      <mesh geometry={geo.median}>
        <meshStandardMaterial color="#34473a" roughness={1} />
      </mesh>
      <mesh geometry={geo.road}>
        <meshStandardMaterial color="#4a5358" roughness={0.85} />
      </mesh>
      <mesh geometry={geo.opposite}>
        <meshStandardMaterial color="#4a5358" roughness={0.85} />
      </mesh>
      {geo.edges.map((g, i) => (
        <mesh key={i} geometry={g}>
          <meshStandardMaterial color="#e9ecea" roughness={0.7} side={THREE.DoubleSide} />
        </mesh>
      ))}
      <Dashes rf={rf} from={from} to={to} lefts={geo.dashes} />
      {[geo.barrierA, geo.barrierB].map((g, i) => (
        <mesh key={i} geometry={g}>
          <meshStandardMaterial color="#7b858a" metalness={0.6} roughness={0.45} side={THREE.DoubleSide} />
        </mesh>
      ))}
      <points geometry={geo.studs}>
        <pointsMaterial map={studTex} color={C.stud} size={0.35} sizeAttenuation transparent depthWrite={false} toneMapped={false} />
      </points>
    </group>
  );
}

// ---------------------------------------------------------------- lamps

function Lamps({ rf, cameraCh }: { rf: RoadFrame; cameraCh: MutableRefObject<number> }) {
  const from = SIM.startChainageM - 500;
  const to = SIM.startChainageM + SIM.roadLengthM + 200;
  const left = OPPOSITE_LEFT_M / 2;
  const { glow, poles, tex } = useMemo(() => {
    const glow = points(rf, from, to, LAMP_SPACING, [left], LAMP_HEIGHT);
    const pos = glow.getAttribute('position') as THREE.BufferAttribute;
    return { glow, poles: pos, tex: glowTexture() };
  }, [rf, from, to, left]);

  const polesRef = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const m = polesRef.current;
    if (!m) return;
    const mat = new THREE.Matrix4();
    for (let i = 0; i < poles.count; i++) {
      mat.makeTranslation(poles.getX(i), LAMP_HEIGHT / 2, poles.getZ(i));
      m.setMatrixAt(i, mat);
    }
    m.instanceMatrix.needsUpdate = true;
  }, [poles]);

  // A few real lights follow the camera; distant lamps are glow sprites only.
  const lights = useRef<(THREE.PointLight | null)[]>([]);
  useFrame(() => {
    const first = Math.ceil((cameraCh.current - 20) / LAMP_SPACING) * LAMP_SPACING;
    for (let i = 0; i < NEAR_LIGHTS; i++) {
      const l = lights.current[i];
      if (!l) continue;
      const p = placeAt(rf, first + i * LAMP_SPACING, left);
      l.position.set(p.x, LAMP_HEIGHT - 0.6, p.z);
    }
  });

  return (
    <group>
      <instancedMesh ref={polesRef} args={[undefined, undefined, poles.count]}>
        <cylinderGeometry args={[0.09, 0.14, LAMP_HEIGHT, 6]} />
        <meshStandardMaterial color="#3a4246" roughness={0.8} />
      </instancedMesh>
      <points geometry={glow}>
        <pointsMaterial
          map={tex}
          color={C.lampGlow}
          size={7}
          sizeAttenuation
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </points>
      {Array.from({ length: NEAR_LIGHTS }, (_, i) => (
        <pointLight
          key={i}
          ref={(el) => {
            lights.current[i] = el;
          }}
          color={tokens.sodium}
          intensity={420}
          distance={60}
          decay={2}
        />
      ))}
    </group>
  );
}

// ---------------------------------------------------------------- vehicles

const tmpM = new THREE.Matrix4();
const tmpQ = new THREE.Quaternion();
const tmpE = new THREE.Euler();
const tmpP = new THREE.Vector3();
const tmpS = new THREE.Vector3();
const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);

function setBox(m: THREE.InstancedMesh, i: number, x: number, y: number, z: number, yaw: number, w: number, h: number, l: number) {
  tmpE.set(0, yaw, 0);
  tmpQ.setFromEuler(tmpE);
  tmpP.set(x, y, z);
  tmpS.set(w, h, l);
  tmpM.compose(tmpP, tmpQ, tmpS);
  m.setMatrixAt(i, tmpM);
}

/** Headlight pool on the road: bright at the car, fading ahead. */
function beamTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 128;
  const g = c.getContext('2d')!;
  const img = g.createImageData(64, 128);
  for (let y = 0; y < 128; y++) {
    const along = 1 - y / 127; // 0 at the car (bottom), 1 far ahead
    for (let x = 0; x < 64; x++) {
      const across = Math.abs(x - 31.5) / 32 / (0.35 + 0.65 * along);
      const v = Math.max(0, 1 - across * across) * (1 - along) ** 1.4 * Math.min(1, along * 12);
      img.data.set([255, 255, 255, Math.round(255 * v)], (y * 64 + x) * 4);
    }
  }
  g.putImageData(img, 0, 0);
  return new THREE.CanvasTexture(c);
}

/** A flat unit square on the road, its top edge pointing forward. */
function floorPlane() {
  return new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
}

/** Lower body, glasshouse and roof, as three boxes per vehicle. */
interface Parts {
  body: THREE.InstancedMesh;
  glass: THREE.InstancedMesh;
  roof: THREE.InstancedMesh;
}
function setVehicle(p: Parts, i: number, at: { x: number; z: number; yaw: number }, lengthM: number, truck: boolean) {
  // Forward is −z, so a shift of f metres forward moves by (−sin yaw, −cos yaw)·f.
  const part = (m: THREE.InstancedMesh, f: number, y: number, w: number, h: number, l: number) =>
    setBox(m, i, at.x - Math.sin(at.yaw) * f, y, at.z - Math.cos(at.yaw) * f, at.yaw, w, h, l);
  if (truck) {
    part(p.body, -0.14 * lengthM, 1.95, 2.5, 2.9, 0.7 * lengthM);
    part(p.roof, 0.36 * lengthM, 1.5, 2.4, 2.1, 0.24 * lengthM);
    part(p.glass, 0.4 * lengthM, 2.0, 2.44, 0.7, 0.18 * lengthM);
  } else {
    part(p.body, 0, 0.62, 1.85, 0.68, lengthM);
    part(p.glass, -0.05 * lengthM, 1.18, 1.62, 0.5, 0.54 * lengthM);
    part(p.roof, -0.07 * lengthM, 1.46, 1.5, 0.08, 0.42 * lengthM);
  }
}

/** Where a crashed car comes to rest: slewed across its lane. Looks only, the simulation is unchanged. */
function slew(id: number) {
  const r = Math.sin(id * 127.1) * 43758.5453;
  const u = r - Math.floor(r);
  return { yaw: (u < 0.5 ? -1 : 1) * (0.2 + 0.5 * u), left: (u - 0.5) * 1.6 };
}

/** From above, lights are drawn larger and each car wears a ring: red = crashed, green = warned. */
function Vehicles({ sim, rf, drone }: { sim: () => SimState; rf: RoadFrame; drone: boolean }) {
  const n = SIM.cars;
  const lightScale = drone ? 1.5 : 1;
  const bodies = useRef<THREE.InstancedMesh>(null);
  const glass = useRef<THREE.InstancedMesh>(null);
  const roofs = useRef<THREE.InstancedMesh>(null);
  const tails = useRef<THREE.InstancedMesh>(null);
  const heads = useRef<THREE.InstancedMesh>(null);
  const beams = useRef<THREE.InstancedMesh>(null);
  const halos = useRef<THREE.InstancedMesh>(null);
  const beamTex = useMemo(() => beamTexture(), []);
  const ringTex = useMemo(() => glowTexture(), []);
  const floor = useMemo(() => floorPlane(), []);

  useLayoutEffect(() => {
    // Create the colour attributes before the first render.
    for (const m of [bodies.current, roofs.current, tails.current, heads.current, beams.current, halos.current]) {
      if (m) for (let i = 0; i < m.count; i++) m.setColorAt(i, C.off);
    }
  }, []);

  useFrame(() => {
    const s = sim();
    const b = bodies.current;
    const gl = glass.current;
    const ro = roofs.current;
    const tl = tails.current;
    const hl = heads.current;
    const bm = beams.current;
    const ha = halos.current;
    if (!b || !gl || !ro || !tl || !hl || !bm || !ha) return;
    const blink = Math.floor(s.t * 3) % 2 === 0; // 1.5 Hz hazard blinkers

    for (let i = 0; i < n; i++) {
      const c = s.cars[i];
      if (!c || c.exited) {
        for (const m of [b, gl, ro, bm, ha]) m.setMatrixAt(i, HIDDEN);
        for (const m of [tl, hl]) for (const k of [0, 1]) m.setMatrixAt(2 * i + k, HIDDEN);
        continue;
      }
      const rest = c.crashed ? slew(c.id) : { yaw: 0, left: 0 };
      const mid = placeAt(rf, chainageOf(c.x - c.lengthM / 2), laneLeftM(c.lane) + rest.left);
      const at = { x: mid.x, z: mid.z, yaw: mid.yaw + rest.yaw };
      setVehicle({ body: b, glass: gl, roof: ro }, i, at, c.lengthM, c.truck);
      const paint = PAINT[c.id % PAINT.length]!;
      b.setColorAt(i, c.truck ? C.cargo : paint);
      ro.setColorAt(i, c.truck ? C.truckCab : paint);

      const hazard = c.crashed || (c.brokenDown && c.v === 0);
      const tailColor = hazard ? (blink ? C.amber : C.off) : c.brakeOn ? C.tailBrake : C.tailDim;
      const headColor = hazard ? (blink ? C.amber : C.off) : C.head;
      const w = c.truck ? 2.5 : 1.8;
      const sin = Math.sin(at.yaw);
      const cos = Math.cos(at.yaw);
      for (const side of [0, 1] as const) {
        const off = (side === 0 ? -1 : 1) * (w / 2 - 0.25);
        const put = (m: THREE.InstancedMesh, f: number, y: number, pw: number, ph: number) =>
          setBox(m, 2 * i + side, at.x - sin * f + cos * off, y, at.z - cos * f - sin * off, at.yaw, pw, ph, 0.08);
        put(tl, -c.lengthM / 2 - 0.04, c.truck ? 0.9 : 0.75, 0.42 * lightScale, 0.2 * lightScale);
        put(hl, c.lengthM / 2 + 0.04, 0.68, 0.36 * lightScale, 0.18 * lightScale);
        tl.setColorAt(2 * i + side, tailColor);
        hl.setColorAt(2 * i + side, headColor);
      }

      if (hazard) bm.setMatrixAt(i, HIDDEN);
      else {
        const f = c.lengthM / 2 + 11;
        setBox(bm, i, at.x - sin * f, 0.06, at.z - cos * f, at.yaw, 7, 1, 22);
        bm.setColorAt(i, C.beam);
      }

      if (drone && (c.crashed || c.warnedAt !== null)) {
        const size = c.crashed ? 13 : 9;
        setBox(ha, i, at.x, 0.08, at.z, at.yaw, size * 0.62, 1, size);
        ha.setColorAt(i, c.crashed ? C.haloCrashed : C.haloWarned);
      } else {
        ha.setMatrixAt(i, HIDDEN);
      }
    }
    for (const m of [b, gl, ro, tl, hl, bm, ha]) {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
  });

  return (
    <group>
      <instancedMesh ref={bodies} args={[undefined, undefined, n]} frustumCulled={false}>
        <boxGeometry />
        <meshStandardMaterial roughness={0.4} metalness={0.15} />
      </instancedMesh>
      <instancedMesh ref={glass} args={[undefined, undefined, n]} frustumCulled={false}>
        <boxGeometry />
        <meshStandardMaterial color={C.glass} roughness={0.15} metalness={0.4} />
      </instancedMesh>
      <instancedMesh ref={roofs} args={[undefined, undefined, n]} frustumCulled={false}>
        <boxGeometry />
        <meshStandardMaterial roughness={0.4} metalness={0.15} />
      </instancedMesh>
      <instancedMesh ref={tails} args={[undefined, undefined, 2 * n]} frustumCulled={false}>
        <boxGeometry />
        <meshBasicMaterial toneMapped={false} />
      </instancedMesh>
      <instancedMesh ref={heads} args={[undefined, undefined, 2 * n]} frustumCulled={false}>
        <boxGeometry />
        <meshBasicMaterial toneMapped={false} />
      </instancedMesh>
      <instancedMesh ref={beams} args={[floor, undefined, n]} frustumCulled={false}>
        <meshBasicMaterial map={beamTex} transparent depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </instancedMesh>
      <instancedMesh ref={halos} args={[floor, undefined, n]} frustumCulled={false}>
        <meshBasicMaterial map={ringTex} transparent depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </instancedMesh>
    </group>
  );
}

/** Decorative oncoming traffic on the other carriageway: never warned, never braking. */
function Oncoming({ rf, sim }: { rf: RoadFrame; sim: () => SimState }) {
  const bodies = useRef<THREE.InstancedMesh>(null);
  const heads = useRef<THREE.InstancedMesh>(null);
  const span = SIM.roadLengthM + 600;
  const seeds = useMemo(
    () => Array.from({ length: ONCOMING }, (_, i) => ({ offset: (i * 997) % span, lane: i % 3, v: 19 + (i % 5) })),
    [span],
  );
  useLayoutEffect(() => {
    const h = heads.current;
    if (h) for (let i = 0; i < h.count; i++) h.setColorAt(i, C.head);
  }, []);
  useFrame(() => {
    const t = sim().t;
    const b = bodies.current;
    const h = heads.current;
    if (!b || !h) return;
    seeds.forEach((s, i) => {
      const x = (((s.offset - s.v * t) % span) + span) % span - 400;
      const lat = OPPOSITE_LEFT_M - laneLeftM(s.lane);
      const mid = placeAt(rf, chainageOf(x), lat);
      setBox(b, i, mid.x, 0.85, mid.z, mid.yaw, 1.8, 1.4, 4.5);
      for (const side of [0, 1] as const) {
        const off = (side === 0 ? 1 : -1) * 0.65;
        const f = placeAt(rf, chainageOf(x - 2.27), lat + off);
        setBox(h, 2 * i + side, f.x, 0.75, f.z, mid.yaw, 0.32, 0.16, 0.06);
      }
    });
    b.instanceMatrix.needsUpdate = true;
    h.instanceMatrix.needsUpdate = true;
  });
  return (
    <group>
      <instancedMesh ref={bodies} args={[undefined, undefined, ONCOMING]} frustumCulled={false}>
        <boxGeometry />
        <meshStandardMaterial color="#9aa4a8" roughness={0.5} />
      </instancedMesh>
      <instancedMesh ref={heads} args={[undefined, undefined, 2 * ONCOMING]} frustumCulled={false}>
        <boxGeometry />
        <meshBasicMaterial toneMapped={false} />
      </instancedMesh>
    </group>
  );
}

// ---------------------------------------------------------------- camera + fog

/** Car the chase camera follows: a car (not a truck, which would fill the frame) in the truck's lane, about 700 m behind it. */
export function chaseCarId(s: SimState): number {
  const truck = s.cars[s.triggerId]!;
  let best = s.lanes[SIM.triggerLane]![0]!;
  let bestD = Infinity;
  for (const id of s.lanes[SIM.triggerLane]!) {
    const c = s.cars[id]!;
    const d = Math.abs(truck.x - c.x - 700);
    if (d < bestD && id !== s.triggerId && !c.truck) {
      bestD = d;
      best = id;
    }
  }
  return best;
}

/** What the camera sees through: chase = the drivers' fog; drone thins it so the queue is visible. */
export function visualVisibility(shot: Shot, visibilityM: number): number {
  return shot === 'chase' ? visibilityM : Math.min(700, Math.max(380, visibilityM * 12));
}

function CameraRig({
  rf,
  sim,
  shot,
  visibilityM,
  reducedMotion,
  cameraCh,
}: {
  rf: RoadFrame;
  sim: () => SimState;
  shot: Shot;
  visibilityM: number;
  reducedMotion: boolean;
  cameraCh: MutableRefObject<number>;
}) {
  const { camera, scene } = useThree();
  const chase = useRef<{ sim: SimState | null; id: number }>({ sim: null, id: 0 });

  useLayoutEffect(() => {
    if (camera instanceof THREE.PerspectiveCamera) {
      camera.fov = shot === 'drone' ? 40 : 55;
      camera.updateProjectionMatrix();
    }
  }, [camera, shot]);

  useLayoutEffect(() => {
    scene.fog = new THREE.FogExp2(fogColor.getHex(), fogDensity(visualVisibility(shot, visibilityM)));
    scene.background = fogColor;
  }, [scene, shot, visibilityM]);

  useFrame(() => {
    const s = sim();
    const truck = s.cars[s.triggerId]!;
    if (shot === 'chase') {
      if (chase.current.sim !== s) chase.current = { sim: s, id: chaseCarId(s) };
      const c = s.cars[chase.current.id]!;
      const lat = laneLeftM(c.lane);
      const ch = chainageOf(c.x - c.lengthM - 11);
      const p = placeAt(rf, ch, lat);
      const look = placeAt(rf, ch + 70, lat);
      camera.position.set(p.x, 3.4, p.z);
      camera.lookAt(look.x, 1.0, look.z);
      cameraCh.current = ch;
    } else {
      // Low drone behind the truck, rising and pulling back as the queue grows.
      const u = Math.min(1, Math.max(0, (s.t - SIM.triggerAtS) / 60));
      const k = reducedMotion ? 1 : u * u * (3 - 2 * u);
      const p = placeAt(rf, chainageOf(truck.x - 62 - 78 * k), 13);
      const look = placeAt(rf, chainageOf(truck.x - 12 - 32 * k), -1);
      camera.position.set(p.x, 21 + 17 * k, p.z);
      camera.lookAt(look.x, 0, look.z);
      cameraCh.current = chainageOf(truck.x - 70 - 40 * k);
    }
  });
  return null;
}

// ---------------------------------------------------------------- pane

export interface PaneProps {
  runner: MutableRefObject<TheaterRunner>;
  which: Which;
  rf: RoadFrame;
  shot: Shot;
  visibilityM: number;
  reducedMotion: boolean;
  label: string;
}

export function Pane({ runner, which, rf, shot, visibilityM, reducedMotion, label }: PaneProps) {
  const sim = useMemo(() => () => runner.current[which], [runner, which]);
  const cameraCh = useRef(SIM.startChainageM);
  return (
    <Canvas
      aria-label={label}
      role="img"
      camera={{ fov: 50, near: 0.5, far: 4000 }}
      gl={{ antialias: false, powerPreference: 'high-performance' }}
      // Fog and bloom are soft anyway; native resolution keeps 60 fps within reach on laptops.
      dpr={1}
    >
      {/* Moonlight: strong enough from above to see the road, dim for the drivers' own view. */}
      <hemisphereLight args={['#a9c4d6', '#1d2a2a', shot === 'drone' ? 1.5 : 0.5]} />
      <directionalLight position={[-60, 90, 40]} color="#cfe2f2" intensity={shot === 'drone' ? 1.4 : 0.3} />
      <Road rf={rf} />
      <Lamps rf={rf} cameraCh={cameraCh} />
      <Vehicles sim={sim} rf={rf} drone={shot === 'drone'} />
      <Oncoming rf={rf} sim={sim} />
      <CameraRig rf={rf} sim={sim} shot={shot} visibilityM={visibilityM} reducedMotion={reducedMotion} cameraCh={cameraCh} />
      <EffectComposer multisampling={0}>
        <Bloom mipmapBlur intensity={1.4} luminanceThreshold={0.3} luminanceSmoothing={0.2} />
        <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
      </EffectComposer>
    </Canvas>
  );
}
