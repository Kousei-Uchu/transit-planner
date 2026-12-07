import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { FEED_TTL_MS, MAX_STALE_MS, createDeps, type ProxyDeps } from '../src/handler';
import { handleVehicles } from '../src/vehicles';
import type { VehiclesResponse } from '@transit/realtime';

const sample = new Uint8Array(readFileSync(new URL('./fixtures/sample-vehicles-1007.pb', import.meta.url)));
const get = (query: string, method = 'GET'): Request => new Request(`https://proxy.example/api/vehicles?${query}`, { method });

type Fetch = ProxyDeps['fetchFeed'];
function setup(fetchFeed: Fetch = vi.fn<Fetch>(async () => sample)) {
  let t = 1_000_000;
  const deps = createDeps(fetchFeed, { allowedOrigin: 'https://app.example', upstreamSpacingMs: 0 }, () => t);
  return { deps, fetchFeed: fetchFeed as ReturnType<typeof vi.fn<Fetch>>, advance: (ms: number) => (t += ms) };
}

describe('handleVehicles', () => {
  it('returns only the vehicles on the requested trips', async () => {
    const { deps } = setup();
    const res = await handleVehicles(get('modes=metro&trips=0273-001-125-006:1000,NOPE'), deps);
    const body = (await res.json()) as VehiclesResponse;
    expect(res.status).toBe(200);
    expect(Object.keys(body.vehicles)).toEqual(['0273-001-125-006:1000']);
    expect(body.vehicles['0273-001-125-006:1000'].consist).toHaveLength(6);
    expect(body.feeds).toEqual([expect.objectContaining({ id: 'metro', ok: true })]);
    expect(res.headers.get('access-control-allow-origin')).toBe('https://app.example');
  });

  it('asks the vehicle position path, not the trip update path, and only for the modes requested', async () => {
    const { deps, fetchFeed } = setup();
    await handleVehicles(get('modes=rail&trips=a'), deps);
    const paths = fetchFeed.mock.calls.map((c) => (c[0] as { path: string }).path).sort();
    expect(paths).toEqual(['/v1/gtfs/vehiclepos/nswtrains', '/v2/gtfs/vehiclepos/sydneytrains']);
  });

  it('rejects bad input without calling TfNSW', async () => {
    const { deps, fetchFeed } = setup();
    for (const q of ['trips=T1', 'modes=metro', 'modes=submarine&trips=T1', `modes=rail&trips=${Array.from({ length: 25 }, (_, i) => `t${i}`).join(',')}`, `modes=rail&trips=${'x'.repeat(200)}`]) {
      expect((await handleVehicles(get(q), deps)).status).toBe(400);
    }
    expect(fetchFeed).not.toHaveBeenCalled();
    expect((await handleVehicles(get('', 'OPTIONS'), deps)).status).toBe(204);
    expect((await handleVehicles(get('modes=rail&trips=T1', 'POST'), deps)).status).toBe(405);
  });

  it('caches each feed for the TTL, so many callers make one upstream call', async () => {
    const { deps, fetchFeed, advance } = setup();
    await Promise.all([handleVehicles(get('modes=metro&trips=a'), deps), handleVehicles(get('modes=metro&trips=b'), deps)]);
    await handleVehicles(get('modes=metro&trips=c'), deps);
    expect(fetchFeed).toHaveBeenCalledTimes(1);
    advance(FEED_TTL_MS + 1);
    await handleVehicles(get('modes=metro&trips=a'), deps);
    expect(fetchFeed).toHaveBeenCalledTimes(2);
  });

  it('keeps vehicle caches apart from trip update caches', async () => {
    const { deps } = setup();
    await handleVehicles(get('modes=metro&trips=a'), deps);
    expect(deps.cache.size).toBe(0);
    expect(deps.vehicles.cache.has('metro')).toBe(true);
  });

  it('serves a stale copy when the refresh fails, then gives up', async () => {
    let fail = false;
    const { deps, advance } = setup(vi.fn<Fetch>(async () => { if (fail) throw new Error('boom'); return sample; }));
    await handleVehicles(get('modes=metro&trips=D1.TEST'), deps);
    fail = true;
    advance(FEED_TTL_MS + 1);
    const stale = (await (await handleVehicles(get('modes=metro&trips=D1.TEST'), deps)).json()) as VehiclesResponse;
    expect(stale.feeds[0]).toMatchObject({ ok: true, stale: true });
    expect(Object.keys(stale.vehicles)).toEqual(['D1.TEST']);
    advance(MAX_STALE_MS + 1);
    const res = await handleVehicles(get('modes=metro&trips=D1.TEST'), deps);
    expect(res.status).toBe(502);
  });

  it('returns 502 with no vehicles when the feed cannot be decoded', async () => {
    const { deps } = setup(vi.fn<Fetch>(async () => new Uint8Array([1, 2, 3, 4, 5])));
    const res = await handleVehicles(get('modes=metro&trips=a'), deps);
    expect(res.status).toBe(502);
  });

  describe('all=1 (the data browser list)', () => {
    it('returns every vehicle in the feeds of the modes asked for, tagged with its feed', async () => {
      const { deps } = setup();
      const res = await handleVehicles(get('modes=metro&all=1'), deps);
      const body = (await res.json()) as VehiclesResponse;
      expect(res.status).toBe(200);
      const vehicles = Object.values(body.vehicles);
      expect(vehicles.length).toBeGreaterThan(0);
      expect(vehicles.every((v) => v.feed === 'metro')).toBe(true);
      expect(body.truncated).toBeUndefined();
    });

    it('needs no trip ids, and refuses to be mixed with them', async () => {
      const { deps, fetchFeed } = setup();
      expect((await handleVehicles(get('modes=metro&all=1'), deps)).status).toBe(200);
      expect((await handleVehicles(get('modes=metro&all=1&trips=a'), deps)).status).toBe(400);
      expect((await handleVehicles(get('all=1'), deps)).status).toBe(400);
      expect(fetchFeed).toHaveBeenCalledTimes(1);
    });

    it('shares the cache with the per-trip lookups (one upstream fetch inside the cache window)', async () => {
      const { deps, fetchFeed } = setup();
      await handleVehicles(get('modes=metro&all=1'), deps);
      await handleVehicles(get('modes=metro&trips=0273-001-125-006:1000'), deps);
      expect(fetchFeed).toHaveBeenCalledTimes(1);
    });

    it('leaves the feed tag off the per-trip answers', async () => {
      const { deps } = setup();
      const body = (await (await handleVehicles(get('modes=metro&trips=0273-001-125-006:1000'), deps)).json()) as VehiclesResponse;
      expect(body.vehicles['0273-001-125-006:1000']?.feed).toBeUndefined();
    });
  });
});
