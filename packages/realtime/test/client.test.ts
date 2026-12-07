import { afterEach, describe, expect, it, vi } from 'vitest';
import { absoluteUrl, fetchAllVehicles, fetchLiveTrips, fetchVehicles } from '../src';

const ok = (body: unknown) => async (_url?: string | URL | Request) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
const vehiclesBody = { v: 1, fetchedAtMs: 1, feeds: [], vehicles: { A: { label: 'x' } } };

afterEach(() => vi.unstubAllGlobals());

describe('absoluteUrl', () => {
  it('uses a full address as it is', () => {
    expect(absoluteUrl('https://proxy.example/api/delays').toString()).toBe('https://proxy.example/api/delays');
  });
  it('has no page to resolve a path against outside a browser, so a bare path is an error there', () => {
    expect(() => absoluteUrl('/api/delays')).toThrow();
  });
  it('resolves a path against the page it runs in (the dev server built-in proxy)', () => {
    vi.stubGlobal('location', { href: 'http://127.0.0.1:5173/data.html#/vehicles' });
    expect(absoluteUrl('/api/delays').toString()).toBe('http://127.0.0.1:5173/api/delays');
    expect(absoluteUrl('https://other.example/x').toString()).toBe('https://other.example/x');
  });
});

describe('vehicle requests', () => {
  it('fetchVehicles sends modes and trip ids only', async () => {
    const fetchImpl = vi.fn(ok(vehiclesBody));
    await fetchVehicles('https://proxy.example/api/vehicles', ['rail', 'metro'], ['T1', 'T2'], { fetchImpl });
    const url = new URL(fetchImpl.mock.calls[0]?.[0] as string);
    expect(Object.fromEntries(url.searchParams)).toEqual({ modes: 'rail,metro', trips: 'T1,T2' });
  });

  it('fetchAllVehicles sends the modes and all=1 and nothing else', async () => {
    const fetchImpl = vi.fn(ok(vehiclesBody));
    const response = await fetchAllVehicles('https://proxy.example/api/vehicles', ['rail', 'tram'], { fetchImpl });
    const url = new URL(fetchImpl.mock.calls[0]?.[0] as string);
    expect(Object.fromEntries(url.searchParams)).toEqual({ modes: 'rail,tram', all: '1' });
    expect(response.vehicles.A?.label).toBe('x');
  });

  it('fetchAllVehicles works against a path when run in a page', async () => {
    vi.stubGlobal('location', { href: 'http://127.0.0.1:5173/data.html' });
    const fetchImpl = vi.fn(ok(vehiclesBody));
    await fetchAllVehicles('/api/vehicles', ['metro'], { fetchImpl });
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('http://127.0.0.1:5173/api/vehicles?modes=metro&all=1');
  });

  it('fails with a plain message on an HTTP error or an answer in the wrong shape', async () => {
    await expect(fetchAllVehicles('https://p.example/v', ['rail'], { fetchImpl: async () => new Response('no', { status: 502 }) })).rejects.toThrow('HTTP 502');
    await expect(fetchAllVehicles('https://p.example/v', ['rail'], { fetchImpl: ok({ hello: 1 }) })).rejects.toThrow('expected format');
  });
});

describe('fetchLiveTrips with a path address', () => {
  it('resolves against the page', async () => {
    vi.stubGlobal('location', { href: 'http://127.0.0.1:5173/' });
    const fetchImpl = vi.fn(ok({ v: 1, fetchedAtMs: 1, feeds: [], trips: {} }));
    await fetchLiveTrips('/api/delays', { modes: ['rail'], tripIds: ['A'] }, '2026-12-07', { fetchImpl });
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('http://127.0.0.1:5173/api/delays?modes=rail&trips=A&date=20261207');
  });
});
