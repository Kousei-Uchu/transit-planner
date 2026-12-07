/**
 * Checks that live feeds line up with the compiled timetable. This is the test that decides whether delays can work at all:
 * realtime trip ids and stop ids must match the static ones, and that is only true for the per-mode "For Realtime" bundles,
 * not the Complete bundle.
 *
 *   TFNSW_API_KEY=... npm run check-live -- data/timetable.bin
 *   FIXTURE_FILE=apps/proxy/test/fixtures/sample-trip-updates.pb npm run check-live -- data/timetable.bin   (offline, no key)
 *
 * Which feeds are judged (v35): the timetable is cropped to Greater Sydney, so the regional feeds (`nswtrains`, `regionbuses`) are listed but
 * never judged: most of their trips run outside the crop and cannot match. For the others, under 80 percent is a warning, and under 50
 * percent is a failure (exit code 1), because below that delays cannot work. A feed that errors is reported, not judged.
 */
import { existsSync, readFileSync } from 'node:fs';
import { decodeTimetable, type Timetable } from '@transit/engine';
import { LIVE_FEEDS, stripFeedPrefix } from '@transit/realtime';
import { decodeTripUpdates } from '../src/decode';
import { liveIdAliases, tfnswFetcher } from '../src/handler';

function loadTimetable(path: string): Timetable {
  const bytes = readFileSync(path);
  return path.endsWith('.bin') ? decodeTimetable(new Uint8Array(bytes)) : (JSON.parse(bytes.toString('utf8')) as Timetable);
}

/** The timetable trip id that shares the longest prefix with `id`, to show how two id forms differ. */
function closestId(id: string, known: Set<string>): string {
  let best = '(none)';
  let bestLen = 0;
  for (const candidate of known) {
    let k = 0;
    while (k < id.length && k < candidate.length && id[k] === candidate[k]) k += 1;
    if (k > bestLen) { bestLen = k; best = candidate; }
  }
  return bestLen < 3 ? '(none with a shared start)' : best;
}

/**
 * A looser key for ids that do not match exactly (v37, diagnostic only: nothing in the app uses it).
 *  - Sydney Trains ids are dot-separated: run . version . version . days . consist . cars . number (for example 607R.957.158.2.T.8.93067606).
 *    The key keeps run, days, consist and cars and drops the version and number parts.
 *  - CBD light rail ids look like 47197-10829:1000 in the timetable and 47197-10829-R:X live; the key is the part before "-R" or ":".
 */
function looseKey(id: string): string | undefined {
  const dotted = id.split('.');
  if (dotted.length >= 7) return `${dotted[0]}.${dotted[3]}.${dotted[4]}.${dotted[5]}`;
  const m = /^(\d+-\d+)(?:-R)?:/.exec(id);
  return m ? (m[1] as string) : undefined;
}

/** Feeds that mostly run outside the Greater Sydney crop, so a low match rate is expected and says nothing about the timetable. */
const OUT_OF_SCOPE = new Set<string>(['nswtrains', 'regionbuses']);
const WARN_BELOW = 80;
const FAIL_BELOW = 50;

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const only = args.find((a) => a.startsWith('--feeds='))?.slice(8).split(',');
  const path = args.find((a) => !a.startsWith('--')) ?? ['data/timetable.bin', 'data/timetable.json'].find(existsSync);
  if (!path || !existsSync(path)) throw new Error('Give the compiled timetable: npm run check-live -- data/timetable.bin');

  const fixture = process.env.FIXTURE_FILE;
  const key = process.env.TFNSW_API_KEY;
  if (!fixture && !key) throw new Error('Set TFNSW_API_KEY (or FIXTURE_FILE for an offline run).');
  const fetchFeed = fixture ? async () => new Uint8Array(readFileSync(fixture)) : tfnswFetcher(key as string);

  console.log(`Loading ${path} …`);
  const timetable = loadTimetable(path);
  const tripIds = new Set<string>();
  for (const pattern of timetable.patterns) for (const trip of pattern.trips) tripIds.add(stripFeedPrefix(trip.tripId));
  const stopIds = new Set(timetable.stops.map((stop) => stripFeedPrefix(stop.id)));
  console.log(`Timetable: ${tripIds.size} trips, ${stopIds.size} stops.\n`);

  const timetableByKey = new Map<string, number>();
  for (const id of tripIds) {
    const key = looseKey(id);
    if (key) timetableByKey.set(key, (timetableByKey.get(key) ?? 0) + 1);
  }
  let judged = 0;
  let worst = 100;
  const warned: string[] = [];
  const failedFeeds: string[] = [];
  for (const spec of LIVE_FEEDS) {
    if (only && !only.includes(spec.id)) continue;
    process.stdout.write(`${spec.id.padEnd(20)} `);
    // Live ids the proxy reaches through liveIdAliases (the app asks for the timetable id, the proxy also tries the alias).
    const viaAlias = new Set<string>();
    for (const id of tripIds) for (const alias of liveIdAliases(spec.id, id)) viaAlias.add(alias);
    try {
      const started = Date.now();
      const decoded = decodeTripUpdates(await fetchFeed(spec));
      const ms = Date.now() - started;
      let matched = 0;
      let stopsSeen = 0;
      let stopsKnown = 0;
      const unmatched: string[] = [];
      const looseCounts = { one: 0, several: 0, none: 0 };
      const matchedExamples: string[] = [];
      let unmatchedCancelled = 0;
      const unmatchedStarts = new Map<string, number>();
      for (const [id, trip] of decoded.trips) {
        if (tripIds.has(id) || viaAlias.has(id)) {
          matched += 1;
          if (matchedExamples.length < 4) matchedExamples.push(id);
        } else {
          if (unmatched.length < 8) unmatched.push(id);
          const found = timetableByKey.get(looseKey(id) ?? '') ?? 0;
          if (found === 0) looseCounts.none += 1;
          else if (found === 1) looseCounts.one += 1;
          else looseCounts.several += 1;
          if (trip.cancelled) unmatchedCancelled += 1;
          const start = trip.start ?? 'no date';
          unmatchedStarts.set(start, (unmatchedStarts.get(start) ?? 0) + 1);
        }
        for (const stop of trip.stops) {
          stopsSeen += 1;
          if (stopIds.has(stop[0])) stopsKnown += 1;
        }
      }
      const n = decoded.trips.size;
      const tripPct = n === 0 ? 0 : Math.round((matched / n) * 100);
      const stopPct = stopsSeen === 0 ? 0 : Math.round((stopsKnown / stopsSeen) * 100);
      const age = decoded.feedTimeMs ? `${Math.round((Date.now() - decoded.feedTimeMs) / 1000)} s old` : 'no timestamp';
      console.log(`${n} trips, ${tripPct}% match timetable trip ids${viaAlias.size > 0 ? ' (including the light rail alias)' : ''}, ${stopPct}% of stop ids known, ${decoded.stats.cancelled} cancelled, ${decoded.stats.timeOnlyUpdates} time-only updates, ${age}, ${ms} ms`);
      if (unmatched.length > 0) {
        const pad = ''.padEnd(21);
        console.log(`${pad}unmatched examples: ${unmatched.join(', ')}`);
        if (matchedExamples.length > 0) console.log(`${pad}matched examples:   ${matchedExamples.join(', ')}`);
        const starts = [...unmatchedStarts].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([d, c]) => `${d} x${c}`).join(', ');
        console.log(`${pad}of the ${n - matched} unmatched: ${unmatchedCancelled} cancelled; service dates: ${starts}`);
        console.log(`${pad}by a looser key (see looseKey): ${looseCounts.one} have exactly one timetable trip, ${looseCounts.several} have several, ${looseCounts.none} have none`);
        for (const id of unmatched.slice(0, 3)) console.log(`${pad}closest timetable id to ${id}: ${closestId(id, tripIds)}`);
      }
      if (OUT_OF_SCOPE.has(spec.id)) {
        if (n > 0) console.log(`${''.padEnd(21)}regional feed, outside the Greater Sydney crop: not judged`);
      } else if (n > 0) {
        judged += 1;
        worst = Math.min(worst, tripPct);
        if (tripPct < FAIL_BELOW) failedFeeds.push(`${spec.id} ${tripPct}%`);
        else if (tripPct < WARN_BELOW) warned.push(`${spec.id} ${tripPct}%`);
      }
    } catch (error) {
      console.log(`FAILED: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (warned.length > 0) console.log(`\nWARN (under ${WARN_BELOW}%, delays still work for most trips): ${warned.join(', ')}`);
  if (failedFeeds.length > 0) {
    console.log(`\nFAIL (under ${FAIL_BELOW}%): ${failedFeeds.join(', ')}`);
    console.log('If the timetable came from the Complete bundle, recompile from the per-mode bundles (bash scripts/fetch-gtfs.sh modes). See docs/live-delays.md.');
    process.exit(1);
  }
  if (judged > 0 && warned.length === 0 && failedFeeds.length === 0) console.log(`\nAll judged feeds match ${WARN_BELOW}% or more.`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
