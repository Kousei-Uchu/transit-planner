/**
 * GTFS compiler.
 *
 * Reads one or more unzipped GTFS folders (TfNSW publishes one per mode), crops them to a
 * bounding box and writes one compact timetable JSON file for the engine.
 *
 * Usage:
 *   npm run compile-gtfs -- --out data/timetable.json \
 *     --bbox -34.2,150.5,-33.4,151.5 \
 *     data/gtfs/sydneytrains data/gtfs/metro data/gtfs/buses
 *
 * Assumptions (checked where possible, and reported at the end):
 * - stop_times.txt is grouped by trip_id. The compiler fails loudly if it is not.
 * - Trips in one pattern do not overtake each other. Violations are counted and reported.
 */

import { createWriteStream, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type {
  Pattern,
  ServiceCalendar,
  Timetable,
  TimetableRoute,
  TimetableStop,
  TransitMode,
} from '@transit/engine';
import { encodePolyline, simplifyPolyline, type LatLon } from '@transit/engine';
import { readCsv } from './csv';

export interface BoundingBox {
  minLat: number;
  minLon: number;
  maxLat: number;
  maxLon: number;
}

/**
 * The default crop: all of NSW plus the interstate ends of NSW TrainLink (Melbourne, Brisbane, Adelaide, Canberra).
 * It was a Greater Sydney box until v124 (X4: every mode, regional included). Use --bbox for a smaller build.
 */
export const NETWORK_AREA: BoundingBox = { minLat: -38.2, minLon: 138, maxLat: -27, maxLon: 154 };

export interface CompileOptions {
  /** Unzipped GTFS folders. Each folder name is used as an id prefix to avoid collisions. */
  feedDirs: string[];
  outPath: string;
  bbox?: BoundingBox;
  /** Called with progress messages. Defaults to console.log. */
  log?: (message: string) => void;
}

export interface CompileStats {
  stops: number;
  routes: number;
  services: number;
  patterns: number;
  trips: number;
  /** All trips not kept: droppedOutsideArea + droppedBadTimes. */
  droppedTrips: number;
  /** Trips with fewer than two stops inside the bounding box (regional and out-of-area services). */
  droppedOutsideArea: number;
  /** Trips whose times go backwards: bad source data. */
  droppedBadTimes: number;
  overtakingPatterns: number;
}

// ---------------------------------------------------------------------------
// Small parsing helpers
// ---------------------------------------------------------------------------

/** Parses GTFS "HH:MM:SS" (hours may exceed 24) into seconds. Returns -1 for blank or invalid. */
export function parseTime(value: string): number {
  const text = value.trim();
  if (text === '') return -1;
  const parts = text.split(':');
  if (parts.length !== 3) return -1;
  const [h, m, s] = parts.map(Number);
  if (![h, m, s].every(Number.isFinite)) return -1;
  return h * 3600 + m * 60 + s;
}

/** Maps GTFS route_type, including the extended codes TfNSW uses, onto the engine's modes. */
export function modeFromRouteType(routeType: number): TransitMode {
  if (routeType === 0 || (routeType >= 900 && routeType < 1000)) return 'tram';
  if (routeType === 1 || (routeType >= 400 && routeType < 500)) return 'metro';
  if (routeType === 2 || (routeType >= 100 && routeType < 200)) return 'rail';
  if (routeType === 3 || (routeType >= 200 && routeType < 300) || (routeType >= 700 && routeType < 800)) return 'bus';
  if (routeType === 4 || (routeType >= 1000 && routeType < 1100) || (routeType >= 1200 && routeType < 1300)) {
    return 'ferry';
  }
  return 'other';
}

const inBox = (lat: number, lon: number, box: BoundingBox): boolean =>
  lat >= box.minLat && lat <= box.maxLat && lon >= box.minLon && lon <= box.maxLon;

// ---------------------------------------------------------------------------
// Compilation
// ---------------------------------------------------------------------------

interface Accumulator {
  stops: TimetableStop[];
  routes: TimetableRoute[];
  services: ServiceCalendar[];
  patterns: Map<string, Pattern>;
  /** Encoded route shapes by final pattern object, filled per feed. */
  shapes: Map<Pattern, string>;
  trips: number;
  droppedOutsideArea: number;
  droppedBadTimes: number;
}

interface TripMeta {
  routeIndex: number;
  serviceIndex: number;
  shapeId?: string;
}

interface StopTimeRow {
  seq: number;
  stop: number;
  arr: number;
  dep: number;
  noBoard: boolean;
  noAlight: boolean;
}

async function compileFeed(dir: string, bbox: BoundingBox, acc: Accumulator, log: (m: string) => void): Promise<void> {
  const prefix = basename(dir);
  const missing = ['routes.txt', 'stops.txt', 'trips.txt', 'stop_times.txt'].filter(
    (file) => !existsSync(join(dir, file)),
  );
  if (missing.length > 0) {
    throw new Error(
      `GTFS folder "${dir}" is missing ${missing.join(', ')}. Check the path, and that the download ` +
        'finished and was unzipped (bash scripts/fetch-gtfs.sh).',
    );
  }
  log(`Feed "${prefix}": reading ${dir}`);

  // Routes
  const routeIndexById = new Map<string, number>();
  for await (const row of readCsv(join(dir, 'routes.txt'))) {
    routeIndexById.set(row.route_id, acc.routes.length);
    acc.routes.push({
      id: `${prefix}:${row.route_id}`,
      shortName: row.route_short_name || row.route_long_name || row.route_id,
      longName: row.route_long_name || row.route_short_name || '',
      mode: modeFromRouteType(Number(row.route_type)),
    });
  }

  // Services: weekly pattern first, then date exceptions.
  const serviceIndexById = new Map<string, number>();
  const ensureService = (id: string): ServiceCalendar => {
    let index = serviceIndexById.get(id);
    if (index === undefined) {
      index = acc.services.length;
      serviceIndexById.set(id, index);
      // Default: never runs by weekday. Calendar rows (or added dates) change that.
      acc.services.push({
        id: `${prefix}:${id}`,
        weekdays: new Array<boolean>(7).fill(false),
        startDate: 0,
        endDate: 0,
        added: [],
        removed: [],
      });
    }
    return acc.services[index];
  };
  for await (const row of readCsv(join(dir, 'calendar.txt'))) {
    const service = ensureService(row.service_id);
    service.weekdays = [
      row.sunday === '1',
      row.monday === '1',
      row.tuesday === '1',
      row.wednesday === '1',
      row.thursday === '1',
      row.friday === '1',
      row.saturday === '1',
    ];
    service.startDate = Number(row.start_date);
    service.endDate = Number(row.end_date);
  }
  for await (const row of readCsv(join(dir, 'calendar_dates.txt'))) {
    const service = ensureService(row.service_id);
    const date = Number(row.date);
    if (row.exception_type === '1') service.added.push(date);
    else if (row.exception_type === '2') service.removed.push(date);
  }

  // Stops: only boardable stops (location_type blank or 0) inside the bounding box.
  const stopIndexById = new Map<string, number>();
  for await (const row of readCsv(join(dir, 'stops.txt'))) {
    if (row.location_type !== '' && row.location_type !== '0' && row.location_type !== undefined) continue;
    const lat = Number(row.stop_lat);
    const lon = Number(row.stop_lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || !inBox(lat, lon, bbox)) continue;
    const wheelchair = Number(row.wheelchair_boarding);
    const parent = row.parent_station?.trim();
    stopIndexById.set(row.stop_id, acc.stops.length);
    acc.stops.push({
      id: `${prefix}:${row.stop_id}`,
      name: row.stop_name,
      lat,
      lon,
      ...(wheelchair === 1 || wheelchair === 2 ? { wheelchair } : {}),
      ...(parent ? { parent: `${prefix}:${parent}` } : {}),
    });
  }

  // Trips
  const tripMeta = new Map<string, TripMeta>();
  for await (const row of readCsv(join(dir, 'trips.txt'))) {
    const routeIndex = routeIndexById.get(row.route_id);
    const serviceIndex = serviceIndexById.get(row.service_id);
    if (routeIndex === undefined || serviceIndex === undefined) continue;
    tripMeta.set(row.trip_id, { routeIndex, serviceIndex, ...(row.shape_id ? { shapeId: row.shape_id } : {}) });
  }

  // Stop times, streamed. Rows must be grouped by trip.
  const patternShapeIds = new Map<Pattern, string>();
  const flushedTrips = new Set<string>();
  let currentTrip: string | undefined;
  let rows: StopTimeRow[] = [];

  const flush = (): void => {
    if (currentTrip === undefined) return;
    const tripId = currentTrip;
    flushedTrips.add(tripId);
    const meta = tripMeta.get(tripId);
    const collected = rows;
    rows = [];
    if (!meta) return;

    collected.sort((a, b) => a.seq - b.seq);
    const stops: number[] = [];
    const arr: number[] = [];
    const dep: number[] = [];
    const noBoard: number[] = [];
    const noAlight: number[] = [];
    let valid = true;
    for (const row of collected) {
      // Fill a missing arrival or departure from the other one. Skip rows with neither.
      const arrival = row.arr >= 0 ? row.arr : row.dep;
      const departure = row.dep >= 0 ? row.dep : row.arr;
      if (arrival < 0 || departure < 0) continue;
      const lastDep = dep.length > 0 ? dep[dep.length - 1] : -1;
      if (arrival < lastDep) {
        valid = false; // time travels backwards: bad data, drop the whole trip
        break;
      }
      if (row.noBoard) noBoard.push(stops.length);
      if (row.noAlight) noAlight.push(stops.length);
      stops.push(row.stop);
      arr.push(arrival);
      dep.push(Math.max(departure, arrival));
    }
    if (!valid) {
      acc.droppedBadTimes += 1;
      return;
    }
    if (stops.length < 2) {
      acc.droppedOutsideArea += 1;
      return;
    }

    // Runs that differ only in where they can be boarded or left are separate patterns.
    const key = `${meta.routeIndex}|${stops.join(',')}|${noBoard.join(',')}|${noAlight.join(',')}`;
    let pattern = acc.patterns.get(key);
    if (!pattern) {
      pattern = { routeIndex: meta.routeIndex, stops, trips: [], ...(noBoard.length ? { noBoard } : {}), ...(noAlight.length ? { noAlight } : {}) };
      acc.patterns.set(key, pattern);
      if (meta.shapeId) patternShapeIds.set(pattern, meta.shapeId);
    }
    pattern.trips.push({ tripId: `${prefix}:${tripId}`, serviceIndex: meta.serviceIndex, arr, dep });
    acc.trips += 1;
  };

  for await (const row of readCsv(join(dir, 'stop_times.txt'))) {
    if (row.trip_id !== currentTrip) {
      flush();
      if (flushedTrips.has(row.trip_id)) {
        throw new Error(
          `stop_times.txt in "${dir}" is not grouped by trip_id (trip ${row.trip_id} appears twice). ` +
            'Sort the file by trip_id and stop_sequence first.',
        );
      }
      currentTrip = row.trip_id;
    }
    const stop = stopIndexById.get(row.stop_id);
    if (stop === undefined) continue; // outside the bounding box or not boardable
    rows.push({
      seq: Number(row.stop_sequence),
      stop,
      arr: parseTime(row.arrival_time),
      dep: parseTime(row.departure_time),
      // 2 and 3 (ask the operator or driver) are still offered; only "not available" (1) is left out.
      noBoard: row.pickup_type === '1',
      noAlight: row.drop_off_type === '1',
    });
  }
  flush();
  await collectShapes(dir, patternShapeIds, acc);
  log(`Feed "${prefix}": ${tripMeta.size} trips listed, ${acc.trips} kept so far, ${acc.shapes.size} route shapes so far`);
}

/** Reads shapes.txt (if present) for the shapes patterns use, simplifies them to about 6 m and stores them encoded. */
async function collectShapes(dir: string, wanted: Map<Pattern, string>, acc: Accumulator): Promise<void> {
  const file = join(dir, 'shapes.txt');
  if (wanted.size === 0 || !existsSync(file)) return;
  const needed = new Set(wanted.values());
  const raw = new Map<string, number[]>(); // flat: sequence, lat, lon
  for await (const row of readCsv(file)) {
    const id = row.shape_id;
    if (!needed.has(id)) continue;
    const lat = Number(row.shape_pt_lat);
    const lon = Number(row.shape_pt_lon);
    const seq = Number(row.shape_pt_sequence);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(seq)) continue;
    let list = raw.get(id);
    if (!list) raw.set(id, (list = []));
    list.push(seq, lat, lon);
  }
  const encoded = new Map<string, string>();
  for (const [id, flat] of raw) {
    const points: { seq: number; lat: number; lon: number }[] = [];
    for (let i = 0; i < flat.length; i += 3) points.push({ seq: flat[i] as number, lat: flat[i + 1] as number, lon: flat[i + 2] as number });
    points.sort((a, b) => a.seq - b.seq);
    const line: LatLon[] = points.map(({ lat, lon }) => ({ lat, lon }));
    encoded.set(id, encodePolyline(simplifyPolyline(line, 6)));
  }
  for (const [pattern, id] of wanted) {
    const text = encoded.get(id);
    if (text) acc.shapes.set(pattern, text);
  }
}

/**
 * Counts patterns where a later trip is ever earlier than a previous trip at some stop.
 * Only trips of the same service are compared: a weekday trip and a weekend trip never run
 * on the same day, so they cannot overtake each other. (Different services can still overlap
 * on some dates, so this can slightly undercount.)
 */
function countOvertaking(patterns: Pattern[]): number {
  let count = 0;
  for (const pattern of patterns) {
    const lastDep = new Map<number, number[]>();
    for (const trip of pattern.trips) {
      const previous = lastDep.get(trip.serviceIndex);
      if (previous) {
        let overtakes = false;
        for (let i = 0; i < trip.dep.length; i++) {
          if (trip.dep[i] < previous[i]) {
            overtakes = true;
            break;
          }
        }
        if (overtakes) {
          count += 1;
          break;
        }
      }
      lastDep.set(trip.serviceIndex, trip.dep);
    }
  }
  return count;
}

/** Writes a chunk and waits for the stream to drain, so huge outputs never pile up in memory. */
function writeChunk(stream: NodeJS.WritableStream, text: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error) => {
      stream.removeListener('drain', onDrain);
      reject(error);
    };
    const onDrain = () => {
      stream.removeListener('error', onError);
      resolve();
    };
    stream.once('error', onError);
    if (stream.write(text)) {
      stream.removeListener('error', onError);
      resolve();
    } else {
      stream.once('drain', onDrain);
    }
  });
}

export async function compileGtfs(options: CompileOptions): Promise<CompileStats> {
  const log = options.log ?? ((message: string) => console.log(message));
  const bbox = options.bbox ?? NETWORK_AREA;
  const acc: Accumulator = {
    stops: [],
    routes: [],
    services: [],
    patterns: new Map(),
    shapes: new Map(),
    trips: 0,
    droppedOutsideArea: 0,
    droppedBadTimes: 0,
  };

  for (const dir of options.feedDirs) await compileFeed(dir, bbox, acc, log);

  if (acc.trips === 0) {
    throw new Error(
      'No trips were kept. The feeds are empty, or no stops fall inside the bounding box (see --bbox).',
    );
  }

  const patterns = [...acc.patterns.values()];
  for (const pattern of patterns) pattern.trips.sort((a, b) => a.dep[0] - b.dep[0]);
  const overtakingPatterns = countOvertaking(patterns);

  // Drop stops that no pattern uses, and renumber the rest.
  const used = new Set<number>();
  for (const pattern of patterns) for (const stop of pattern.stops) used.add(stop);
  const remap = new Map<number, number>();
  const stops: TimetableStop[] = [];
  acc.stops.forEach((stop, oldIndex) => {
    if (used.has(oldIndex)) {
      remap.set(oldIndex, stops.length);
      stops.push(stop);
    }
  });
  for (const pattern of patterns) pattern.stops = pattern.stops.map((stop) => remap.get(stop) as number);

  // Stream the file out, one pattern at a time.
  mkdirSync(dirname(options.outPath), { recursive: true });
  const out = createWriteStream(options.outPath, { encoding: 'utf8' });
  const header: Omit<Timetable, 'patterns'> = {
    formatVersion: 1,
    generatedAt: new Date().toISOString(),
    stops,
    routes: acc.routes,
    services: acc.services,
  };
  const headerJson = JSON.stringify(header);
  // Reopen the object so patterns can be appended: drop the closing brace, add the array start.
  await writeChunk(out, `${headerJson.slice(0, -1)},"patterns":[`);
  for (let i = 0; i < patterns.length; i++) {
    await writeChunk(out, (i > 0 ? ',' : '') + JSON.stringify(patterns[i]));
  }
  await writeChunk(out, ']}');
  await new Promise<void>((resolve, reject) => {
    out.once('error', reject);
    out.end(resolve);
  });

  // Route shapes go in a separate file so the timetable stays small. Keys are indexes into `patterns`.
  const shapesPath = `${options.outPath.replace(/\.json$/, '')}.shapes.json`;
  const shapes: Record<string, string> = {};
  patterns.forEach((pattern, i) => {
    const text = acc.shapes.get(pattern);
    if (text) shapes[String(i)] = text;
  });
  writeFileSync(shapesPath, JSON.stringify({ formatVersion: 1, shapes }));
  log(`Wrote ${shapesPath} (${Object.keys(shapes).length} of ${patterns.length} patterns have a route shape)`);

  const stats: CompileStats = {
    stops: stops.length,
    routes: acc.routes.length,
    services: acc.services.length,
    patterns: patterns.length,
    trips: acc.trips,
    droppedTrips: acc.droppedOutsideArea + acc.droppedBadTimes,
    droppedOutsideArea: acc.droppedOutsideArea,
    droppedBadTimes: acc.droppedBadTimes,
    overtakingPatterns,
  };
  log(`Wrote ${options.outPath}`);
  log(JSON.stringify(stats));
  if (overtakingPatterns > 0) {
    log(`WARNING: ${overtakingPatterns} patterns have overtaking trips. Journey times there may be slightly off.`);
  }
  return stats;
}

// ---------------------------------------------------------------------------
// Command line
// ---------------------------------------------------------------------------

function parseArgs(argv: string[]): CompileOptions {
  const feedDirs: string[] = [];
  let outPath = 'data/timetable.json';
  let bbox = NETWORK_AREA;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--out') {
      outPath = argv[++i];
    } else if (arg === '--bbox') {
      const [minLat, minLon, maxLat, maxLon] = argv[++i].split(',').map(Number);
      if (![minLat, minLon, maxLat, maxLon].every(Number.isFinite)) {
        throw new Error('--bbox needs four numbers: minLat,minLon,maxLat,maxLon');
      }
      bbox = { minLat, minLon, maxLat, maxLon };
    } else if (arg.startsWith('--')) {
      throw new Error(`Unknown option ${arg}`);
    } else {
      feedDirs.push(arg);
    }
  }
  if (feedDirs.length === 0) throw new Error('Give at least one unzipped GTFS folder.');
  return { feedDirs, outPath, bbox };
}

// Run only when executed directly, not when imported by tests.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  compileGtfs(parseArgs(process.argv.slice(2))).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
