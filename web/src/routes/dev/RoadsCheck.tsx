/**
 * Dev-only checkpoint page (/dev/roads): draws every carriageway from web/public/roads
 * on a plain MapLibre map so we can check both directions are present and separate.
 * Not included in production builds.
 */
import { useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import type { LngLatBoundsLike, Map as MlMap } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { RoadFile, RoadIndex } from '@kk/geo';
import { color } from '../../design/tokens';

interface View {
  label: string;
  center: [number, number];
  zoom: number;
}

/** Jump targets taken from the data itself, so they always land on a road. */
function viewsFor(roads: RoadFile[]): View[] {
  const byId = new Map(roads.map((r) => [r.id, r]));
  const at = (id: string, frac: number): [number, number] | null => {
    const r = byId.get(id);
    if (!r) return null;
    const p = r.points[Math.round((r.points.length - 1) * frac)]!;
    return [p[0], p[1]];
  };
  const out: View[] = [];
  const add = (label: string, c: [number, number] | null, zoom: number) => c && out.push({ label, center: c, zoom });
  add('Zero point, Greater Noida', at('YEW-S', 0), 16);
  add('Middle of the Yamuna Expressway', at('YEW-S', 0.5), 16);
  add('Agra end', at('YEW-S', 1), 15);
  add('Eastern Peripheral', at('EPE-S', 0.5), 15);
  return out;
}

/** Direction colour: one for each carriageway of a road, never red (red means hazard). */
function lineColor(id: string): string {
  return id.endsWith('-S') ? color.signGreen : color.sodium;
}

function arrowImage(): ImageData {
  const s = 24;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d')!;
  g.strokeStyle = color.studWhite;
  g.lineWidth = 3;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(7, 5);
  g.lineTo(17, 12);
  g.lineTo(7, 19);
  g.stroke();
  return g.getImageData(0, 0, s, s);
}

export function RoadsCheck() {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const [roads, setRoads] = useState<RoadFile[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const index = (await (await fetch('/roads/index.json')).json()) as RoadIndex;
      const files = await Promise.all(
        index.roads.map(async (r) => (await (await fetch(`/roads/${r.id}.json`)).json()) as RoadFile),
      );
      setRoads(files);
    })().catch((e: unknown) => setError(String(e)));
  }, []);

  useEffect(() => {
    if (!el.current || roads.length === 0) return;
    const map = new maplibregl.Map({
      container: el.current,
      style: {
        version: 8,
        sources: {},
        layers: [{ id: 'bg', type: 'background', paint: { 'background-color': color.fogNight } }],
      },
      center: [77.8, 27.85],
      zoom: 8,
      attributionControl: false,
    });
    map.addControl(new maplibregl.AttributionControl({ customAttribution: roads[0]!.attribution }));
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }));
    map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }));
    mapRef.current = map;

    map.on('load', () => {
      map.addImage('arrow', arrowImage());
      for (const r of roads) {
        map.addSource(r.id, {
          type: 'geojson',
          data: {
            type: 'Feature',
            properties: { id: r.id },
            geometry: { type: 'LineString', coordinates: r.points.map((p) => [p[0], p[1]]) },
          },
        });
        map.addLayer({
          id: `${r.id}-line`,
          type: 'line',
          source: r.id,
          paint: { 'line-color': lineColor(r.id), 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 1.5, 16, 5] },
          layout: { 'line-cap': 'round', 'line-join': 'round' },
        });
        map.addLayer({
          id: `${r.id}-arrows`,
          type: 'symbol',
          source: r.id,
          minzoom: 12,
          layout: {
            'symbol-placement': 'line',
            'symbol-spacing': 80,
            'icon-image': 'arrow',
            'icon-size': 0.6,
            'icon-rotation-alignment': 'map',
            'icon-allow-overlap': true,
          },
        });
      }
      const all = roads.flatMap((r) => r.points);
      const lons = all.map((p) => p[0]);
      const lats = all.map((p) => p[1]);
      const bounds: LngLatBoundsLike = [
        [Math.min(...lons), Math.min(...lats)],
        [Math.max(...lons), Math.max(...lats)],
      ];
      map.fitBounds(bounds, { padding: 40, animate: false });
    });
    return () => map.remove();
  }, [roads]);

  const jump = (v: View) => mapRef.current?.jumpTo({ center: v.center, zoom: v.zoom });

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '20rem 1fr', height: '100vh' }}>
      <aside style={{ padding: '1rem', borderRight: `1px solid var(--rule)`, overflow: 'auto' }}>
        <h1 style={{ fontSize: 'var(--step-2)', margin: '0 0 1rem' }}>Road data check</h1>
        {error && <p role="alert">{error}</p>}
        <ul style={{ listStyle: 'none', padding: 0, margin: '0 0 1.5rem' }}>
          {roads.map((r) => (
            <li key={r.id} style={{ marginBottom: '0.75rem' }}>
              <span
                aria-hidden
                style={{ display: 'inline-block', width: 24, height: 4, background: lineColor(r.id), marginRight: 8, verticalAlign: 'middle' }}
              />
              <strong>{r.id}</strong> {r.shortName}
              <br />
              <span className="num" style={{ color: 'var(--text-muted)' }}>
                {(r.lengthM / 1000).toFixed(1)} km · {r.points.length} points · {r.suppress.length} suppression zones
              </span>
            </li>
          ))}
        </ul>
        <h2 style={{ fontSize: 'var(--step-1)' }}>Zoom to</h2>
        {viewsFor(roads).map((v) => (
          <button
            key={v.label}
            type="button"
            onClick={() => jump(v)}
            style={{ display: 'block', margin: '0 0 0.5rem', font: 'inherit', padding: '0.4rem 0.6rem', cursor: 'pointer' }}
          >
            {v.label}
          </button>
        ))}
      </aside>
      <div ref={el} aria-label="Map of carriageways" style={{ height: '100%' }} />
    </div>
  );
}
