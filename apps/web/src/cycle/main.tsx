import { StrictMode, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { type PlaceHit } from '@transit/app-core';
import type { BridgeCycle } from '@transit/bridge/src/index';
import { PlaceInput } from '../components/PlaceInput';
import { useRoadWorker } from '../lib/useRoadWorker';
import '../styles.css';

/** Cycling on the web (v203), matching the iPhone's Cycle screen. No live guidance here. */
type Ride = Extract<BridgeCycle, { found: true }>;
const onMap = (p: { lat: number; lon: number }): PlaceHit => ({ name: 'Point on map', lat: p.lat, lon: p.lon, modes: [], stopCount: 0 });
const km = (metres: number): string => (metres >= 1000 ? `${(metres / 1000).toFixed(1)} km` : `${Math.round(metres)} m`);
const features = (ride: Ride | null): GeoJSON.FeatureCollection => {
  if (!ride) return { type: 'FeatureCollection', features: [] };
  const line = (from: number, to: number, kind: string): GeoJSON.Feature => ({ type: 'Feature', properties: { kind }, geometry: { type: 'LineString', coordinates: ride.path.slice(from, to + 1).map((p) => [p.lon, p.lat]) } });
  return { type: 'FeatureCollection', features: [line(0, ride.path.length - 1, 'ride'), ...ride.unpaved.map(([a, b]) => line(a, b, 'unpaved')), ...ride.walking.map(([a, b]) => line(a, b, 'walk'))] };
};

function Cycle() {
  const [from, setFrom] = useState<PlaceHit | null>(null);
  const [to, setTo] = useState<PlaceHit | null>(null);
  const [style, setStyle] = useState('safer');
  const [avoidUnpaved, setAvoidUnpaved] = useState(false);
  const [ride, setRide] = useState<BridgeCycle | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map>();
  const markers = useRef<maplibregl.Marker[]>([]);
  const haveStart = useRef(false);
  haveStart.current = from !== null;
  const { call, forget } = useRoadWorker();

  useEffect(() => {
    const m = new maplibregl.Map({
      container: box.current!,
      center: [151.21, -33.87],
      zoom: 13,
      style: {
        version: 8,
        sources: { osm: { type: 'raster', tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], tileSize: 256, attribution: '© OpenStreetMap contributors' } },
        layers: [{ id: 'osm', type: 'raster', source: 'osm' }],
      },
    });
    m.on('load', () => {
      m.addSource('ride', { type: 'geojson', data: features(null) });
      m.addLayer({ id: 'ride', type: 'line', source: 'ride', paint: { 'line-color': ['match', ['get', 'kind'], 'unpaved', '#b45309', 'walk', '#15803d', '#1d4ed8'], 'line-width': 4 } });
    });
    m.on('click', (e) => (haveStart.current ? setTo : setFrom)(onMap({ lat: e.lngLat.lat, lon: e.lngLat.lng })));
    map.current = m;
    return () => m.remove();
  }, []);

  useEffect(() => {
    forget();
    setRide(null);
    setBusy(false);
    setProblem('');
  }, [from, to, style, avoidUnpaved]);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    markers.current.forEach((x) => x.remove());
    markers.current = ([[from, '#15803d'], [to, '#b91c1c']] as const).flatMap(([p, color]) => (p ? [new maplibregl.Marker({ color }).setLngLat([p.lon, p.lat]).addTo(m)] : []));
  }, [from, to]);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const draw = (): void => {
      const source = m.getSource('ride') as maplibregl.GeoJSONSource | undefined;
      if (!source) return void m.once('load', draw);
      source.setData(features(ride?.found ? ride : null));
    };
    draw();
  }, [ride]);

  const plan = (): void => {
    setBusy(true);
    setProblem('');
    call<BridgeCycle>('routeCycle', { from: { lat: from!.lat, lon: from!.lon }, to: { lat: to!.lat, lon: to!.lon }, style, avoidUnpaved })
      .then(setRide)
      .catch((e: unknown) => setProblem(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false));
  };

  return (
    <div className="app">
      <aside>
        <h1>Cycle</h1>
        <p className="status"><a href="/">Back to the journey planner</a></p>
        <p className="status warn">A route from map data. Signs and what you see come first.</p>
        <PlaceInput label="From" groups={[]} value={from} onChange={setFrom} />
        <PlaceInput label="To" groups={[]} value={to} onChange={setTo} />
        <p className="status">Or tap the map: the start first, then the destination.</p>
        <label className="field"><span>Route</span>
          <select value={style} onChange={(e) => setStyle(e.target.value)}>
            <option value="safer">Safer</option>
            <option value="faster">Faster</option>
          </select>
        </label>
        <label><input type="checkbox" checked={avoidUnpaved} onChange={(e) => setAvoidUnpaved(e.target.checked)} /> Avoid unsealed paths</label>
        <p><button type="button" disabled={!from || !to || busy} onClick={plan}>{busy ? 'Planning…' : 'Plan ride'}</button></p>
        {problem && <p className="error" role="alert">{problem}</p>}
        {ride && !ride.found && <p className="error" role="alert">{ride.reason === 'no-road-near-start' ? 'No road or path near the start.' : ride.reason === 'no-road-near-end' ? 'No road or path near the destination.' : 'No route found.'}</p>}
        {ride?.found && (
          <section aria-label="Ride">
            <p><strong>About {Math.max(1, Math.round(ride.seconds / 60))} min, {km(ride.metres)}</strong></p>
            {ride.walkingMetres > 0 && <p>Includes {km(ride.walkingMetres)} walking the bike (green).</p>}
            {ride.unpavedMetres > 0 && <p>{km(ride.unpavedMetres)} unsealed (brown).</p>}
            {ride.unknownSurfaceMetres > 0 && <p className="status">Surface not recorded for {km(ride.unknownSurfaceMetres)}.</p>}
            {ride.climbM !== undefined && <p>Climbs {Math.round(ride.climbM)} m, steepest {Math.round(ride.steepestPercent ?? 0)}%.</p>}
            <ol>{ride.steps.map((s, i) => <li key={i}>{s.text}</li>)}</ol>
          </section>
        )}
      </aside>
      <div className="map" ref={box} />
    </div>
  );
}

createRoot(document.getElementById('root') as HTMLElement).render(<StrictMode><Cycle /></StrictMode>);
