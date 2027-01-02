import { StrictMode, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { decodeWaterFile, planBoat, planSailTrip, type SailTrip, type BoatPlan, type PlaceHit, type WaterFile } from '@transit/app-core';
import { PlaceInput } from '../components/PlaceInput';
import '../styles.css';

/** Boating on the web (v197), matching the iPhone's Boat screen. The water file is read and searched in this browser. */
const REASONS: Record<Extract<BoatPlan, { found: false }>['reason'], string> = {
  'outside-area': 'Outside the waters in the file (around Sydney).',
  'no-water-near-start': 'No clear water within 200 m of the start.',
  'no-water-near-end': 'No clear water within 200 m of the destination.',
  'too-far': 'Too far to plan in one go. Try a nearer destination.',
  'no-route': 'No route found that keeps off land and shallow water.',
};
const WINDS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const miles = (metres: number): string => `${(metres / 1852).toFixed(1)} nautical miles`;
const onMap = (p: { lat: number; lon: number }): PlaceHit => ({ name: 'Point on map', lat: p.lat, lon: p.lon, modes: [], stopCount: 0 });
const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

function Boat() {
  const [water, setWater] = useState<WaterFile | null>(null);
  const [problem, setProblem] = useState('');
  const [from, setFrom] = useState<PlaceHit | null>(null);
  const [to, setTo] = useState<PlaceHit | null>(null);
  const [knots, setKnots] = useState('20');
  const [draught, setDraught] = useState('0.5');
  const [fuel, setFuel] = useState('');
  const [plan, setPlan] = useState<BoatPlan | null>(null);
  // Sailing (v199), matching the iPhone.
  const [sailing, setSailing] = useState(false);
  const [windFrom, setWindFrom] = useState('180');
  const [windKnots, setWindKnots] = useState('12');
  const [waterline, setWaterline] = useState('8');
  const [sailDraught, setSailDraught] = useState('1.5');
  const [motor, setMotor] = useState('');
  const [sail, setSail] = useState<SailTrip | null>(null);
  const [motorMinutes, setMotorMinutes] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map>();
  const markers = useRef<maplibregl.Marker[]>([]);
  const haveStart = useRef(false);
  haveStart.current = from !== null;

  useEffect(() => {
    fetch('/watergrid.bin')
      .then(async (r) => {
        if (!r.ok) throw new Error('No water file. Run: npm run build-watergrid');
        setWater(decodeWaterFile(new Uint8Array(await r.arrayBuffer())));
      })
      .catch((e: unknown) => setProblem(e instanceof Error ? e.message : String(e)));
  }, []);

  useEffect(() => {
    const m = new maplibregl.Map({
      container: box.current!,
      center: [151.23, -33.84],
      zoom: 12,
      style: {
        version: 8,
        sources: { osm: { type: 'raster', tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], tileSize: 256, attribution: '© OpenStreetMap contributors' } },
        layers: [{ id: 'osm', type: 'raster', source: 'osm' }],
      },
    });
    m.on('load', () => {
      m.addSource('route', { type: 'geojson', data: EMPTY });
      m.addLayer({ id: 'route', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#1d4ed8', 'line-width': 4 } });
    });
    // The first tap sets the start, later ones the destination, as on the iPhone.
    m.on('click', (e) => (haveStart.current ? setTo : setFrom)(onMap({ lat: e.lngLat.lat, lon: e.lngLat.lng })));
    map.current = m;
    return () => m.remove();
  }, []);

  // A changed end or boat makes the shown route stale.
  useEffect(() => {
    setPlan(null);
    setSail(null);
  }, [from, to, knots, draught, fuel, sailing, windFrom, windKnots, waterline, sailDraught, motor]);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    markers.current.forEach((x) => x.remove());
    markers.current = [[from, '#15803d'] as const, [to, '#b91c1c'] as const].flatMap(([p, color]) => (p ? [new maplibregl.Marker({ color }).setLngLat([p.lon, p.lat]).addTo(m)] : []));
  }, [from, to]);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const draw = (): void => {
      const source = m.getSource('route') as maplibregl.GeoJSONSource | undefined;
      if (!source) return void m.once('load', draw);
      const path = sail?.found ? sail.path : plan?.found ? plan.path : null;
      source.setData(path ? { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: path.map((p) => [p.lon, p.lat]) } } : EMPTY);
    };
    draw();
  }, [plan, sail]);

  const speed = Number(knots), depth = Number(draught), burn = Number(fuel);
  const boatOk = sailing ? Number(waterline) > 0 && Number(sailDraught) > 0 && Number(windKnots) >= 0 : speed > 0 && depth > 0 && burn >= 0;
  const ready = water !== null && from !== null && to !== null && boatOk;
  const run = (): void => {
    if (!ready) return;
    if (sailing) {
      setSail(planSailTrip(water, from, to, { windFromDeg: Number(windFrom), windKnots: Number(windKnots), lwlM: Number(waterline), draughtM: Number(sailDraught) }));
      const powered = Number(motor) > 0 ? planBoat(water, from, to, { cruiseKnots: Number(motor), draughtM: Number(sailDraught) }) : null;
      setMotorMinutes(powered?.found ? powered.minutes : null);
      return;
    }
    setPlan(planBoat(water, from, to, { cruiseKnots: speed, draughtM: depth, ...(burn > 0 ? { fuelLitresPerHour: burn } : {}) }));
  };
  const number = (label: string, value: string, set: (v: string) => void) => (
    <label className="field"><span>{label}</span><input type="number" min="0" step="0.1" inputMode="decimal" value={value} onChange={(e) => set(e.target.value)} /></label>
  );

  return (
    <div className="app">
      <aside>
        <h1>Boat route</h1>
        <p className="status"><a href="/">Back to the journey planner</a></p>
        <p className="status warn">A planning aid, not a certified navigation system. Always check current official charts, and never treat a route as safe.</p>
        <PlaceInput label="From" groups={[]} value={from} onChange={setFrom} />
        <PlaceInput label="To" groups={[]} value={to} onChange={setTo} />
        <p className="status">Or tap the map: the start first, then the destination.</p>
        <label className="field"><span>Kind</span>
          <select value={sailing ? 'sail' : 'power'} onChange={(e) => setSailing(e.target.value === 'sail')}>
            <option value="power">Power</option>
            <option value="sail">Sail</option>
          </select>
        </label>
        {sailing ? (
          <>
            <label className="field"><span>Wind from</span>
              <select value={windFrom} onChange={(e) => setWindFrom(e.target.value)}>
                {WINDS.map((w, i) => <option key={w} value={String(i * 45)}>{w}</option>)}
              </select>
            </label>
            {number('Wind speed (knots)', windKnots, setWindKnots)}
            {number('Waterline length (m)', waterline, setWaterline)}
            {number('Draught (m)', sailDraught, setSailDraught)}
            {number('Motor speed (knots, optional)', motor, setMotor)}
          </>
        ) : (
          <>
            {number('Cruising speed (knots)', knots, setKnots)}
            {number('Draught (m)', draught, setDraught)}
            {number('Fuel (L per hour, optional)', fuel, setFuel)}
          </>
        )}
        <p><button type="button" disabled={!ready} onClick={run}>Plan route</button></p>
        {problem && <p className="error" role="alert">{problem}</p>}
        {!water && !problem && <p className="status">Loading the water file…</p>}
        {plan && !plan.found && <p className="error" role="alert">{REASONS[plan.reason]}</p>}
        {sail && !sail.found && <p className="error" role="alert">{sail.reason === 'no-wind' ? 'Enter a wind speed above 0.' : REASONS[sail.reason]}</p>}
        {sail?.found && (
          <section aria-label="Sailing route">
            <p><strong>About {Math.max(1, Math.round(sail.minutes))} min, {miles(sail.metres)}, {sail.turns} {sail.turns === 1 ? 'tack or gybe' : 'tacks or gybes'}</strong></p>
            {motorMinutes !== null && <p>Motoring would take about {Math.max(1, Math.round(motorMinutes))} min.</p>}
            {sail.warnings.map((w) => <p key={w} className="status warn">{w}</p>)}
            <h2>Legs</h2>
            <ol>{sail.legs.map((leg, i) => <li key={i}>Heading {String(Math.round(leg.headingDeg)).padStart(3, '0')}° true, {leg.knots.toFixed(1)} knots, {miles(leg.metres)}</li>)}</ol>
          </section>
        )}
        {plan?.found && (
          <section aria-label="Route">
            <p><strong>About {Math.max(1, Math.round(plan.minutes))} min, {miles(plan.metres)}</strong></p>
            {plan.litres !== undefined && <p>About {Math.ceil(plan.litres)} L of fuel, before any reserve</p>}
            {plan.movedStartM > 0 && <p className="status">Starts {plan.movedStartM} m from your point, in clear water.</p>}
            {plan.movedEndM > 0 && <p className="status">Ends {plan.movedEndM} m from your point, in clear water.</p>}
            {plan.warnings.map((w) => <p key={w} className="status warn">{w}</p>)}
            <h2>Legs</h2>
            <ol>{plan.legs.map((leg, i) => <li key={i}>Heading {String(Math.round(leg.bearingDeg)).padStart(3, '0')}° true, {miles(leg.metres)}</li>)}</ol>
            <p className="status">Water file made {water!.made}. Shallow water and speed zones: Transport for NSW, CC BY 3.0 AU. Coast and rivers: OpenStreetMap contributors.</p>
          </section>
        )}
      </aside>
      <div className="map" ref={box} />
    </div>
  );
}

createRoot(document.getElementById('root') as HTMLElement).render(<StrictMode><Boat /></StrictMode>);
