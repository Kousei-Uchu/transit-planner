import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { FEED_TTL_MS, MAX_STALE_MS, RETRY_BACKOFF_MS, createDeps, handleDelays, liveIdAliases, tfnswFetcher, type ProxyDeps } from '../src/handler';
import type { LiveResponse } from '@transit/realtime';

const sample = new Uint8Array(readFileSync(new URL('./fixtures/sample-trip-updates.pb', import.meta.url)));
const get = (query: string, method = 'GET'): Request => new Request(`https://proxy.example/api/delays?${query}`, { method });

type Fetch = ProxyDeps['fetchFeed'];
function setup(fetchFeed: Fetch = vi.fn<Fetch>(async () => sample)) {
  let t = 1_000_000;
  const deps = createDeps(fetchFeed, { allowedOrigin: 'https://app.example', upstreamSpacingMs: 0 }, () => t);
  return { deps, fetchFeed: fetchFeed as ReturnType<typeof vi.fn<Fetch>>, advance: (ms: number) => (t += ms) };
}

describe('handleDelays: requests', () => {
  it('returns only the requested trips', async () => {
    const { deps } = setup();
    const res = await handleDelays(get('modes=metro&trips=T1,NOPE'), deps);
    const body = (await res.json()) as LiveResponse;
    expect(res.status).toBe(200);
    expect(Object.keys(body.trips)).toEqual(['T1']);
    expect(body.v).toBe(1);
    expect(body.feeds).toEqual([expect.objectContaining({ id: 'metro', ok: true })]);
    expect(res.headers.get('access-control-allow-origin')).toBe('https://app.example');
    expect(res.headers.get('cache-control')).toMatch(/s-maxage/);
  });

  it('rejects bad input', async () => {
    const { deps, fetchFeed } = setup();
    for (const q of ['trips=T1', 'modes=metro', 'modes=submarine&trips=T1', 'modes=rail&trips=T1&date=7-12-2026', `modes=rail&trips=${Array.from({ length: 25 }, (_, i) => `t${i}`).join(',')}`, `modes=rail&trips=${'x'.repeat(200)}`]) {
      expect((await handleDelays(get(q), deps)).status).toBe(400);
    }
    expect(fetchFeed).not.toHaveBeenCalled();
  });

  it('handles OPTIONS and refuses other methods', async () => {
    const { deps } = setup();
    expect((await handleDelays(get('', 'OPTIONS'), deps)).status).toBe(204);
    expect((await handleDelays(get('modes=rail&trips=T1', 'POST'), deps)).status).toBe(405);
  });

  it('asks for every feed of a mode', async () => {
    const { deps, fetchFeed } = setup();
    await handleDelays(get('modes=rail&trips=T1'), deps);
    expect(fetchFeed.mock.calls.map((c) => c[0].id).sort()).toEqual(['nswtrains', 'sydneytrains']);
  });
});

describe('handleDelays: caching and failure', () => {
  it('fetches a feed once per interval however many requests arrive', async () => {
    const { deps, fetchFeed, advance } = setup();
    await Promise.all(Array.from({ length: 20 }, () => handleDelays(get('modes=metro&trips=T1'), deps)));
    expect(fetchFeed).toHaveBeenCalledTimes(1);
    advance(FEED_TTL_MS - 1);
    await handleDelays(get('modes=metro&trips=T2'), deps);
    expect(fetchFeed).toHaveBeenCalledTimes(1);
    advance(2);
    await handleDelays(get('modes=metro&trips=T1'), deps);
    expect(fetchFeed).toHaveBeenCalledTimes(2);
  });

  it('serves a stale copy, marked, when a refresh fails, then gives up', async () => {
    const fetchFeed = vi.fn<Fetch>().mockResolvedValueOnce(sample).mockRejectedValue(new Error('boom'));
    const { deps, advance } = setup(fetchFeed);
    await handleDelays(get('modes=metro&trips=T1'), deps);
    advance(FEED_TTL_MS + 1);
    const stale = (await (await handleDelays(get('modes=metro&trips=T1'), deps)).json()) as LiveResponse;
    expect(stale.trips.T1).toBeDefined();
    expect(stale.feeds[0]).toMatchObject({ ok: true, stale: true, error: 'boom' });
    advance(MAX_STALE_MS);
    const res = await handleDelays(get('modes=metro&trips=T1'), deps);
    expect(res.status).toBe(502);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('backs off after a failure instead of hammering TfNSW', async () => {
    const fetchFeed = vi.fn<Fetch>().mockRejectedValue(new Error('down'));
    const { deps, advance } = setup(fetchFeed);
    await handleDelays(get('modes=metro&trips=T1'), deps);
    await handleDelays(get('modes=metro&trips=T1'), deps);
    expect(fetchFeed).toHaveBeenCalledTimes(1);
    advance(RETRY_BACKOFF_MS + 1);
    await handleDelays(get('modes=metro&trips=T1'), deps);
    expect(fetchFeed).toHaveBeenCalledTimes(2);
  });

  it('keeps a good feed when another feed of the same mode fails', async () => {
    const fetchFeed = vi.fn<Fetch>(async (spec) => {
      if (spec.id === 'nswtrains') throw new Error('nope');
      return sample;
    });
    const { deps } = setup(fetchFeed);
    const res = await handleDelays(get('modes=rail&trips=T1'), deps);
    const body = (await res.json()) as LiveResponse;
    expect(res.status).toBe(200);
    expect(body.trips.T1).toBeDefined();
    expect(body.feeds.find((f) => f.id === 'nswtrains')).toMatchObject({ ok: false });
  });
});

describe('upstream spacing', () => {
  it('starts fetches at least spacingMs apart', async () => {
    const starts: number[] = [];
    const fetchFeed = vi.fn<Fetch>(async () => { starts.push(Date.now()); return sample; });
    const deps = createDeps(fetchFeed, { upstreamSpacingMs: 100 });
    await handleDelays(get('modes=rail,bus,ferry&trips=T1'), deps); // 5 feeds
    expect(starts).toHaveLength(5);
    // Slots are reserved 100 ms apart, but a busy machine can start one late and the next on time (39 ms was seen at 60), so only a clear gap is asserted.
    for (let i = 1; i < starts.length; i++) expect(starts[i]! - starts[i - 1]!).toBeGreaterThanOrEqual(50);
  });
});

describe('tfnswFetcher', () => {
  it('sends the key only as an Authorization header to the TfNSW host', async () => {
    const calls: { url: string; headers: Record<string, string> }[] = [];
    const fake = (async (url: string, init: RequestInit) => {
      calls.push({ url, headers: init.headers as Record<string, string> });
      return new Response(sample);
    }) as unknown as typeof fetch;
    await tfnswFetcher('SECRET', 'https://api.transport.nsw.gov.au', fake)({ id: 'metro', path: '/v2/gtfs/realtime/metro', modes: ['metro'], evidence: 'secondary' });
    expect(calls[0]).toEqual({ url: 'https://api.transport.nsw.gov.au/v2/gtfs/realtime/metro', headers: expect.objectContaining({ authorization: 'apikey SECRET' }) });
    expect(calls[0]?.url).not.toContain('SECRET');
  });

  it('throws on HTTP errors without leaking the key', async () => {
    const fake = (async () => new Response('no', { status: 403 })) as unknown as typeof fetch;
    await expect(tfnswFetcher('SECRET', undefined, fake)({ id: 'metro', path: '/x', modes: ['metro'], evidence: 'secondary' })).rejects.toThrow(/403(?!.*SECRET)/);
  });
});

describe('liveIdAliases: CBD light rail ids', () => {
  it('maps 47197-10829:1000 to the live form, for the CBD light rail feed only', () => {
    expect(liveIdAliases('lightrail-cbd', '47197-10829:1000')).toEqual(['47197-10829-R:X']);
    expect(liveIdAliases('lightrail-cbd', '47197-10829')).toEqual([]);
    expect(liveIdAliases('lightrail-cbd', '607R.957.158.2.T.8.93067606')).toEqual([]);
    expect(liveIdAliases('sydneytrains', '47197-10829:1000')).toEqual([]);
    expect(liveIdAliases('lightrail-innerwest', '47197-10829:1000')).toEqual([]);
  });
});
