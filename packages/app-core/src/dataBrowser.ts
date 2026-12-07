/**
 * Read-only queries over the compiled timetable, for the data browser page. Pure TypeScript: no network, no DOM.
 * Everything here describes the SCHEDULE (what the compiled TfNSW feeds say). Live data is joined in by the page.
 *
 * Times are seconds since 00:00 on the service day and can pass 86400 for after-midnight runs, as everywhere else.
 */
import { activeServiceFlags, addDays, dateKey, haversineMeters, perPositionDelays, type Pattern, type ServiceCalendar, type Timetable, type TransitMode } from '@transit/engine';
import { stripFeedPrefix, type LiveAlert, type LiveTrip } from '@transit/realtime';
import { MODE_ORDER, modeBit, modesOf } from './modes';

const WORD_SPLIT = /[\s,/()-]+/;

export interface DataIndex {
  tt: Timetable;
  /** Stop index to a flat list [patternIndex, position, patternIndex, position, ...]. */
  visits: number[][];
  /** Route index to the pattern indexes of that route. */
  routePatterns: number[][];
  /** Stop index to a bit mask of the modes that serve it (see modeBit). */
  stopModes: Uint8Array;
  stopLower: string[];
  routeLower: string[];
  /** Stop and route ids without their feed prefix (the realtime and alert form) to indexes. Platforms of one station share a parent. */
  stopByRealtimeId: Map<string, number>;
  routeByRealtimeId: Map<string, number>;
  /** Built on first use: realtime trip id to [patternIndex, tripIndex]. */
  tripLocator?: Map<string, [number, number]>;
}

export function feedOf(id: string): string {
  const i = id.indexOf(':');
  return i >= 0 ? id.slice(0, i) : '';
}

export function buildDataIndex(tt: Timetable): DataIndex {
  const visits: number[][] = tt.stops.map(() => []);
  const routePatterns: number[][] = tt.routes.map(() => []);
  const stopModes = new Uint8Array(tt.stops.length);
  tt.patterns.forEach((pattern, p) => {
    routePatterns[pattern.routeIndex]?.push(p);
    const bit = modeBit(tt.routes[pattern.routeIndex]?.mode ?? 'other');
    pattern.stops.forEach((stop, position) => {
      visits[stop]?.push(p, position);
      stopModes[stop] = (stopModes[stop] ?? 0) | bit;
    });
  });
  const stopByRealtimeId = new Map<string, number>();
  tt.stops.forEach((stop, i) => {
    stopByRealtimeId.set(stripFeedPrefix(stop.id), i);
  });
  // A parent station that is not itself a boardable stop still resolves, to its first platform.
  tt.stops.forEach((stop, i) => {
    if (stop.parent) {
      const key = stripFeedPrefix(stop.parent);
      if (!stopByRealtimeId.has(key)) stopByRealtimeId.set(key, i);
    }
  });
  const routeByRealtimeId = new Map<string, number>();
  tt.routes.forEach((route, i) => routeByRealtimeId.set(stripFeedPrefix(route.id), i));
  return {
    tt, visits, routePatterns, stopModes,
    stopLower: tt.stops.map((s) => s.name.toLowerCase()),
    routeLower: tt.routes.map((r) => `${r.shortName} ${r.longName}`.toLowerCase()),
    stopByRealtimeId, routeByRealtimeId,
  };
}

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------

export interface Overview {
  generatedAt: string;
  stops: number;
  routes: number;
  patterns: number;
  trips: number;
  services: number;
  /** First and last date any service calendar covers (YYYY-MM-DD). */
  coverage?: { from: string; to: string };
  byMode: { mode: TransitMode; routes: number; trips: number; stops: number }[];
  byFeed: { feed: string; stops: number; routes: number }[];
}

const isoOf = (key: number): string => `${String(Math.floor(key / 10000)).padStart(4, '0')}-${String(Math.floor(key / 100) % 100).padStart(2, '0')}-${String(key % 100).padStart(2, '0')}`;

export function overview(index: DataIndex): Overview {
  const { tt } = index;
  const modeRoutes = new Map<TransitMode, number>();
  const modeTrips = new Map<TransitMode, number>();
  const modeStops = new Map<TransitMode, number>();
  for (const route of tt.routes) modeRoutes.set(route.mode, (modeRoutes.get(route.mode) ?? 0) + 1);
  let trips = 0;
  for (const pattern of tt.patterns) {
    const mode = tt.routes[pattern.routeIndex]?.mode ?? 'other';
    modeTrips.set(mode, (modeTrips.get(mode) ?? 0) + pattern.trips.length);
    trips += pattern.trips.length;
  }
  for (const mask of index.stopModes) for (const mode of modesOf(mask)) modeStops.set(mode, (modeStops.get(mode) ?? 0) + 1);
  const feeds = new Map<string, { stops: number; routes: number }>();
  const feedRow = (id: string) => feeds.get(feedOf(id)) ?? feeds.set(feedOf(id), { stops: 0, routes: 0 }).get(feedOf(id))!;
  for (const stop of tt.stops) feedRow(stop.id).stops += 1;
  for (const route of tt.routes) feedRow(route.id).routes += 1;
  let from = Infinity;
  let to = -Infinity;
  for (const s of tt.services) { from = Math.min(from, s.startDate); to = Math.max(to, s.endDate); }
  return {
    generatedAt: tt.generatedAt, stops: tt.stops.length, routes: tt.routes.length, patterns: tt.patterns.length, trips, services: tt.services.length,
    ...(Number.isFinite(from) && Number.isFinite(to) ? { coverage: { from: isoOf(from), to: isoOf(to) } } : {}),
    byMode: MODE_ORDER.filter((m) => modeRoutes.has(m)).map((mode) => ({ mode, routes: modeRoutes.get(mode) ?? 0, trips: modeTrips.get(mode) ?? 0, stops: modeStops.get(mode) ?? 0 })),
    byFeed: [...feeds.entries()].map(([feed, v]) => ({ feed: feed || '(none)', ...v })).sort((a, b) => b.stops - a.stops),
  };
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

export interface StopRow { stop: number; id: string; name: string; modes: TransitMode[]; patterns: number }

/** Higher is better. 0 means no match. Every word of the query must match somewhere. */
function score(text: string, words: string[]): number {
  let total = 0;
  for (const word of words) {
    const at = text.indexOf(word);
    if (at < 0) return 0;
    total += at === 0 ? 4 : /[\s,/(-]/.test(text[at - 1] ?? '') ? 3 : 1;
  }
  return total;
}

const STATION_MODES = modeBit('rail') | modeBit('metro') | modeBit('tram') | modeBit('ferry');

/** Search by name, or by stop id (with or without its feed prefix). Rail, metro, light rail and ferry stops rank above bus stops. */
export function searchStops(index: DataIndex, query: string, options: { mode?: TransitMode; limit?: number } = {}): StopRow[] {
  const q = query.trim().toLowerCase();
  const limit = options.limit ?? 50;
  const want = options.mode ? modeBit(options.mode) : 0;
  const rows: { stop: number; rank: number }[] = [];
  if (!q && !options.mode) return [];
  const exact = q ? index.stopByRealtimeId.get(stripFeedPrefix(q)) ?? index.tt.stops.findIndex((s) => s.id.toLowerCase() === q) : -1;
  const words = q.split(WORD_SPLIT).filter(Boolean);
  index.tt.stops.forEach((stop, i) => {
    if (want && ((index.stopModes[i] ?? 0) & want) === 0) return;
    let rank = words.length === 0 ? 1 : score(index.stopLower[i] as string, words);
    if (i === exact && exact >= 0) rank += 100;
    else if (q && stop.id.toLowerCase().includes(q)) rank = Math.max(rank, 2);
    if (rank === 0) return;
    if (((index.stopModes[i] ?? 0) & STATION_MODES) !== 0) rank += 0.5;
    rows.push({ stop: i, rank });
  });
  rows.sort((a, b) => b.rank - a.rank || (index.stopLower[a.stop] as string).localeCompare(index.stopLower[b.stop] as string));
  return rows.slice(0, limit).map(({ stop }) => stopRow(index, stop));
}

export function stopRow(index: DataIndex, stop: number): StopRow {
  const s = index.tt.stops[stop];
  return { stop, id: s?.id ?? '', name: s?.name ?? '', modes: modesOf(index.stopModes[stop] ?? 0), patterns: (index.visits[stop]?.length ?? 0) / 2 };
}

export interface RouteRow { route: number; id: string; shortName: string; longName: string; mode: TransitMode; patterns: number }

const natural = (a: string, b: string): number => a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' });

export function searchRoutes(index: DataIndex, query: string, options: { mode?: TransitMode; limit?: number } = {}): RouteRow[] {
  const q = query.trim().toLowerCase();
  const words = q.split(WORD_SPLIT).filter(Boolean);
  const out: { route: number; rank: number }[] = [];
  index.tt.routes.forEach((route, i) => {
    if (options.mode && route.mode !== options.mode) return;
    let rank = words.length === 0 ? 1 : score(index.routeLower[i] as string, words);
    if (rank === 0) return;
    if (q && route.shortName.toLowerCase() === q) rank += 50;
    out.push({ route: i, rank });
  });
  out.sort((a, b) => {
    const ra = index.tt.routes[a.route]!;
    const rb = index.tt.routes[b.route]!;
    return b.rank - a.rank || MODE_ORDER.indexOf(ra.mode) - MODE_ORDER.indexOf(rb.mode) || natural(ra.shortName, rb.shortName) || natural(ra.longName, rb.longName);
  });
  return out.slice(0, options.limit ?? 100).map(({ route }) => routeRow(index, route));
}

export function routeRow(index: DataIndex, route: number): RouteRow {
  const r = index.tt.routes[route];
  return { route, id: r?.id ?? '', shortName: r?.shortName ?? '', longName: r?.longName ?? '', mode: r?.mode ?? 'other', patterns: index.routePatterns[route]?.length ?? 0 };
}

/** Finds a trip by realtime id (what a vehicle or alert feed says), with or without the feed prefix. Ids that contain a colon are found too. */
export function findTrip(index: DataIndex, tripId: string): { pattern: number; trip: number } | undefined {
  if (!index.tripLocator) {
    const map = new Map<string, [number, number]>();
    index.tt.patterns.forEach((pattern, p) => pattern.trips.forEach((trip, t) => { if (!map.has(stripFeedPrefix(trip.tripId))) map.set(stripFeedPrefix(trip.tripId), [p, t]); }));
    index.tripLocator = map;
  }
  // Realtime ids can contain a colon themselves (Metro "0273-001-125-006:1000", CBD light rail "47197-10829:1000"), so the id as given is
  // tried before one with its feed prefix removed.
  const id = tripId.trim();
  const hit = index.tripLocator.get(id) ?? index.tripLocator.get(stripFeedPrefix(id));
  return hit ? { pattern: hit[0], trip: hit[1] } : undefined;
}

// ---------------------------------------------------------------------------
// Stops
// ---------------------------------------------------------------------------

export interface StopDetail {
  row: StopRow;
  lat: number;
  lon: number;
  wheelchair: string;
  parent?: { id: string; name?: string };
  /** Other stops in the compiled timetable that share this stop's parent (platforms of one station), including this one. */
  siblings: StopRow[];
  routes: RouteRow[];
}

const WHEELCHAIR_TEXT = ['Not stated', 'Wheelchair accessible', 'Not wheelchair accessible'];

export function stopDetail(index: DataIndex, stop: number): StopDetail | undefined {
  const s = index.tt.stops[stop];
  if (!s) return undefined;
  const routes = new Set<number>();
  const v = index.visits[stop] ?? [];
  for (let k = 0; k < v.length; k += 2) routes.add(index.tt.patterns[v[k] as number]?.routeIndex ?? -1);
  const siblings = s.parent ? index.tt.stops.flatMap((o, i) => (o.parent === s.parent ? [stopRow(index, i)] : [])) : [];
  const parentIdx = s.parent ? index.stopByRealtimeId.get(stripFeedPrefix(s.parent)) : undefined;
  return {
    row: stopRow(index, stop), lat: s.lat, lon: s.lon, wheelchair: WHEELCHAIR_TEXT[s.wheelchair ?? 0] ?? 'Not stated',
    ...(s.parent ? { parent: { id: s.parent, ...(parentIdx !== undefined && parentIdx !== stop ? { name: index.tt.stops[parentIdx]?.name } : {}) } } : {}),
    siblings,
    routes: [...routes].filter((r) => r >= 0).map((r) => routeRow(index, r)).sort((a, b) => MODE_ORDER.indexOf(a.mode) - MODE_ORDER.indexOf(b.mode) || natural(a.shortName, b.shortName)),
  };
}

export interface Departure {
  pattern: number;
  trip: number;
  position: number;
  route: number;
  tripId: string;
  /** Departure from this stop, seconds since 00:00 on the QUERY date (a run of the previous service day that is still going has its time shifted back 86400). */
  depSec: number;
  /** The service day the run belongs to (YYYY-MM-DD). */
  serviceDate: string;
  /** Name of the last stop of the run. */
  headsign: string;
}

function firstAtOrAfter(trips: Pattern['trips'], position: number, sec: number): number {
  let lo = 0;
  let hi = trips.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((trips[mid]!.dep[position] as number) < sec) lo = mid + 1; else hi = mid;
  }
  return lo;
}

/** Scheduled departures from one stop on a date from a time on, soonest first. Stops where a run only ends are not listed. */
export function departures(index: DataIndex, stop: number, date: string, fromSec: number, limit = 30): Departure[] {
  const flagsToday = activeServiceFlags(index.tt.services, date);
  const prev = addDays(date, -1);
  const flagsPrev = activeServiceFlags(index.tt.services, prev);
  const out: Departure[] = [];
  const v = index.visits[stop] ?? [];
  for (let k = 0; k < v.length; k += 2) {
    const p = v[k] as number;
    const position = v[k + 1] as number;
    const pattern = index.tt.patterns[p] as Pattern;
    if (position >= pattern.stops.length - 1) continue; // the run ends here
    for (const [flags, shift, serviceDate] of [[flagsToday, 0, date], [flagsPrev, 86400, prev]] as const) {
      let taken = 0;
      for (let t = firstAtOrAfter(pattern.trips, position, fromSec + shift); t < pattern.trips.length && taken < limit; t += 1) {
        const trip = pattern.trips[t] as Pattern['trips'][number];
        if (!flags[trip.serviceIndex]) continue;
        taken += 1;
        out.push({
          pattern: p, trip: t, position, route: pattern.routeIndex, tripId: trip.tripId, depSec: (trip.dep[position] as number) - shift, serviceDate,
          headsign: index.tt.stops[pattern.stops[pattern.stops.length - 1] as number]?.name ?? '',
        });
      }
    }
  }
  out.sort((a, b) => a.depSec - b.depSec || a.tripId.localeCompare(b.tripId));
  return out.slice(0, limit);
}

// ---------------------------------------------------------------------------
// Routes, patterns and trips
// ---------------------------------------------------------------------------

export interface PatternSummary {
  pattern: number;
  firstStop: string;
  lastStop: string;
  stopCount: number;
  totalTrips: number;
  /** Runs of this pattern on the chosen date. */
  tripsOnDate: number;
  firstDepSec?: number;
  lastDepSec?: number;
}

export function routePatternSummaries(index: DataIndex, route: number, date: string): PatternSummary[] {
  const flags = activeServiceFlags(index.tt.services, date);
  const name = (stop: number | undefined): string => (stop === undefined ? '' : index.tt.stops[stop]?.name ?? '');
  return (index.routePatterns[route] ?? [])
    .map((p): PatternSummary => {
      const pattern = index.tt.patterns[p] as Pattern;
      const today = pattern.trips.filter((t) => flags[t.serviceIndex]);
      return {
        pattern: p, firstStop: name(pattern.stops[0]), lastStop: name(pattern.stops[pattern.stops.length - 1]), stopCount: pattern.stops.length,
        totalTrips: pattern.trips.length, tripsOnDate: today.length,
        ...(today.length > 0 ? { firstDepSec: today[0]!.dep[0] as number, lastDepSec: today[today.length - 1]!.dep[0] as number } : {}),
      };
    })
    .sort((a, b) => b.tripsOnDate - a.tripsOnDate || b.stopCount - a.stopCount);
}

export interface TripRow { pattern: number; trip: number; tripId: string; startSec: number; endSec: number }

/** Runs of a pattern on a date, in departure order (after-midnight runs of the previous day that are still going are not included). */
export function patternTripsOnDate(index: DataIndex, pattern: number, date: string): TripRow[] {
  const flags = activeServiceFlags(index.tt.services, date);
  const pt = index.tt.patterns[pattern];
  if (!pt) return [];
  return pt.trips.flatMap((t, i) => (flags[t.serviceIndex] ? [{ pattern, trip: i, tripId: t.tripId, startSec: t.dep[0] as number, endSec: t.arr[t.arr.length - 1] as number }] : []));
}

export interface StopTime { position: number; stop: number; id: string; name: string; arrSec: number; depSec: number }

export function tripStopTimes(index: DataIndex, pattern: number, trip: number): StopTime[] {
  const pt = index.tt.patterns[pattern];
  const t = pt?.trips[trip];
  if (!pt || !t) return [];
  return pt.stops.map((stop, position) => ({ position, stop, id: index.tt.stops[stop]?.id ?? '', name: index.tt.stops[stop]?.name ?? '', arrSec: t.arr[position] as number, depSec: t.dep[position] as number }));
}

export interface ServiceSummary { id: string; days: string; from: string; to: string; extraDays: number; removedDays: number }

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function serviceSummary(service: ServiceCalendar | undefined): ServiceSummary | undefined {
  if (!service) return undefined;
  const on = DAY_NAMES.filter((_, i) => service.weekdays[i]);
  const days = on.length === 7 ? 'Every day' : on.length === 0 ? 'No regular weekdays' : on.join(', ');
  return { id: service.id, days, from: isoOf(service.startDate), to: isoOf(service.endDate), extraDays: service.added.length, removedDays: service.removed.length };
}

export interface RunningTrip { pattern: number; trip: number; tripId: string; route: number; startSec: number; endSec: number; serviceDate: string; headsign: string }

/**
 * Runs on a route that are on the road at `nowSec` of `date` (first departure at or before now, last arrival at or after), including
 * runs of the previous service day that run past midnight. Scheduled, so a late run can be missed by a few minutes.
 */
export function tripsRunningNow(index: DataIndex, route: number, date: string, nowSec: number, limit = 24): RunningTrip[] {
  const prev = addDays(date, -1);
  const out: RunningTrip[] = [];
  for (const [flags, shift, serviceDate] of [[activeServiceFlags(index.tt.services, date), 0, date], [activeServiceFlags(index.tt.services, prev), 86400, prev]] as const) {
    for (const p of index.routePatterns[route] ?? []) {
      const pattern = index.tt.patterns[p] as Pattern;
      pattern.trips.forEach((t, i) => {
        const start = (t.dep[0] as number) - shift;
        const end = (t.arr[t.arr.length - 1] as number) - shift;
        if (flags[t.serviceIndex] && start <= nowSec && end >= nowSec) {
          out.push({ pattern: p, trip: i, tripId: t.tripId, route, startSec: start, endSec: end, serviceDate, headsign: index.tt.stops[pattern.stops[pattern.stops.length - 1] as number]?.name ?? '' });
        }
      });
    }
  }
  return out.sort((a, b) => a.startSec - b.startSec).slice(0, limit);
}

// ---------------------------------------------------------------------------
// Live join
// ---------------------------------------------------------------------------

export interface LiveAtStop { cancelled: boolean; skipped: boolean; delaySec?: number }

/**
 * What the live feed says about one stop of one run. Undefined when the feed has nothing usable for it: no entry, or an entry for another
 * service date (an entry with no date is taken to be for the date asked). The delay is the departure delay, or the arrival delay on the last stop.
 */
export function liveAtStop(index: DataIndex, pattern: number, position: number, tripId: string, serviceDate: string, live: LiveTrip | undefined): LiveAtStop | undefined {
  if (!live) return undefined;
  if (live.start !== undefined && live.start !== String(dateKey(serviceDate))) return undefined;
  if (live.cancelled) return { cancelled: true, skipped: false };
  const pt = index.tt.patterns[pattern];
  if (!pt) return undefined;
  const ids = pt.stops.map((s) => stripFeedPrefix(index.tt.stops[s]?.id ?? ''));
  const d = perPositionDelays(live, ids);
  const delay = position >= pt.stops.length - 1 ? d.arr[position] : d.dep[position];
  return { cancelled: false, skipped: d.skipped[position] === true, ...(delay !== undefined ? { delaySec: delay } : {}) };
}

export function delayText(delaySec: number | undefined): string {
  if (delaySec === undefined) return '';
  const m = Math.round(delaySec / 60);
  return m === 0 ? 'on time' : m > 0 ? `${m} min late` : `${-m} min early`;
}

/**
 * One line of live status for a whole run: cancelled, or the delay at the first stop the feed still lists (the next stop the
 * vehicle will reach). Falls back to the trip-level delay. Undefined when the feed has no usable entry.
 */
export function liveSummary(live: LiveTrip | undefined): LiveAtStop | undefined {
  if (!live) return undefined;
  if (live.cancelled) return { cancelled: true, skipped: false };
  for (const [, arrival, departure] of live.stops) {
    const delay = departure ?? arrival;
    if (delay !== null) return { cancelled: false, skipped: false, delaySec: delay };
  }
  return typeof live.delay === 'number' ? { cancelled: false, skipped: false, delaySec: live.delay } : undefined;
}

// ---------------------------------------------------------------------------
// Nearby stops and alerts
// ---------------------------------------------------------------------------

export interface NearStop extends StopRow { meters: number }

/** The closest served stops to a point, nearest first. Stops no run serves are skipped. */
export function nearestStops(index: DataIndex, lat: number, lon: number, options: { mode?: TransitMode; limit?: number } = {}): NearStop[] {
  const want = options.mode ? modeBit(options.mode) : 0;
  const here = { lat, lon };
  const rows: { stop: number; meters: number }[] = [];
  index.tt.stops.forEach((s, i) => {
    const mask = index.stopModes[i] ?? 0;
    if (mask === 0 || (want && (mask & want) === 0)) return;
    rows.push({ stop: i, meters: haversineMeters(here, { lat: s.lat, lon: s.lon }) });
  });
  rows.sort((a, b) => a.meters - b.meters);
  return rows.slice(0, options.limit ?? 15).map(({ stop, meters }) => ({ ...stopRow(index, stop), meters: Math.round(meters) }));
}

/** Alerts that name this stop, or the station it belongs to (alerts name stations by their parent id). */
export function alertsForStop(index: DataIndex, alerts: readonly LiveAlert[], stop: number): LiveAlert[] {
  const s = index.tt.stops[stop];
  if (!s) return [];
  const ids = new Set([stripFeedPrefix(s.id), ...(s.parent ? [stripFeedPrefix(s.parent)] : [])]);
  return alerts.filter((a) => a.entities.some((e) => e.stop !== undefined && ids.has(e.stop)));
}

/** Alerts that name this route. */
export function alertsForRoute(index: DataIndex, alerts: readonly LiveAlert[], route: number): LiveAlert[] {
  const r = index.tt.routes[route];
  if (!r) return [];
  const id = stripFeedPrefix(r.id);
  return alerts.filter((a) => a.entities.some((e) => e.route === id));
}

/** What an alert points at, resolved against this timetable. Ids the timetable does not know are left out. */
export interface AlertTargets { stops: StopRow[]; routes: RouteRow[]; trips: string[] }

export function alertTargets(index: DataIndex, alert: LiveAlert): AlertTargets {
  const stops = new Map<number, StopRow>();
  const routes = new Map<number, RouteRow>();
  const trips = new Set<string>();
  for (const e of alert.entities) {
    if (e.stop !== undefined) {
      const i = index.stopByRealtimeId.get(e.stop);
      if (i !== undefined) stops.set(i, stopRow(index, i));
    }
    if (e.route !== undefined) {
      const i = index.routeByRealtimeId.get(e.route);
      if (i !== undefined) routes.set(i, routeRow(index, i));
    }
    if (e.trip !== undefined && findTrip(index, e.trip)) trips.add(e.trip);
  }
  return { stops: [...stops.values()], routes: [...routes.values()], trips: [...trips] };
}
