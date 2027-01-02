import { encodePolyline } from '@transit/engine';
import { describe, expect, it } from 'vitest';
import { build } from 'esbuild';
import { createContext, runInContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { fixtureBytes, hm, near } from './fixtureNetwork';
import { buildWalkGraph, serializeWalkGraph, type OsmElement } from '@transit/engine';
import { createBridge, BRIDGE_INTERFACE_VERSION, type Bridge } from '../src/index';


// A tiny GTFS-realtime writer, so the test feeds the bridge real protobuf bytes without a protobuf library.
const varint = (n: number): number[] => {
  let v = BigInt.asUintN(64, BigInt(n));
  const out: number[] = [];
  do { const b = Number(v & 0x7fn); v >>= 7n; out.push(v > 0n ? b | 0x80 : b); } while (v > 0n);
  return out;
};
const tag = (field: number, wire: number): number[] => varint(field * 8 + wire);
const lengthDelimited = (field: number, bytes: number[]): number[] => [...tag(field, 2), ...varint(bytes.length), ...bytes];
const text = (field: number, value: string): number[] => lengthDelimited(field, [...new TextEncoder().encode(value)]);
const int = (field: number, value: number): number[] => [...tag(field, 0), ...varint(value)];

/** One trip: per-stop delays [stopId, arrivalDelay, departureDelay], or cancelled. */
function feedFor(tripId: string, stops: [string, number, number][], cancelled = false): Uint8Array {
  const stopUpdates = stops.flatMap(([id, arrival, departure]) =>
    lengthDelimited(2, [...lengthDelimited(2, int(1, arrival)), ...lengthDelimited(3, int(1, departure)), ...text(4, id)]));
  const trip = lengthDelimited(1, [...text(1, tripId), ...(cancelled ? int(4, 3) : [])]);
  const entity = [...text(1, 'e1'), ...lengthDelimited(3, [...trip, ...stopUpdates])];
  const header = [...text(1, '2.0'), ...int(3, 1796722800)];
  return new Uint8Array([...lengthDelimited(1, header), ...lengthDelimited(2, entity)]);
}

const float32 = (field: number, value: number): number[] => {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setFloat32(0, value, true);
  return [...tag(field, 5), ...b];
};

/** A vehicle-position feed with one vehicle: a Sydney Trains style set "A" with two cars, with TfNSW's 1007 extensions. */
function vehicleFeedFor(tripId: string, fixTimeSec: number): Uint8Array {
  const trip = lengthDelimited(1, [...text(1, tripId), ...text(5, 'R1')]);
  const position = lengthDelimited(2, [...float32(1, -33.87), ...float32(2, 151.2), ...float32(3, 90)]);
  const descriptor = lengthDelimited(8, [...text(1, '1484.8388'), ...lengthDelimited(1007, [...int(1, 1), ...text(3, 'A')])]);
  const cars = [1, 2].flatMap((n) => lengthDelimited(1007, [...int(2, n), ...int(3, n === 1 ? 1 : 3)]));
  const vehicle = [...trip, ...position, ...int(5, fixTimeSec), ...descriptor, ...int(9, 1), ...cars];
  const entity = [...text(1, 'v1'), ...lengthDelimited(4, vehicle)];
  return new Uint8Array([...lengthDelimited(1, [...text(1, '2.0'), ...int(3, fixTimeSec)]), ...lengthDelimited(2, entity)]);
}

/** A service alerts feed: [id, effect, routeId, url?]. No active period, so each alert is always active. */
function alertsFeed(alerts: [string, number, string, string?][]): Uint8Array {
  const translated = (field: number, value: string): number[] => lengthDelimited(field, lengthDelimited(1, [...text(1, value), ...text(2, 'en')]));
  const entities = alerts.flatMap(([id, effect, route, url]) => lengthDelimited(2, [
    ...text(1, id),
    ...lengthDelimited(5, [
      ...lengthDelimited(5, text(2, route)),
      ...int(7, effect),
      ...(url ? translated(8, url) : []),
      ...translated(10, `Alert ${id}`),
      ...translated(11, `More about ${id}`),
    ]),
  ]));
  return new Uint8Array([...lengthDelimited(1, [...text(1, '2.0'), ...int(3, 1796722800)]), ...entities]);
}


// The L-shaped walk from app-core's walkGuidance test: 407 m west along Row Street, then 407 m north up Col Street.
const LAT0 = -33.884, LON0 = 151.206, D = 0.0001;
function walkMap(): OsmElement[] {
  const els: OsmElement[] = [];
  for (let i = 0; i < 45; i++) els.push({ type: 'node', id: 1 + i, lat: LAT0, lon: LON0 + (44 - i) * D });
  for (let i = 1; i < 45; i++) els.push({ type: 'node', id: 100 + i, lat: LAT0 + i * D, lon: LON0 });
  els.push({ type: 'way', id: 1, nodes: Array.from({ length: 45 }, (_, i) => 1 + i), tags: { highway: 'residential', name: 'Row Street' } });
  els.push({ type: 'way', id: 2, nodes: [45, ...Array.from({ length: 44 }, (_, i) => 101 + i)], tags: { highway: 'residential', name: 'Col Street' } });
  return els;
}
const walkGraphBytes = serializeWalkGraph(buildWalkGraph(walkMap()).graph);
const walkFrom = { lat: LAT0, lon: LON0 + 44 * D }, walkTo = { lat: LAT0 + 44 * D, lon: LON0 };

const ask = (b: Bridge, method: string, args: unknown = {}) => JSON.parse(b.call(method, JSON.stringify(args)));

function checks(make: () => Bridge, bytes: Uint8Array): void {
  it('answers info before loading, and refuses searches', () => {
    const b = make();
    expect(ask(b, 'info')).toEqual({ ok: true, result: { interfaceVersion: BRIDGE_INTERFACE_VERSION, loaded: false } });
    expect(ask(b, 'plan', {}).error.code).toBe('not-loaded');
  });

  it('loads the timetable, finds places and plans a journey', () => {
    const b = make();
    const loaded = JSON.parse(b.loadTimetable(bytes));
    expect(loaded.ok).toBe(true);
    expect(loaded.result).toMatchObject({ loaded: true, stops: 4, patterns: 2, generatedAt: '2026-12-08T00:00:00Z' });
    const hits = ask(b, 'searchPlaces', { query: 'gam' });
    expect(hits.result[0]).toMatchObject({ name: 'Gamma Station', modes: ['rail'] });
    const r = ask(b, 'plan', { origin: near(0), destination: near(3), date: '2026-12-08', departAt: hm(8, 30), maxDirectWalkM: 0 });
    expect(r.ok).toBe(true);
    const j = r.result.journeys[0];
    expect(j.legs.some((l: { kind: string }) => l.kind === 'transit')).toBe(true);
    expect(j.departSec).toBeGreaterThanOrEqual(hm(8, 30));
    expect(typeof r.result.ms).toBe('number');
  });

  it('browses the timetable data (M1, v133): overview, stops, routes, a stop board, patterns and a trip', () => {
    const b = make();
    expect(ask(b, 'dataOverview').error.code).toBeDefined(); // no timetable yet
    b.loadTimetable(bytes);
    const o = ask(b, 'dataOverview').result;
    expect(o).toMatchObject({ stops: 4, routes: 1, patterns: 2, trips: 80, coverage: { from: '2026-01-01', to: '2026-12-31' } });
    expect(o.byMode[0]).toMatchObject({ mode: 'rail', routes: 1, label: 'rail' });

    const found = ask(b, 'dataStops', { q: 'beta' }).result.stops;
    expect(found.map((r: { name: string }) => r.name)).toEqual(['Beta Station']);
    expect(ask(b, 'dataStops', { q: 'beta', mode: 'bus' }).result.stops).toEqual([]);
    expect(ask(b, 'dataStops', { q: 'beta', mode: 'boat' }).error.code).toBe('bad-args');
    const nearby = ask(b, 'dataStops', { lat: near(3).lat, lon: near(3).lon, limit: 2 }).result.stops;
    expect(nearby.map((r: { name: string }) => r.name)).toEqual(['Delta Wharf', 'Gamma Station']);
    expect(nearby[0].meters).toBeLessThan(100);

    const routes = ask(b, 'dataRoutes', { q: 'l1' }).result.routes;
    expect(routes).toHaveLength(1);

    const stop = found[0].stop;
    const board = ask(b, 'dataStop', { stop, date: '2026-12-08', fromSec: hm(8, 30), limit: 3 }).result;
    expect(board.stop.name).toBe('Beta Station');
    expect(board.routes).toHaveLength(1);
    expect(board.departures).toHaveLength(3);
    expect(board.departures.every((d: { time: string }) => /^\d\d:\d\d$/.test(d.time))).toBe(true);
    const times = board.departures.map((d: { time: string }) => d.time);
    expect([...times].sort()).toEqual(times);
    expect(times[0] >= '08:30').toBe(true);
    expect(board.departures[0]).toMatchObject({ route: 'L1', mode: 'rail' });
    expect(ask(b, 'dataStop', { stop: 99, date: '2026-12-08', fromSec: 0 }).error.code).toBe('bad-args');
    expect(ask(b, 'dataStop', { stop, date: 'tomorrow', fromSec: 0 }).error.code).toBe('bad-args');

    const route = ask(b, 'dataRoute', { route: routes[0].route, date: '2026-12-08' }).result;
    expect(route.patterns).toHaveLength(2);
    expect(route.patterns[0]).toMatchObject({ stopCount: 4, tripsOnDate: 40, first: '08:00' });
    const tripsOf = ask(b, 'dataPatternTrips', { pattern: route.patterns[0].pattern, date: '2026-12-08', limit: 5 }).result;
    expect(tripsOf.total).toBe(40);
    expect(tripsOf.trips).toHaveLength(5);
    expect(tripsOf.trips[1]).toMatchObject({ start: '08:10', end: '08:22' });
    expect(ask(b, 'dataPatternTrips', { pattern: 99, date: '2026-12-08' }).error.code).toBe('bad-args');

    const trip = ask(b, 'dataTrip', { pattern: tripsOf.trips[0].pattern, trip: tripsOf.trips[0].trip }).result;
    expect(trip.stops.map((s: { name: string }) => s.name)).toEqual(['Alpha Station', 'Beta Station', 'Gamma Station', 'Delta Wharf']);
    expect(trip.stops[1]).toMatchObject({ arrive: '08:04', depart: '08:04' });
    expect(trip.service).toMatchObject({ id: 'WK' });
    expect(ask(b, 'dataTrip', { pattern: 0, trip: 500 }).error.code).toBe('bad-args');
  });

  it('shows live delays and service alerts in the data browser (M1, v134)', () => {
    const b = make();
    b.loadTimetable(bytes);
    const stop = ask(b, 'dataStops', { q: 'beta' }).result.stops[0].stop;
    const open = () => ask(b, 'dataStop', { stop, date: '2026-12-08', fromSec: hm(8, 30), limit: 3 }).result;
    // Nothing loaded: no live text, and the reply lists what to download (rail feeds, the alerts feed) and for how many trips.
    const before = open();
    expect(before.departures.map((d: { tripId: string }) => d.tripId)).toEqual(['F-3', 'B-3', 'F-4']);
    expect(before.departures.every((d: { liveText: string; liveKind: string }) => d.liveText === '' && d.liveKind === 'none')).toBe(true);
    expect(before.live.feeds.length).toBeGreaterThan(0);
    expect(before.live.feeds.every((f: { path: string }) => typeof f.path === 'string')).toBe(true);
    expect(before.live.tripCount).toBe(3);
    expect(before.live.alerts.path).toBeTruthy();
    expect(before.alerts).toEqual([]);

    // A trip-updates feed: F-3 is 5 minutes late at Beta, F-4 is cancelled, SOMEONE-ELSE is not on the board and is not kept.
    const stops: [string, number, number][] = [['P0', 300, 300], ['P1', 300, 300], ['P2', 300, 300], ['P3', 300, 300]];
    const loaded = JSON.parse(b.loadBrowseLiveFeed(feedFor('F-3', stops), 1796722800_000));
    expect(loaded).toEqual({ ok: true, result: { entities: 1, kept: 1, feedTimeMs: 1796722800_000 } });
    expect(JSON.parse(b.loadBrowseLiveFeed(feedFor('F-4', [], true), 1796722800_000)).result.kept).toBe(1);
    expect(JSON.parse(b.loadBrowseLiveFeed(feedFor('SOMEONE-ELSE', stops), 1796722800_000)).result.kept).toBe(0);
    const after = open();
    expect(after.departures[0]).toMatchObject({ tripId: 'F-3', liveText: '5 min late', liveKind: 'late' });
    expect(after.departures[1]).toMatchObject({ tripId: 'B-3', liveText: '', liveKind: 'none' });
    expect(after.departures[2]).toMatchObject({ tripId: 'F-4', liveText: 'Cancelled', liveKind: 'bad' });
    expect(after.live.fetchedAtMs).toBe(1796722800_000);

    // Alerts: one on the route shows on the route page; a made-up stop page has none (the alert names no stop).
    expect(JSON.parse(b.loadAlertsFeed(alertsFeed([['a1', 1, 'R', 'https://transportnsw.info/alerts'], ['a2', 3, 'SOMEWHERE-ELSE']]), 1796722800_000)).ok).toBe(true);
    const routeId = ask(b, 'dataRoutes', { q: 'l1' }).result.routes[0].route;
    const page = ask(b, 'dataRoute', { route: routeId, date: '2026-12-08' }).result;
    expect(page.alerts).toHaveLength(1);
    expect(page.alerts[0]).toMatchObject({ id: 'a1', header: 'Alert a1', url: 'https://transportnsw.info/alerts' });
    expect(page.alerts[0].label).toBeTruthy();
    expect(page.alertsFetchedAtMs).toBe(1796722800_000);
    expect(page.alertsFeed.path).toBeTruthy();
    expect(open().alerts).toEqual([]);

    // A feed before any stop board is open has nothing to keep it for.
    const fresh = make();
    fresh.loadTimetable(bytes);
    expect(JSON.parse(fresh.loadBrowseLiveFeed(feedFor('F-3', stops), 1)).ok).toBe(false);
  });

  it('lists every alert, the runs on the road now and the map points in the data browser (M1, v135)', () => {
    const b = make();
    b.loadTimetable(bytes);
    // Alerts: none held yet, then three from a feed (one on the route, one on another route, one on the route again).
    expect(ask(b, 'dataAlerts').result).toMatchObject({ total: 0, alerts: [], effects: [] });
    b.loadAlertsFeed(alertsFeed([['a1', 1, 'R', 'https://transportnsw.info/alerts'], ['a2', 3, 'SOMEWHERE-ELSE'], ['a3', 3, 'R']]), 1796722800_000);
    const all = ask(b, 'dataAlerts').result;
    expect(all.total).toBe(3);
    expect(all.alerts.map((x: { id: string }) => x.id).sort()).toEqual(['a1', 'a2', 'a3']);
    expect(all.fetchedAtMs).toBe(1796722800_000);
    expect(all.effects).toHaveLength(2);
    const a1 = all.alerts.find((x: { id: string }) => x.id === 'a1');
    expect(a1).toMatchObject({ header: 'Alert a1', url: 'https://transportnsw.info/alerts', periods: [] });
    expect(a1.routes).toHaveLength(1);
    expect(all.alerts.find((x: { id: string }) => x.id === 'a2').routes).toEqual([]); // names a route the timetable does not have
    expect(ask(b, 'dataAlerts', { q: 'a3' }).result.alerts.map((x: { id: string }) => x.id)).toEqual(['a3']);
    expect(ask(b, 'dataAlerts', { effect: all.effects[0].effect }).result.alerts.length).toBeLessThan(3);

    // Runs on the road at 08:30 (F-2 08:20 to 08:32 and F-3 08:30 to 08:42, and the same two the other way).
    const route = ask(b, 'dataRoutes', { q: 'l1' }).result.routes[0].route;
    expect(ask(b, 'dataRoute', { route, date: '2026-12-08' }).result.running).toEqual([]);
    const page = ask(b, 'dataRoute', { route, date: '2026-12-08', nowSec: hm(8, 30) }).result;
    expect(page.running.map((r: { tripId: string }) => r.tripId).sort()).toEqual(['B-2', 'B-3', 'F-2', 'F-3']);
    expect(page.running[0]).toMatchObject({ start: '08:20', end: '08:32', liveText: '', liveKind: 'none' });
    expect(page.live.feeds.length).toBeGreaterThan(0);
    expect(page.live.tripCount).toBe(4);
    const stops: [string, number, number][] = [['P0', 120, 120], ['P1', 120, 120], ['P2', 120, 120], ['P3', 120, 120]];
    expect(JSON.parse(b.loadBrowseLiveFeed(feedFor('F-3', stops), 1796722800_000)).result.kept).toBe(1);
    expect(JSON.parse(b.loadBrowseLiveFeed(feedFor('B-2', [], true), 1796722800_000)).result.kept).toBe(1);
    const later = ask(b, 'dataRoute', { route, date: '2026-12-08', nowSec: hm(8, 30) }).result.running;
    expect(later.find((r: { tripId: string }) => r.tripId === 'F-3')).toMatchObject({ liveText: '2 min late', liveKind: 'ok' });
    expect(later.find((r: { tripId: string }) => r.tripId === 'B-2')).toMatchObject({ liveText: 'Cancelled', liveKind: 'bad' });
    expect(later.find((r: { tripId: string }) => r.tripId === 'F-2').liveText).toBe('');
    expect(ask(b, 'dataRoute', { route, date: '2026-12-08', nowSec: -5 }).error.code).toBe('bad-args');

    // Map points: a stop (and its platforms), a pattern's stops in order, a run's stops.
    const stop = ask(b, 'dataStops', { q: 'beta' }).result.stops[0].stop;
    const board = ask(b, 'dataStop', { stop, date: '2026-12-08', fromSec: 0 }).result;
    expect(board.sites).toHaveLength(1);
    expect(board.sites[0]).toMatchObject({ name: 'Beta Station', lat: -33.8 });
    const pattern = page.patterns ?? ask(b, 'dataRoute', { route, date: '2026-12-08' }).result.patterns;
    const trips = ask(b, 'dataPatternTrips', { pattern: pattern[0].pattern, date: '2026-12-08', limit: 1 }).result;
    expect(trips.stops.map((x: { name: string }) => x.name)).toHaveLength(4);
    expect(Math.abs(trips.stops[3].lon - trips.stops[0].lon)).toBeGreaterThan(0.02); // 3 km apart along the line
    const run = ask(b, 'dataTrip', { pattern: trips.trips[0].pattern, trip: trips.trips[0].trip }).result;
    expect(run.stops.every((x: { lat: number; lon: number }) => Number.isFinite(x.lat) && Number.isFinite(x.lon))).toBe(true);
  });

  it('returns the route shape of a pattern and a run for the maps, and drops one that does not fit (M1, v136)', () => {
    const b = make();
    const file = (shapes: unknown) => new TextEncoder().encode(JSON.stringify({ formatVersion: 1, shapes }));
    expect(JSON.parse(b.loadShapes(file({}))).ok).toBe(false); // no timetable yet
    b.loadTimetable(bytes);
    const route = ask(b, 'dataRoutes', { q: 'l1' }).result.routes[0].route;
    const pattern = ask(b, 'dataRoute', { route, date: '2026-12-08' }).result.patterns[0].pattern;
    const get = () => ask(b, 'dataPatternTrips', { pattern, date: '2026-12-08' }).result;
    expect(get().line).toEqual([]);
    const stops: { lat: number; lon: number }[] = get().stops;
    const first = stops[0]!, last = stops[stops.length - 1]!;
    // Two ends and a bend about 500 m north of the straight line.
    const bent = [first, { lat: first.lat + 0.005, lon: (first.lon + last.lon) / 2 }, last];
    expect(JSON.parse(b.loadShapes(file({ [pattern]: encodePolyline(bent) }))).result).toEqual({ shapes: 1 });
    expect(get().line).toHaveLength(3);
    expect(get().line[1].lat).toBeCloseTo(first.lat + 0.005, 4);
    expect(ask(b, 'dataTrip', { pattern, trip: 0 }).result.line).toHaveLength(3);
    expect(JSON.parse(b.loadShapes(new Uint8Array([1, 2, 3]))).ok).toBe(false);
    expect(get().line).toHaveLength(3); // a bad file keeps the shapes held
    b.loadShapes(file({ [pattern]: encodePolyline(bent.map((p) => ({ lat: p.lat + 1, lon: p.lon }))) }));
    expect(get().line).toEqual([]); // a shape from another build
    b.loadShapes(file({ [pattern]: encodePolyline(bent) }));
    b.loadTimetable(bytes);
    expect(get().line).toEqual([]);
  });

  it('returns the part of a route shape that one ride covers (M1, v137)', () => {
    const b = make();
    b.loadTimetable(bytes);
    const route = ask(b, 'dataRoutes', { q: 'l1' }).result.routes[0].route;
    const patternIndex = ask(b, 'dataRoute', { route, date: '2026-12-08' }).result.patterns[0].pattern;
    const stops: { lat: number; lon: number }[] = ask(b, 'dataPatternTrips', { pattern: patternIndex, date: '2026-12-08' }).result.stops;
    const from = stops[1]!, to = stops[2]!;
    const ride = () => ask(b, 'ridePath', { patternIndex, from, to }).result.path;
    expect(ride()).toEqual([]); // no shapes yet
    // Every stop, with a bend between each pair, so the cut can be told from the stops and from the whole shape.
    const shape = stops.flatMap((s, i) => (i === 0 ? [s] : [{ lat: s.lat + 0.001, lon: (s.lon + stops[i - 1]!.lon) / 2 }, s]));
    b.loadShapes(new TextEncoder().encode(JSON.stringify({ formatVersion: 1, shapes: { [patternIndex]: encodePolyline(shape) } })));
    const path = ride();
    expect(path[0]).toEqual({ lat: from.lat, lon: from.lon });
    expect(path[path.length - 1]).toEqual({ lat: to.lat, lon: to.lon });
    expect(path.length).toBeLessThan(shape.length);
    expect(path.some((p: { lat: number }) => p.lat > from.lat + 0.0005)).toBe(true); // the bend
    expect(ask(b, 'ridePath', { patternIndex, from: to, to: from }).result.path).toEqual([]); // against the shape's direction
    expect(ask(b, 'ridePath', { patternIndex: 999, from, to }).error.code).toBe('bad-args');
  });

  it('sends a fare estimate with every planned journey, and takes a passenger type', () => {
    const b = make();
    b.loadTimetable(bytes);
    const q = { origin: near(0), destination: near(3), date: '2026-12-08', departAt: hm(8, 30), maxDirectWalkM: 0 };
    const adult = ask(b, 'plan', q).result;
    expect(adult.fares).toHaveLength(adult.journeys.length);
    expect(adult.fares[0]).toMatchObject({ estimate: true, passenger: 'adult' });
    expect(adult.fares[0].display).toMatch(/^\$\d+\.\d{2}( to \$\d+\.\d{2})?$/);
    const child = ask(b, 'plan', { ...q, passenger: 'child' }).result;
    expect(child.fares[0].passenger).toBe('child');
    expect(child.fares[0].expectedCents).toBeLessThan(adult.fares[0].expectedCents);
    expect(ask(b, 'plan', { ...q, passenger: 'robot' }).error.code).toBe('bad-args');

    // v117: a party gets a total that is the sum of each person's own estimate.
    const party = ask(b, 'plan', { ...q, party: { adult: 2, child: 1 } }).result;
    const pf = party.fares[0].party;
    expect(pf.people).toBe(3);
    expect(pf.expectedCents).toBe(2 * adult.fares[0].expectedCents + child.fares[0].expectedCents);
    expect(pf.label).toBe('2 adults, 1 child or youth');
    expect(pf.lines).toHaveLength(2);
    expect(ask(b, 'plan', { ...q, party: { adult: 0 } }).error.code).toBe('bad-args');
    expect(ask(b, 'plan', { ...q, party: { adult: 1.5 } }).error.code).toBe('bad-args');
    expect(adult.fares[0].party).toBeUndefined();
    expect(ask(b, 'plan', { ...q, spentTodayCents: -5 }).error.code).toBe('bad-args');
    expect(ask(b, 'plan', { ...q, spentTodayCents: 99999 }).result.fares[0].capped).toBe(true);
  });

  it('turns words into party counts and reports what it did not understand (v117)', () => {
    const b = make();
    b.loadTimetable(bytes);
    expect(ask(b, 'parseParty', { text: 'two adults, one senior and one youth' }).result.party).toEqual({ adult: 2, gold: 1, child: 1 });
    expect(ask(b, 'parseParty', { text: 'two adults and a dragon' }).result.unknown).toEqual(['dragon']);
    expect(ask(b, 'parseParty', { text: 5 }).error.code).toBe('bad-args');
  });

  it('applies live delays from a downloaded feed to the latest plan', () => {
    const b = make();
    b.loadTimetable(bytes);
    const q = { origin: near(0), destination: near(3), date: '2026-12-08', departAt: hm(8, 30), maxDirectWalkM: 0 };
    const plan = ask(b, 'plan', q).result;
    const transit = plan.journeys[0].legs.find((l: { kind: string }) => l.kind === 'transit');
    const needs = ask(b, 'liveNeeds').result;
    expect(needs.feeds.map((f: { id: string }) => f.id)).toEqual(expect.arrayContaining(['sydneytrains']));
    expect(needs.tripIds).toContain(transit.tripId); // v121: several options are planned, so several trips are asked about
    // Before any feed is loaded there is nothing live to say.
    expect(ask(b, 'liveSummaries').result.summaries[0]).toMatchObject({ severity: 'none', coverage: 'none', legs: [] });
    // Late by 4 minutes at every stop.
    const stops: [string, number, number][] = transit.stops.map((p: { stopId: string }) => [p.stopId, 240, 240]);
    const loaded = JSON.parse(b.loadLiveFeed(feedFor(transit.tripId, stops), 1796722800_000));
    expect(loaded).toEqual({ ok: true, result: { entities: 1, kept: 1, feedTimeMs: 1796722800_000 } });
    const live = ask(b, 'liveSummaries').result;
    expect(live.fetchedAtMs).toBe(1796722800_000);
    expect(live.summaries[0]).toMatchObject({ severity: 'info', note: 'Arriving 4 min late', arriveDelaySec: 240, coverage: 'full' });
    expect(live.summaries[0].legs[0]).toMatchObject({ departSec: transit.departSec + 240, arriveSec: transit.arriveSec + 240, cancelled: false, note: '4 min late' });
    // A trip nobody asked about is dropped.
    const other = JSON.parse(b.loadLiveFeed(feedFor('SOMEONE-ELSE', stops), 1796722800_000));
    expect(other.result).toMatchObject({ entities: 1, kept: 0 });
    // A cancellation is a problem, with a sentence saying which service.
    ask(b, 'liveClear');
    b.loadLiveFeed(feedFor(transit.tripId, [], true), 1796722900_000);
    const cancelled = ask(b, 'liveSummaries').result.summaries[0];
    expect(cancelled).toMatchObject({ severity: 'bad', note: 'A service on this journey is cancelled.' });
    expect(cancelled.disruption).toContain('cancelled');
    // Planning again starts from scheduled times.
    ask(b, 'plan', q);
    expect(ask(b, 'liveSummaries').result.summaries[0].severity).toBe('none');
  });

  it('matches service alerts from the downloaded alerts feed to the journeys, and keeps them across plans', () => {
    const b = make();
    b.loadTimetable(bytes);
    const q = { origin: near(0), destination: near(3), date: '2026-12-08', departAt: hm(8, 30), maxDirectWalkM: 0 };
    ask(b, 'plan', q);
    const needs = ask(b, 'liveNeeds').result;
    expect(needs.alerts).toEqual({ id: 'alerts', path: '/v2/gtfs/alerts/all' });
    expect(needs.alertsFetchedAtMs).toBe(0);
    // No alerts loaded yet: nothing to say.
    expect(ask(b, 'liveSummaries').result.summaries[0]).toMatchObject({ alerts: [], alertSeverity: 'none' });
    expect(ask(b, 'liveSummaries').result.summaries[0].alertNote).toBeUndefined();

    const feed = alertsFeed([['a1', 1, 'R', 'javascript:alert(1)'], ['a2', 3, 'R', 'https://transportnsw.info/alerts'], ['a3', 1, 'SOMEWHERE-ELSE']]);
    expect(JSON.parse(b.loadAlertsFeed(feed, 1796722800_000))).toEqual({ ok: true, result: { entities: 3, alerts: 3, unmatchable: 0, feedTimeMs: 1796722800_000 } });
    const live = ask(b, 'liveSummaries').result;
    expect(live.alertsFetchedAtMs).toBe(1796722800_000);
    const s = live.summaries[0];
    expect(s.alertSeverity).toBe('bad');
    expect(s.alertNote).toBe('2 service alerts (1 with no service)');
    expect(s.alerts.map((a: { id: string }) => a.id)).toEqual(['a1', 'a2']);
    expect(s.alerts[0]).toMatchObject({ effect: 'no_service', label: expect.any(String), severity: 'bad', reason: 'route', header: 'Alert a1', description: 'More about a1' });
    expect(s.alerts[0].url).toBeUndefined();
    expect(s.alerts[1]).toMatchObject({ severity: 'warn', url: 'https://transportnsw.info/alerts' });
    expect(s.alerts[0].legIndexes.length).toBeGreaterThan(0);
    // Live delays and alerts are separate: no trip update was loaded, so there is still no live coverage.
    expect(s).toMatchObject({ severity: 'none', coverage: 'none' });

    // A new plan keeps the alerts; a cut-off alerts feed leaves the old ones; liveClear forgets them.
    ask(b, 'plan', q);
    expect(ask(b, 'liveSummaries').result.summaries[0].alerts).toHaveLength(2);
    expect(JSON.parse(b.loadAlertsFeed(feed.slice(0, feed.length - 4), 2)).ok).toBe(false);
    expect(ask(b, 'liveSummaries').result.summaries[0].alerts).toHaveLength(2);
    ask(b, 'liveClear');
    expect(ask(b, 'liveSummaries').result).toMatchObject({ alertsFetchedAtMs: 0 });
    expect(ask(b, 'liveSummaries').result.summaries[0].alerts).toEqual([]);
  });

  it('lists no alerts feed for a walk-only plan', () => {
    const b = make();
    b.loadTimetable(bytes);
    ask(b, 'plan', { origin: near(0), destination: near(0), date: '2026-12-08', departAt: hm(8, 30) });
    expect(ask(b, 'liveNeeds').result.alerts).toBeUndefined();
  });

  it('guides a walk from position fixes: graph load, start, step, reroute, stop (v93)', () => {
    const b = make();
    expect(ask(b, 'walkGuideStart', { from: walkFrom, to: walkTo }).error.code).toBe('not-loaded'); // no timetable yet
    b.loadTimetable(bytes);
    expect(ask(b, 'walkGuideStart', { from: walkFrom, to: walkTo }).error.code).toBe('bad-args'); // no graph yet
    expect(ask(b, 'info').result.walkGraph).toBeUndefined();
    expect(JSON.parse(b.loadWalkGraph(new Uint8Array([1, 2, 3]))).ok).toBe(false); // a bad file is a reply, not a throw
    const loaded = JSON.parse(b.loadWalkGraph(walkGraphBytes));
    expect(loaded).toEqual({ ok: true, result: { bytes: walkGraphBytes.length } });
    expect(ask(b, 'info').result.walkGraph).toBe(true);

    expect(ask(b, 'walkGuideStep', { lat: LAT0, lon: LON0, tSec: 0 }).error.code).toBe('bad-args'); // nothing started
    expect(ask(b, 'walkGuideStart', { from: walkFrom, to: walkTo, preset: 'loud' }).error.code).toBe('bad-args');
    expect(ask(b, 'walkGuideStart', { from: { lat: 10, lon: 10 }, to: walkTo }).error.code).toBe('bad-args'); // nowhere near a path
    const started = ask(b, 'walkGuideStart', { from: walkFrom, to: walkTo }).result;
    expect(started.totalM).toBeGreaterThan(860);
    expect(started.totalM).toBeLessThan(930);
    expect(started.steps).toBeGreaterThan(0);
    expect(started.path.length).toBeGreaterThan(2);

    const first = ask(b, 'walkGuideStep', { ...walkFrom, accuracyM: 5, tSec: 0 }).result;
    expect(first.fraction).toBeLessThan(0.05);
    expect(first.leftM).toBeGreaterThan(840);
    const nearEnd = ask(b, 'walkGuideStep', { ...walkTo, accuracyM: 5, tSec: 700 }).result;
    expect(nearEnd.fraction).toBeGreaterThan(0.95);
    expect(ask(b, 'walkGuideStep', { lat: 1, lon: 1, tSec: 1 }).ok).toBe(true); // far off: a view, not an error
    expect(ask(b, 'walkGuideStep', { lat: 1, lon: 1 }).error.code).toBe('bad-args'); // needs a clock

    const re = ask(b, 'walkGuideReroute', { lat: LAT0 + 20 * D, lon: LON0 }).result;
    expect(re.rerouted).toBe(true);
    expect(re.totalM).toBeLessThan(started.totalM);
    expect(ask(b, 'walkGuideReroute', { lat: 10, lon: 10 }).result.rerouted).toBe(false);
    expect(ask(b, 'walkGuideStop').result).toEqual({ stopped: true });
    expect(ask(b, 'walkGuideStep', { ...walkFrom, tSec: 2 }).error.code).toBe('bad-args');
  });

  it('gives the footpath to draw for a walk, or nothing to keep the straight line (v121)', () => {
    const b = make();
    b.loadTimetable(bytes);
    expect(ask(b, 'walkPath', { from: walkFrom }).error.code).toBe('bad-args');
    expect(ask(b, 'walkPath', { from: walkFrom, to: walkTo }).result).toEqual({ path: [] }); // no graph yet: straight line
    b.loadWalkGraph(walkGraphBytes);
    const routed = ask(b, 'walkPath', { from: walkFrom, to: walkTo }).result.path;
    expect(routed.length).toBeGreaterThan(2);
    expect(ask(b, 'walkPath', { from: { lat: 10, lon: 10 }, to: walkTo }).result).toEqual({ path: [] }); // nowhere near a path
    expect(ask(b, 'walkPath', { from: walkFrom, to: walkFrom }).result).toEqual({ path: [] }); // too short to route
  });

  it('plans a walk over the same footpath the guidance follows once the graph is loaded (v217)', () => {
    const b = make();
    b.loadTimetable(bytes);
    const walkOnly = () => ask(b, 'plan', { origin: walkFrom, destination: walkTo, date: '2026-12-08', departAt: hm(8, 30) })
      .result.journeys.find((j: { legs: { kind: string }[] }) => j.legs.length === 1 && j.legs[0]!.kind === 'walk');
    const before = walkOnly();
    b.loadWalkGraph(walkGraphBytes);
    const after = walkOnly();
    const guided = ask(b, 'walkGuideStart', { from: walkFrom, to: walkTo }).result.totalM;
    expect(before.legs[0].distanceM).toBeLessThan(guided - 20); // straight line x 1.3 understates this walk
    expect(Math.abs(after.legs[0].distanceM - guided)).toBeLessThanOrEqual(2);
    expect(after.arriveSec).toBeGreaterThan(before.arriveSec);
  });

  it('offers the next walk and steps with made-up positions, on or off the path (v93)', () => {
    const b = make();
    b.loadTimetable(bytes);
    b.loadWalkGraph(walkGraphBytes);
    expect(ask(b, 'walkGuideTestStep', { fraction: 0.5, tSec: 0 }).error.code).toBe('bad-args'); // nothing started
    expect(ask(b, 'walkGuideNext', { index: 0, afterLegIndex: 0 }).error.code).toBe('bad-args'); // no plan yet
    ask(b, 'plan', { origin: near(0), destination: near(3), date: '2026-12-08', departAt: hm(8, 30), maxDirectWalkM: 0 });
    expect(ask(b, 'walkGuideNext', { index: 0, afterLegIndex: 99 }).result).toEqual({ next: null });
    expect(ask(b, 'walkGuideNext', { index: 0, afterLegIndex: 0.5 }).error.code).toBe('bad-args');

    ask(b, 'walkGuideStart', { from: walkFrom, to: walkTo });
    expect(ask(b, 'walkGuideTestStep', { fraction: 2, tSec: 0 }).error.code).toBe('bad-args');
    const half = ask(b, 'walkGuideTestStep', { fraction: 0.5, tSec: 0 }).result;
    expect(half.view.fraction).toBeGreaterThan(0.45);
    expect(half.view.fraction).toBeLessThan(0.55);
    expect(half.view.status).toBe('on_route');
    // 90 m off, twice, 10 s apart: off the walk, and the way back is offered.
    ask(b, 'walkGuideTestStep', { fraction: 0.5, offsetM: 90, accuracyM: 5, tSec: 10 });
    const off = ask(b, 'walkGuideTestStep', { fraction: 0.5, offsetM: 90, accuracyM: 5, tSec: 25 }).result;
    expect(off.view.status).toBe('off_route');
    expect(off.view.offerReroute).toBe(true);
    expect(ask(b, 'walkGuideTestStep', { fraction: 1, tSec: 30 }).result.view.status).toBe('arrived');
  });

  it('builds a several-stops request from the form and words a result, the same as the web (v95)', () => {
    const b = make();
    b.loadTimetable(bytes);
    const place = (i: number) => ({ ...near(i), modes: ['rail'], stopCount: 1 });
    const form = { origin: place(0), date: '2026-12-08', leaveAt: '08:30', stops: [{ id: 'a', place: place(3), stayMin: '10', arriveBy: '', openFrom: '' }], end: 'last', bestOrder: false };
    expect(ask(b, 'multiStopBuild', { ...form, end: 'sideways' }).error.code).toBe('bad-args');
    const built = ask(b, 'multiStopBuild', form).result;
    expect(built.ok).toBe(true);
    expect(built.request.stops[0].dwellSec).toBe(600);
    expect(ask(b, 'multiStopBuild', { ...form, origin: null }).result).toEqual({ ok: false, errors: expect.any(Array) });
    expect(ask(b, 'multiStopView', {}).error.code).toBe('bad-args');
    const result = ask(b, 'planMultiStop', built.request).result;
    const seen = ask(b, 'multiStopView', { result, request: built.request }).result;
    expect(seen.problem).toBeNull();
    expect(seen.view.finish).toMatch(/^Done at \d\d:\d\d/);
    expect(seen.view.rows).toHaveLength(1);
    expect(seen.view.rows[0].journey).toBeUndefined();
    // A request the deadline rules out: no view, a sentence naming the stop.
    const late = { ...built.request, stops: [{ ...built.request.stops[0], arriveBySec: hm(8, 31) }] };
    const missed = ask(b, 'multiStopView', { result: ask(b, 'planMultiStop', late).result, request: late }).result;
    expect(missed.view).toBeNull();
    expect(missed.problem).toContain('arrive-by');
  });

  it('lists the walking legs worth guiding for a journey of the latest plan (v93)', () => {
    const b = make();
    b.loadTimetable(bytes);
    expect(ask(b, 'walkGuidable', { index: 0 }).error.code).toBe('bad-args'); // no plan yet
    const plan = ask(b, 'plan', { origin: near(0), destination: near(3), date: '2026-12-08', departAt: hm(8, 30), maxDirectWalkM: 0 }).result;
    const walks = ask(b, 'walkGuidable', { index: 0 }).result.walks;
    const legs = plan.journeys[0].legs;
    for (const w of walks) {
      expect(legs[w.legIndex].kind).toBe('walk');
      expect(w.distanceM).toBeGreaterThanOrEqual(60);
    }
    expect(ask(b, 'walkGuidable', { index: 99 }).error.code).toBe('bad-args');
  });

  it('saves, lists, renames, re-plans and removes trips with the shared rules (M15, v99)', () => {
    const b = make();
    b.loadTimetable(bytes);
    const query = { origin: near(0), destination: near(3), date: '2026-12-08', departAt: hm(8, 30), maxDirectWalkM: 0 };
    expect(ask(b, 'savedTripAdd', { state: { version: 1, trips: [] }, id: 'a', index: 0, origin: near(0), destination: near(3), plannedDate: '2026-12-08', plannedDepartAt: hm(8, 30) }).error.code).toBe('bad-args'); // no plan yet
    expect(ask(b, 'savedTripsView', {}).result).toMatchObject({ state: { version: 1, trips: [] }, rows: [] });
    ask(b, 'plan', query);
    const add = (state: unknown, id: string, name?: string) => ask(b, 'savedTripAdd', { state, id, ...(name ? { name } : {}), index: 0, origin: near(0), destination: near(3), plannedDate: '2026-12-08', plannedDepartAt: hm(8, 30), passenger: 'adult', nowMs: 1_800_000_000_000 });
    const one = add({ version: 1, trips: [] }, 'a', 'Work').result;
    expect(one.saved).toBe(true);
    expect(one.rows[0]).toMatchObject({ id: 'a', name: 'Work', origin: 'Place 0', destination: 'Place 3' });
    expect(one.rows[0].line).toMatch(/^\d\d:\d\d to \d\d:\d\d, /);
    expect(add(one.state, 'a').result).toMatchObject({ saved: false, reason: expect.stringContaining('already saved') });
    const two = add(one.state, 'b').result;
    expect(two.rows.map((r: { id: string }) => r.id)).toEqual(['b', 'a']);
    expect(ask(b, 'savedTripsView', { value: JSON.parse(JSON.stringify(two.state)) }).result.rows).toHaveLength(2);
    expect(ask(b, 'savedTripRename', { state: two.state, id: 'a', name: 'Home' }).result.rows[1].name).toBe('Home');
    // Re-planning: now, the same time, a chosen time.
    const trip = two.rows[1].trip;
    const nowMs = Date.UTC(2026, 11, 8, 0, 3);
    expect(ask(b, 'savedTripReplan', { trip, when: { kind: 'now' }, nowMs }).result).toMatchObject({ date: '2026-12-08', departAt: 11 * 3600 + 5 * 60, origin: { name: 'Place 0' } });
    expect(ask(b, 'savedTripReplan', { trip, when: { kind: 'same-time' }, nowMs }).result.departAt).toBe(hm(8, 30));
    expect(ask(b, 'savedTripReplan', { trip, when: { kind: 'at', date: '2026-12-09', departAt: 3600 } }).result).toMatchObject({ date: '2026-12-09', departAt: 3600 });
    expect(ask(b, 'savedTripReplan', { trip, when: { kind: 'at', date: 'tomorrow' } }).error.code).toBe('bad-args');
    expect(ask(b, 'savedTripReplan', { trip: { id: 'x' }, when: { kind: 'now' } }).error.code).toBe('bad-args');
    // The same route is recognised in a fresh plan.
    expect(ask(b, 'savedTripMatch', { trip }).result).toEqual({ index: 0 });
    expect(ask(b, 'savedTripRemove', { state: two.state, id: 'b' }).result.rows.map((r: { id: string }) => r.id)).toEqual(['a']);
    expect(ask(b, 'savedTripRename', { state: 5, id: 'a', name: 'x' }).error.code).toBe('bad-args');
  });

  it('learns the walking pace from real fixes on a followed journey, and plans with it (M7, v97)', () => {
    const b = make();
    b.loadTimetable(bytes);
    const empty = ask(b, 'paceLoad', {}).result;
    expect(empty).toMatchObject({ n: 0, factor: 1 });
    expect(empty.text).toContain('No walks learned yet');
    expect(ask(b, 'paceWatchStart', { index: 0, learn: true }).error.code).toBe('bad-args'); // no plan yet
    // The origin is about 400 m from the first stop, so the access walk is long enough to be timed (100 m or more).
    const query = { origin: { ...near(0), lon: near(0).lon - 0.0045 }, destination: near(3), date: '2026-12-08', departAt: hm(8, 30), maxDirectWalkM: 0 };
    const plan = ask(b, 'plan', query).result;
    const walks = plan.journeys[0].legs.filter((l: { kind: string; distanceM: number }) => l.kind === 'walk');
    expect(walks.length).toBeGreaterThan(0);
    const leg = walks.reduce((a: { distanceM: number }, c: { distanceM: number }) => (c.distanceM > a.distanceM ? c : a));
    const planned = leg.arriveSec - leg.departSec;

    // Switched off: nothing is watched, and a fix teaches nothing.
    expect(ask(b, 'paceWatchStart', { index: 0, learn: false }).result).toEqual({ watching: 0 });
    expect(ask(b, 'paceWatchFeed', { lat: leg.from.lat, lon: leg.from.lon, accuracyM: 5, tSec: 0 }).result).toMatchObject({ learned: 0, changed: false });
    expect(ask(b, 'paceWatchStart', { index: 0, learn: 'yes' }).error.code).toBe('bad-args');

    // Switched on: walk the leg at half the planned speed, one fix every 5 seconds, in a straight line.
    const started = ask(b, 'paceWatchStart', { index: 0, learn: true }).result;
    expect(started.watching).toBeGreaterThan(0);
    const total = planned * 2;
    let last: { learned: number; changed: boolean; pace: { n: number; factor: number; state: unknown } } | undefined;
    let learned = 0;
    for (let t = 0; t <= total + 60; t += 5) {
      const f = Math.min(1, t / total);
      const r = ask(b, 'paceWatchFeed', { lat: leg.from.lat + (leg.to.lat - leg.from.lat) * f, lon: leg.from.lon + (leg.to.lon - leg.from.lon) * f, accuracyM: 5, tSec: t }).result;
      learned += r.learned;
      if (r.changed) last = r;
    }
    expect(learned).toBe(1);
    expect(last!.pace.n).toBe(1);
    expect(last!.pace.factor).toBeGreaterThan(1); // slower than planned, shrunk towards 1 because one walk is barely believed
    expect(ask(b, 'paceView').result.n).toBe(1);

    // The saved log is handed back to a new bridge, which plans with it; the earlier plan on screen is untouched.
    const saved = ask(b, 'paceView').result.state;
    const b2 = make();
    b2.loadTimetable(bytes);
    expect(ask(b2, 'paceLoad', { state: saved }).result.n).toBe(1);
    const slower = ask(b2, 'plan', query).result.journeys[0];
    expect(slower.arriveSec).toBeGreaterThanOrEqual(plan.journeys[0].arriveSec);
    // Garbage or a missing log gives an empty one, and "Forget my pace" does too.
    expect(ask(b2, 'paceLoad', { state: { version: 9, logRatios: 'x' } }).result.n).toBe(0);
    expect(ask(b2, 'paceLoad', { state: saved }).result.n).toBe(1);
    expect(ask(b2, 'paceReset').result).toMatchObject({ n: 0, factor: 1 });
    expect(ask(b2, 'paceWatchStop').result).toEqual({ stopped: true });
  });

  it('follows a journey of the latest plan from position fixes, with live delays applied', () => {
    const b = make();
    b.loadTimetable(bytes);
    expect(ask(b, 'track', { index: 0, lat: 0, lon: 0, timeSec: 0 }).error.code).toBe('bad-args'); // no plan yet
    const plan = ask(b, 'plan', { origin: near(0), destination: near(3), date: '2026-12-08', departAt: hm(8, 30), maxDirectWalkM: 0 }).result;
    const j = plan.journeys[0];
    const ti = j.legs.findIndex((l: { kind: string }) => l.kind === 'transit');
    const t = j.legs[ti];
    const at = (p: { lat: number; lon: number }, timeSec: number) => ask(b, 'track', { index: 0, lat: p.lat, lon: p.lon, timeSec }).result;

    // Two minutes before departure, by the clock the traveller is still on the walk to the station.
    const walking = at(near(0), t.departSec - 120);
    expect(walking).toMatchObject({ stage: 'walking', clockSec: t.departSec - 120, etaSec: j.arriveSec });
    expect(walking.text).toContain(t.from.name);
    // Still there well after it left: missed, and a replan from that stop.
    const missed = at(t.from, t.departSec + 600);
    expect(missed.replan).toMatchObject({ reason: 'missed-vehicle', text: 'The vehicle has left.' });
    expect(missed.replan.readyAtSec).toBeGreaterThanOrEqual(t.departSec);
    // At the destination after the arrival time.
    expect(at(near(3), j.arriveSec + 60).stage).toBe('arrived');

    // Four minutes late: the same fix is no longer a miss, and the arrival moves.
    b.loadLiveFeed(feedFor(t.tripId, t.stops.map((p: { stopId: string }) => [p.stopId, 240, 240])), 1796722800_000);
    const late = at(t.from, t.departSec + 120);
    expect(late).toMatchObject({ stage: 'waiting', legIndex: ti, risk: { level: 'tight', text: 'Connection is tight' } }); // 120 s to go, less the 30 s boarding buffer
    expect(late.text).toContain(t.from.name);
    expect(late.replan).toBeUndefined();
    expect(late.etaSec).toBe(j.arriveSec + 240);

    // The device clock: 08:30 in Sydney on 8 December 2026 (AEDT, UTC+11) is 21:30 UTC on the 7th.
    expect(ask(b, 'track', { index: 0, ...near(0), nowMs: Date.UTC(2026, 11, 7, 21, 30) }).result.clockSec).toBe(hm(8, 30));
    // Hours away from the journey's own times: say so, do not guess.
    const early = at(near(0), j.departSec - 4 * 3600);
    expect(early).toMatchObject({ stage: 'not-now', notNow: true });
    expect(early.text).toMatch(/not happening now \(it runs \d\d:\d\d to \d\d:\d\d\)/);
    expect(early.replan).toBeUndefined();
    expect(ask(b, 'track', { index: 5, ...near(0), timeSec: 0 }).error.code).toBe('bad-args');
    expect(ask(b, 'track', { index: 0, ...near(0) }).error.code).toBe('bad-args');
  });

  it('shows the vehicle for each leg and keeps notes with the shared rules (M5a on the iPhone, v108)', () => {
    const b = make();
    b.loadTimetable(bytes);
    expect(ask(b, 'vehicleNeeds').result).toEqual({ feeds: [], tripIds: [] });
    expect(JSON.parse(b.loadVehicleFeed(new Uint8Array([]), 1)).ok).toBe(false);
    const q = { origin: near(0), destination: near(3), date: '2026-12-08', departAt: hm(8, 30), maxDirectWalkM: 0 };
    const transit = ask(b, 'plan', q).result.journeys[0].legs.find((l: { kind: string }) => l.kind === 'transit');
    const needs = ask(b, 'vehicleNeeds').result;
    expect(needs.tripIds).toContain(transit.tripId); // v121: several options are planned, so several trips are asked about
    expect(needs.feeds.map((f: { id: string }) => f.id)).toEqual(expect.arrayContaining(['sydneytrains']));
    expect(needs.feeds[0].path).toMatch(/^\/(v1|v2)\/gtfs\/vehiclepos\//);
    const nowMs = 1796722800_000;
    // Before any feed is loaded the screen is told so, and a note can still attach to the route and stops.
    const before = ask(b, 'vehicleLegs', { index: 0, nowMs }).result;
    expect(before).toMatchObject({ vehiclesLoaded: false, serviceDate: '2026-12-08', markers: [] });
    expect(before.legs[0]).toMatchObject({ tripKey: transit.tripId, view: { present: false, headline: 'Vehicle not assigned yet' }, notes: [] });
    expect(before.legs[0].targets.map((t: { scope: string }) => t.scope)).toEqual(expect.arrayContaining(['route', 'stop']));
    // A vehicle for the trip is kept, one for another trip is not.
    expect(JSON.parse(b.loadVehicleFeed(vehicleFeedFor('SOMEONE-ELSE', nowMs / 1000 - 30), nowMs)).result).toMatchObject({ entities: 1, kept: 0 });
    expect(JSON.parse(b.loadVehicleFeed(vehicleFeedFor(transit.tripId, nowMs / 1000 - 30), nowMs))).toEqual({ ok: true, result: { entities: 1, kept: 1, feedTimeMs: (nowMs / 1000 - 30) * 1000 } });
    const live = ask(b, 'vehicleLegs', { index: 0, nowMs }).result;
    expect(live.vehiclesLoaded).toBe(true);
    expect(live.legs[0].view).toMatchObject({ present: true, position: { drawable: true, ageSec: 30 } });
    expect(live.legs[0].view.consist).toHaveLength(2);
    expect(live.legs[0].view.occupancyText).toBeTruthy();
    expect(live.markers).toHaveLength(1);
    expect(live.markers[0]).toMatchObject({ lat: -33.87, lon: 151.2, bearing: 90 });
    // A fix that has gone stale is not drawn.
    const stale = ask(b, 'vehicleLegs', { index: 0, nowMs: nowMs + 3600_000 }).result;
    expect(stale.legs[0].view.position.drawable).toBe(false);
    expect(stale.markers).toEqual([]);
    // v125: browsing keeps vehicles outside the plan, and searches them and the notes.
    expect(ask(b, 'vehiclesBrowseStart').result.feeds.length).toBeGreaterThan(2);
    expect(JSON.parse(b.loadBrowseVehicleFeed(vehicleFeedFor('SOMEONE-ELSE', nowMs / 1000 - 30))).result.kept).toBe(1);
    expect(ask(b, 'vehiclesBrowse', { nowMs }).result).toMatchObject({ total: 1, matches: 1, notes: [] });
    expect(ask(b, 'vehiclesBrowse', { nowMs, q: 'nothing-like-this' }).result).toMatchObject({ total: 1, matches: 0 });
    // A set number typed by the traveller wins and becomes a place to attach a note.
    const typed = ask(b, 'vehicleLegs', { index: 0, nowMs, typed: { [transit.tripId]: 't45' } }).result;
    expect(typed.legs[0].view.setNumber).toEqual({ value: 'T 45', source: 'typed by you' });
    expect(typed.legs[0].targets.map((t: { key: string }) => t.key)).toContain('set:T 45');
    expect(ask(b, 'vehicleLegs', { index: 9, nowMs }).error.code).toBe('bad-args');

    // Notes: add, see them on the leg, edit, export, import, remove. The engine does every rule; Swift only keeps the list.
    const empty = ask(b, 'notesView', {}).result;
    expect(empty).toEqual({ state: { schema: 1, notes: [] }, notes: [] });
    const target = live.legs[0].targets.find((t: { scope: string }) => t.scope === 'route');
    const add = ask(b, 'noteAdd', { state: empty.state, id: 'n1', nowIso: '2026-12-08T00:00:00.000Z', scope: target.scope, key: target.key, text: ' Quiet at this time ', tags: ['#Quiet', 'quiet'], rating: 4, seenOn: '2026-12-08', route: 'T1' }).result;
    expect(add.ok).toBe(true);
    expect(add.notes[0]).toMatchObject({ id: 'n1', text: 'Quiet at this time', tags: ['quiet'], rating: 4 });
    expect(ask(b, 'noteAdd', { state: add.state, id: 'n2', nowIso: '2026-12-08T00:00:00.000Z', scope: 'route', key: target.key, text: '   ' }).result).toMatchObject({ ok: false, error: expect.stringContaining('Write something'), notes: [{ id: 'n1' }] });
    expect(ask(b, 'noteAdd', { state: add.state, id: 'n1', nowIso: '2026-12-08T00:00:00.000Z', scope: 'route', key: target.key, text: 'x' }).error.code).toBe('bad-args');
    expect(ask(b, 'vehicleLegs', { index: 0, nowMs, state: add.state }).result.legs[0].notes.map((n: { id: string }) => n.id)).toEqual(['n1']);
    const edited = ask(b, 'noteEdit', { state: add.state, id: 'n1', nowIso: '2026-12-08T01:00:00.000Z', text: 'Busy now', rating: null }).result;
    expect(edited.notes[0]).toMatchObject({ text: 'Busy now', updatedAt: '2026-12-08T01:00:00.000Z' });
    expect(edited.notes[0].rating).toBeUndefined();
    expect(ask(b, 'noteEdit', { state: add.state, id: 'zzz', nowIso: 'x' }).error.code).toBe('bad-args');
    const exported = ask(b, 'notesExport', { state: edited.state, nowIso: '2026-12-08T02:00:00.000Z' }).result.json;
    expect(ask(b, 'notesImport', { state: empty.state, json: exported }).result).toMatchObject({ added: 1, updated: 0, unchanged: 0, skipped: 0 });
    expect(ask(b, 'notesImport', { state: edited.state, json: 'not json' }).result.error).toBe('That file is not valid JSON.');
    // A damaged stored list loses only the damaged notes.
    expect(ask(b, 'notesView', { value: { schema: 1, notes: [edited.notes[0], { id: 'bad' }] } }).result.notes).toHaveLength(1);
    expect(ask(b, 'noteRemove', { state: edited.state, id: 'n1' }).result.notes).toEqual([]);
    // A new plan forgets the vehicles.
    ask(b, 'plan', q);
    expect(ask(b, 'vehicleLegs', { index: 0, nowMs }).result.vehiclesLoaded).toBe(false);
  });

  it('refuses live data before a plan, and a feed that is cut off', () => {
    const b = make();
    b.loadTimetable(bytes);
    expect(JSON.parse(b.loadLiveFeed(new Uint8Array([]), 1)).ok).toBe(false);
    expect(ask(b, 'liveNeeds').result).toEqual({ feeds: [], tripIds: [], alertsFetchedAtMs: 0 });
    ask(b, 'plan', { origin: near(0), destination: near(3), date: '2026-12-08', departAt: hm(8, 30), maxDirectWalkM: 0 });
    const feed = feedFor('F-0', [['P0', 60, 60]]);
    expect(JSON.parse(b.loadLiveFeed(feed.slice(0, feed.length - 3), 1)).ok).toBe(false);
  });

  it('plans a multi-stop trip', () => {
    const b = make();
    b.loadTimetable(bytes);
    const r = ask(b, 'planMultiStop', {
      origin: near(0), date: '2026-12-08', departAt: hm(8, 30), order: 'free',
      stops: [{ ...near(3), dwellSec: 600 }, { ...near(1), dwellSec: 300 }],
    });
    expect(r.ok).toBe(true);
    expect(r.result.ok).toBe(true);
    expect(r.result.plan.order).toEqual([1, 0]);
  });

  it('reports bad input as an error reply, never by throwing', () => {
    const b = make();
    b.loadTimetable(bytes);
    expect(JSON.parse(b.call('plan', '{not json')).error.code).toBe('bad-json');
    expect(ask(b, 'plan', [1, 2]).error.code).toBe('bad-args');
    expect(ask(b, 'plan', { origin: near(0), destination: near(1), date: '8/12/2026', departAt: 0 }).error).toMatchObject({ code: 'bad-args', message: expect.stringContaining('YYYY-MM-DD') });
    expect(ask(b, 'nope').error.code).toBe('unknown-method');
    expect(ask(b, 'toString').error.code).toBe('unknown-method');
    expect(JSON.parse(b.loadTimetable(new Uint8Array([1, 2, 3]))).ok).toBe(false);
    // A failed load leaves the old timetable in place.
    expect(ask(b, 'info').result.loaded).toBe(true);
  });
}

const bytes = fixtureBytes();

describe('bridge, called directly', () => checks(createBridge, bytes));

describe('bridge, as the bundled script in a bare JavaScript context (no Node, no browser, no TextDecoder)', async () => {
  const out = await build({
    entryPoints: [fileURLToPath(new URL('../src/global.ts', import.meta.url))],
    bundle: true, write: false, format: 'iife', platform: 'neutral', mainFields: ['main'], target: 'es2020',
  });
  const code = out.outputFiles[0]!.text;
  const context = createContext({});
  runInContext(code, context);
  const api = runInContext('TransitBridge', context) as { createBridge: () => Bridge; interfaceVersion: number };

  it('exposes one global with the interface version, and the script needs nothing from the host', () => {
    expect(api.interfaceVersion).toBe(BRIDGE_INTERFACE_VERSION);
    expect(Object.keys(runInContext('globalThis', context))).toEqual(['TransitBridge']);
    expect(code).not.toMatch(/\brequire\(|\bprocess\.|\bimport\(/);
  });
  checks(() => api.createBridge(), bytes);
});
