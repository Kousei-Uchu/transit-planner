/**
 * Calls the real service-alerts feed once and reports what is in it, and (with a timetable) how many of the route, stop and
 * trip ids that alerts name exist in the timetable. Alerts can only be matched to a journey when those ids line up.
 *
 *   TFNSW_API_KEY=... npm run check-alerts -- data/timetable.bin
 *   ALERTS_FIXTURE_FILE=apps/proxy/test/fixtures/sample-alerts.pb npm run check-alerts      (offline, no key; no timetable needed)
 *
 * Exit code 1 when the feed cannot be fetched or decoded, or when 10 or more alerts name a route and fewer than half of
 * those routes are in the timetable.
 */
import { existsSync, readFileSync } from 'node:fs';
import { decodeTimetable, type Timetable } from '@transit/engine';
import { stripFeedPrefix } from '@transit/realtime';
import { ALERTS_FEED } from '../src/alerts';
import { decodeAlerts } from '../src/decode-alerts';
import { tfnswFetcher } from '../src/handler';

function loadTimetable(path: string): Timetable {
  const bytes = readFileSync(path);
  return path.endsWith('.bin') ? decodeTimetable(new Uint8Array(bytes)) : (JSON.parse(bytes.toString('utf8')) as Timetable);
}

const pct = (a: number, b: number): string => (b === 0 ? 'n/a' : `${Math.round((a / b) * 100)}%`);

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const path = args.find((a) => !a.startsWith('--')) ?? ['data/timetable.bin', 'data/timetable.json'].find(existsSync);
  const fixture = process.env.ALERTS_FIXTURE_FILE;
  const key = process.env.TFNSW_API_KEY;
  if (!fixture && !key) throw new Error('Set TFNSW_API_KEY (or ALERTS_FIXTURE_FILE for an offline run).');
  const fetchFeed = fixture ? async () => new Uint8Array(readFileSync(fixture)) : tfnswFetcher(key as string);

  const started = Date.now();
  const bytes = await fetchFeed(ALERTS_FEED);
  const ms = Date.now() - started;
  const decoded = decodeAlerts(bytes);
  const age = decoded.feedTimeMs ? `${Math.round((Date.now() - decoded.feedTimeMs) / 1000)} s old` : 'no timestamp';
  console.log(`${ALERTS_FEED.path}: ${bytes.length} bytes in ${ms} ms, ${age}`);
  console.log(`${decoded.stats.entities} entities, ${decoded.stats.alerts} matchable alerts, ${decoded.stats.unmatchable} dropped (agency-only or no selector)`);

  const effects = new Map<string, number>();
  let withPeriods = 0;
  let route = 0, trip = 0, stop = 0, mode = 0;
  const routeIds = new Set<string>(), tripIds = new Set<string>(), stopIds = new Set<string>();
  for (const alert of decoded.alerts) {
    effects.set(alert.effect, (effects.get(alert.effect) ?? 0) + 1);
    if (alert.periods.length > 0) withPeriods += 1;
    for (const e of alert.entities) {
      if (e.route) { route += 1; routeIds.add(e.route); }
      if (e.trip) { trip += 1; tripIds.add(e.trip); }
      if (e.stop) { stop += 1; stopIds.add(e.stop); }
      if (e.routeType !== undefined && !e.route && !e.trip && !e.stop) mode += 1;
    }
  }
  console.log(`effects: ${[...effects].map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}`);
  console.log(`${withPeriods} have active periods; selectors: ${route} route, ${trip} trip, ${stop} stop, ${mode} mode-wide`);
  for (const alert of decoded.alerts.slice(0, 3)) console.log(`  e.g. [${alert.effect}] ${alert.header} -> ${JSON.stringify(alert.entities.slice(0, 2))}`);

  let failed = false;
  if (!path || !existsSync(path)) {
    console.log('\nNo timetable given, so id matching was not checked: npm run check-alerts -- data/timetable.bin');
  } else {
    console.log(`\nLoading ${path} …`);
    const timetable = loadTimetable(path);
    const knownRoutes = new Set(timetable.routes.map((r) => stripFeedPrefix(r.id)));
    // An alert may name a platform or stand, or the station it belongs to (parent_station), so both count as known.
    const knownStops = new Set(timetable.stops.map((s) => stripFeedPrefix(s.id)));
    let stopsWithParent = 0;
    for (const s of timetable.stops) if (s.parent) { knownStops.add(stripFeedPrefix(s.parent)); stopsWithParent += 1; }
    console.log(`timetable stops with a parent station: ${stopsWithParent} of ${timetable.stops.length}${stopsWithParent === 0 ? ' (none: recompile the timetable, parent stations are kept since v34)' : ''}`);
    const knownTrips = new Set<string>();
    for (const pattern of timetable.patterns) for (const t of pattern.trips) knownTrips.add(stripFeedPrefix(t.tripId));
    const count = (ids: Set<string>, known: Set<string>): number => [...ids].filter((id) => known.has(id)).length;
    const r = count(routeIds, knownRoutes);
    console.log(`distinct route ids in alerts found in timetable: ${r} of ${routeIds.size} (${pct(r, routeIds.size)})`);
    console.log(`distinct stop ids in alerts found in timetable:  ${count(stopIds, knownStops)} of ${stopIds.size} (${pct(count(stopIds, knownStops), stopIds.size)})`);
    console.log(`distinct trip ids in alerts found in timetable:  ${count(tripIds, knownTrips)} of ${tripIds.size} (${pct(count(tripIds, knownTrips), tripIds.size)})`);
    const missingStops = [...stopIds].filter((id) => !knownStops.has(id));
    if (missingStops.length > 0) console.log(`stop ids not in the timetable (${missingStops.length}), first 15: ${missingStops.slice(0, 15).join(', ')}`);
    const unknown = [...routeIds].filter((id) => !knownRoutes.has(id)).slice(0, 5);
    if (unknown.length > 0) console.log(`route ids not in the timetable, for example: ${unknown.join(', ')}`);
    if (routeIds.size >= 10 && r / routeIds.size < 0.5) {
      console.log('\nFewer than half of the alert routes are in the timetable. If it was compiled from the Complete bundle, recompile from the per-mode bundles (bash scripts/fetch-gtfs.sh modes). See docs/service-alerts.md.');
      failed = true;
    }
  }
  if (failed) process.exit(1);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
