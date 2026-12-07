import {
  MAX_TRIPS_PER_REQUEST,
  feedsForModes,
  isLiveMode,
  type LiveFeedSpec,
  type LiveFeedStatus,
  type VehicleFeedSpec,
  type LiveResponse,
  type LiveTrip,
} from '@transit/realtime';
import type { TransitMode } from '@transit/engine';
import { decodeTripUpdates, type DecodedFeed } from './decode';
import type { AlertsState } from './alerts';
import type { VehiclesState } from './vehicles';

/** TfNSW asks for no more than one call per feed every 10 to 15 seconds. */
export const FEED_TTL_MS = 15_000;
/** If a refresh fails, keep serving the last good copy for this long, marked stale. */
export const MAX_STALE_MS = 120_000;
/** After a failed fetch, wait this long before trying the same feed again. */
export const RETRY_BACKOFF_MS = 5_000;
const MAX_TRIP_ID_LENGTH = 120;

interface CacheEntry {
  decoded: DecodedFeed;
  fetchedAtMs: number;
}

export interface ProxyConfig {
  /** Origin allowed by CORS. Defaults to `*`. Set it to your web app's origin. */
  allowedOrigin: string;
  /** Minimum gap between the starts of upstream fetches, so bursts stay under TfNSW's 5 calls a second. Default 250 ms. */
  upstreamSpacingMs: number;
}

/** What an upstream fetch is asked for: a trip-update feed, a vehicle position feed, or the alerts feed. */
export type FeedRequest = LiveFeedSpec | (VehicleFeedSpec & { kind: 'vehicles' }) | { id: 'alerts'; path: string };

export interface ProxyDeps {
  /** Returns the raw protobuf bytes for one feed, or throws. */
  fetchFeed: (spec: FeedRequest) => Promise<Uint8Array>;
  now: () => number;
  config: ProxyConfig;
  cache: Map<string, CacheEntry>;
  inflight: Map<string, Promise<CacheEntry>>;
  failedAt: Map<string, number>;
  /** Earliest time the next upstream fetch may start. */
  nextUpstreamAt: { value: number };
  /** Cache of the service alerts feed (see alerts.ts). */
  alerts: AlertsState;
  /** Caches of the vehicle position feeds (see vehicles.ts). */
  vehicles: VehiclesState;
}

/**
 * Other ids the live feed may use for a timetable trip id (v37). CBD light rail runs are `47197-10829:1000` in the timetable but
 * `47197-10829-R:X` in the live feed (7 Dec 2026: all 92 unmatched live runs had exactly one timetable twin this way). Unverified that the
 * two always mean the same run; limited to this one feed. The answer is still keyed by the id the app asked for.
 */
export function liveIdAliases(feedId: string, id: string): string[] {
  if (feedId !== 'lightrail-cbd') return [];
  const m = /^(\d+-\d+):[A-Za-z0-9]+$/.exec(id);
  return m ? [`${m[1]}-R:X`] : [];
}

export function createDeps(fetchFeed: ProxyDeps['fetchFeed'], config: Partial<ProxyConfig> = {}, now: () => number = Date.now): ProxyDeps {
  return {
    fetchFeed,
    now,
    config: { allowedOrigin: config.allowedOrigin ?? '*', upstreamSpacingMs: config.upstreamSpacingMs ?? 250 },
    cache: new Map(),
    inflight: new Map(),
    failedAt: new Map(),
    nextUpstreamAt: { value: 0 },
    alerts: {},
    vehicles: { cache: new Map(), inflight: new Map(), failedAt: new Map() },
  };
}

/** Real upstream: TfNSW with the API key. The key is only ever sent to api.transport.nsw.gov.au. */
export function tfnswFetcher(apiKey: string, base = 'https://api.transport.nsw.gov.au', fetchImpl: typeof fetch = fetch): ProxyDeps['fetchFeed'] {
  return async (spec) => {
    const response = await fetchImpl(`${base}${spec.path}`, {
      headers: { authorization: `apikey ${apiKey}`, accept: 'application/x-google-protobuf' },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error(`TfNSW answered HTTP ${response.status} for ${spec.id}`);
    return new Uint8Array(await response.arrayBuffer());
  };
}

/** Spaces upstream fetches out. Each caller reserves the next slot synchronously, then waits for it. */
export async function waitForSlot(deps: ProxyDeps): Promise<void> {
  const spacing = deps.config.upstreamSpacingMs;
  if (spacing <= 0) return;
  const now = deps.now();
  const slot = Math.max(now, deps.nextUpstreamAt.value);
  deps.nextUpstreamAt.value = slot + spacing;
  if (slot > now) await new Promise((resolve) => setTimeout(resolve, slot - now));
}

async function refresh(spec: LiveFeedSpec, deps: ProxyDeps): Promise<CacheEntry> {
  const running = deps.inflight.get(spec.id);
  if (running) return running;
  const job = (async () => {
    try {
      await waitForSlot(deps);
      const decoded = decodeTripUpdates(await deps.fetchFeed(spec));
      const entry = { decoded, fetchedAtMs: deps.now() };
      deps.cache.set(spec.id, entry);
      deps.failedAt.delete(spec.id);
      return entry;
    } catch (error) {
      deps.failedAt.set(spec.id, deps.now());
      throw error;
    } finally {
      deps.inflight.delete(spec.id);
    }
  })();
  deps.inflight.set(spec.id, job);
  return job;
}

async function loadFeed(spec: LiveFeedSpec, deps: ProxyDeps): Promise<{ entry?: CacheEntry; status: LiveFeedStatus }> {
  const now = deps.now();
  const cached = deps.cache.get(spec.id);
  const status = (entry: CacheEntry | undefined, extra: Partial<LiveFeedStatus>): LiveFeedStatus => ({
    id: spec.id,
    ok: entry !== undefined,
    ...(entry ? { fetchedAtMs: entry.fetchedAtMs, ...(entry.decoded.feedTimeMs ? { feedTimeMs: entry.decoded.feedTimeMs } : {}) } : {}),
    ...extra,
  });

  if (cached && now - cached.fetchedAtMs < FEED_TTL_MS) return { entry: cached, status: status(cached, {}) };

  const failedAt = deps.failedAt.get(spec.id);
  const backingOff = failedAt !== undefined && now - failedAt < RETRY_BACKOFF_MS;
  if (!backingOff) {
    try {
      const entry = await refresh(spec, deps);
      return { entry, status: status(entry, {}) };
    } catch (error) {
      return fallback(spec, cached, now, error instanceof Error ? error.message : String(error), status);
    }
  }
  return fallback(spec, cached, now, 'recent fetch failed, backing off', status);
}

function fallback(
  spec: LiveFeedSpec,
  cached: CacheEntry | undefined,
  now: number,
  message: string,
  status: (entry: CacheEntry | undefined, extra: Partial<LiveFeedStatus>) => LiveFeedStatus,
): { entry?: CacheEntry; status: LiveFeedStatus } {
  if (cached && now - cached.fetchedAtMs < MAX_STALE_MS) return { entry: cached, status: status(cached, { stale: true, error: message }) };
  return { status: status(undefined, { error: message }) };
}

function json(body: unknown, init: { status?: number; cache?: string }, config: ProxyConfig): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': init.cache ?? 'no-store',
      'access-control-allow-origin': config.allowedOrigin,
      vary: 'Origin',
    },
  });
}

/**
 * GET ?modes=rail,bus&trips=id1,id2&date=YYYYMMDD
 *
 * Only trip ids and modes arrive here; no locations, no identifiers. The response holds just the requested trips.
 */
export async function handleDelays(request: Request, deps: ProxyDeps): Promise<Response> {
  const { config } = deps;
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'access-control-allow-origin': config.allowedOrigin,
        'access-control-allow-methods': 'GET, OPTIONS',
        'access-control-max-age': '86400',
      },
    });
  }
  if (request.method !== 'GET') return json({ error: 'Use GET.' }, { status: 405 }, config);

  const url = new URL(request.url);
  const modes = (url.searchParams.get('modes') ?? '').split(',').filter(Boolean);
  const trips = [...new Set((url.searchParams.get('trips') ?? '').split(',').filter(Boolean))];
  const date = url.searchParams.get('date');

  if (modes.length === 0 || !modes.every(isLiveMode)) return json({ error: 'modes must list one or more of rail, metro, tram, bus, ferry.' }, { status: 400 }, config);
  if (trips.length === 0) return json({ error: 'trips is required.' }, { status: 400 }, config);
  if (trips.length > MAX_TRIPS_PER_REQUEST) return json({ error: `At most ${MAX_TRIPS_PER_REQUEST} trips per request.` }, { status: 400 }, config);
  if (trips.some((id) => id.length > MAX_TRIP_ID_LENGTH || /[\u0000-\u001f]/.test(id))) return json({ error: 'Invalid trip id.' }, { status: 400 }, config);
  if (date !== null && !/^\d{8}$/.test(date)) return json({ error: 'date must be YYYYMMDD.' }, { status: 400 }, config);

  const specs = feedsForModes(modes as TransitMode[]);
  const loaded = await Promise.all(specs.map((spec) => loadFeed(spec, deps)));

  const found: Record<string, LiveTrip> = {};
  for (const { entry, status } of loaded) {
    if (!entry) continue;
    for (const id of trips) {
      const trip = entry.decoded.trips.get(id) ?? liveIdAliases(status.id, id).map((alias) => entry.decoded.trips.get(alias)).find(Boolean);
      if (trip) found[id] = trip;
    }
  }

  const body: LiveResponse = { v: 1, fetchedAtMs: deps.now(), feeds: loaded.map((l) => l.status), trips: found };
  if (loaded.every((l) => !l.entry)) return json({ ...body, error: 'No live feed could be fetched.' }, { status: 502 }, config);
  return json(body, { cache: 'public, s-maxage=10, stale-while-revalidate=20' }, config);
}
