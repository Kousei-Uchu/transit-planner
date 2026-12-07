/**
 * Engine benchmark on a synthetic, Sydney-sized network.
 *
 * Purpose: find out early whether the on-device RAPTOR approach is fast enough, before real
 * data and an app exist. Real TfNSW numbers will differ, so treat results as a first estimate.
 * Node on a laptop is also much faster than an old iPhone, so compare ratios, not absolutes.
 *
 * Usage:
 *   npm run bench                       # default size
 *   npm run bench -- --stops 40000 --patterns 4000 --queries 300
 */

import type { LiveOverlay, Pattern, PatternTrip, Timetable, TimetableStop } from '@transit/engine';
import { TransitEngine } from '@transit/engine';

interface BenchOptions {
  gridSize: number; // stops form a gridSize x gridSize grid
  patterns: number;
  queries: number;
  seed: number;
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

const BASE_LAT = -34.2;
const BASE_LON = 150.6;
const LAT_STEP = 0.003; // about 330 m
const LON_STEP = 0.004; // about 370 m

function buildNetwork(options: BenchOptions): Timetable {
  const random = mulberry32(options.seed);
  const { gridSize } = options;

  const stops: TimetableStop[] = [];
  for (let y = 0; y < gridSize; y++) {
    for (let x = 0; x < gridSize; x++) {
      stops.push({
        id: `S${y}_${x}`,
        name: `Stop ${y}_${x}`,
        lat: BASE_LAT + y * LAT_STEP,
        lon: BASE_LON + x * LON_STEP,
      });
    }
  }

  const patterns: Pattern[] = [];
  for (let p = 0; p < options.patterns; p++) {
    // A pattern is a mostly straight path across the grid, with a little sideways drift.
    const length = 15 + Math.floor(random() * 30);
    const horizontal = random() < 0.5;
    const direction = random() < 0.5 ? 1 : -1;
    let x = Math.floor(random() * gridSize);
    let y = Math.floor(random() * gridSize);
    const patternStops: number[] = [];
    for (let i = 0; i < length; i++) {
      if (x < 0 || y < 0 || x >= gridSize || y >= gridSize) break;
      patternStops.push(y * gridSize + x);
      if (horizontal) {
        x += direction;
        if (random() < 0.15) y += random() < 0.5 ? 1 : -1;
      } else {
        y += direction;
        if (random() < 0.15) x += random() < 0.5 ? 1 : -1;
      }
    }
    if (patternStops.length < 3) continue;

    // Trips run from 05:00 to 23:30 at a fixed headway of 5 to 30 minutes.
    const headwaySec = (5 + Math.floor(random() * 6) * 5) * 60;
    const secPerHop = 90 + Math.floor(random() * 60);
    const trips: PatternTrip[] = [];
    for (let first = 5 * 3600 + Math.floor(random() * headwaySec); first < 23.5 * 3600; first += headwaySec) {
      const times = patternStops.map((_, i) => first + i * secPerHop);
      trips.push({ tripId: `P${p}-${first}`, serviceIndex: 0, arr: times, dep: times });
    }
    // Route index must match the pattern's final position, since some patterns are skipped above.
    patterns.push({ routeIndex: patterns.length, stops: patternStops, trips });
  }

  return {
    formatVersion: 1,
    generatedAt: new Date().toISOString(),
    stops,
    routes: patterns.map((_, i) => ({ id: `R${i}`, shortName: `${i}`, longName: `Route ${i}`, mode: 'bus' as const })),
    services: [
      {
        id: 'ALL',
        weekdays: new Array<boolean>(7).fill(true),
        startDate: 20260101,
        endDate: 20261231,
        added: [],
        removed: [],
      },
    ],
    patterns,
  };
}

function percentile(sorted: number[], fraction: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))];
}

function main(): void {
  const options: BenchOptions = { gridSize: 173, patterns: 2500, queries: 200, seed: 42 };
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i += 2) {
    if (args[i] === '--stops') options.gridSize = Math.round(Math.sqrt(Number(args[i + 1])));
    else if (args[i] === '--patterns') options.patterns = Number(args[i + 1]);
    else if (args[i] === '--queries') options.queries = Number(args[i + 1]);
    else if (args[i] === '--seed') options.seed = Number(args[i + 1]);
    else throw new Error(`Unknown option ${args[i]}`);
  }

  console.log('Building synthetic network...');
  const timetable = buildNetwork(options);
  const tripCount = timetable.patterns.reduce((sum, pattern) => sum + pattern.trips.length, 0);
  const json = JSON.stringify(timetable);
  console.log(
    `  ${timetable.stops.length} stops, ${timetable.patterns.length} patterns, ${tripCount} trips, ` +
      `${(json.length / 1e6).toFixed(1)} MB as JSON`,
  );

  // Parsing is what a phone does on launch, so time it with the engine construction.
  const parseStart = performance.now();
  const parsed = JSON.parse(json) as Timetable;
  const parseMs = performance.now() - parseStart;

  const buildStart = performance.now();
  const engine = new TransitEngine(parsed);
  const buildMs = performance.now() - buildStart;
  console.log(`JSON parse: ${parseMs.toFixed(0)} ms, engine build (indexes + footpaths): ${buildMs.toFixed(0)} ms`);

  const random = mulberry32(options.seed + 1);
  const spanLat = options.gridSize * LAT_STEP;
  const spanLon = options.gridSize * LON_STEP;
  const randomPoint = () => ({
    lat: BASE_LAT + random() * spanLat,
    lon: BASE_LON + random() * spanLon,
  });

  const durations: number[] = [];
  let withResults = 0;
  let totalJourneys = 0;
  for (let q = 0; q < options.queries; q++) {
    const origin = randomPoint();
    const destination = randomPoint();
    const departAt = (7 + random() * 12) * 3600;
    const start = performance.now();
    const journeys = engine.plan({ origin, destination, date: '2026-12-03', departAt: Math.round(departAt) });
    durations.push(performance.now() - start);
    if (journeys.length > 0) withResults += 1;
    totalJourneys += journeys.length;
  }

  durations.sort((a, b) => a - b);
  console.log(`${options.queries} random queries (${withResults} found journeys, ${totalJourneys} journeys total)`);
  console.log(
    `  median ${percentile(durations, 0.5).toFixed(1)} ms, p95 ${percentile(durations, 0.95).toFixed(1)} ms, ` +
      `max ${durations[durations.length - 1].toFixed(1)} ms`,
  );
  console.log(`Heap used: ${(process.memoryUsage().heapUsed / 1e6).toFixed(0)} MB`);

  // Planning with live data: each query's best journey has one of its runs cancelled and another delayed 5 minutes, then the
  // same query is planned again with that overlay. The first live search also builds the trip index, so it is timed apart.
  const liveRandom = mulberry32(options.seed + 1);
  const livePoint = () => ({ lat: BASE_LAT + liveRandom() * spanLat, lon: BASE_LON + liveRandom() * spanLon });
  const liveDurations: number[] = [];
  let firstLiveMs = 0;
  let liveRuns = 0;
  for (let q = 0; q < options.queries; q++) {
    const origin = livePoint();
    const destination = livePoint();
    const departAt = Math.round((7 + liveRandom() * 12) * 3600);
    const query = { origin, destination, date: '2026-12-03', departAt };
    const first = engine.plan(query)[0];
    const runs = first ? first.legs.filter((leg) => leg.kind === 'transit') : [];
    if (runs.length === 0) continue;
    const overlay: LiveOverlay = {};
    runs.forEach((leg, i) => {
      if (leg.kind !== 'transit') return;
      overlay[leg.tripId] =
        i === 0
          ? { cancelled: true, stops: [] }
          : { stops: leg.stops.map((place) => [place.stopId ?? '', 300, 300, 0] as [string, number, number, 0]) };
    });
    const start = performance.now();
    engine.plan({ ...query, live: overlay });
    const ms = performance.now() - start;
    if (liveRuns === 0) firstLiveMs = ms;
    else liveDurations.push(ms);
    liveRuns += 1;
  }
  liveDurations.sort((a, b) => a - b);
  if (liveDurations.length > 0) {
    console.log(`${liveRuns} queries re-planned with live data (first run, which builds the trip index: ${firstLiveMs.toFixed(0)} ms)`);
    console.log(
      `  median ${percentile(liveDurations, 0.5).toFixed(1)} ms, p95 ${percentile(liveDurations, 0.95).toFixed(1)} ms, ` +
        `max ${liveDurations[liveDurations.length - 1].toFixed(1)} ms`,
    );
    console.log(`Heap used after live: ${(process.memoryUsage().heapUsed / 1e6).toFixed(0)} MB`);
  }
}

main();
