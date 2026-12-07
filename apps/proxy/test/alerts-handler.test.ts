import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { AlertsResponse, LiveAlert } from '@transit/realtime';
import { ALERTS_MAX_STALE_MS, ALERTS_RETRY_BACKOFF_MS, ALERTS_TTL_MS, MAX_ALERTS, handleAlerts } from '../src/alerts';
import { createDeps, type ProxyDeps } from '../src/handler';

const sample = new Uint8Array(readFileSync(new URL('./fixtures/sample-alerts.pb', import.meta.url)));
const T0 = 1796601600; // the fixture's header time; "now" is one second later
const get = (method = 'GET'): Request => new Request('https://proxy.example/api/alerts', { method });

type Fetch = ProxyDeps['fetchFeed'];
function setup(fetchFeed: Fetch = vi.fn<Fetch>(async () => sample)) {
  let t = T0 * 1000 + 1000;
  const deps = createDeps(fetchFeed, { allowedOrigin: 'https://app.example', upstreamSpacingMs: 0 }, () => t);
  return { deps, fetchFeed: fetchFeed as ReturnType<typeof vi.fn<Fetch>>, advance: (ms: number) => (t += ms) };
}
const body = async (res: Response) => (await res.json()) as AlertsResponse;

describe('handleAlerts: what is returned', () => {
  it('returns alerts active now or within 48 hours, most serious first', async () => {
    const { deps, fetchFeed } = setup();
    const res = await handleAlerts(get(), deps);
    const out = await body(res);
    expect(res.status).toBe(200);
    expect(out.v).toBe(1);
    // a5 expired, a3 starts in 5 days; no_service first, then the rest in feed order
    expect(out.alerts.map((a) => a.id)).toEqual(['a2', 'a1', 'a4', 'a7']);
    expect(out.feed).toMatchObject({ ok: true, feedTimeMs: T0 * 1000 });
    expect(res.headers.get('access-control-allow-origin')).toBe('https://app.example');
    expect(res.headers.get('cache-control')).toMatch(/s-maxage/);
    expect(fetchFeed.mock.calls[0]?.[0]).toEqual({ id: 'alerts', path: '/v2/gtfs/alerts/all' });
  });

  it('takes no input: query strings change nothing and are never forwarded', async () => {
    const { deps, fetchFeed } = setup();
    const res = await handleAlerts(new Request('https://proxy.example/api/alerts?lat=-33.8&trips=T1'), deps);
    expect((await body(res)).alerts).toHaveLength(4);
    expect(fetchFeed).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(fetchFeed.mock.calls)).not.toContain('-33.8');
  });

  it('sends at most MAX_ALERTS and says so', async () => {
    const { deps } = setup();
    const many: LiveAlert[] = Array.from({ length: MAX_ALERTS + 5 }, (_, i) => ({
      id: `x${i}`, effect: i === MAX_ALERTS + 4 ? 'no_service' : 'other', header: 'h', periods: [], entities: [{ route: 'R' }],
    }));
    deps.alerts.entry = { decoded: { alerts: many, stats: { entities: many.length, alerts: many.length, unmatchable: 0 } }, fetchedAtMs: T0 * 1000 + 1000 };
    const out = await body(await handleAlerts(get(), deps));
    expect(out.alerts).toHaveLength(MAX_ALERTS);
    expect(out.truncated).toBe(true);
    expect(out.alerts[0]?.id).toBe(`x${MAX_ALERTS + 4}`); // the serious one survived the cut
  });

  it('handles OPTIONS and refuses other methods', async () => {
    const { deps } = setup();
    expect((await handleAlerts(get('OPTIONS'), deps)).status).toBe(204);
    expect((await handleAlerts(get('POST'), deps)).status).toBe(405);
  });
});

describe('handleAlerts: caching and failure', () => {
  it('fetches once per interval however many requests arrive', async () => {
    const { deps, fetchFeed, advance } = setup();
    await Promise.all(Array.from({ length: 20 }, () => handleAlerts(get(), deps)));
    expect(fetchFeed).toHaveBeenCalledTimes(1);
    advance(ALERTS_TTL_MS - 1);
    await handleAlerts(get(), deps);
    expect(fetchFeed).toHaveBeenCalledTimes(1);
    advance(2);
    await handleAlerts(get(), deps);
    expect(fetchFeed).toHaveBeenCalledTimes(2);
  });

  it('answers 502 when the feed never worked, and backs off before trying again', async () => {
    const failing = vi.fn<Fetch>(async () => { throw new Error('boom'); });
    const { deps, fetchFeed, advance } = setup(failing);
    const first = await handleAlerts(get(), deps);
    expect(first.status).toBe(502);
    expect((await body(first)).feed).toMatchObject({ ok: false, error: 'boom' });
    await handleAlerts(get(), deps);
    expect(fetchFeed).toHaveBeenCalledTimes(1);
    advance(ALERTS_RETRY_BACKOFF_MS + 1);
    await handleAlerts(get(), deps);
    expect(fetchFeed).toHaveBeenCalledTimes(2);
  });

  it('serves a marked stale copy when a refresh fails, then gives up', async () => {
    let fail = false;
    const flaky = vi.fn<Fetch>(async () => { if (fail) throw new Error('down'); return sample; });
    const { deps, advance } = setup(flaky);
    await handleAlerts(get(), deps);
    fail = true;
    advance(ALERTS_TTL_MS + 1);
    const stale = await handleAlerts(get(), deps);
    const out = await body(stale);
    expect(stale.status).toBe(200);
    expect(out.feed).toMatchObject({ ok: true, stale: true, error: 'down' });
    expect(out.alerts.length).toBeGreaterThan(0);
    advance(ALERTS_MAX_STALE_MS);
    expect((await handleAlerts(get(), deps)).status).toBe(502);
  });

  it('rejects a feed that is not protobuf without caching it', async () => {
    const { deps } = setup(vi.fn<Fetch>(async () => new TextEncoder().encode('<html>login</html>')));
    expect((await handleAlerts(get(), deps)).status).toBe(502);
    expect(deps.alerts.entry).toBeUndefined();
  });
});
