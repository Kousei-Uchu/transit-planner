import type { Journey, TransitMode } from '@transit/engine';
import { MAX_TRIPS_PER_REQUEST, stripFeedPrefix } from './feeds';
import type { AlertsResponse, LiveResponse } from './types';

export interface LiveRequest {
  modes: TransitMode[];
  /** Realtime trip ids (feed prefix already removed). */
  tripIds: string[];
}

/** The trips and modes to ask for. Only trip ids and modes leave the device, never locations. */
export function liveRequestFor(journeys: readonly Journey[]): LiveRequest {
  const trips = new Set<string>();
  const modes = new Set<TransitMode>();
  for (const journey of journeys) {
    for (const leg of journey.legs) {
      if (leg.kind !== 'transit' || leg.mode === 'other') continue;
      if (trips.size < MAX_TRIPS_PER_REQUEST) trips.add(stripFeedPrefix(leg.tripId));
      modes.add(leg.mode);
    }
  }
  return { modes: [...modes].sort(), tripIds: [...trips].sort() };
}

export function liveUrl(baseUrl: string, request: LiveRequest, serviceDate: string): string {
  const url = absoluteUrl(baseUrl);
  url.searchParams.set('modes', request.modes.join(','));
  url.searchParams.set('trips', request.tripIds.join(','));
  url.searchParams.set('date', serviceDate.replace(/-/g, ''));
  return url.toString();
}

export interface FetchLiveOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/**
 * Asks the proxy for live data on the trips in these journeys. Returns null when there is nothing to ask about.
 * Throws on network or protocol errors; callers should catch and keep showing scheduled times.
 */
export async function fetchLive(
  baseUrl: string,
  journeys: readonly Journey[],
  serviceDate: string,
  options: FetchLiveOptions = {},
): Promise<LiveResponse | null> {
  const request = liveRequestFor(journeys);
  if (request.tripIds.length === 0) return null;
  return fetchLiveTrips(baseUrl, request, serviceDate, options);
}

/**
 * Asks the proxy about specific trips (for example the runs on a departure board). Throws on network or protocol errors.
 * Trip ids are realtime ids (feed prefix removed) and at most MAX_TRIPS_PER_REQUEST are sent.
 */
export async function fetchLiveTrips(baseUrl: string, request: LiveRequest, serviceDate: string, options: FetchLiveOptions = {}): Promise<LiveResponse> {
  const doFetch = options.fetchImpl ?? fetch;
  const capped: LiveRequest = { modes: request.modes, tripIds: request.tripIds.slice(0, MAX_TRIPS_PER_REQUEST) };
  const response = await doFetch(liveUrl(baseUrl, capped, serviceDate), {
    signal: AbortSignal.timeout(options.timeoutMs ?? 8000),
    headers: { accept: 'application/json' },
  });
  if (!response.ok) throw new Error(`Live data unavailable (HTTP ${response.status}).`);
  const body = (await response.json()) as Partial<LiveResponse>;
  if (body.v !== 1 || typeof body.trips !== 'object' || body.trips === null || !Array.isArray(body.feeds)) {
    throw new Error('Live data response was not in the expected format.');
  }
  return body as LiveResponse;
}

/** Where the alerts endpoint lives when only the delays address is known: the same proxy, `/alerts` instead of `/delays`. */
export function alertsUrlFromLiveUrl(liveUrl: string | undefined): string | undefined {
  if (!liveUrl) return undefined;
  try {
    const url = new URL(liveUrl);
    if (!/\/delays\/?$/.test(url.pathname)) return undefined;
    url.pathname = url.pathname.replace(/\/delays\/?$/, '/alerts');
    url.search = '';
    return url.toString();
  } catch {
    return undefined;
  }
}

/**
 * Asks the proxy for the active service alerts. The request carries nothing about the journey or the person.
 * Throws on network or protocol errors; callers should catch and carry on without alerts.
 */
export async function fetchAlerts(baseUrl: string, options: FetchLiveOptions = {}): Promise<AlertsResponse> {
  const doFetch = options.fetchImpl ?? fetch;
  const response = await doFetch(baseUrl, { signal: AbortSignal.timeout(options.timeoutMs ?? 8000), headers: { accept: 'application/json' } });
  if (!response.ok) throw new Error(`Service alerts unavailable (HTTP ${response.status}).`);
  const body = (await response.json()) as Partial<AlertsResponse>;
  if (body.v !== 1 || !Array.isArray(body.alerts) || typeof body.feed !== 'object' || body.feed === null) {
    throw new Error('Service alerts response was not in the expected format.');
  }
  return body as AlertsResponse;
}

/**
 * A proxy address as a URL. A path such as "/api/delays" (what the dev server's built-in proxy uses) is resolved against the page
 * it is called from; a full address is used as it is.
 */
export function absoluteUrl(address: string): URL {
  const base = (globalThis as { location?: { href?: string } }).location?.href;
  return base ? new URL(address, base) : new URL(address);
}
