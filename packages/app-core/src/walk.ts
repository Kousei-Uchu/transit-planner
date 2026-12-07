import { WalkRouter, deserializeWalkGraph, haversineMeters, type LatLon } from '@transit/engine';

/**
 * Walking paths to draw on the map. When the on-device walking graph is loaded (`loadWalkRouter`) every path is routed
 * locally and nothing leaves the device; a walk the graph cannot route stays a straight line. Only when no graph file
 * exists does this fall back to the public OpenStreetMap foot router (below).
 *
 * Walking paths from the public OpenStreetMap foot router. Only the start and end of a walk leg of the
 * journey being viewed are sent. On any failure the caller keeps its straight line, so planning never depends on this.
 * Replace with an on-device walking graph for fully private, offline use.
 */
const cache = new Map<string, LatLon[] | null>();
export const walkKey = (a: LatLon, b: LatLon): string => `${a.lat},${a.lon}|${b.lat},${b.lon}`;

let router: WalkRouter | undefined;
let routerLoad: Promise<WalkRouter | undefined> | undefined;

/** Use this router for every walking path from now on (or `undefined` to go back to the remote fallback). Mainly for tests. */
export function setWalkRouter(next: WalkRouter | undefined): void {
  router = next;
  routerLoad = undefined;
  cache.clear();
}

/** True once the on-device walking graph is in use, so the page can say that no walk is sent anywhere. */
export const hasWalkGraph = (): boolean => router !== undefined;

/**
 * Loads `walkgraph.bin` once (default `/walkgraph.bin`). Resolves to the router, or `undefined` when the file is not there or is
 * not a walk graph (a dev server answers a missing file with a web page), in which case walking paths use the remote fallback.
 */
export function loadWalkRouter(url = '/walkgraph.bin'): Promise<WalkRouter | undefined> {
  routerLoad ??= (async () => {
    try {
      const response = await fetch(url);
      if (!response.ok) return undefined;
      const graph = deserializeWalkGraph(new Uint8Array(await response.arrayBuffer()));
      router = new WalkRouter(graph);
      cache.clear();
      return router;
    } catch {
      return undefined;
    }
  })();
  return routerLoad;
}

export async function fetchWalk(from: LatLon, to: LatLon, signal?: AbortSignal): Promise<LatLon[] | undefined> {
  if (haversineMeters(from, to) < 25) return undefined;
  const key = walkKey(from, to);
  if (cache.has(key)) return cache.get(key) ?? undefined;
  if (router) {
    // Same rule as the engine's graph estimator: a route longer than 3 x the straight line + 400 m is not a sensible walk, so the
    // map keeps its straight line. The time cap (the engine's) only stops the search early.
    const limitM = haversineMeters(from, to) * 3 + 400;
    const found = router.walk(from, to, (limitM / router.speedMps) * 1.6 + 120);
    const path = found && found.distanceM <= limitM ? found.path : undefined;
    cache.set(key, path ?? null);
    return path;
  }
  try {
    const url = `https://routing.openstreetmap.de/routed-foot/route/v1/foot/${from.lon},${from.lat};${to.lon},${to.lat}?overview=full&geometries=geojson`;
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error(String(response.status));
    const json = (await response.json()) as { routes?: { geometry: { coordinates: [number, number][] } }[] };
    const coords = json.routes?.[0]?.geometry.coordinates;
    if (!coords || coords.length < 2) throw new Error('no route');
    const path = [from, ...coords.map(([lon, lat]) => ({ lat, lon })), to];
    cache.set(key, path);
    return path;
  } catch (error) {
    if ((error as Error).name === 'AbortError') return undefined;
    cache.set(key, null);
    return undefined;
  }
}
