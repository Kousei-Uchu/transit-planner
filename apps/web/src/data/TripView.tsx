import { useEffect, useMemo, useState } from 'react';
import { activeServiceFlags, decodePolyline, type LatLon } from '@transit/engine';
import { MODE_STYLE, routeChip, routeColor, findTrip, formatClock, liveAtStop, serviceSummary, sydneyNow, tripStopTimes, type DataRoute } from '@transit/app-core';
import { stripFeedPrefix } from '@transit/realtime';
import { DataMap } from './DataMap';
import { DateField, Empty, Link, LiveCell, LiveNote, prettyDate, useLiveTrips, type Lookup } from './common';
import { TripVehicleLine } from './VehicleViews';
import { loadShapes } from '../lib/shapes';

/** One run: where it goes, when it calls at each stop, which days it runs, and what the live feed says about it. */
export function TripView({ lookup, id, date, go }: { lookup: Lookup; id: string; date: string | undefined; go: (route: DataRoute, replace?: boolean) => void }) {
  const { index } = lookup;
  const serviceDate = date ?? sydneyNow().date;
  const found = useMemo(() => findTrip(index, id), [index, id]);
  const pt = found ? index.tt.patterns[found.pattern] : undefined;
  const trip = found && pt ? pt.trips[found.trip] : undefined;
  const route = pt ? index.tt.routes[pt.routeIndex] : undefined;
  const times = useMemo(() => (found ? tripStopTimes(index, found.pattern, found.trip) : []), [index, found]);

  const [shapes, setShapes] = useState<Record<string, string> | null>(null);
  useEffect(() => { void loadShapes().then(setShapes); }, []);
  const shape = found ? shapes?.[String(found.pattern)] : undefined;
  const line: LatLon[] | undefined = useMemo(() => (shape ? decodePolyline(shape) : undefined), [shape]);

  const live = useLiveTrips(trip ? [trip.tripId] : [], route ? [route.mode] : [], serviceDate);
  const liveTrip = trip ? live.trips[stripFeedPrefix(trip.tripId)] : undefined;

  if (!found || !pt || !trip || !route) {
    return <section><h2>Run not found</h2><Empty>No run has the trip id "{id}" in this timetable. <Link to={{ page: 'overview' }}>Back to the overview</Link></Empty></section>;
  }
  const calendar = serviceSummary(index.tt.services[trip.serviceIndex]);
  const runsThatDay = Boolean(activeServiceFlags(index.tt.services, serviceDate)[trip.serviceIndex]);
  const color = routeColor(route);
  const last = times.length - 1;
  const points = times.map((t, i) => {
    const s = index.tt.stops[t.stop];
    return { lat: s?.lat ?? 0, lon: s?.lon ?? 0, ...(i === 0 || i === last ? { label: t.name } : {}) };
  });

  return (
    <section>
      <p className="crumbs"><Link to={{ page: 'route', id: route.id }}>{route.shortName || route.longName}</Link> / run {trip.tripId}</p>
      <h2>
        <span className="chip big" style={routeChip(route)}>{route.shortName || MODE_STYLE[route.mode].label}</span>{' '}
        {formatClock(times[0]?.depSec ?? 0)} {times[0]?.name} to {times[last]?.name}
      </h2>
      <div className="two-col">
        <div>
          <table className="facts">
            <tbody>
              <tr><th>Trip id</th><td><code>{trip.tripId}</code></td></tr>
              <tr><th>Route</th><td><Link to={{ page: 'route', id: route.id }}>{route.longName || route.shortName}</Link></td></tr>
              <tr><th>Stops</th><td>{times.length}, in a pattern of {pt.trips.length} run{pt.trips.length === 1 ? '' : 's'}</td></tr>
              {calendar ? (
                <tr><th>Runs</th><td>{calendar.days}, {calendar.from} to {calendar.to}{calendar.extraDays ? `, plus ${calendar.extraDays} extra day${calendar.extraDays === 1 ? '' : 's'}` : ''}{calendar.removedDays ? `, except ${calendar.removedDays} day${calendar.removedDays === 1 ? '' : 's'}` : ''}</td></tr>
              ) : null}
              <tr><th>Status date</th><td><DateField value={serviceDate} onChange={(d) => go({ page: 'trip', id, date: d }, true)} /> {runsThatDay ? '' : <span className="live-cell warn">does not run on this date</span>}</td></tr>
            </tbody>
          </table>
          <p className="status">{prettyDate(serviceDate)}. Live status only applies when this is the day the run is actually operating.</p>
          <LiveNote live={live} />
          {liveTrip?.cancelled ? <p className="live-cell bad">This run is cancelled.</p> : null}
          {serviceDate === sydneyNow().date ? <TripVehicleLine realtimeId={stripFeedPrefix(trip.tripId)} mode={route.mode} /> : null}
        </div>
        <DataMap points={points} line={line} joinPoints color={color} />
      </div>

      <h3>Stop times</h3>
      <table className="grid">
        <thead><tr><th>Stop</th><th className="num">Arrives</th><th className="num">Departs</th><th>Live</th></tr></thead>
        <tbody>
          {times.map((t) => {
            const status = liveAtStop(index, found.pattern, t.position, trip.tripId, serviceDate, liveTrip);
            return (
              <tr key={t.position}>
                <td><Link to={{ page: 'stop', id: t.id }}>{t.name}</Link></td>
                <td className="num">{t.position === 0 ? '' : formatClock(t.arrSec)}</td>
                <td className="num">{t.position === last ? '' : formatClock(t.depSec)}</td>
                <td><LiveCell status={status} enabled={live.enabled} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
