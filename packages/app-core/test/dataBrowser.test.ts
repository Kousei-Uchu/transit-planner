import { describe, expect, it } from 'vitest';
import type { Timetable } from '@transit/engine';
import {
  alertsForRoute, alertsForStop, alertTargets, buildDataIndex, delayText, departures, findTrip, liveAtStop, liveSummary, nearestStops, overview,
  patternTripsOnDate, routePatternSummaries, searchRoutes, searchStops, serviceSummary, stopDetail, tripsRunningNow, tripStopTimes,
} from '../src';
import type { LiveAlert } from '@transit/realtime';

const H = 3600;
const trip = (id: string, service: number, startSec: number) => ({ tripId: id, serviceIndex: service, arr: [startSec, startSec + 600, startSec + 1200], dep: [startSec, startSec + 660, startSec + 1200] });
const tt: Timetable = {
  formatVersion: 1, generatedAt: '2026-12-07T00:00:00Z',
  stops: [
    { id: 'sydneytrains:P1', name: 'Alpha Station, Platform 1', lat: -33.9, lon: 151.1, wheelchair: 1, parent: 'sydneytrains:ALPHA' },
    { id: 'sydneytrains:P2', name: 'Alpha Station, Platform 2', lat: -33.9, lon: 151.1, parent: 'sydneytrains:ALPHA' },
    { id: 'sydneytrains:B', name: 'Beta Station', lat: -33.91, lon: 151.12 },
    { id: 'sydneytrains:C', name: 'Gamma Station', lat: -33.92, lon: 151.14 },
    { id: 'buses:D', name: 'Alpha Rd near Beta St', lat: -33.9, lon: 151.1 },
  ],
  routes: [
    { id: 'sydneytrains:T1', shortName: 'T1', longName: 'North Shore Line', mode: 'rail' },
    { id: 'buses:100', shortName: '100', longName: 'Alpha to Beta', mode: 'bus' },
    { id: 'buses:9', shortName: '9', longName: 'Nine', mode: 'bus' },
  ],
  patterns: [
    { routeIndex: 0, stops: [0, 2, 3], trips: [trip('sydneytrains:RUN1', 0, 8 * H), trip('sydneytrains:RUN2', 1, 9 * H), trip('sydneytrains:LATE', 0, 25 * H + 600)] },
    { routeIndex: 1, stops: [4, 2], trips: [{ tripId: 'buses:B1', serviceIndex: 0, arr: [8 * H, 8 * H + 900], dep: [8 * H, 8 * H + 900] }] },
  ],
  services: [
    { id: 'daily', weekdays: [true, true, true, true, true, true, true], startDate: 20260101, endDate: 20261231, added: [], removed: [] },
    { id: 'weekdays', weekdays: [false, true, true, true, true, true, false], startDate: 20260101, endDate: 20261231, added: [], removed: [] },
  ],
};
const MON = '2026-12-07'; // a Monday
const SUN = '2026-12-06';
const index = buildDataIndex(tt);

describe('overview', () => {
  it('counts by mode and by feed and gives the date coverage', () => {
    const o = overview(index);
    expect(o).toMatchObject({ stops: 5, routes: 3, patterns: 2, trips: 4, coverage: { from: '2026-01-01', to: '2026-12-31' } });
    expect(o.byMode.find((m) => m.mode === 'rail')).toMatchObject({ routes: 1, trips: 3, stops: 3 });
    expect(o.byMode.find((m) => m.mode === 'bus')).toMatchObject({ routes: 2, trips: 1, stops: 2 });
    expect(o.byFeed).toEqual([{ feed: 'sydneytrains', stops: 4, routes: 1 }, { feed: 'buses', stops: 1, routes: 2 }]);
  });
});

describe('search', () => {
  it('finds stops by every word, ranks station names that start with the text first, and stations above bus stops', () => {
    // Platform 2 has no service in this fixture, so it gets no station bonus and sorts after the bus stop by name.
    expect(searchStops(index, 'alpha').map((r) => r.name)).toEqual(['Alpha Station, Platform 1', 'Alpha Rd near Beta St', 'Alpha Station, Platform 2']);
    expect(searchStops(index, 'beta station').map((r) => r.name)).toEqual(['Beta Station']);
    expect(searchStops(index, 'zzz')).toEqual([]);
    expect(searchStops(index, '')).toEqual([]);
  });
  it('finds a stop by id with or without the feed prefix, and filters by mode', () => {
    expect(searchStops(index, 'P2')[0]!.name).toBe('Alpha Station, Platform 2');
    expect(searchStops(index, 'sydneytrains:B')[0]!.name).toBe('Beta Station');
    // Beta is served by a train and a bus, so a mode filter of bus keeps it, and the station ranks first.
    expect(searchStops(index, '', { mode: 'bus' }).map((r) => r.id)).toEqual(['sydneytrains:B', 'buses:D']);
    expect(searchStops(index, 'alpha', { mode: 'rail' }).map((r) => r.id)).toEqual(['sydneytrains:P1']);
    expect(searchStops(index, 'alpha', { limit: 1 })).toHaveLength(1);
  });
  it('finds routes by short name first, then long name, sorted by mode and number', () => {
    expect(searchRoutes(index, '100')[0]!.shortName).toBe('100');
    expect(searchRoutes(index, 'shore')[0]).toMatchObject({ shortName: 'T1', mode: 'rail', patterns: 1 });
    expect(searchRoutes(index, '').map((r) => r.shortName)).toEqual(['T1', '9', '100']);
    expect(searchRoutes(index, '', { mode: 'bus' }).map((r) => r.shortName)).toEqual(['9', '100']);
  });
  it('finds a trip by realtime id', () => {
    expect(findTrip(index, 'RUN2')).toEqual({ pattern: 0, trip: 1 });
    expect(findTrip(index, 'sydneytrains:RUN2')).toEqual({ pattern: 0, trip: 1 });
    expect(findTrip(index, 'nope')).toBeUndefined();
  });
});

describe('stopDetail', () => {
  it('lists the routes, the platforms of the same station and the accessibility', () => {
    const d = stopDetail(index, 0)!;
    expect(d.wheelchair).toBe('Wheelchair accessible');
    expect(d.routes.map((r) => r.shortName)).toEqual(['T1']);
    expect(d.siblings.map((s) => s.id)).toEqual(['sydneytrains:P1', 'sydneytrains:P2']);
    expect(d.parent?.id).toBe('sydneytrains:ALPHA');
    expect(stopDetail(index, 3)!.wheelchair).toBe('Not stated');
    expect(stopDetail(index, 99)).toBeUndefined();
  });
  it('resolves a parent station id used by alerts to a stop', () => {
    expect(index.stopByRealtimeId.get('ALPHA')).toBe(0);
    expect(index.stopByRealtimeId.get('B')).toBe(2);
  });
});

describe('departures', () => {
  it('lists scheduled departures from a time on, soonest first, honouring the service calendar', () => {
    const mon = departures(index, 2, MON, 0);
    // Beta (stop 2): the 08:00 bus ends there so is not listed. The train runs the previous night's run at 01:11,
    // then 08:11, 09:11, and Monday's own night run at 25:11.
    expect(mon.map((d) => d.tripId)).toEqual(['sydneytrains:LATE', 'sydneytrains:RUN1', 'sydneytrains:RUN2', 'sydneytrains:LATE']);
    // Alpha (stop 0) after 08:00: RUN2 at 09:00 and Monday's own night run at 25:10.
    const fromNine = departures(index, 0, MON, 8 * H + 1);
    expect(fromNine.map((d) => d.tripId)).toEqual(['sydneytrains:RUN2', 'sydneytrains:LATE']);
  });
  it('leaves out weekday-only runs on a Sunday', () => {
    // RUN2 is weekdays only. LATE shows twice: Saturday's night run at 01:10, and Sunday's own at 25:10.
    expect(departures(index, 0, SUN, 0).map((d) => [d.tripId, d.serviceDate])).toEqual([
      ['sydneytrains:LATE', '2026-12-05'], ['sydneytrains:RUN1', SUN], ['sydneytrains:LATE', SUN],
    ]);
  });
  it('does not list a stop where the run only ends', () => {
    expect(departures(index, 3, MON, 0)).toEqual([]);
  });
  it('includes a run of the previous service day that is still going after midnight, with its time shifted back a day', () => {
    const early = departures(index, 0, MON, 0);
    expect(early[0]).toMatchObject({ tripId: 'sydneytrains:LATE', depSec: 3600 + 600, serviceDate: SUN, headsign: 'Gamma Station' });
    // and the same run is also listed as a run of Monday's own service, at 25:10
    expect(departures(index, 0, MON, 25 * H).map((d) => [d.tripId, d.serviceDate])).toEqual([['sydneytrains:LATE', MON]]);
  });
  it('respects the limit', () => {
    expect(departures(index, 0, MON, 0, 2)).toHaveLength(2);
  });
});

describe('routes, patterns and trips', () => {
  it('summarises patterns with the runs on the chosen date', () => {
    const [s] = routePatternSummaries(index, 0, MON);
    expect(s).toMatchObject({ pattern: 0, firstStop: 'Alpha Station, Platform 1', lastStop: 'Gamma Station', stopCount: 3, totalTrips: 3, tripsOnDate: 3, firstDepSec: 8 * H, lastDepSec: 25 * H + 600 });
    expect(routePatternSummaries(index, 0, SUN)[0]).toMatchObject({ tripsOnDate: 2 });
    expect(routePatternSummaries(index, 2, MON)).toEqual([]);
  });
  it('lists runs of a pattern on a date and the stop times of one run', () => {
    expect(patternTripsOnDate(index, 0, SUN).map((t) => t.tripId)).toEqual(['sydneytrains:RUN1', 'sydneytrains:LATE']);
    const times = tripStopTimes(index, 0, 0);
    expect(times.map((t) => [t.name, t.arrSec, t.depSec])).toEqual([
      ['Alpha Station, Platform 1', 8 * H, 8 * H], ['Beta Station', 8 * H + 600, 8 * H + 660], ['Gamma Station', 8 * H + 1200, 8 * H + 1200],
    ]);
    expect(tripStopTimes(index, 9, 0)).toEqual([]);
  });
  it('describes a service calendar', () => {
    expect(serviceSummary(tt.services[0])).toMatchObject({ days: 'Every day', from: '2026-01-01', to: '2026-12-31' });
    expect(serviceSummary(tt.services[1])!.days).toBe('Mon, Tue, Wed, Thu, Fri');
    expect(serviceSummary(undefined)).toBeUndefined();
  });
  it('finds the runs on the road now, including a previous-day run past midnight', () => {
    expect(tripsRunningNow(index, 0, MON, 8 * H + 300).map((t) => t.tripId)).toEqual(['sydneytrains:RUN1']);
    expect(tripsRunningNow(index, 0, MON, 12 * H)).toEqual([]);
    const night = tripsRunningNow(index, 0, MON, 3600 + 900);
    expect(night.map((t) => [t.tripId, t.serviceDate])).toEqual([['sydneytrains:LATE', SUN]]);
  });
});

describe('live join', () => {
  const dep = departures(index, 2, MON, 8 * H)[0]!; // RUN1 at Beta
  it('gives the delay at the stop and carries it on from the last report', () => {
    const live = { stops: [['B', null, 120, 0] as [string, number | null, number | null, 0]] };
    expect(liveAtStop(index, dep.pattern, dep.position, dep.tripId, MON, live)).toEqual({ cancelled: false, skipped: false, delaySec: 120 });
  });
  it('reports a cancelled run, a skipped stop and nothing when there is no usable entry', () => {
    expect(liveAtStop(index, 0, 1, 'x', MON, { cancelled: true, stops: [] })).toEqual({ cancelled: true, skipped: false });
    expect(liveAtStop(index, 0, 1, 'x', MON, { stops: [['B', null, null, 1]] })).toMatchObject({ skipped: true });
    expect(liveAtStop(index, 0, 1, 'x', MON, undefined)).toBeUndefined();
    expect(liveAtStop(index, 0, 1, 'x', MON, { start: '20261206', stops: [] })).toBeUndefined();
    expect(liveAtStop(index, 0, 1, 'x', MON, { start: '20261207', stops: [] })).toMatchObject({ cancelled: false });
  });
  it('words a delay', () => {
    expect([delayText(0), delayText(180), delayText(-120), delayText(undefined)]).toEqual(['on time', '3 min late', '2 min early', '']);
  });
});

describe('liveSummary', () => {
  it('reports cancelled, the delay at the next listed stop, the trip delay, or nothing', () => {
    expect(liveSummary(undefined)).toBeUndefined();
    expect(liveSummary({ cancelled: true, stops: [] })).toEqual({ cancelled: true, skipped: false });
    expect(liveSummary({ stops: [['A', null, null, 0], ['B', 60, 120, 0]] })).toEqual({ cancelled: false, skipped: false, delaySec: 120 });
    expect(liveSummary({ stops: [['A', 30, null, 0]] })).toEqual({ cancelled: false, skipped: false, delaySec: 30 });
    expect(liveSummary({ delay: 240, stops: [] })).toEqual({ cancelled: false, skipped: false, delaySec: 240 });
    expect(liveSummary({ stops: [] })).toBeUndefined();
  });
});

describe('nearby stops and alerts', () => {
  const alert = (id: string, entities: LiveAlert['entities']): LiveAlert => ({ id, effect: 'significant_delays', header: id, periods: [], entities });

  it('lists the nearest served stops first, with the distance, and honours the mode filter', () => {
    const near = nearestStops(index, -33.9, 151.1);
    // Platform 2 (stop 1) has no service in the fixture, so it is skipped. Alpha Platform 1 and the bus stop sit at the same point.
    expect(near.map((s) => s.id)).toEqual(['sydneytrains:P1', 'buses:D', 'sydneytrains:B', 'sydneytrains:C']);
    expect(near[0]!.meters).toBe(0);
    expect(near[2]!.meters).toBeGreaterThan(1000);
    expect(nearestStops(index, -33.9, 151.1, { mode: 'bus' }).map((s) => s.id)).toEqual(['buses:D', 'sydneytrains:B']);
    expect(nearestStops(index, -33.9, 151.1, { limit: 1 })).toHaveLength(1);
  });

  it('finds the alerts on a stop, including ones that name its station, and on a route', () => {
    const alerts = [
      alert('station', [{ stop: 'ALPHA' }]),
      alert('platform', [{ stop: 'P1' }]),
      alert('route', [{ route: 'T1' }]),
      alert('other', [{ stop: 'ZZZ' }, { route: '999' }]),
    ];
    expect(alertsForStop(index, alerts, 0).map((a) => a.id)).toEqual(['station', 'platform']);
    expect(alertsForStop(index, alerts, 2)).toEqual([]);
    expect(alertsForStop(index, alerts, 99)).toEqual([]);
    expect(alertsForRoute(index, alerts, 0).map((a) => a.id)).toEqual(['route']);
    expect(alertsForRoute(index, alerts, 1)).toEqual([]);
  });

  it('resolves what an alert points at and drops ids the timetable does not have', () => {
    const t = alertTargets(index, alert('mixed', [{ stop: 'ALPHA' }, { stop: 'B' }, { stop: 'nope' }, { route: 'T1' }, { route: 'nope' }, { trip: 'RUN2' }, { trip: 'ghost' }]));
    expect(t.stops.map((s) => s.id)).toEqual(['sydneytrains:P1', 'sydneytrains:B']);
    expect(t.routes.map((r) => r.shortName)).toEqual(['T1']);
    expect(t.trips).toEqual(['RUN2']);
    expect(alertTargets(index, alert('empty', []))).toEqual({ stops: [], routes: [], trips: [] });
  });
});
