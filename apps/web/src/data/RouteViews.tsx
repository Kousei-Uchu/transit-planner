import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { decodePolyline, type LatLon, type TransitMode } from '@transit/engine';
import {
  MODE_STYLE, routeChip, routeColor, formatClock, liveSummary, parseClock, patternTripsOnDate, routePatternSummaries, searchRoutes, sydneyNow, tripsRunningNow,
  type DataRoute,
} from '@transit/app-core';
import { stripFeedPrefix, type LiveAlert } from '@transit/realtime';
import { AlertsHere } from './AlertsView';
import { DataMap } from './DataMap';
import { Empty, Link, LiveCell, LiveNote, WhenPicker, prettyDate, resolveRoute, useLiveTrips, type Lookup, type When } from './common';
import { ModeFilter } from './StopViews';
import { loadShapes } from '../lib/shapes';

type Go = (route: DataRoute, replace?: boolean) => void;

export function RoutesList({ lookup, q, mode, go }: { lookup: Lookup; q: string; mode: TransitMode | undefined; go: Go }) {
  const { index } = lookup;
  const deferred = useDeferredValue(q);
  const rows = useMemo(() => searchRoutes(index, deferred, { ...(mode ? { mode } : {}), limit: 100 }), [index, deferred, mode]);
  return (
    <section>
      <h2>Routes</h2>
      <div className="filters">
        <input value={q} autoFocus placeholder="Search by number or name, for example T1, 333 or Manly" aria-label="Search routes"
          onChange={(e) => go({ page: 'routes', q: e.target.value, ...(mode ? { mode } : {}) }, true)} />
      </div>
      <ModeFilter mode={mode} onChange={(m) => go({ page: 'routes', q, ...(m ? { mode: m } : {}) }, true)} />
      {rows.length === 0 ? <Empty>No routes match.</Empty> : (
        <table className="grid">
          <thead><tr><th>Route</th><th>Name</th><th className="num">Patterns</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.route}>
                <td><span className="chip" style={routeChip({ mode: r.mode, shortName: r.shortName, longName: r.longName, id: r.id })}>{r.shortName || MODE_STYLE[r.mode].label}</span></td>
                <td><Link to={{ page: 'route', id: r.id }}>{r.longName || r.shortName}</Link><br /><small>{r.id}</small></td>
                <td className="num">{r.patterns}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {rows.length === 100 ? <p className="status">Showing the first 100. Narrow the search to see others.</p> : null}
    </section>
  );
}

interface Props { lookup: Lookup; id: string; when: When; onWhen: (next: When) => void; alerts: readonly LiveAlert[]; alertsEnabled: boolean }

export function RoutePage({ lookup, id, when, onWhen, alerts, alertsEnabled }: Props) {
  const { index } = lookup;
  const route = resolveRoute(lookup, id);
  const r = route === undefined ? undefined : index.tt.routes[route];
  const [picked, setPicked] = useState<number | undefined>(undefined);
  const [shapes, setShapes] = useState<Record<string, string> | null>(null);
  useEffect(() => { void loadShapes().then(setShapes); }, []);
  // A different route starts with its own default pattern.
  useEffect(() => setPicked(undefined), [route]);

  const patterns = useMemo(
    () => (route === undefined ? [] : routePatternSummaries(index, route, when.date).sort((a, b) => b.tripsOnDate - a.tripsOnDate || b.totalTrips - a.totalTrips)),
    [index, route, when.date],
  );
  const pattern = picked ?? patterns[0]?.pattern;
  const runs = useMemo(() => (pattern === undefined ? [] : patternTripsOnDate(index, pattern, when.date)), [index, pattern, when.date]);

  const now = sydneyNow();
  const isToday = when.date === now.date;
  const running = useMemo(
    () => (route === undefined || !isToday ? [] : tripsRunningNow(index, route, when.date, parseClock(now.time))),
    [index, route, isToday, when.date, now.time],
  );
  const live = useLiveTrips(running.map((t) => t.tripId), r ? [r.mode] : [], when.date);

  const stops = pattern === undefined ? [] : index.tt.patterns[pattern]?.stops ?? [];
  const points = stops.map((s, i) => {
    const t = index.tt.stops[s];
    return { lat: t?.lat ?? 0, lon: t?.lon ?? 0, ...(i === 0 || i === stops.length - 1 ? { label: t?.name ?? '' } : {}) };
  });
  const shape = pattern === undefined ? undefined : shapes?.[String(pattern)];
  const line: LatLon[] | undefined = useMemo(() => (shape ? decodePolyline(shape) : undefined), [shape]);

  if (!r || route === undefined) return <section><h2>Route not found</h2><Empty>No route has the id "{id}". <Link to={{ page: 'routes', q: '' }}>Search routes</Link></Empty></section>;
  const color = routeColor(r);

  return (
    <section>
      <p className="crumbs"><Link to={{ page: 'routes', q: '' }}>Routes</Link> / {r.shortName || r.longName}</p>
      <h2><span className="chip big" style={routeChip(r)}>{r.shortName || MODE_STYLE[r.mode].label}</span> {r.longName}</h2>
      <p className="status">Route id <code>{r.id}</code>. {MODE_STYLE[r.mode].label}. {patterns.length} stopping pattern{patterns.length === 1 ? '' : 's'}.</p>
      <AlertsHere index={index} alerts={alerts} enabled={alertsEnabled} />
      <WhenPicker when={when} onChange={onWhen} />
      <p className="status">{prettyDate(when.date)}. Run counts below are for this date.</p>

      <div className="two-col">
        <div>
          <h3>Patterns</h3>
          {patterns.length === 0 ? <Empty>This route has no patterns in the timetable.</Empty> : (
            <table className="grid pick">
              <thead><tr><th>From and to</th><th className="num">Stops</th><th className="num">Runs on date</th><th>First / last</th></tr></thead>
              <tbody>
                {patterns.map((p) => (
                  <tr key={p.pattern} className={p.pattern === pattern ? 'on' : ''} onClick={() => setPicked(p.pattern)} tabIndex={0}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setPicked(p.pattern); } }}>
                    <td>{p.firstStop} to {p.lastStop}</td>
                    <td className="num">{p.stopCount}</td>
                    <td className="num">{p.tripsOnDate}<small> of {p.totalTrips}</small></td>
                    <td>{p.firstDepSec !== undefined && p.lastDepSec !== undefined ? `${formatClock(p.firstDepSec)} to ${formatClock(p.lastDepSec)}` : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <DataMap points={points} line={line} joinPoints color={color} />
      </div>

      {pattern !== undefined ? (
        <>
          <h3>Runs of the selected pattern on {prettyDate(when.date)}</h3>
          {runs.length === 0 ? <Empty>No runs of this pattern on this date.</Empty> : (
            <p className="times">
              {runs.slice(0, 120).map((t) => <Link key={t.tripId} to={{ page: 'trip', id: t.tripId, date: when.date }} className="time">{formatClock(t.startSec)}</Link>)}
              {runs.length > 120 ? <small> and {runs.length - 120} more</small> : null}
            </p>
          )}
          <details>
            <summary>{stops.length} stops in this pattern</summary>
            <ol className="stop-order">
              {stops.map((s, i) => {
                const t = index.tt.stops[s];
                return <li key={`${s}-${i}`}>{t ? <Link to={{ page: 'stop', id: t.id }}>{t.name}</Link> : s}</li>;
              })}
            </ol>
          </details>
        </>
      ) : null}

      {isToday ? (
        <>
          <h3>On the road now (scheduled)</h3>
          <LiveNote live={live} />
          {running.length === 0 ? <Empty>No scheduled runs of this route are on the road at {now.time}.</Empty> : (
            <table className="grid">
              <thead><tr><th>Started</th><th>To</th><th>Due at end</th><th>Live</th></tr></thead>
              <tbody>
                {running.map((t) => (
                  <tr key={`${t.tripId}@${t.serviceDate}`}>
                    <td className="num"><Link to={{ page: 'trip', id: t.tripId, date: t.serviceDate }}>{formatClock(t.startSec)}</Link></td>
                    <td>{t.headsign}</td>
                    <td className="num">{formatClock(t.endSec)}</td>
                    <td><LiveCell status={liveSummary(live.trips[stripFeedPrefix(t.tripId)])} enabled={live.enabled} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      ) : null}
    </section>
  );
}
