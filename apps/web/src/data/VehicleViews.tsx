import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import type { TransitMode } from '@transit/engine';
import {
  MODE_STYLE, routeChip, routeColor, bearingText, buildVehicleView, findTrip, fixAgeText, searchVehicles, speedText, summariseVehicles, vehicleRow, vehicleRows,
  type DataRoute, type VehicleRow,
} from '@transit/app-core';
import { OCCUPANCY_TEXT, fetchAllVehicles, fetchVehicles, vehicleFeedsForModes, type LiveFeedStatus, type VehiclesResponse } from '@transit/realtime';
import { DataMap } from './DataMap';
import { Empty, Link, ModeChip, type Lookup } from './common';
import { VEHICLES_REFRESH_MS, VEHICLES_URL } from './config';
import { ModeFilter } from './StopViews';

type Go = (route: DataRoute, replace?: boolean) => void;

/** Buses are left out of the default list: the feed holds several thousand vehicles. Pick Bus to see them. */
const DEFAULT_MODES: TransitMode[] = ['rail', 'metro', 'tram', 'ferry'];
const ROW_LIMIT = 300;

// ---------------------------------------------------------------------------
// Fetching
// ---------------------------------------------------------------------------

interface FeedState { response: VehiclesResponse | null; error: string; loading: boolean }

/**
 * Runs `load` now and every 30 s while the page is visible, for as long as `key` stays the same. A new key starts again from nothing,
 * so a list never shows the old mode's vehicles under the new one. Without the vehicles address nothing is fetched.
 */
function useVehicleFeed(load: (() => Promise<VehiclesResponse>) | null, key: string): FeedState {
  const [state, setState] = useState<FeedState>({ response: null, error: '', loading: Boolean(load) });
  useEffect(() => {
    setState({ response: null, error: '', loading: Boolean(load) });
    if (!load) return;
    let cancelled = false;
    const run = async (): Promise<void> => {
      if (document.hidden) return;
      try {
        const response = await load();
        if (!cancelled) setState({ response, error: '', loading: false });
      } catch (e) {
        if (!cancelled) setState((prev) => ({ response: prev.response, error: e instanceof Error ? e.message : String(e), loading: false }));
      }
    };
    void run();
    const timer = setInterval(() => void run(), VEHICLES_REFRESH_MS);
    return () => { cancelled = true; clearInterval(timer); };
    // The key holds everything `load` depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return state;
}

function useAllVehicles(modes: readonly TransitMode[]): FeedState {
  const url = VEHICLES_URL;
  return useVehicleFeed(url ? () => fetchAllVehicles(url, modes) : null, modes.join(','));
}

/** One vehicle, asked for by its trip id. Used on the vehicle page and the trip page. */
export function useVehicle(tripId: string | undefined, modes: readonly TransitMode[]): FeedState & { enabled: boolean } {
  const url = VEHICLES_URL;
  const state = useVehicleFeed(url && tripId ? () => fetchVehicles(url, modes, [tripId]) : null, `${tripId ?? ''}|${modes.join(',')}`);
  return { ...state, enabled: Boolean(url) };
}

function NotSetUp() {
  return (
    <Empty>
      Live vehicles are not set up. Start the dev server with <code>TFNSW_API_KEY=[REDACTED] npm run web</code> (it then runs the proxy itself), or set
      <code> VITE_LIVE_URL</code> (or <code>VITE_VEHICLES_URL</code>) to a proxy address, and reload.
    </Empty>
  );
}

const clock = (ms: number): string => new Date(ms).toLocaleTimeString('en-AU', { timeZone: 'Australia/Sydney', hour12: false });

function FeedStatuses({ feeds }: { feeds: readonly LiveFeedStatus[] }) {
  return (
    <p className="status">
      Feeds:{' '}
      {feeds.map((f, i) => (
        <span key={f.id} className={f.ok && !f.stale ? '' : 'error'}>
          {i > 0 ? ' · ' : ''}{f.id} {f.ok ? (f.stale ? 'stale' : 'ok') : 'unavailable'}{f.ok && f.fetchedAtMs ? ` ${clock(f.fetchedAtMs)}` : ''}{f.error && !f.ok ? ` (${f.error})` : ''}
        </span>
      ))}
    </p>
  );
}

// ---------------------------------------------------------------------------
// The list
// ---------------------------------------------------------------------------

/** The route number as a coloured chip, linked to the route when the timetable has it. */
function RouteChip({ row, lookup }: { row: VehicleRow; lookup: Lookup }) {
  const chipRoute = row.route === undefined ? undefined : lookup.index.tt.routes[row.route];
  const chip = <span className="chip" style={routeChip({ mode: row.mode ?? 'other', shortName: row.routeShort, ...(chipRoute ? { longName: chipRoute.longName, id: chipRoute.id } : {}) })}>{row.routeShort || (row.mode ? MODE_STYLE[row.mode].label : '?')}</span>;
  const route = row.route === undefined ? undefined : lookup.index.tt.routes[row.route];
  return route ? <Link to={{ page: 'route', id: route.id }}>{chip}</Link> : chip;
}

export function VehiclesList({ lookup, q, mode, go }: { lookup: Lookup; q: string; mode: TransitMode | undefined; go: Go }) {
  const modes = mode ? [mode] : DEFAULT_MODES;
  const feed = useAllVehicles(modes);
  const [hideStale, setHideStale] = useState(true);
  const deferred = useDeferredValue(q);

  const rows = useMemo(() => (feed.response ? vehicleRows(lookup.index, feed.response.vehicles, feed.response.fetchedAtMs) : []), [lookup, feed.response]);
  const summary = useMemo(() => summariseVehicles(rows), [rows]);
  const found = useMemo(() => searchVehicles(rows, { q: deferred, hideStale }), [rows, deferred, hideStale]);
  const shown = found.slice(0, ROW_LIMIT);

  return (
    <section>
      <h2>Live vehicles</h2>
      {!VEHICLES_URL ? <NotSetUp /> : (
        <>
          <div className="filters">
            <input value={q} autoFocus placeholder="Search by number, set, model, route, destination or stop, for example waratah or T1" aria-label="Search vehicles"
              onChange={(e) => go({ page: 'vehicles', q: e.target.value, ...(mode ? { mode } : {}) }, true)} />
            <label className="check"><input type="checkbox" checked={hideStale} onChange={(e) => setHideStale(e.target.checked)} /> Hide positions older than 10 minutes</label>
          </div>
          <ModeFilter mode={mode} onChange={(m) => go({ page: 'vehicles', q, ...(m ? { mode: m } : {}) }, true)} />
          <p className="status">
            JSON: {jsonLink({ modes: modes.join(','), all: '1' }) ? <a href={jsonLink({ modes: modes.join(','), all: '1' })} target="_blank" rel="noreferrer">as this app uses it</a> : null}
            {' · '}<a href={jsonLink({ modes: modes.join(','), all: '1', raw: '1', ...(q ? { match: q } : {}) })} target="_blank" rel="noreferrer">raw, as decoded{q ? ` (matching "${q}")` : ''}</a>
            {' · '}<a href={jsonLink({ modes: modes.join(','), all: '1', raw: 'wire', ...(q ? { match: q } : {}) })} target="_blank" rel="noreferrer">raw, every field{q ? ` (matching "${q}")` : ''}</a>
            {vehicleFeedsForModes(modes).map((f) => <span key={f.id}>{' · '}<a href={jsonLink({ modes: modes.join(','), raw: 'bin', feed: f.id })}>{f.id} as TfNSW sent it (.pb)</a></span>)}
          </p>
          {!mode ? <p className="status">Showing trains, Metro, light rail and ferries. Pick Bus for buses (several thousand vehicles).</p> : null}

          {feed.error ? <p className="status error">{feed.error}{feed.response ? ' Showing the last answer.' : ''}</p> : null}
          {feed.loading && !feed.response ? <p className="status">Asking the proxy for vehicles…</p> : null}

          {feed.response ? (
            <>
              <div className="cards">
                <div className="card"><strong>{summary.total.toLocaleString('en-AU')}</strong><span>vehicles reporting</span></div>
                <div className="card"><strong>{summary.withPosition.toLocaleString('en-AU')}</strong><span>with a position</span></div>
                <div className="card"><strong>{summary.stale.toLocaleString('en-AU')}</strong><span>position over 10 min old</span></div>
                <div className="card"><strong>{summary.withConsist.toLocaleString('en-AU')}</strong><span>with a car list</span></div>
                <div className="card"><strong>{summary.matched.toLocaleString('en-AU')}</strong><span>found in the timetable</span></div>
              </div>
              <div className="two-col">
                <div>
                  <h3>By model</h3>
                  {summary.byModel.length ? <ul className="plain">{summary.byModel.map((m) => <li key={m.model}><button type="button" className="linklike" onClick={() => go({ page: 'vehicles', q: m.model, ...(mode ? { mode } : {}) }, true)}>{m.model}</button> <small>{m.count.toLocaleString('en-AU')}</small></li>)}</ul> : <Empty>The feeds name no models.</Empty>}
                </div>
                <div>
                  <h3>How full</h3>
                  <ul className="plain">{summary.byOccupancy.map((o) => <li key={o.level}>{o.text} <small>{o.count.toLocaleString('en-AU')}</small></li>)}</ul>
                  <p className="status">Counts every vehicle listed, including ones with an old position. Some feeds never send how full a vehicle is. By feed (reporting / not reporting, old positions in brackets):</p>
                  <ul className="plain">{summary.occupancyByFeed.map((f) => <li key={f.feed}>{f.feed} <small>{f.reporting.toLocaleString('en-AU')} / {f.notReporting.toLocaleString('en-AU')} ({f.stale.toLocaleString('en-AU')} old)</small></li>)}</ul>
                </div>
              </div>
              <p className="status">
                As of {clock(feed.response.fetchedAtMs)} Sydney time, refreshed every 30 s. Only vehicles the feed ties to a trip are listed.
                {feed.response.truncated ? ' The feed held more vehicles than one answer carries, so the list is cut. Narrow it by mode.' : ''}
              </p>
              <FeedStatuses feeds={feed.response.feeds} />

              <h3>{found.length.toLocaleString('en-AU')} {found.length === 1 ? 'vehicle' : 'vehicles'}{deferred.trim() ? ` matching "${deferred.trim()}"` : ''}</h3>
              {found.length === 0 ? <Empty>No vehicles match.</Empty> : (
                <div className="scroll-x">
                  <table className="grid">
                    <thead><tr><th>Route</th><th>Vehicle</th><th>Class or model</th><th>Going to</th><th>Now at</th><th>How full</th><th className="num">Speed</th><th>Last fix</th><th className="num">Cars</th></tr></thead>
                    <tbody>
                      {shown.map((r) => (
                        <tr key={r.tripId}>
                          <td><RouteChip row={r} lookup={lookup} /></td>
                          <td><Link to={{ page: 'vehicle', id: r.tripId }}>{r.name}</Link>{r.vehicle.vehicleId && r.vehicle.vehicleId !== r.name ? <><br /><small>{r.vehicle.vehicleId}</small></> : null}</td>
                          <td>{r.className || r.vehicle.model || ''}{r.className && r.vehicle.model && r.vehicle.model !== r.className ? <><br /><small>{r.vehicle.model}</small></> : null}</td>
                          <td>{r.matched ? r.headsign : <small>not in the timetable</small>}</td>
                          <td>{r.stop !== undefined ? <Link to={{ page: 'stop', id: lookup.index.tt.stops[r.stop]?.id ?? '' }}>{r.stopName}</Link> : ''}</td>
                          <td>{r.vehicle.occupancy ? OCCUPANCY_TEXT[r.vehicle.occupancy] : ''}</td>
                          <td className="num">{speedText(r.vehicle.position?.speedMps)}</td>
                          <td className={r.stale ? 'live-cell bad' : ''}>{fixAgeText(r.ageSec)}</td>
                          <td className="num">{r.vehicle.consist?.length ?? ''}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {found.length > ROW_LIMIT ? <p className="status">Showing the first {ROW_LIMIT}. Narrow the search to see others.</p> : null}
            </>
          ) : null}
        </>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// One vehicle
// ---------------------------------------------------------------------------

const yesNo = (value: boolean | undefined): string => (value === undefined ? '' : value ? 'yes' : 'no');

// ---------------------------------------------------------------------------
// Raw JSON, for troubleshooting
// ---------------------------------------------------------------------------

/** Where the proxy's vehicles endpoint is, as an absolute address that opens in a new tab. */
function jsonLink(params: Record<string, string>): string | undefined {
  if (!VEHICLES_URL) return undefined;
  const url = new URL(VEHICLES_URL, window.location.href);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return url.toString();
}

const feedIdsFor = (modes: readonly TransitMode[]): string[] => vehicleFeedsForModes(modes).map((f) => f.id);

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" onClick={() => { void navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }, () => undefined); }}>
      {done ? 'Copied' : 'Copy'}
    </button>
  );
}

/** The vehicle as the proxy sends it, and (loaded when opened) the feed entity exactly as decoded, nothing dropped or renamed. */
function RawVehicleJson({ id, vehicle, modes }: { id: string; vehicle: unknown; modes: readonly TransitMode[] }) {
  const [open, setOpen] = useState(false);
  const [raw, setRaw] = useState<{ text?: string; error?: string }>({});
  const [wire, setWire] = useState<{ text?: string; error?: string }>({});
  const processed = JSON.stringify({ tripId: id, ...(vehicle as object) }, null, 2);
  const link = jsonLink({ modes: modes.join(','), raw: '1', trips: id });
  const wireLink = jsonLink({ modes: modes.join(','), raw: 'wire', trips: id });
  const wholeLink = jsonLink({ modes: modes.join(','), all: '1', raw: 'wire' });
  const binLinks = feedIdsFor(modes).map((feedId) => ({ id: feedId, href: jsonLink({ modes: modes.join(','), raw: 'bin', feed: feedId }) ?? '' }));
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const load = (url: string | undefined, set: (v: { text?: string; error?: string }) => void) => {
      if (!url) return;
      fetch(url).then(async (r) => {
        const body = await r.json();
        if (!cancelled) set(r.ok ? { text: JSON.stringify(body, null, 2) } : { error: body?.error ?? `HTTP ${r.status}` });
      }).catch((e) => { if (!cancelled) set({ error: e instanceof Error ? e.message : String(e) }); });
    };
    load(link, setRaw);
    load(wireLink, setWire);
    return () => { cancelled = true; };
  }, [open, link, wireLink]);
  return (
    <details className="raw-json" onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>Raw JSON</summary>
      <h4>As this app uses it <CopyButton text={processed} /></h4>
      <pre className="json">{processed}</pre>
      <h4>Exactly as decoded from the feed {raw.text ? <CopyButton text={raw.text} /> : null} {link ? <a href={link} target="_blank" rel="noreferrer">open</a> : null}</h4>
      {raw.error ? <p className="status error">{raw.error}</p> : raw.text ? <pre className="json">{raw.text}</pre> : <p className="status">Loading…</p>}
      <p className="status">
        Not just this vehicle: {wholeLink ? <a href={wholeLink} target="_blank" rel="noreferrer">every vehicle in the {modes.join(', ')} feeds, every field</a> : null}
        {binLinks.map((b) => <span key={b.id}>{' · '}<a href={b.href}>{b.id} as TfNSW sent it (.pb)</a></span>)}
      </p>
      <h4>Every field in the feed, by field number (no schema) {wire.text ? <CopyButton text={wire.text} /> : null} {wireLink ? <a href={wireLink} target="_blank" rel="noreferrer">open</a> : null}</h4>
      {wire.error ? <p className="status error">{wire.error}</p> : wire.text ? <pre className="json">{wire.text}</pre> : <p className="status">Loading…</p>}
    </details>
  );
}

export function VehiclePage({ lookup, id }: { lookup: Lookup; id: string }) {
  const { index } = lookup;
  const found = useMemo(() => findTrip(index, id), [index, id]);
  const knownMode = found ? index.tt.routes[index.tt.patterns[found.pattern]?.routeIndex ?? -1]?.mode : undefined;
  // A trip the timetable does not hold could be on any feed except buses (asking the bus feed costs the proxy a big decode).
  const feed = useVehicle(id, knownMode ? [knownMode] : DEFAULT_MODES);
  const vehicle = feed.response?.vehicles[id];
  const nowMs = feed.response?.fetchedAtMs ?? Date.now();
  const row = useMemo(() => (vehicle ? vehicleRow(index, id, vehicle, nowMs) : undefined), [index, id, vehicle, nowMs]);
  const view = useMemo(
    () => (row ? buildVehicleView({ mode: row.mode ?? 'other', routeShortName: row.routeShort, vehicle: row.vehicle, nowMs }) : undefined),
    [row, nowMs],
  );

  if (!feed.enabled) return <section><h2>Vehicle</h2><NotSetUp /></section>;
  if (feed.loading && !feed.response) return <section><h2>Vehicle</h2><p className="status">Asking the proxy for this vehicle…</p></section>;
  if (!row || !view) {
    return (
      <section>
        <h2>Vehicle not reporting</h2>
        {feed.error ? <p className="status error">{feed.error}</p> : null}
        <Empty>The live feeds have no vehicle on the trip "{id}" right now. It may not have started, may have finished, or may not report. <Link to={{ page: 'vehicles', q: '' }}>All vehicles</Link>{found ? <> · <Link to={{ page: 'trip', id }}>The scheduled run</Link></> : null}</Empty>
      </section>
    );
  }

  const v = row.vehicle;
  const route = row.route === undefined ? undefined : index.tt.routes[row.route];
  const color = routeColor({ mode: row.mode ?? 'other', shortName: row.routeShort, ...(route ? { longName: route.longName, id: route.id } : {}) });
  const lat = v.position?.lat;
  const lon = v.position?.lon;
  return (
    <section>
      <p className="crumbs"><Link to={{ page: 'vehicles', q: '', ...(row.mode ? { mode: row.mode } : {}) }}>Vehicles</Link></p>
      <h2>{row.mode ? <ModeChip mode={row.mode} /> : null} {row.name}</h2>
      <p>{view.headline}</p>
      {feed.error ? <p className="status error">{feed.error} Showing the last answer.</p> : null}

      <div className="two-col">
        <div>
          <table className="facts">
            <tbody>
              {route ? <tr><th>Route</th><td><Link to={{ page: 'route', id: route.id }}>{route.shortName ? `${route.shortName} ` : ''}{route.longName}</Link></td></tr> : null}
              {row.matched ? <tr><th>Going to</th><td>{row.headsign}</td></tr> : null}
              <tr><th>Trip</th><td>{row.matched ? <Link to={{ page: 'trip', id }}>{id}</Link> : <>{id} <small>(not in the timetable)</small></>}</td></tr>
              {row.stop !== undefined ? <tr><th>Now at</th><td><Link to={{ page: 'stop', id: index.tt.stops[row.stop]?.id ?? '' }}>{row.stopName}</Link></td></tr> : v.currentStopId ? <tr><th>Location code</th><td>{v.currentStopId} <small>(not a timetable stop; Sydney Trains sends track location codes here)</small></td></tr> : null}
              {v.stopStatus ? <tr><th>Stop status</th><td>{v.stopStatus.replace('_', ' ')}{v.stopSequence !== undefined ? <small> (stop {v.stopSequence})</small> : null}</td></tr> : v.stopSequence !== undefined ? <tr><th>Stop sequence</th><td>{v.stopSequence}</td></tr> : null}
              {v.routeId ? <tr><th>Feed route id</th><td>{v.routeId}</td></tr> : null}
              {v.scheduleRelationship ? <tr><th>Schedule relationship</th><td>{v.scheduleRelationship} <small>(raw; 0 is scheduled)</small></td></tr> : null}
              {v.congestion ? <tr><th>Congestion</th><td>{['', 'running smoothly', 'stop and go', 'congestion', 'severe congestion'][v.congestion] ?? v.congestion}</td></tr> : null}
              {v.performingPriorTrip ? <tr><th>Prior trip</th><td>still finishing an earlier trip</td></tr> : null}
              {v.specialAttributes ? <tr><th>Special attributes (raw)</th><td>{v.specialAttributes}</td></tr> : null}
              {v.vehicleId ? <tr><th>Vehicle id</th><td>{v.vehicleId}</td></tr> : null}
              {view.carIds ? <tr><th>Car numbers in the id</th><td>{view.carIds.ids.length} cars: {view.carIds.ids.join(', ')} <small>(TfNSW masks these{view.carIds.matchesConsist === undefined ? '' : view.carIds.matchesConsist ? '; the count matches the car list' : '; the count does NOT match the car list'})</small></td></tr> : null}
              {v.label ? <tr><th>Label</th><td>{v.label}</td></tr> : null}
              {v.model ? <tr><th>Model</th><td>{v.model}</td></tr> : null}
              {view.fleet.found ? <tr><th>Fleet class</th><td>{view.fleet.className} <small>(matched on {view.fleet.matchedOn})</small></td></tr> : null}
              {view.setNumber ? <tr><th>Set number</th><td>{view.setNumber.value} <small>({view.setNumber.source})</small></td></tr> : null}
              {v.occupancy ? <tr><th>How full</th><td>{OCCUPANCY_TEXT[v.occupancy]}</td></tr> : null}
              {v.airConditioned !== undefined ? <tr><th>Air conditioned</th><td>{yesNo(v.airConditioned)}</td></tr> : null}
              {v.wheelchair !== undefined ? <tr><th>Wheelchair (raw)</th><td>{v.wheelchair}</td></tr> : null}
              {lat !== undefined && lon !== undefined ? <tr><th>Position</th><td>{lat.toFixed(5)}, {lon.toFixed(5)}</td></tr> : null}
              {v.position?.bearing !== undefined ? <tr><th>Heading</th><td>{v.position.bearing}° {bearingText(v.position.bearing)}</td></tr> : null}
              {v.position?.speedMps !== undefined ? <tr><th>Speed</th><td>{speedText(v.position.speedMps)}</td></tr> : null}
              {v.position?.trackDirection ? <tr><th>Track direction</th><td>{v.position.trackDirection}</td></tr> : null}
              {v.fixTimeSec !== undefined ? <tr><th>Last fix</th><td>{clock(v.fixTimeSec * 1000)} <small>({fixAgeText(row.ageSec)})</small></td></tr> : null}
              {v.feed ? <tr><th>Feed</th><td>{v.feed}</td></tr> : null}
            </tbody>
          </table>
          <p className="status">{view.position.text}</p>
          {feed.response ? <p className="status">Refreshed {clock(feed.response.fetchedAtMs)} Sydney time, every 30 s.</p> : null}
        </div>
        <div>
          {lat !== undefined && lon !== undefined ? <DataMap points={[{ lat, lon, label: row.name }]} color={color} height={300} /> : <Empty>The vehicle reported no position.</Empty>}
        </div>
      </div>

      <RawVehicleJson id={id} vehicle={v} modes={knownMode ? [knownMode] : DEFAULT_MODES} />

      {view.consist.length ? (
        <>
          <h3>Cars ({view.consist.length})</h3>
          <div className="scroll-x">
            <table className="grid">
              <thead><tr><th className="num">#</th><th>Car</th><th>Type</th><th>How full</th><th>Facilities</th></tr></thead>
              <tbody>
                {view.consist.map((car) => (
                  <tr key={car.order}>
                    <td className="num">{car.order}</td>
                    <td>{car.label}</td>
                    <td>{car.typeName ?? ''}{car.typeName && car.typeSource ? <small> ({car.typeSource})</small> : null}</td>
                    <td>{car.occupancyText ?? ''}</td>
                    <td>{car.facilities.map((f) => `${f.text} (${f.source})`).join(', ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {view.layoutNote ? <p className="status">{view.layoutNote}</p> : null}
        </>
      ) : null}
    </section>
  );
}

/** A line on the trip page: which vehicle is running this run now, linked to its page. Renders nothing when vehicles are off. */
export function TripVehicleLine({ realtimeId, mode }: { realtimeId: string; mode: TransitMode }) {
  const feed = useVehicle(realtimeId, [mode]);
  if (!feed.enabled) return null;
  const vehicle = feed.response?.vehicles[realtimeId];
  if (!vehicle) return <p className="status">{feed.loading ? 'Looking for the vehicle…' : feed.error || 'No vehicle is reporting on this run right now.'}</p>;
  const name = vehicle.label || vehicle.vehicleId || realtimeId;
  return <p>Vehicle now: <Link to={{ page: 'vehicle', id: realtimeId }}>{name}</Link>{vehicle.model ? <small> ({vehicle.model})</small> : null}</p>;
}
