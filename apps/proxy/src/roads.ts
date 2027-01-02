/**
 * Toll prices and Park&Ride car parks for the web's drive page (v206). Both spend the owner's TfNSW key, so they are off
 * unless TFNSW_ROADS=on. Only a checked, rebuilt request is ever sent on. The origin header set here stops other web
 * pages, not scripts, so the call cap is what bounds the spend; it is per running server, not across all of them.
 */
export interface RoadsDeps {
  /** Calls TfNSW with the key. */
  call: (path: string, body?: string) => Promise<Response>;
  now: () => number;
  allowedOrigin: string;
  cache: Map<string, { atMs: number; text: string }>;
  calls: number[];
}

/** Proposed limits. A first Park&Ride search asks about every car park, so the cap leaves room for one or two of those. */
export const ROADS_LIMITS = { calls: 120, windowMs: 600_000, bodyBytes: 100_000, listTtlMs: 86_400_000, parkTtlMs: 60_000 } as const;

export function createRoadsDeps(apiKey: string, allowedOrigin = '*', fetchImpl: typeof fetch = fetch, now: () => number = Date.now): RoadsDeps {
  return {
    call: (path, body) =>
      fetchImpl(`https://api.transport.nsw.gov.au${path}`, {
        ...(body === undefined ? {} : { method: 'POST', body }),
        headers: { authorization: `apikey ${apiKey}`, accept: 'application/json', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        signal: AbortSignal.timeout(8000),
      }),
    now,
    allowedOrigin,
    cache: new Map(),
    calls: [],
  };
}

function answer(deps: RoadsDeps, status: number, text: string): Response {
  return new Response(text, { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'access-control-allow-origin': deps.allowedOrigin, vary: 'Origin' } });
}
const error = (deps: RoadsDeps, status: number, message: string): Response => answer(deps, status, JSON.stringify({ error: message }));

async function forward(deps: RoadsDeps, path: string, body?: string, ttlMs?: number): Promise<Response> {
  const cached = ttlMs === undefined ? undefined : deps.cache.get(path);
  if (cached && deps.now() - cached.atMs < ttlMs!) return answer(deps, 200, cached.text);
  deps.calls = deps.calls.filter((t) => deps.now() - t < ROADS_LIMITS.windowMs);
  if (deps.calls.length >= ROADS_LIMITS.calls) return error(deps, 429, 'Too many requests. Try again in a few minutes.');
  deps.calls.push(deps.now());
  try {
    const r = await deps.call(path, body);
    // TfNSW's own error text is not passed on.
    if (!r.ok) return error(deps, r.status === 404 ? 404 : 502, `TfNSW answered HTTP ${r.status}.`);
    const text = await r.text();
    if (ttlMs !== undefined) deps.cache.set(path, { atMs: deps.now(), text });
    return answer(deps, 200, text);
  } catch {
    return error(deps, 502, 'TfNSW could not be reached.');
  }
}

const preflight = (deps: RoadsDeps, methods: string): Response =>
  new Response(null, { status: 204, headers: { 'access-control-allow-origin': deps.allowedOrigin, 'access-control-allow-methods': methods, 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400' } });

export async function handleToll(request: Request, deps: RoadsDeps): Promise<Response> {
  if (request.method === 'OPTIONS') return preflight(deps, 'POST, OPTIONS');
  if (request.method !== 'POST') return error(deps, 405, 'Use POST.');
  const raw = await request.text();
  if (raw.length > ROADS_LIMITS.bodyBytes) return error(deps, 413, 'The route is too long.');
  let body: { polyline?: unknown; departureTime?: unknown };
  try {
    body = JSON.parse(raw) as typeof body;
  } catch {
    return error(deps, 400, 'Not JSON.');
  }
  const { polyline, departureTime } = body ?? {};
  if (typeof polyline !== 'string' || !polyline || typeof departureTime !== 'string' || !/^\d{4}-\d\d-\d\dT[\d:.]+(Z|[+-]\d\d:\d\d)$/.test(departureTime)) {
    return error(deps, 400, 'Needs polyline and departureTime.');
  }
  return forward(deps, '/v2/roads/toll_calc/match', JSON.stringify({ polyline, vehicleClass: 'A', departureTime }));
}

export async function handleCarPark(request: Request, deps: RoadsDeps): Promise<Response> {
  if (request.method === 'OPTIONS') return preflight(deps, 'GET, OPTIONS');
  if (request.method !== 'GET') return error(deps, 405, 'Use GET.');
  const facility = new URL(request.url).searchParams.get('facility');
  if (facility !== null && !/^\d{1,6}$/.test(facility)) return error(deps, 400, 'facility must be a number.');
  return facility === null ? forward(deps, '/v1/carpark', undefined, ROADS_LIMITS.listTtlMs) : forward(deps, `/v1/carpark?facility=${facility}`, undefined, ROADS_LIMITS.parkTtlMs);
}
