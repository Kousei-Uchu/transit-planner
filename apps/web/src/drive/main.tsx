import { StrictMode, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { NSW_LICENCES, type PlaceHit } from '@transit/app-core';
import type { BridgeDrive, DriveWalk, DriveWalkOption } from '@transit/bridge/src/index';
import { PlaceInput } from '../components/PlaceInput';
import { useRoadWorker } from '../lib/useRoadWorker';
import { carParkReplies, remember, ROADS_URL, tollMatch } from '../lib/roadsLive';
import '../styles.css';

/** Driving and drive then walk on the web (v202), matching the iPhone's Drive screen. No live guidance here. */
type Line = { lat: number; lon: number }[];
const onMap = (p: { lat: number; lon: number }): PlaceHit => ({ name: 'Point on map', lat: p.lat, lon: p.lon, modes: [], stopCount: 0 });
const mins = (seconds: number): number => Math.max(1, Math.round(seconds / 60));
const km = (metres: number): string => (metres >= 1000 ? `${(metres / 1000).toFixed(1)} km` : `${Math.round(metres)} m`);
const geo = (line: Line | undefined): GeoJSON.FeatureCollection => ({
  type: 'FeatureCollection',
  features: line ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line.map((p) => [p.lon, p.lat]) } }] : [],
});

interface Places { areas: { lat: number; lon: number; radiusMetres: number; strength: 'avoid' | 'never' }[]; streets: string[] }
function loadPlaces(): Places {
  try {
    const saved = JSON.parse(localStorage.getItem('drivePlaces') ?? '') as Places;
    if (Array.isArray(saved.areas) && Array.isArray(saved.streets)) return saved;
  } catch {
    // Nothing saved yet.
  }
  return { areas: [], streets: [] };
}

function Drive() {
  const [from, setFrom] = useState<PlaceHit | null>(null);
  const [to, setTo] = useState<PlaceHit | null>(null);
  const [licence, setLicence] = useState('');
  const [tolls, setTolls] = useState('');
  const [motorways, setMotorways] = useState(false);
  const [unsealed, setUnsealed] = useState(false);
  const [drive, setDrive] = useState<BridgeDrive | null>(null);
  const [parks, setParks] = useState<DriveWalk | null>(null);
  const [chosen, setChosen] = useState<DriveWalkOption | null>(null);
  const [busy, setBusy] = useState(false);
  const [toll, setToll] = useState('');
  const [stations, setStations] = useState<{ id: string; name: string; lat: number; lon: number; status: string }[] | null>(null);
  const [stationNote, setStationNote] = useState('');
  const [problem, setProblem] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map>();
  const markers = useRef<maplibregl.Marker[]>([]);
  const { call, forget } = useRoadWorker();
  const [places, setPlaces] = useState<Places>(loadPlaces);
  const [adding, setAdding] = useState('');
  const [street, setStreet] = useState('');
  const addingRef = useRef('');
  addingRef.current = adding;
  const haveStart = useRef(false);
  haveStart.current = from !== null;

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
      m.addSource('drive', { type: 'geojson', data: geo(undefined) });
      m.addSource('walk', { type: 'geojson', data: geo(undefined) });
      m.addLayer({ id: 'drive', type: 'line', source: 'drive', paint: { 'line-color': '#1d4ed8', 'line-width': 4 } });
      m.addLayer({ id: 'walk', type: 'line', source: 'walk', paint: { 'line-color': '#15803d', 'line-width': 4, 'line-dasharray': [1, 1.5] } });
    });
    m.on('click', (e) => {
      const at = { lat: e.lngLat.lat, lon: e.lngLat.lng };
      // While "Add an area" is chosen a tap adds one, and only one.
      const strength = addingRef.current;
      if (strength === 'avoid' || strength === 'never') {
        setPlaces((p) => ({ ...p, areas: [...p.areas, { ...at, radiusMetres: 300, strength }] }));
        setAdding('');
      } else (haveStart.current ? setTo : setFrom)(onMap(at));
    });
    map.current = m;
    return () => {
      m.remove();
    };
  }, []);

  useEffect(() => {
    forget();
    setDrive(null);
    setToll('');
    setStations(null);
    setStationNote('');
    setParks(null);
    setChosen(null);
    setBusy(false);
    setProblem('');
  }, [from, to, licence, tolls, motorways, unsealed, places]);

  useEffect(() => {
    try {
      localStorage.setItem('drivePlaces', JSON.stringify(places));
    } catch {
      // Private browsing: the places last until the page closes.
    }
  }, [places]);

  const request = () => ({
    from: { lat: from!.lat, lon: from!.lon },
    to: { lat: to!.lat, lon: to!.lon },
    ...(licence ? { licence } : {}),
    ...(tolls || motorways || unsealed ? { avoid: { ...(tolls ? { toll: tolls } : {}), ...(motorways ? { motorway: 'avoid' } : {}), ...(unsealed ? { unsealed: 'avoid' } : {}) } } : {}),
    ...(places.areas.length ? { avoidAreas: places.areas } : {}),
    ...(places.streets.length ? { preferStreets: places.streets } : {}),
  });
  const run = (work: () => Promise<void>): void => {
    setBusy(true);
    setProblem('');
    work()
      .catch((e: unknown) => setProblem(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false));
  };

  // The same calls and wording as the iPhone.
  const priceTolls = async (path: Line): Promise<void> => {
    const now = new Date();
    const { body } = await call<{ body: string }>('tollRequest', { points: path, departureTime: now.toISOString() });
    const reply = await tollMatch(body);
    const sydney = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const p = Object.fromEntries(sydney.formatToParts(now).map((x) => [x.type, x.value]));
    const t = await call<{ found: boolean; minCents: number; maxCents: number; harbour: string; unsure: boolean }>('tollRead', { reply, points: path, date: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) });
    const money = (c: number): string => `$${(c / 100).toFixed(2)}`;
    setToll(!t.found ? 'No toll price came back.' : `Tolls leaving now: ${t.minCents === t.maxCents ? money(t.minCents) : `${money(t.minCents)} to ${money(t.maxCents)}`}${t.harbour === 'unknown' ? ', plus the harbour toll' : ''}${t.unsure ? ' (uncertain: the route matched poorly)' : ''}`);
  };
  const findStations = async (): Promise<void> => {
    const at = { lat: to!.lat, lon: to!.lon };
    const { replies, missed } = await carParkReplies(at);
    const read = await call<{ options: NonNullable<typeof stations>; places: { id: string; lat: number; lon: number }[]; unreadable: number }>('parkingRead', { replies, to: at });
    remember(Object.fromEntries(read.places.map((x) => [x.id, [x.lat, x.lon] as [number, number]])));
    setStations(read.options);
    setStationNote(missed + read.unreadable ? `${missed + read.unreadable} could not be read.` : '');
  };

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    markers.current.forEach((x) => x.remove());
    const park = chosen ? ([chosen, '#1d4ed8'] as const) : ([null, ''] as const);
    markers.current = ([[from, '#15803d'], [to, '#b91c1c'], park] as const).flatMap(([p, color]) => (p ? [new maplibregl.Marker({ color }).setLngLat([p.lon, p.lat]).addTo(m)] : []));
  }, [from, to, chosen]);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const draw = (): void => {
      const d = m.getSource('drive') as maplibregl.GeoJSONSource | undefined;
      if (!d) return void m.once('load', draw);
      d.setData(geo(chosen ? chosen.drivePath : drive?.found ? drive.path : undefined));
      (m.getSource('walk') as maplibregl.GeoJSONSource).setData(geo(chosen?.walkPath));
    };
    draw();
  }, [drive, chosen]);

  return (
    <div className="app">
      <aside>
        <h1>Drive</h1>
        <p className="status"><a href="/">Back to the journey planner</a></p>
        <p className="status warn">Times use a rough figure for traffic. Road signs come first.</p>
        <PlaceInput label="From" groups={[]} value={from} onChange={setFrom} />
        <PlaceInput label="To" groups={[]} value={to} onChange={setTo} />
        <p className="status">Or tap the map: the start first, then the destination.</p>
        <label className="field"><span>Licence</span>
          <select value={licence} onChange={(e) => setLicence(e.target.value)}>
            <option value="">Not stated</option>
            {Object.entries(NSW_LICENCES).map(([id, l]) => <option key={id} value={id}>{l.name}</option>)}
          </select>
        </label>
        <label className="field"><span>Toll roads</span>
          <select value={tolls} onChange={(e) => setTolls(e.target.value)}>
            <option value="">Use them</option>
            <option value="avoid">Avoid if reasonable</option>
            <option value="never">Never</option>
          </select>
        </label>
        <label><input type="checkbox" checked={motorways} onChange={(e) => setMotorways(e.target.checked)} /> Avoid motorways</label>{' '}
        <label><input type="checkbox" checked={unsealed} onChange={(e) => setUnsealed(e.target.checked)} /> Avoid unsealed roads</label>
        <details>
          <summary>Areas to avoid and streets to prefer</summary>
          <label className="field"><span>Add an area (300 m), then tap the map</span>
            <select value={adding} onChange={(e) => setAdding(e.target.value)}>
              <option value="">Not adding</option>
              <option value="avoid">Avoid if reasonable</option>
              <option value="never">Never drive through</option>
            </select>
          </label>
          <ul>
            {places.areas.map((a, i) => (
              <li key={`a${i}`}>Area {i + 1}, {a.strength} <button type="button" onClick={() => setPlaces({ ...places, areas: places.areas.filter((_, k) => k !== i) })}>Remove</button></li>
            ))}
            {places.streets.map((n) => (
              <li key={n}>Prefer {n} <button type="button" onClick={() => setPlaces({ ...places, streets: places.streets.filter((x) => x !== n) })}>Remove</button></li>
            ))}
          </ul>
          <label className="field"><span>Street to prefer</span><input value={street} onChange={(e) => setStreet(e.target.value)} /></label>
          <button type="button" disabled={!street.trim() || places.streets.includes(street.trim())} onClick={() => { setPlaces({ ...places, streets: [...places.streets, street.trim()] }); setStreet(''); }}>Add street</button>
        </details>
        <p>
          <button type="button" disabled={!from || !to || busy} onClick={() => run(async () => setDrive(await call<BridgeDrive>('routeDrive', request())))}>
            {busy ? 'Planning…' : 'Plan drive'}
          </button>
        </p>
        {problem && <p className="error" role="alert">{problem}</p>}
        {drive && !drive.found && <p className="error" role="alert">{drive.reason === 'no-road-near-start' ? 'No road near the start.' : drive.reason === 'no-road-near-end' ? 'No road near the destination.' : 'No driving route found.'}</p>}
        {drive?.found && (
          <section aria-label="Route">
            <p><strong>About {mins(drive.seconds)} min, {km(drive.metres)}</strong></p>
            {drive.tolledMetres > 0 && <p>Uses toll roads ({km(drive.tolledMetres)}).</p>}
            {ROADS_URL && drive.tolledMetres > 0 && (
              <p>
                <button type="button" disabled={busy} onClick={() => run(() => priceTolls(drive.path))}>Price the tolls</button>{' '}
                <span className="status">Sends this route to Transport for NSW.</span>
              </p>
            )}
            {toll && <p aria-live="polite">{toll}</p>}
            {ROADS_URL && <p><button type="button" disabled={busy} onClick={() => run(findStations)}>Find Park&amp;Ride near the destination</button></p>}
            {stations && (stations.length ? <ul>{stations.map((s) => <li key={s.id}>{s.name}: {s.status}</li>)}</ul> : <p>No Park&amp;Ride car park within 1.5 km.</p>)}
            {stationNote && <p className="status">{stationNote}</p>}
            <ol>{drive.steps.map((s, i) => <li key={i}>{s.text}</li>)}</ol>
            <p>
              <button type="button" disabled={busy} onClick={() => run(async () => {
                const found = await call<DriveWalk>('driveThenWalk', { ...request(), stations: (stations ?? []).map(({ name, lat, lon }) => ({ name, lat, lon })) });
                setParks(found);
                setChosen(found.options[0] ?? null);
              })}>
                Park, then walk the rest
              </button>
            </p>
          </section>
        )}
        {parks && !parks.found && <p className="error" role="alert">{parks.reason === 'no-car-park' ? 'No car park within 1.2 km of the destination is on file.' : 'No driving route to a nearby car park was found.'}</p>}
        {parks?.found && (
          <section aria-label="Car parks">
            <h2>Drive then walk</h2>
            <ul>
              {parks.options.map((o, i) => (
                <li key={i}>
                  <button type="button" aria-pressed={o === chosen} onClick={() => setChosen(o)}>{o.name ?? 'Unnamed car park'}: {mins(o.totalSec)} min</button>
                  <br />Drive {mins(o.driveSec)} min, walk {mins(o.walkSec)} min ({km(o.walkM)}{o.walkEstimated ? ', estimated' : ''}). {o.fee === undefined ? 'Fee not recorded' : o.fee ? 'Paid' : 'Free'}{o.tolledM > 0 ? ', uses toll roads' : ''}.
                </li>
              ))}
            </ul>
            <p className="status">Includes {mins(parks.options[0]!.parkSec)} min to park. Prices, opening hours and free spaces are not checked. Car parks: OpenStreetMap contributors.</p>
          </section>
        )}
      </aside>
      <div className="map" ref={box} />
    </div>
  );
}

createRoot(document.getElementById('root') as HTMLElement).render(<StrictMode><Drive /></StrictMode>);
