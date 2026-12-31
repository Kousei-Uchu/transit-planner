import { useDeferredValue, useMemo, useState } from 'react';
import type { TransitMode } from '@transit/engine';
import {
  MODE_ORDER, MODE_STYLE, routeChip, departures, formatClock, liveAtStop, nearestStops, parseClock, searchStops, stopDetail,
  type DataRoute, type NearStop, type StopRow,
} from '@transit/app-core';
import { stripFeedPrefix, type LiveAlert } from '@transit/realtime';
import { AlertsHere } from './AlertsView';
import { DataMap } from './DataMap';
import {
  Chips, Empty, Link, LiveCell, LiveNote, WhenPicker, mapsLink, platformOf, prettyDate, resolveStop, useLiveTrips, type Lookup, type When,
} from './common';

type Go = (route: DataRoute, replace?: boolean) => void;

/** Mode filter buttons shared by the stop and route lists. */
export function ModeFilter({ mode, onChange }: { mode: TransitMode | undefined; onChange: (mode: TransitMode | undefined) => void }) {
  return (
    <div className="mode-filter" role="group" aria-label="Mode">
      <button type="button" className={mode ? '' : 'on'} onClick={() => onChange(undefined)}>All</button>
      {MODE_ORDER.filter((m) => m !== 'other').map((m) => (
        <button key={m} type="button" className={mode === m ? 'on' : ''} onClick={() => onChange(m)} style={mode === m ? { background: MODE_STYLE[m].color, borderColor: MODE_STYLE[m].color } : undefined}>
          {MODE_STYLE[m].label}
        </button>
      ))}
    </div>
  );
}

function StopTable({ rows, showDistance }: { rows: (StopRow | NearStop)[]; showDistance?: boolean }) {
  return (
    <table className="grid">
      <thead><tr><th>Stop</th><th>Modes</th>{showDistance ? <th className="num">Distance</th> : null}<th className="num">Patterns</th></tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.stop}>
            <td><Link to={{ page: 'stop', id: r.id }}>{r.name}</Link><br /><small>{r.id}</small></td>
            <td><Chips modes={r.modes} /></td>
            {showDistance ? <td className="num">{'meters' in r ? (r.meters < 1000 ? `${r.meters} m` : `${(r.meters / 1000).toFixed(1)} km`) : ''}</td> : null}
            <td className="num">{r.patterns}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function StopsList({ lookup, q, mode, go }: { lookup: Lookup; q: string; mode: TransitMode | undefined; go: Go }) {
  const { index } = lookup;
  const deferred = useDeferredValue(q);
  const [near, setNear] = useState<{ rows: NearStop[] } | { error: string } | null>(null);
  const rows = useMemo(() => searchStops(index, deferred, { ...(mode ? { mode } : {}), limit: 60 }), [index, deferred, mode]);

  const locate = (): void => {
    if (!navigator.geolocation) return setNear({ error: 'This browser cannot share a location.' });
    navigator.geolocation.getCurrentPosition(
      (pos) => setNear({ rows: nearestStops(index, pos.coords.latitude, pos.coords.longitude, { ...(mode ? { mode } : {}), limit: 20 }) }),
      (err) => setNear({ error: err.code === err.PERMISSION_DENIED ? 'Location permission was denied.' : 'Could not get your location.' }),
      { timeout: 10_000 },
    );
  };

  return (
    <section>
      <h2>Stops</h2>
      <div className="filters">
        <input
          value={q} autoFocus placeholder="Search by name or stop id, for example Town Hall or 200060"
          onChange={(e) => { setNear(null); go({ page: 'stops', q: e.target.value, ...(mode ? { mode } : {}) }, true); }} aria-label="Search stops"
        />
        <button type="button" onClick={locate}>Near me</button>
      </div>
      <ModeFilter mode={mode} onChange={(m) => go({ page: 'stops', q, ...(m ? { mode: m } : {}) }, true)} />
      {near && 'error' in near ? <p className="status error">{near.error}</p> : null}
      {near && 'rows' in near ? (
        <>
          <h3>Nearest stops</h3>
          {near.rows.length ? <StopTable rows={near.rows} showDistance /> : <Empty>No stops found.</Empty>}
          <p className="status">The location stays in your browser and is not sent anywhere.</p>
        </>
      ) : (
        <>
          {rows.length === 0 ? <Empty>{deferred.trim() || mode ? 'No stops match.' : 'Type a name or id, pick a mode, or use Near me.'}</Empty> : <StopTable rows={rows} />}
          {rows.length === 60 ? <p className="status">Showing the first 60. Narrow the search to see others.</p> : null}
        </>
      )}
    </section>
  );
}

interface Props { lookup: Lookup; id: string; when: When; onWhen: (next: When) => void; alerts: readonly LiveAlert[]; alertsEnabled: boolean }

export function StopPage({ lookup, id, when, onWhen, alerts, alertsEnabled }: Props) {
  const { index } = lookup;
  const stop = resolveStop(lookup, id);
  const detail = useMemo(() => (stop === undefined ? undefined : stopDetail(index, stop)), [index, stop]);
  const [allPlatforms, setAllPlatforms] = useState(true);

  const stopsToList = useMemo(
    () => (!detail ? [] : allPlatforms && detail.siblings.length > 1 ? detail.siblings.map((s) => s.stop) : [detail.row.stop]),
    [detail, allPlatforms],
  );
  const board = useMemo(() => {
    const from = parseClock(when.time);
    return stopsToList
      .flatMap((s) => departures(index, s, when.date, from, 40).map((d) => ({ ...d, stop: s })))
      .sort((a, b) => a.depSec - b.depSec || a.tripId.localeCompare(b.tripId))
      .slice(0, 40);
  }, [index, stopsToList, when.date, when.time]);
  const boardModes = useMemo(() => [...new Set(board.map((d) => index.tt.routes[d.route]?.mode ?? 'other'))], [board, index]);
  const live = useLiveTrips(board.slice(0, 24).map((d) => d.tripId), boardModes, when.date);

  if (!detail) return <section><h2>Stop not found</h2><Empty>No stop has the id "{id}" in this timetable. <Link to={{ page: 'stops', q: '' }}>Search stops</Link></Empty></section>;

  const mainMode = detail.row.modes[0] ?? 'other';
  const platformsShown = stopsToList.length > 1;
  const parentStop = detail.parent ? resolveStop(lookup, detail.parent.id) : undefined;
  const mapPoints = (detail.siblings.length > 1 ? detail.siblings : [detail.row]).map((s) => {
    const t = index.tt.stops[s.stop];
    return { lat: t?.lat ?? 0, lon: t?.lon ?? 0, label: detail.siblings.length > 1 ? platformOf(s.name) : detail.row.name };
  });

  return (
    <section>
      <p className="crumbs"><Link to={{ page: 'stops', q: '' }}>Stops</Link> / {detail.row.name}</p>
      <h2>{detail.row.name} <Chips modes={detail.row.modes} /></h2>
      <AlertsHere index={index} alerts={alerts} enabled={alertsEnabled} />

      <div className="two-col">
        <div>
          <table className="facts">
            <tbody>
              <tr><th>Stop id</th><td><code>{detail.row.id}</code></td></tr>
              <tr><th>Location</th><td>{detail.lat.toFixed(5)}, {detail.lon.toFixed(5)} <a href={mapsLink(detail.lat, detail.lon)} target="_blank" rel="noopener noreferrer">OpenStreetMap</a></td></tr>
              <tr><th>Accessibility</th><td>{detail.wheelchair}</td></tr>
              {detail.parent ? (
                <tr><th>Station id</th><td><code>{detail.parent.id}</code>{detail.parent.name ? <> ({parentStop !== undefined && parentStop !== detail.row.stop ? <Link to={{ page: 'stop', id: index.tt.stops[parentStop]?.id ?? '' }}>{detail.parent.name}</Link> : detail.parent.name})</> : null}</td></tr>
              ) : null}
              <tr><th>Patterns</th><td>{detail.row.patterns} stopping sequences call here</td></tr>
            </tbody>
          </table>
          {detail.siblings.length > 1 ? (
            <>
              <h3>Platforms and stands</h3>
              <ul className="plain">{detail.siblings.map((s) => <li key={s.stop}>{s.stop === detail.row.stop ? <strong>{s.name}</strong> : <Link to={{ page: 'stop', id: s.id }}>{s.name}</Link>}</li>)}</ul>
            </>
          ) : null}
          <h3>Routes that stop here</h3>
          {detail.routes.length ? (
            <ul className="plain routes-here">
              {detail.routes.map((r) => (
                <li key={r.route}>
                  <span className="chip" style={routeChip({ mode: r.mode, shortName: r.shortName, longName: r.longName, id: r.id })}>{r.shortName || MODE_STYLE[r.mode].label}</span>{' '}
                  <Link to={{ page: 'route', id: r.id }}>{r.longName || r.shortName}</Link>
                </li>
              ))}
            </ul>
          ) : <Empty>No route calls here.</Empty>}
        </div>
        <DataMap points={mapPoints} color={MODE_STYLE[mainMode].color} />
      </div>

      <h3>Scheduled departures</h3>
      <WhenPicker when={when} onChange={onWhen} />
      {detail.siblings.length > 1 ? (
        <label className="check"><input type="checkbox" checked={allPlatforms} onChange={(e) => setAllPlatforms(e.target.checked)} /> All platforms of this station</label>
      ) : null}
      <p className="status">{prettyDate(when.date)}, from {when.time}. Runs that started the evening before and are still going are included.</p>
      <LiveNote live={live} />
      {board.length === 0 ? <Empty>No departures from here after this time on this date.</Empty> : (
        <table className="grid">
          <thead><tr><th>Time</th><th>Route</th><th>To</th>{platformsShown ? <th>Platform</th> : null}<th>Live</th></tr></thead>
          <tbody>
            {board.map((d) => {
              const route = index.tt.routes[d.route];
              const status = liveAtStop(index, d.pattern, d.position, d.tripId, d.serviceDate, live.trips[stripFeedPrefix(d.tripId)]);
              return (
                <tr key={`${d.tripId}@${d.stop}@${d.serviceDate}`}>
                  <td className="num"><Link to={{ page: 'trip', id: d.tripId, date: d.serviceDate }}>{formatClock(d.depSec)}</Link></td>
                  <td>{route ? <span className="chip" style={routeChip({ mode: route.mode, shortName: route.shortName, longName: route.longName, id: route.id })}>{route.shortName || MODE_STYLE[route.mode].label}</span> : null}</td>
                  <td>{d.headsign}</td>
                  {platformsShown ? <td>{platformOf(index.tt.stops[d.stop]?.name ?? '')}</td> : null}
                  <td><LiveCell status={status} enabled={live.enabled} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}
