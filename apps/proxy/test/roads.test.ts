import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import { roadsFromEnv } from '../src/env';
import { createProxyMiddleware } from '../src/middleware';
import { createRoadsDeps, handleCarPark, handleToll, ROADS_LIMITS } from '../src/roads';

const upstream = () => vi.fn<typeof fetch>(async () => new Response('{"ok":1}'));
const post = (body: unknown) => new Request('http://x/api/toll', { method: 'POST', body: JSON.stringify(body) });

describe('proxy: toll prices and car parks', () => {
  it('is off unless switched on and given a key', () => {
    expect(roadsFromEnv({ TFNSW_API_KEY: 'k' })).toBeUndefined();
    expect(roadsFromEnv({ TFNSW_ROADS: 'on' })).toBeUndefined();
    expect(roadsFromEnv({ TFNSW_API_KEY: 'k', TFNSW_ROADS: 'on' })).toBeDefined();
  });
  it('sends on only the three fields, as a car', async () => {
    const f = upstream();
    const r = await handleToll(post({ polyline: 'abc', departureTime: '2027-01-01T08:00:00Z', vehicleClass: 'B', extra: 1 }), createRoadsDeps('k', '*', f));
    expect(r.status).toBe(200);
    expect(f.mock.calls[0]![0]).toBe('https://api.transport.nsw.gov.au/v2/roads/toll_calc/match');
    expect(JSON.parse(f.mock.calls[0]![1]!.body as string)).toEqual({ polyline: 'abc', vehicleClass: 'A', departureTime: '2027-01-01T08:00:00Z' });
  });
  it('refuses bad requests without calling TfNSW', async () => {
    const f = upstream(), d = createRoadsDeps('k', '*', f);
    expect((await handleToll(post({ polyline: 'abc' }), d)).status).toBe(400);
    expect((await handleToll(post({ polyline: 'a'.repeat(ROADS_LIMITS.bodyBytes), departureTime: 'x' }), d)).status).toBe(413);
    expect((await handleCarPark(new Request('http://x/api/carpark?facility=1/../2'), d)).status).toBe(400);
    expect(f).not.toHaveBeenCalled();
  });
  it('caches a car park and caps the calls', async () => {
    const f = upstream(), d = createRoadsDeps('k', '*', f, () => 1000);
    const ask = (id: number) => handleCarPark(new Request(`http://x/api/carpark?facility=${id}`), d);
    await ask(1);
    await ask(1);
    expect(f).toHaveBeenCalledTimes(1);
    for (let i = 2; i <= ROADS_LIMITS.calls; i++) await ask(i);
    expect((await ask(999)).status).toBe(429);
  });
  it('carries a POST body through the dev server', async () => {
    const f = upstream();
    const handle = createProxyMiddleware(undefined, createRoadsDeps('k', '*', f));
    const server = createServer((req, res) => handle(req, res, () => res.writeHead(404).end()));
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const r = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/toll`, { method: 'POST', body: JSON.stringify({ polyline: 'abc', departureTime: '2027-01-01T08:00:00.000Z' }) });
    server.close();
    expect(r.status).toBe(200);
    expect(f).toHaveBeenCalledTimes(1);
  });
});
