/**
 * OpenStreetMap → carriageway polylines with chainage.
 *
 *   pnpm --filter scripts roads            # uses cached Overpass data if present
 *   pnpm --filter scripts roads --refresh  # re-download from Overpass
 *
 * For each corridor:
 *  1. Download the named `highway=motorway` ways plus nearby link roads, toll booths
 *     and traffic calming from the Overpass API (cached in scripts/.cache, gitignored).
 *  2. Split the one-way ways into the two directions of travel using the corridor axis.
 *  3. Stitch each direction into one continuous polyline (shared OSM nodes first,
 *     small gaps bridged when the next way starts close by and further along).
 *  4. Optionally clip to a stretch, resample every 10 m with chainage + bearing.
 *  5. Locate suppression zones (toll plazas, interchanges, speed bumps) by chainage.
 *  6. Write web/public/roads/<id>.json and roads/index.json.
 *
 * Road data © OpenStreetMap contributors, available under the ODbL.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  SNAP,
  SUPPRESS,
  angleDiffDeg,
  bearingDeg,
  distanceM,
  lengthM,
  localFrame,
  resample,
  type LonLat,
  type RoadFile,
  type RoadIndex,
  type RoadPoint,
  type SuppressKind,
  type SuppressZone,
} from '@kk/geo';
import { REPO_ROOT, ROADS_DIR } from './lib/paths';

// Public Overpass endpoints, tried in turn with exponential backoff (as the servers request).
const OVERPASS_URLS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
const CACHE_DIR = resolve(REPO_ROOT, 'scripts', '.cache');
const ATTRIBUTION = '© OpenStreetMap contributors (ODbL)';
const MAX_TOTAL_BYTES = 2 * 1024 * 1024; // SPEC §3: road files are bundled into Lambda

// ---------------------------------------------------------------- corridor config

interface Direction {
  id: string;
  name: string;
  shortName: string;
}

interface Corridor {
  key: string;
  road: string;
  /** Overpass regex on the `name` tag of the motorway ways. */
  nameRegex: string;
  /** south, west, north, east */
  bbox: [number, number, number, number];
  /** Axis start → end. "forward" travels from `from` towards `to`. */
  from: LonLat;
  to: LonLat;
  /** Keep only the part between these fractions of the axis (0 = from, 1 = to). */
  clip: [number, number];
  forward: Direction;
  reverse: Direction;
}

const CORRIDORS: Corridor[] = [
  {
    key: 'yamuna',
    road: 'YEW',
    nameRegex: '^Yamuna Expressway$',
    bbox: [27.0, 77.3, 28.6, 78.2],
    from: [77.505, 28.465], // Zero point, Greater Noida
    to: [78.1208, 27.2239], // Agra terminus (end of the southbound carriageway in OSM)
    clip: [-0.03, 1.02], // whole expressway, without stray pieces beyond the terminus
    forward: { id: 'YEW-S', name: 'Yamuna Expressway towards Agra', shortName: 'Yamuna Expwy → Agra' },
    reverse: {
      id: 'YEW-N',
      name: 'Yamuna Expressway towards Greater Noida',
      shortName: 'Yamuna Expwy → Noida',
    },
  },
  {
    key: 'eastern-peripheral',
    road: 'EPE',
    nameRegex: 'Eastern Peripheral',
    bbox: [28.4, 77.3, 28.85, 77.75],
    // Short stretch on the east of Delhi: Duhai (Ghaziabad) ↔ Greater Noida.
    from: [77.555, 28.735],
    to: [77.6, 28.53],
    // Starts just south of the Duhai interchange, where the southbound ways are fragmented in OSM.
    clip: [0.09, 1],
    forward: {
      id: 'EPE-S',
      name: 'Eastern Peripheral Expressway towards Palwal',
      shortName: 'Eastern Peripheral → Palwal',
    },
    reverse: {
      id: 'EPE-N',
      name: 'Eastern Peripheral Expressway towards Kundli',
      shortName: 'Eastern Peripheral → Kundli',
    },
  },
];

// ---------------------------------------------------------------- Overpass

interface OsmNode {
  type: 'node';
  id: number;
  lon: number;
  lat: number;
  tags?: Record<string, string>;
}
interface OsmWay {
  type: 'way';
  id: number;
  nodes: number[];
  geometry: { lon: number; lat: number }[];
  tags?: Record<string, string>;
}
type OsmElement = OsmNode | OsmWay;

function overpassQuery(c: Corridor): string {
  const bbox = c.bbox.join(',');
  return `[out:json][timeout:240];
way["highway"="motorway"]["name"~"${c.nameRegex}"](${bbox})->.main;
.main out body geom;
(
  way["highway"="motorway_link"](around.main:30);
  node["barrier"="toll_booth"](around.main:150);
  way["barrier"="toll_booth"](around.main:150);
  node["highway"="toll_gantry"](around.main:150);
  node["traffic_calming"](around.main:40);
);
out body geom;`;
}

async function fetchOverpass(query: string): Promise<string> {
  let waitS = 10;
  for (let attempt = 1; attempt <= 6; attempt++) {
    const url = OVERPASS_URLS[(attempt - 1) % OVERPASS_URLS.length]!;
    console.log(`  downloading from ${new URL(url).host} (attempt ${attempt})…`);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          'user-agent': 'road-extract-script/0.1',
        },
        body: new URLSearchParams({ data: query }),
      });
      const text = await res.text();
      if (res.ok && text.trimStart().startsWith('{')) return text;
      console.log(`  ${res.status}: ${text.slice(0, 80).replace(/\s+/g, ' ')}`);
    } catch (err) {
      console.log(`  network error: ${String(err)}`);
    }
    console.log(`  waiting ${waitS} s`);
    await new Promise((r) => setTimeout(r, waitS * 1000));
    waitS *= 2;
  }
  throw new Error('Overpass unavailable after retries; try again later.');
}

async function loadOsm(c: Corridor, refresh: boolean): Promise<OsmElement[]> {
  const file = resolve(CACHE_DIR, `${c.key}.overpass.json`);
  if (!refresh && existsSync(file)) {
    console.log(`  using cached ${file}`);
    return (JSON.parse(await readFile(file, 'utf8')) as { elements: OsmElement[] }).elements;
  }
  const text = await fetchOverpass(overpassQuery(c));
  await mkdir(CACHE_DIR, { recursive: true });
  await writeFile(file, text);
  return (JSON.parse(text) as { elements: OsmElement[] }).elements;
}

// ---------------------------------------------------------------- stitching

interface DirWay {
  osmId: number;
  nodes: number[];
  coords: LonLat[];
}

function wayCoords(w: OsmWay): LonLat[] {
  return w.geometry.map((g) => [g.lon, g.lat] as const);
}

/** Projection of a point onto the corridor axis, in metres from `from`. */
function corridorAxis(c: Corridor) {
  const frame = localFrame(c.from);
  const [ax, ay] = frame.toXY(c.to);
  const axisLen = Math.hypot(ax, ay);
  const ux = ax / axisLen;
  const uy = ay / axisLen;
  const progress = (p: LonLat) => {
    const [x, y] = frame.toXY(p);
    return x * ux + y * uy;
  };
  return { progress, axisLen };
}

/**
 * One-way motorway ways in their direction of travel. A named motorway with no
 * oneway tag (an undivided stretch) is offered in both orientations; heading checks
 * during stitching pick the right one.
 */
function directedWays(ways: OsmWay[]): { list: DirWay[]; bidirectional: number } {
  const list: DirWay[] = [];
  let bidirectional = 0;
  for (const w of ways) {
    const oneway = w.tags?.oneway;
    const coords = wayCoords(w);
    if (coords.length < 2) continue;
    const fwd: DirWay = { osmId: w.id, nodes: w.nodes, coords };
    const rev: DirWay = { osmId: w.id, nodes: [...w.nodes].reverse(), coords: [...coords].reverse() };
    if (oneway === '-1') list.push(rev);
    else if (oneway === 'yes' || oneway === 'true' || oneway === '1') list.push(fwd);
    else {
      list.push(fwd, rev);
      bidirectional++;
    }
  }
  return { list, bidirectional };
}

interface Chain {
  coords: LonLat[];
  nodes: Set<number>;
  /** Small gaps in OSM bridged with a straight line (m). */
  gaps: number[];
  /** Metres copied from the opposite carriageway where this one is missing in OSM. */
  borrowedM: number;
}

const startBearing = (w: DirWay) => bearingDeg(w.coords[0]!, w.coords[1]!);
const endBearing = (w: DirWay) => bearingDeg(w.coords.at(-2)!, w.coords.at(-1)!);

/** True if `p` lies ahead of `from` when travelling on bearing `brg`. */
function isAhead(from: LonLat, brg: number, p: LonLat): boolean {
  if (distanceM(from, p) < 15) return true;
  return angleDiffDeg(bearingDeg(from, p), brg) < 60;
}

/**
 * Stitch directed ways into one continuous polyline travelling with `sign` along the axis.
 * `helper` is the opposite carriageway (in its own travel order); when this carriageway
 * has a hole in OSM, the helper is walked backwards to bridge it.
 */
function stitch(
  ways: DirWay[],
  progress: (p: LonLat) => number,
  sign: 1 | -1,
  origin: LonLat,
  helper?: LonLat[],
): Chain {
  const prog = (p: LonLat) => sign * progress(p);
  const startsAt = new Map<number, DirWay[]>();
  for (const w of ways) {
    const k = w.nodes[0]!;
    const list = startsAt.get(k);
    if (list) list.push(w);
    else startsAt.set(k, [w]);
  }
  const helperPts = helper ? resample(helper, 20).map((p) => [p[0], p[1]] as LonLat) : [];

  const findStartNear = (p: LonLat, brg: number, maxD: number, used: Set<number>) => {
    let best: DirWay | undefined;
    let bestD = maxD;
    for (const w of ways) {
      if (used.has(w.osmId)) continue;
      const d = distanceM(p, w.coords[0]!);
      if (d < bestD && angleDiffDeg(startBearing(w), brg) < 45 && isAhead(p, brg, w.coords[0]!)) {
        best = w;
        bestD = d;
      }
    }
    return best ? { way: best, d: bestD } : null;
  };

  const run = (first: DirWay): Chain => {
    const used = new Set<number>([first.osmId]);
    const coords: LonLat[] = [...first.coords];
    const nodes = new Set<number>(first.nodes);
    const gaps: number[] = [];
    let borrowedM = 0;
    let cur = first;
    for (;;) {
      const end = cur.coords.at(-1)!;
      const brg = endBearing(cur);
      let next: DirWay | undefined;
      let skipFirst = false;

      // 1. Shared OSM node, continuing in roughly the same direction.
      const linked = (startsAt.get(cur.nodes.at(-1)!) ?? []).filter(
        (w) => !used.has(w.osmId) && angleDiffDeg(startBearing(w), brg) < 75,
      );
      if (linked.length > 0) {
        next = linked.reduce((b, w) => (angleDiffDeg(startBearing(w), brg) < angleDiffDeg(startBearing(b), brg) ? w : b));
        skipFirst = true;
      }

      // 2. Small gap in OSM: a way starting close by, ahead, same heading.
      if (!next) {
        const hit = findStartNear(end, brg, 300, used);
        if (hit) {
          next = hit.way;
          gaps.push(hit.d);
        }
      }

      // 3. Larger hole: walk the opposite carriageway (reversed) until this one resumes.
      if (!next && helperPts.length > 1) {
        let i = -1;
        let bestD = 100;
        for (let k = 0; k < helperPts.length; k++) {
          const d = distanceM(end, helperPts[k]!);
          if (d < bestD) {
            bestD = d;
            i = k;
          }
        }
        const walked: LonLat[] = [];
        let walkedM = 0;
        for (let k = i; k > 0 && walkedM < 3000 && i >= 0; k--) {
          const a = helperPts[k]!;
          const b = helperPts[k - 1]!;
          walked.push(a);
          walkedM += distanceM(a, b);
          const hit = findStartNear(b, bearingDeg(a, b), 60, used);
          if (hit) {
            next = hit.way;
            borrowedM += walkedM;
            coords.push(...walked);
            break;
          }
        }
      }

      if (!next) break;
      used.add(next.osmId);
      coords.push(...next.coords.slice(skipFirst ? 1 : 0));
      for (const n of next.nodes) nodes.add(n);
      cur = next;
    }
    return { coords, nodes, gaps, borrowedM };
  };

  // Start from ways near this direction's origin that head the right way;
  // keep the chain that covers most of the axis.
  const headsRightWay = ways.filter((w) => prog(w.coords.at(-1)!) > prog(w.coords[0]!));
  const near = headsRightWay
    .map((w) => ({ w, d: distanceM(origin, w.coords[0]!) }))
    .filter((x) => x.d < 5000)
    .sort((a, b) => prog(a.w.coords[0]!) - prog(b.w.coords[0]!)) // most upstream first
    .map((x) => x.w);
  const starts = (near.length > 0 ? near : headsRightWay).slice(0, 12);
  let best: Chain | null = null;
  let bestCover = -Infinity;
  for (const s of starts) {
    const ch = run(s);
    const cover = prog(ch.coords.at(-1)!) - prog(ch.coords[0]!);
    if (cover > bestCover) {
      best = ch;
      bestCover = cover;
    }
  }
  if (!best) throw new Error('no ways to stitch');
  return best;
}

function clipChain(coords: LonLat[], progress: (p: LonLat) => number, axisLen: number, clip: [number, number]) {
  const lo = clip[0] * axisLen;
  const hi = clip[1] * axisLen;
  return coords.filter((p) => {
    const q = progress(p);
    return q >= lo && q <= hi;
  });
}

// ---------------------------------------------------------------- suppression

interface Feature {
  kind: SuppressKind;
  at: LonLat;
  /** OSM node ids that must be on the carriageway (link roads), if any. */
  nodeIds?: number[];
}

function collectFeatures(elements: OsmElement[]): Feature[] {
  const out: Feature[] = [];
  for (const e of elements) {
    const t = e.tags ?? {};
    if (e.type === 'node') {
      if (t.barrier === 'toll_booth' || t.highway === 'toll_gantry') out.push({ kind: 'toll', at: [e.lon, e.lat] });
      else if (t.traffic_calming) out.push({ kind: 'calming', at: [e.lon, e.lat] });
    } else if (e.type === 'way') {
      if (t.highway === 'motorway_link') {
        const g = e.geometry;
        out.push({ kind: 'interchange', at: [g[0]!.lon, g[0]!.lat], nodeIds: [e.nodes[0]!] });
        out.push({ kind: 'interchange', at: [g.at(-1)!.lon, g.at(-1)!.lat], nodeIds: [e.nodes.at(-1)!] });
      } else if (t.barrier === 'toll_booth') {
        const g = e.geometry;
        const lon = g.reduce((s, p) => s + p.lon, 0) / g.length;
        const lat = g.reduce((s, p) => s + p.lat, 0) / g.length;
        out.push({ kind: 'toll', at: [lon, lat] });
      }
    }
  }
  return out;
}

/** Nearest resampled point; points are 10 m apart so this is within 5 m of exact. */
function nearestPoint(points: RoadPoint[], p: LonLat): { chainage: number; d: number } {
  let best = { chainage: 0, d: Infinity };
  const dLatMax = 0.01; // ≈ 1.1 km prefilter
  for (const q of points) {
    if (Math.abs(q[1] - p[1]) > dLatMax || Math.abs(q[0] - p[0]) > dLatMax) continue;
    const d = distanceM(p, [q[0], q[1]]);
    if (d < best.d) best = { chainage: q[2], d };
  }
  return best;
}

function suppressionZones(points: RoadPoint[], chainNodes: Set<number>, features: Feature[]): SuppressZone[] {
  const raw: SuppressZone[] = [];
  for (const f of features) {
    if (f.kind === 'interchange') {
      // Only links that actually join this carriageway (shared OSM node).
      if (!f.nodeIds?.some((n) => chainNodes.has(n))) continue;
    }
    const { chainage, d } = nearestPoint(points, f.at);
    if (d > SUPPRESS.matchDistanceM[f.kind]) continue;
    raw.push({ chainage: Math.round(chainage), radius: SUPPRESS.radiusM[f.kind], kind: f.kind });
  }
  // Merge overlapping zones of the same kind into one span.
  raw.sort((a, b) => a.kind.localeCompare(b.kind) || a.chainage - b.chainage);
  const merged: SuppressZone[] = [];
  for (const z of raw) {
    const last = merged.at(-1);
    if (last && last.kind === z.kind && z.chainage - z.radius <= last.chainage + last.radius) {
      const lo = Math.min(last.chainage - last.radius, z.chainage - z.radius);
      const hi = Math.max(last.chainage + last.radius, z.chainage + z.radius);
      last.chainage = Math.round((lo + hi) / 2);
      last.radius = Math.round((hi - lo) / 2);
    } else {
      merged.push({ ...z });
    }
  }
  return merged.sort((a, b) => a.chainage - b.chainage);
}

// ---------------------------------------------------------------- output

const r6 = (n: number) => Math.round(n * 1e6) / 1e6;
const r1 = (n: number) => Math.round(n * 10) / 10;

function roundPoints(points: RoadPoint[]): RoadPoint[] {
  return points.map(([lon, lat, ch, brg]) => [r6(lon), r6(lat), r1(ch), r1(brg)]);
}

async function main() {
  const refresh = process.argv.includes('--refresh');
  await mkdir(ROADS_DIR, { recursive: true });
  const index: RoadIndex = { generatedAt: new Date().toISOString(), attribution: ATTRIBUTION, roads: [] };
  let totalBytes = 0;

  for (const c of CORRIDORS) {
    console.log(`\n${c.road} (${c.key})`);
    const elements = await loadOsm(c, refresh);
    const motorways = elements.filter(
      (e): e is OsmWay => e.type === 'way' && e.tags?.highway === 'motorway' && new RegExp(c.nameRegex).test(e.tags?.name ?? ''),
    );
    const features = collectFeatures(elements);
    const { progress, axisLen } = corridorAxis(c);
    const { list: ways, bidirectional } = directedWays(motorways);
    console.log(`  ${motorways.length} motorway ways (${bidirectional} without a oneway tag, used both ways)`);

    // First pass on OSM alone, second pass lets each side borrow from the other across holes.
    const fwd0 = stitch(ways, progress, 1, c.from);
    const rev0 = stitch(ways, progress, -1, c.to);
    const chains = new Map([
      [c.forward.id, stitch(ways, progress, 1, c.from, rev0.coords)],
      [c.reverse.id, stitch(ways, progress, -1, c.to, fwd0.coords)],
    ]);

    if (process.env.ROADS_DEBUG) for (const [k, ch] of chains) console.log("  debug", k, "start", ch.coords[0], (progress(ch.coords[0]!) / 1000).toFixed(1), "km, end", ch.coords.at(-1), (progress(ch.coords.at(-1)!) / 1000).toFixed(1), "km");
    for (const dir of [c.forward, c.reverse]) {
      const chain = chains.get(dir.id)!;
      let coords = clipChain(chain.coords, progress, axisLen, c.clip);
      if (coords.length < 2) throw new Error(`${dir.id}: nothing left after clipping`);
      const points = resample(coords, SNAP.pointSpacingM);
      const len = points.at(-1)![2];
      const suppress = suppressionZones(points, chain.nodes, features);
      const file: RoadFile = {
        id: dir.id,
        name: dir.name,
        shortName: dir.shortName,
        road: c.road,
        oppositeId: dir === c.forward ? c.reverse.id : c.forward.id,
        lengthM: Math.round(len),
        kmFromEnd: dir === c.reverse,
        points: roundPoints(points),
        suppress,
        attribution: ATTRIBUTION,
      };
      const json = JSON.stringify(file);
      totalBytes += json.length;
      await writeFile(resolve(ROADS_DIR, `${dir.id}.json`), json);
      const { points: _p, suppress: _s, attribution: _a, ...entry } = file;
      index.roads.push(entry);

      const maxGap = chain.gaps.length ? Math.max(...chain.gaps) : 0;
      const counts = suppress.reduce<Record<string, number>>((m, z) => ((m[z.kind] = (m[z.kind] ?? 0) + 1), m), {});
      console.log(
        `  ${dir.id}: ${(len / 1000).toFixed(1)} km, ${points.length} pts, ${chain.gaps.length} gaps bridged (max ${maxGap.toFixed(0)} m), ` +
          `${chain.borrowedM.toFixed(0)} m from opposite side, ` +
          `suppress ${JSON.stringify(counts)}, ${(json.length / 1024).toFixed(0)} KB`,
      );
      coords = [];
    }
  }

  await writeFile(resolve(ROADS_DIR, 'index.json'), JSON.stringify(index, null, 2) + '\n');
  console.log(`\nTotal ${(totalBytes / 1024).toFixed(0)} KB (limit ${MAX_TOTAL_BYTES / 1024} KB)`);
  if (totalBytes > MAX_TOTAL_BYTES) {
    console.error('Road files exceed the 2 MB budget for the Lambda bundle.');
    process.exit(1);
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
