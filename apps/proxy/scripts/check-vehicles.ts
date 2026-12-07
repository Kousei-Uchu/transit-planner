/**
 * Looks at the real vehicle position feeds and reports what is actually in them, to settle the Unverified items in
 * docs/vehicle-features.md (section 2.2 and 8): is `consist` filled and for which modes, what do label and carriage name look like,
 * what are the TfNSW extension fields, is the track direction consistent with the bearing, how old are the positions.
 *
 *   TFNSW_API_KEY=... npm run check-vehicles                              (all vehicle feeds)
 *   TFNSW_API_KEY=... npm run check-vehicles -- --feeds=sydneytrains,metro
 *   TFNSW_API_KEY=... npm run check-vehicles -- data/timetable.bin       (also reports the trip id match rate)
 *   TFNSW_API_KEY=... npm run check-vehicles -- --save-raw=vehicle-raw   (also keeps each feed's bytes, so they can be re-read offline)
 *   FIXTURE_FILE=some.pb npm run check-vehicles                           (offline, one file for every feed)
 *
 * One call per feed, so it costs a handful of the daily quota. Nothing is guessed: unknown extension fields are printed as
 * raw numbers. Exit code 1 only when every feed failed.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { decodeTimetable, type Timetable } from '@transit/engine';
import { VEHICLE_FEEDS, stripFeedPrefix } from '@transit/realtime';
import { formatSurvey, surveyVehicleFeed } from '../src/vehicle-survey';

function loadTripIds(path: string): Set<string> {
  const bytes = readFileSync(path);
  const timetable = path.endsWith('.bin') ? decodeTimetable(new Uint8Array(bytes)) : (JSON.parse(bytes.toString('utf8')) as Timetable);
  const ids = new Set<string>();
  for (const pattern of timetable.patterns) for (const trip of pattern.trips) ids.add(stripFeedPrefix(trip.tripId));
  return ids;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const only = args.find((a) => a.startsWith('--feeds='))?.slice(8).split(',');
  const rawDir = args.find((a) => a.startsWith('--save-raw='))?.slice(11);
  const timetablePath = args.find((a) => !a.startsWith('--'));
  const fixture = process.env.FIXTURE_FILE;
  const key = process.env.TFNSW_API_KEY;
  if (!fixture && !key) throw new Error('Set TFNSW_API_KEY (or FIXTURE_FILE for an offline run).');
  if (timetablePath && !existsSync(timetablePath)) throw new Error(`No such timetable: ${timetablePath}`);
  const tripIds = timetablePath ? loadTripIds(timetablePath) : undefined;
  if (rawDir) mkdirSync(rawDir, { recursive: true });

  let ok = 0;
  let tried = 0;
  for (const feed of VEHICLE_FEEDS) {
    if (only && !only.includes(feed.id)) continue;
    tried += 1;
    try {
      let bytes: Uint8Array;
      if (fixture) bytes = new Uint8Array(readFileSync(fixture));
      else {
        const response = await fetch(`https://api.transport.nsw.gov.au${feed.path}`, {
          headers: { authorization: `apikey ${key}`, accept: 'application/x-google-protobuf' },
          signal: AbortSignal.timeout(15000),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        bytes = new Uint8Array(await response.arrayBuffer());
      }
      if (rawDir) writeFileSync(`${rawDir}/${feed.id}.pb`, bytes);
      console.log(formatSurvey(`${feed.id} (${bytes.length} bytes)`, surveyVehicleFeed(bytes), tripIds).join('\n'));
      ok += 1;
    } catch (error) {
      console.log(`== ${feed.id}\n  FAILED: ${error instanceof Error ? error.message : String(error)}`);
    }
    console.log('');
    if (!fixture) await new Promise((resolve) => setTimeout(resolve, 300));
  }
  if (tried > 0 && ok === 0) process.exit(1);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
