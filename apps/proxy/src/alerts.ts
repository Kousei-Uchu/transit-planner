import { effectSeverity, type AlertsResponse, type LiveAlert } from '@transit/realtime';
import { decodeAlerts, type DecodedAlerts } from './decode-alerts';
import { waitForSlot, type ProxyDeps } from './handler';

/** Alerts change slowly: one upstream call a minute is 1,440 a day. */
export const ALERTS_TTL_MS = 60_000;
export const ALERTS_MAX_STALE_MS = 600_000;
export const ALERTS_RETRY_BACKOFF_MS = 15_000;
/** Alerts that start later than this are left out; the app asks again as the day goes on. */
export const ALERTS_WINDOW_MS = 48 * 3600_000;
export const MAX_ALERTS = 300;

/** TfNSW: all modes in one call (docs/tfnsw-data-sources.md section 5). Not yet called with a key. */
export const ALERTS_FEED = { id: 'alerts', path: '/v2/gtfs/alerts/all' } as const;

export interface AlertsState {
  entry?: { decoded: DecodedAlerts; fetchedAtMs: number };
  inflight?: Promise<{ decoded: DecodedAlerts; fetchedAtMs: number }>;
  failedAt?: number;
}

function activeSoon(alert: LiveAlert, nowSec: number, windowSec: number): boolean {
  if (alert.periods.length === 0) return true;
  return alert.periods.some(([start, end]) => (start === null || start <= nowSec + windowSec) && (end === null || end >= nowSec));
}

const SEVERITY_RANK = { bad: 0, warn: 1, info: 2 } as const;

async function refresh(deps: ProxyDeps) {
  const state = deps.alerts;
  if (state.inflight) return state.inflight;
  const job = (async () => {
    try {
      await waitForSlot(deps);
      const decoded = decodeAlerts(await deps.fetchFeed(ALERTS_FEED));
      const entry = { decoded, fetchedAtMs: deps.now() };
      state.entry = entry;
      state.failedAt = undefined;
      return entry;
    } catch (error) {
      state.failedAt = deps.now();
      throw error;
    } finally {
      state.inflight = undefined;
    }
  })();
  state.inflight = job;
  return job;
}

function reply(body: unknown, init: { status?: number; cache?: string }, allowedOrigin: string): Response {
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
 * GET /api/alerts takes no parameters, so the proxy learns nothing about any journey. It returns the alerts that are
 * active now or start within 48 hours, most serious first, at most MAX_ALERTS. The app decides which ones matter.
 */
export async function handleAlerts(request: Request, deps: ProxyDeps): Promise<Response> {
  const origin = deps.config.allowedOrigin;
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: { 'access-control-allow-origin': origin, 'access-control-allow-methods': 'GET, OPTIONS', 'access-control-max-age': '86400' },
    });
  }
  if (request.method !== 'GET') return reply({ error: 'Use GET.' }, { status: 405 }, origin);

  const state = deps.alerts;
  const now = deps.now();
  const previous = state.entry;
  let entry = previous;
  let stale = false;
  let error: string | undefined;

  const age = previous ? now - previous.fetchedAtMs : Infinity;
  if (age >= ALERTS_TTL_MS) {
    const backingOff = state.failedAt !== undefined && now - state.failedAt < ALERTS_RETRY_BACKOFF_MS;
    if (backingOff) {
      error = 'recent fetch failed, backing off';
    } else {
      try {
        entry = await refresh(deps);
      } catch (e) {
        error = e instanceof Error ? e.message : String(e);
      }
    }
    if (entry === previous) {
      // No fresh copy: serve the old one, marked stale, for a limited time.
      stale = true;
      if (age >= ALERTS_MAX_STALE_MS) entry = undefined;
    }
  }

  if (!entry) {
    const body: AlertsResponse & { error: string } = { v: 1, fetchedAtMs: deps.now(), feed: { ok: false, error: error ?? 'unavailable' }, alerts: [], error: 'No alerts feed could be fetched.' };
    return reply(body, { status: 502 }, origin);
  }

  const nowSec = Math.floor(deps.now() / 1000);
  const active = entry.decoded.alerts
    .filter((alert) => activeSoon(alert, nowSec, ALERTS_WINDOW_MS / 1000))
    .map((alert, index) => ({ alert, index }))
    .sort((a, b) => SEVERITY_RANK[effectSeverity(a.alert.effect)] - SEVERITY_RANK[effectSeverity(b.alert.effect)] || a.index - b.index);
  const alerts = active.slice(0, MAX_ALERTS).map((x) => x.alert);

  const body: AlertsResponse = {
    v: 1,
    fetchedAtMs: deps.now(),
    feed: {
      ok: true,
      fetchedAtMs: entry.fetchedAtMs,
      ...(entry.decoded.feedTimeMs ? { feedTimeMs: entry.decoded.feedTimeMs } : {}),
      ...(stale ? { stale: true, ...(error ? { error } : {}) } : {}),
    },
    alerts,
    ...(active.length > MAX_ALERTS ? { truncated: true } : {}),
  };
  return reply(body, { cache: 'public, s-maxage=30, stale-while-revalidate=60' }, origin);
}
