/**
 * Benchmark on the REAL compiled timetable (data/timetable.json).
 *
 * Usage:
 *   npm run bench-real                                   # defaults: data/timetable.json, today, 200 queries
 *   npm run bench-real -- --file data/timetable.json --date 2026-12-04 --queries 300 --show 10
 *
 * Reports parse time, engine build time, heap, and search times for random pairs of real stops
 * at random daytime departure times. `--show N` prints N journeys in plain text so you can
 * compare them by hand against the TfNSW Trip Planner or Google Maps.
 * Node on a laptop is much faster than an old iPhone, so compare ratios, not absolutes.
 */

import { readFileSync, statSync } from 'node:fs';
import type { Journey, Timetable } from '@transit/engine';
import { TransitEngine } from '@transit/engine';

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? (process.argv[i + 1] as string) : fallback;
}

function localDate(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const clock = (sec: number): string => {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return `${String(h % 24).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
};

function describe(journey: Journey): string {
  const legs = journey.legs.map((leg) =>
    leg.kind === 'walk'
      ? `walk ${Math.round(leg.distanceM)} m`
      : `${leg.routeShortName} (${leg.mode}) ${clock(leg.departSec)} ${leg.from.name} -> ${clock(leg.arriveSec)} ${leg.to.name}`,
  );
  return `  ${clock(journey.departSec)} -> ${clock(journey.arriveSec)}, ${journey.transfers} transfers: ${legs.join(' | ')}`;
}

/** Small deterministic random number generator so runs are repeatable. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function percentile(sorted: number[], p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] as number;
}

function main(): void {
  const file = arg('file', 'data/timetable.json');
  const date = arg('date', localDate());
  const queries = Number(arg('queries', '200'));
  const show = Number(arg('show', '5'));

  console.log(`Loading ${file} (${(statSync(file).size / 1e6).toFixed(0)} MB), service date ${date}`);
  const text = readFileSync(file, 'utf8');
  const parseStart = performance.now();
  const timetable = JSON.parse(text) as Timetable;
  const parseMs = performance.now() - parseStart;

  if (timetable.stops.length === 0 || timetable.patterns.length === 0) {
    console.error(`${file} has no stops or patterns. Re-run compile-gtfs and check it reports non-zero counts.`);
    process.exit(1);
  }

  const buildStart = performance.now();
  const engine = new TransitEngine(timetable);
  const buildMs = performance.now() - buildStart;
  console.log(`JSON parse: ${parseMs.toFixed(0)} ms, engine build: ${buildMs.toFixed(0)} ms`);
  console.log(`Runs crossing midnight kept for the previous-day search: ${engine.overnightTripCount}`);

  const random = mulberry32(42);
  const pickStop = () => timetable.stops[Math.floor(random() * timetable.stops.length)]!;

  const durations: number[] = [];
  let withResults = 0;
  const examples: string[] = [];
  for (let q = 0; q < queries; q++) {
    const from = pickStop();
    const to = pickStop();
    const departAt = Math.round((7 + random() * 12) * 3600);
    const start = performance.now();
    const journeys = engine.plan({
      origin: { lat: from.lat, lon: from.lon, name: from.name },
      destination: { lat: to.lat, lon: to.lon, name: to.name },
      date,
      departAt,
    });
    durations.push(performance.now() - start);
    if (journeys.length > 0) withResults += 1;
    if (examples.length < show && journeys[0]) {
      examples.push(`${from.name} -> ${to.name}, leaving ${clock(departAt)}\n${describe(journeys[0])}`);
    }
  }

  durations.sort((a, b) => a - b);
  console.log(`${queries} random stop-to-stop queries: ${withResults} found a journey`);
  console.log(
    `  median ${percentile(durations, 0.5).toFixed(1)} ms, p95 ${percentile(durations, 0.95).toFixed(1)} ms, ` +
      `max ${durations[durations.length - 1]!.toFixed(1)} ms`,
  );
  console.log(`Heap used: ${(process.memoryUsage().heapUsed / 1e6).toFixed(0)} MB`);

  // Night searches (00:15 to 03:00): the case previous-day trips exist for. The same random pairs are searched with
  // the option on (the engine above) and off (a second engine sharing the same timetable objects).
  const nightQueries = Number(arg('night-queries', '200'));
  if (nightQueries > 0 && engine.overnightTripCount > 0) {
    const without = new TransitEngine(timetable, { previousDayTrips: false });
    const nightRandom = mulberry32(7);
    const nightStop = () => timetable.stops[Math.floor(nightRandom() * timetable.stops.length)]!;
    let foundOn = 0;
    let foundOff = 0;
    let usedPreviousDay = 0;
    const nightMs: number[] = [];
    for (let q = 0; q < nightQueries; q++) {
      const from = nightStop();
      const to = nightStop();
      const nightQuery = {
        origin: { lat: from.lat, lon: from.lon, name: from.name },
        destination: { lat: to.lat, lon: to.lon, name: to.name },
        date,
        departAt: Math.round((0.25 + nightRandom() * 2.75) * 3600),
      };
      const start = performance.now();
      const on = engine.plan(nightQuery);
      nightMs.push(performance.now() - start);
      const off = without.plan(nightQuery);
      if (on.length > 0) foundOn += 1;
      if (off.length > 0) foundOff += 1;
      if (on[0]?.legs.some((leg) => leg.kind === 'transit' && leg.serviceDayOffset === -1)) usedPreviousDay += 1;
    }
    nightMs.sort((a, b) => a - b);
    console.log(
      `${nightQueries} night queries (00:15 to 03:00): ${foundOn} found a journey with previous-day trips, ` +
        `${foundOff} without; best journey rides a previous-day run in ${usedPreviousDay}. ` +
        `Search median ${percentile(nightMs, 0.5).toFixed(1)} ms, p95 ${percentile(nightMs, 0.95).toFixed(1)} ms.`,
    );
  }
  if (examples.length > 0) console.log(`\nSample journeys (best one per query):\n${examples.join('\n\n')}`);
  if (withResults < queries * 0.5) {
    console.log(
      `\nNote: under half the queries found a journey. Check the date is inside the feed's calendar range,` +
        ` and remember random stops across the whole region are often too far apart to connect.`,
    );
  }
}

main();
