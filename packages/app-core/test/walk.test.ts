import { afterEach, describe, expect, it, vi } from 'vitest';
import { WalkRouter, buildWalkGraph, serializeWalkGraph, type OsmElement } from '@transit/engine';
import { fetchWalk, hasWalkGraph, loadWalkRouter, setWalkRouter } from '../src/walk';

// A 7 x 7 street grid (snapping needs a connected piece of 40 or more nodes) near Central, about 83 m (east-west) by 100 m (north-south) between nodes.
const LAT0 = -33.884, LON0 = 151.206, STEP = 0.0009;
const id = (r: number, c: number): number => 1000 + r * 7 + c;
const at = (r: number, c: number) => ({ lat: LAT0 + r * STEP, lon: LON0 + c * STEP });

function grid(skip: (r: number, c: number, horizontal: boolean) => boolean = () => false): OsmElement[] {
  const els: OsmElement[] = [];
  for (let r = 0; r < 7; r++) for (let c = 0; c < 7; c++) els.push({ type: 'node', id: id(r, c), ...at(r, c) });
  let w = 1;
  for (let r = 0; r < 7; r++) for (let c = 0; c < 6; c++) {
    if (!skip(r, c, true)) els.push({ type: 'way', id: w, nodes: [id(r, c), id(r, c + 1)], tags: { highway: 'footway' } });
    w++;
  }
  for (let c = 0; c < 7; c++) for (let r = 0; r < 6; r++) {
    if (!skip(r, c, false)) els.push({ type: 'way', id: w, nodes: [id(r, c), id(r + 1, c)], tags: { highway: 'footway' } });
    w++;
  }
  return els;
}

const remoteFetch = vi.fn(async () => { throw new Error('the remote router must not be called'); });

afterEach(() => {
  setWalkRouter(undefined);
  vi.unstubAllGlobals();
  remoteFetch.mockClear();
});

describe('walking paths from the on-device graph', () => {
  it('routes along the streets and sends nothing anywhere', async () => {
    vi.stubGlobal('fetch', remoteFetch);
    setWalkRouter(new WalkRouter(buildWalkGraph(grid()).graph));
    expect(hasWalkGraph()).toBe(true);
    const from = at(0, 0), to = at(3, 4);
    const path = await fetchWalk(from, to);
    expect(remoteFetch).not.toHaveBeenCalled();
    expect(path).toBeDefined();
    expect(path![0]).toEqual(from);
    expect(path![path!.length - 1]).toEqual(to);
    // Corner to corner on a grid needs a turn, so the path has more than the two ends.
    expect(path!.length).toBeGreaterThan(3);
  });

  it('keeps the straight line (no path) when the only route is far too winding', async () => {
    vi.stubGlobal('fetch', remoteFetch);
    // Cut every link across the middle column except along the top row, so (6,2) to (6,3) is a long detour.
    const graph = buildWalkGraph(grid((r, c, horizontal) => horizontal && c === 2 && r !== 0)).graph;
    setWalkRouter(new WalkRouter(graph));
    expect(await fetchWalk(at(6, 2), at(6, 3))).toBeUndefined();
    expect(remoteFetch).not.toHaveBeenCalled();
  });

  it('draws nothing between two platforms of one station, but routes the same walk between different stations', async () => {
    vi.stubGlobal('fetch', remoteFetch);
    setWalkRouter(new WalkRouter(buildWalkGraph(grid()).graph));
    const from = at(0, 0), to = at(3, 4);
    expect(await fetchWalk({ ...from, parentStopId: 'central' }, { ...to, parentStopId: 'central' })).toBeUndefined();
    expect(await fetchWalk({ ...from, parentStopId: 'central' }, { ...to, parentStopId: 'town-hall' })).toBeDefined();
    expect(remoteFetch).not.toHaveBeenCalled();
  });

  it('draws nothing between two platforms of one station when the remote router would be used', async () => {
    vi.stubGlobal('fetch', remoteFetch);
    const from = at(0, 0), to = at(3, 4);
    expect(await fetchWalk({ ...from, parentStopId: 'central' }, { ...to, parentStopId: 'central' })).toBeUndefined();
    expect(remoteFetch).not.toHaveBeenCalled();
  });

  it('draws nothing for very short walks', async () => {
    setWalkRouter(new WalkRouter(buildWalkGraph(grid()).graph));
    expect(await fetchWalk(at(1, 1), { lat: at(1, 1).lat + 0.0001, lon: at(1, 1).lon })).toBeUndefined();
  });
});

describe('loadWalkRouter', () => {
  it('loads walkgraph.bin once and uses it', async () => {
    const bytes = serializeWalkGraph(buildWalkGraph(grid()).graph);
    const fetchFile = vi.fn(async () => new Response(new Blob([bytes as Uint8Array<ArrayBuffer>])));
    vi.stubGlobal('fetch', fetchFile);
    const [a, b] = await Promise.all([loadWalkRouter(), loadWalkRouter()]);
    expect(a).toBeInstanceOf(WalkRouter);
    expect(b).toBe(a);
    expect(fetchFile).toHaveBeenCalledTimes(1);
    expect(fetchFile).toHaveBeenCalledWith('/walkgraph.bin');
    expect(hasWalkGraph()).toBe(true);
  });

  it('falls back when the file is missing', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('walkgraph.bin not found', { status: 404 })));
    expect(await loadWalkRouter()).toBeUndefined();
    expect(hasWalkGraph()).toBe(false);
  });

  it('falls back when a static host answers with a web page instead of the file', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<!doctype html><html></html>', { status: 200 })));
    expect(await loadWalkRouter()).toBeUndefined();
    expect(hasWalkGraph()).toBe(false);
  });
});
