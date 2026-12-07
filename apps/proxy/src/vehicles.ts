import { MAX_ALL_VEHICLES, MAX_TRIPS_PER_REQUEST, isLiveMode, vehicleFeedsForModes, type LiveFeedStatus, type LiveVehicle, type VehicleFeedSpec, type VehiclesResponse } from '@transit/realtime';
import type { TransitMode } from '@transit/engine';
import { wireToJson } from './wire';
import { decodeVehiclePositions, type DecodedVehicles } from './decode-vehicles';
import { FEED_TTL_MS, MAX_STALE_MS, RETRY_BACKOFF_MS, waitForSlot, type ProxyDeps } from './handler';

const MAX_TRIP_ID_LENGTH = 120;
/** The raw views are for troubleshooting and may need a whole bus feed (a few thousand vehicles), so their cap is higher than the browse view's. */
const MAX_RAW_ENTITIES = 50_000;

interface VehicleCacheEntry {
  decoded: DecodedVehicles;
  fetchedAtMs: number;
}

export interface VehiclesState {
  cache: Map<string, VehicleCacheEntry>;
  inflight: Map<string, Promise<VehicleCacheEntry>>;
  failedAt: Map<string, number>;
}

async function refresh(spec: VehicleFeedSpec, deps: ProxyDeps): Promise<VehicleCacheEntry> {
  const state = deps.vehicles;
  const running = state.inflight.get(spec.id);
  if (running) return running;
  const job = (async () => {
    try {
      await waitForSlot(deps);
      const decoded = decodeVehiclePositions(await deps.fetchFeed({ ...spec, kind: 'vehicles' }));
      const entry = { decoded, fetchedAtMs: deps.now() };
      state.cache.set(spec.id, entry);
      state.failedAt.delete(spec.id);
      return entry;
    } catch (error) {
      state.failedAt.set(spec.id, deps.now());
      throw error;
    } finally {
      state.inflight.delete(spec.id);
    }
  })();
  state.inflight.set(spec.id, job);
  return job;
}

async function loadFeed(spec: VehicleFeedSpec, deps: ProxyDeps): Promise<{ entry?: VehicleCacheEntry; status: LiveFeedStatus }> {
  const state = deps.vehicles;
  const now = deps.now();
  const cached = state.cache.get(spec.id);
  const status = (entry: VehicleCacheEntry | undefined, extra: Partial<LiveFeedStatus>): LiveFeedStatus => ({
    id: spec.id,
    ok: entry !== undefined,
    ...(entry ? { fetchedAtMs: entry.fetchedAtMs, ...(entry.decoded.feedTimeMs ? { feedTimeMs: entry.decoded.feedTimeMs } : {}) } : {}),
    ...extra,
  });
  const fallback = (message: string) =>
    cached && now - cached.fetchedAtMs < MAX_STALE_MS ? { entry: cached, status: status(cached, { stale: true, error: message }) } : { status: status(undefined, { error: message }) };

  if (cached && now - cached.fetchedAtMs < FEED_TTL_MS) return { entry: cached, status: status(cached, {}) };
  const failedAt = state.failedAt.get(spec.id);
  if (failedAt !== undefined && now - failedAt < RETRY_BACKOFF_MS) return fallback('recent fetch failed, backing off');
  try {
    const entry = await refresh(spec, deps);
    return { entry, status: status(entry, {}) };
  } catch (error) {
    return fallback(error instanceof Error ? error.message : String(error));
  }
}

function json(body: unknown, init: { status?: number; cache?: string }, allowedOrigin: string): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': init.cache ?? 'no-store',
      'access-control-allow-origin': allowedOrigin,
      vary: 'Origin',
    },
  });
}

/**
 * GET ?modes=rail,metro&trips=id1,id2     the vehicles on those trips
 * GET ?modes=rail,metro&all=1              every vehicle in those feeds (the data browser), capped at MAX_ALL_VEHICLES
 * GET ?modes=metro&raw=bin&feed=metro       the upstream bytes exactly as TfNSW sent them, one feed, as a file
 * GET ?modes=metro&all=1&raw=wire          every field in the feed by number, with no schema, so nothing TfNSW sends is hidden (same filters)
 * GET ?modes=metro&all=1&raw=1             the feed entities exactly as decoded, nothing dropped or renamed (for troubleshooting); add &match=text to keep only entities whose JSON contains the text; or &trips=id1,id2 instead of all=1
 *
 * Same shape and privacy as /api/delays: only trip ids and modes arrive, and only the vehicles on those trips are returned.
 * Each upstream feed is fetched at most once per FEED_TTL_MS however many people ask, and only for the modes asked about.
 */
export async function handleVehicles(request: Request, deps: ProxyDeps): Promise<Response> {
  const origin = deps.config.allowedOrigin;
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { 'access-control-allow-origin': origin, 'access-control-allow-methods': 'GET, OPTIONS', 'access-control-max-age': '86400' } });
  }
  if (request.method !== 'GET') return json({ error: 'Use GET.' }, { status: 405 }, origin);

  const url = new URL(request.url);
  const modes = (url.searchParams.get('modes') ?? '').split(',').filter(Boolean);
  const trips = [...new Set((url.searchParams.get('trips') ?? '').split(',').filter(Boolean))];
  const all = url.searchParams.get('all') === '1';
  const rawParam = url.searchParams.get('raw');
  const rawMode = rawParam === '1' || rawParam === 'wire' || rawParam === 'bin';
  const match = (url.searchParams.get('match') ?? '').slice(0, 120).toLowerCase();
  if (modes.length === 0 || !modes.every(isLiveMode)) return json({ error: 'modes must list one or more of rail, metro, tram, bus, ferry.' }, { status: 400 }, origin);
  if (all && trips.length > 0) return json({ error: 'Use either all=1 or trips, not both.' }, { status: 400 }, origin);
  if (!all && trips.length === 0 && rawParam !== 'bin') return json({ error: 'trips is required.' }, { status: 400 }, origin);
  if (trips.length > MAX_TRIPS_PER_REQUEST) return json({ error: `At most ${MAX_TRIPS_PER_REQUEST} trips per request.` }, { status: 400 }, origin);
  if (trips.some((id) => id.length > MAX_TRIP_ID_LENGTH || /[\u0000-\u001f]/.test(id))) return json({ error: 'Invalid trip id.' }, { status: 400 }, origin);

  const feedParam = url.searchParams.get('feed');
  const specs = vehicleFeedsForModes(modes as TransitMode[]).filter((spec) => !feedParam || spec.id === feedParam);
  if (specs.length === 0) return json({ error: 'feed does not match any feed for those modes.' }, { status: 400 }, origin);
  if (rawParam === 'bin') {
    // The upstream bytes exactly as TfNSW sent them (protobuf), for one feed. Decode with any GTFS-realtime tool, e.g. protoc --decode_raw.
    if (specs.length !== 1) return json({ error: 'raw=bin needs one feed: add feed=sydneytrains (or metro, nswtrains, lightrail-innerwest, lightrail-cbd, ferries-sydney, buses).' }, { status: 400 }, origin);
    const { entry } = await loadFeed(specs[0]!, deps);
    if (!entry) return json({ error: 'That vehicle feed could not be fetched.' }, { status: 502 }, origin);
    return new Response(entry.decoded.bytes.slice().buffer as ArrayBuffer, { headers: { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${specs[0]!.id}-vehiclepos.pb"`, 'cache-control': 'no-store', 'access-control-allow-origin': origin, vary: 'Origin' } });
  }
  const loaded = await Promise.all(specs.map((spec) => loadFeed(spec, deps)));

  if (rawMode) {
    // Troubleshooting view: the decoded protobuf as it is, one list of entities per feed.
    let count = 0;
    let rawTruncated = false;
    const feeds = loaded.map(({ entry, status }, i) => {
      const feed = specs[i]!.id;
      const entities: unknown[] = [];
      if (rawParam === 'wire') {
        // No schema at all: field 1 is the header, field 2 the entities. Trip id is field 4 (vehicle) > 1 (trip) > 1 (trip_id).
        let top: Record<string, unknown> = {};
        try { top = entry ? wireToJson(entry.decoded.bytes) : {}; } catch { top = { error: 'the feed is not valid protobuf' }; }
        const list = top['2'] === undefined ? [] : Array.isArray(top['2']) ? (top['2'] as unknown[]) : [top['2']];
        for (const entity of list) {
          const text = JSON.stringify(entity);
          if (trips.length > 0 && !trips.some((id) => text.includes(JSON.stringify(id)))) continue;
          if (match && !text.toLowerCase().includes(match)) continue;
          if (count >= MAX_RAW_ENTITIES) { rawTruncated = true; break; }
          count += 1;
          entities.push(entity);
        }
        return { ...status, feed, header: top['1'] ?? null, otherTopLevelFields: Object.fromEntries(Object.entries(top).filter(([k]) => k !== '1' && k !== '2')), entities };
      }
      for (const entity of entry?.decoded.raw.entity ?? []) {
        const tripId = entity.vehicle?.trip?.tripId;
        if (trips.length > 0 && !(tripId && trips.includes(tripId))) continue;
        if (match && !JSON.stringify(entity).toLowerCase().includes(match)) continue;
        if (count >= MAX_RAW_ENTITIES) { rawTruncated = true; break; }
        count += 1;
        entities.push(entity);
      }
      return { ...status, feed, header: entry?.decoded.raw.header ?? null, stats: entry?.decoded.stats ?? null, entities };
    });
    const rawBody = { v: 1, raw: true, fetchedAtMs: deps.now(), note: rawParam === 'wire' ? 'Every field in the protobuf, keyed by field number, no schema. Fixed-width values show both integer and float readings; text is shown as text, other bytes as hex.' : 'Decoded from the protobuf with the fields this app knows (docs/vehicle-features.md). Unknown fields are not kept (use raw=wire for those). Enums are numbers.', feeds, ...(rawTruncated ? { truncated: true } : {}) };
    if (loaded.every((l) => !l.entry)) return json({ ...rawBody, error: 'No vehicle feed could be fetched.' }, { status: 502 }, origin);
    return json(rawBody, { cache: 'public, s-maxage=10, stale-while-revalidate=20' }, origin);
  }

  const found: Record<string, LiveVehicle> = {};
  let truncated = false;
  if (all) {
    // The browse view: everything the asked-for feeds hold, each tagged with its feed (the trip may not be in any timetable).
    loaded.forEach(({ entry }, i) => {
      if (!entry) return;
      for (const [id, vehicle] of entry.decoded.vehicles) {
        if (Object.keys(found).length >= MAX_ALL_VEHICLES) { truncated = true; return; }
        found[id] = { ...vehicle, feed: specs[i]!.id };
      }
    });
  } else {
    for (const { entry } of loaded) {
      if (!entry) continue;
      for (const id of trips) {
        const vehicle = entry.decoded.vehicles.get(id);
        if (vehicle) found[id] = vehicle;
      }
    }
  }
  const body: VehiclesResponse = { v: 1, fetchedAtMs: deps.now(), feeds: loaded.map((l) => l.status), vehicles: found, ...(truncated ? { truncated: true } : {}) };
  if (loaded.every((l) => !l.entry)) return json({ ...body, error: 'No vehicle feed could be fetched.' }, { status: 502 }, origin);
  return json(body, { cache: 'public, s-maxage=10, stale-while-revalidate=20' }, origin);
}
