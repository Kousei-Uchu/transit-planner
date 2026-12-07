import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDeps, type ProxyDeps } from '../src/handler';
import { createProxyMiddleware, routeProxyRequest } from '../src/middleware';

const vehicles = new Uint8Array(readFileSync(new URL('./fixtures/sample-vehicles-1007.pb', import.meta.url)));
const alerts = new Uint8Array(readFileSync(new URL('./fixtures/sample-alerts.pb', import.meta.url)));

function deps(fetchFeed: ProxyDeps['fetchFeed']): ProxyDeps {
  return createDeps(fetchFeed, { upstreamSpacingMs: 0 });
}

describe('routeProxyRequest', () => {
  it('picks the handler from the last part of the path, with or without a trailing slash', async () => {
    const fetchFeed = vi.fn<ProxyDeps['fetchFeed']>(async (spec) => (spec.id === 'alerts' ? alerts : vehicles));
    const d = deps(fetchFeed);
    expect((await routeProxyRequest(new Request('http://x/api/vehicles?modes=metro&all=1'), d))?.status).toBe(200);
    expect((await routeProxyRequest(new Request('http://x/anything/vehicles/?modes=metro&all=1'), d))?.status).toBe(200);
    expect((await routeProxyRequest(new Request('http://x/api/alerts'), d))?.status).toBe(200);
    // delays with no modes is a 400 from its own handler, which proves it was routed there
    expect((await routeProxyRequest(new Request('http://x/api/delays'), d))?.status).toBe(400);
  });

  it('answers null for other paths', async () => {
    expect(await routeProxyRequest(new Request('http://x/index.html'), deps(vi.fn()))).toBeNull();
  });
});

describe('createProxyMiddleware over real HTTP', () => {
  let server: Server | undefined;
  afterEach(() => new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve())));

  async function start(d: ProxyDeps): Promise<string> {
    const mw = createProxyMiddleware(d);
    // Mimic Connect: a mount at /api removes the prefix from req.url and keeps the whole address in originalUrl.
    server = createServer((req, res) => {
      const original = req.url ?? '/';
      if (!original.startsWith('/api/')) { res.statusCode = 404; res.end('next'); return; }
      (req as typeof req & { originalUrl?: string }).originalUrl = original;
      req.url = original.slice('/api'.length);
      mw(req as never, res, () => { res.statusCode = 404; res.end('next'); });
    });
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
  }

  it('serves the vehicles endpoint with its query string, and passes other paths on', async () => {
    const base = await start(deps(async () => vehicles));
    const res = await fetch(`${base}/api/vehicles?modes=metro&all=1`);
    const body = (await res.json()) as { v: number; vehicles: Record<string, unknown> };
    expect(res.status).toBe(200);
    expect(body.v).toBe(1);
    expect(Object.keys(body.vehicles).length).toBeGreaterThan(0);
    expect(await (await fetch(`${base}/api/unknown`)).text()).toBe('next');
  });

  it('turns a failing upstream into the handlers own error answer, not a crash', async () => {
    const base = await start(deps(async () => { throw new Error('boom'); }));
    const res = await fetch(`${base}/api/vehicles?modes=metro&all=1`);
    expect(res.status).toBe(502);
  });
});

describe('raw=1 on /api/vehicles', () => {
  it('returns every decoded entity, including ones the app drops, and filters with match and trips', async () => {
    const d = deps(vi.fn<ProxyDeps['fetchFeed']>(async () => vehicles));
    const all = await (await routeProxyRequest(new Request('http://x/api/vehicles?modes=metro&all=1&raw=1'), d))!.json();
    expect(all.raw).toBe(true);
    const entities = all.feeds[0].entities as { vehicle?: { trip?: { tripId?: string } } }[];
    expect(entities.length).toBe(all.feeds[0].stats.entities);
    const withTrip = entities.find((e) => e.vehicle?.trip?.tripId)!;
    const tripId = withTrip.vehicle!.trip!.tripId!;
    const byTrip = await (await routeProxyRequest(new Request(`http://x/api/vehicles?modes=metro&raw=1&trips=${encodeURIComponent(tripId)}`), d))!.json();
    expect(byTrip.feeds[0].entities).toEqual([withTrip]);
    const none = await (await routeProxyRequest(new Request('http://x/api/vehicles?modes=metro&all=1&raw=1&match=zzz-no-such-text'), d))!.json();
    expect(none.feeds[0].entities).toEqual([]);
  });

  it('raw=wire shows every field by number with no schema, including ones the decoder ignores', async () => {
    const d = deps(vi.fn<ProxyDeps['fetchFeed']>(async () => vehicles));
    const wire = await (await routeProxyRequest(new Request('http://x/api/vehicles?modes=metro&all=1&raw=wire'), d))!.json();
    const entities = wire.feeds[0].entities as Record<string, any>[];
    expect(entities.length).toBeGreaterThan(0);
    const text = JSON.stringify(entities);
    expect(text).toContain('"4"'); // vehicle position is field 4 of an entity
    expect(text).toContain('"1007"'); // the TfNSW consist extension, by number
    const decoded = await (await routeProxyRequest(new Request('http://x/api/vehicles?modes=metro&all=1&raw=1'), d))!.json();
    expect(entities.length).toBe(decoded.feeds[0].entities.length);
  });

  it('raw=bin returns the upstream bytes unchanged for one feed, and asks for feed= when there are several', async () => {
    const d = deps(vi.fn<ProxyDeps['fetchFeed']>(async () => vehicles));
    const res = (await routeProxyRequest(new Request('http://x/api/vehicles?modes=metro&raw=bin&feed=metro'), d))!;
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toContain('metro-vehiclepos.pb');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(vehicles);
    expect((await routeProxyRequest(new Request('http://x/api/vehicles?modes=rail&raw=bin'), d))!.status).toBe(400);
    expect((await routeProxyRequest(new Request('http://x/api/vehicles?modes=metro&raw=bin&feed=nope'), d))!.status).toBe(400);
  });
});
