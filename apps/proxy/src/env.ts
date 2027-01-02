import { readFile } from 'node:fs/promises';
import { createRoadsDeps, type RoadsDeps } from './roads';
import { createDeps, tfnswFetcher, type ProxyDeps } from './handler';

/**
 * Builds the proxy's dependencies from environment variables.
 *   TFNSW_API_KEY   the TfNSW key (required unless FIXTURE_FILE is set). Never sent anywhere except api.transport.nsw.gov.au.
 *   ALLOWED_ORIGIN  CORS origin, for example https://planner.example.com. Defaults to *.
 *   FIXTURE_FILE    a GTFS-realtime trip-updates protobuf file served for every trip-update feed, for offline testing with no key.
 *   ALERTS_FIXTURE_FILE  a GTFS-realtime alerts protobuf file served for the alerts feed, for the same.
 *   VEHICLES_FIXTURE_FILE  a GTFS-realtime vehicle positions protobuf file served for every vehicle feed, for the same.
 *   Setting any fixture variable switches to fixture mode: nothing is fetched from TfNSW, and a feed with no fixture fails.
 */
export function depsFromEnv(env: Record<string, string | undefined>): ProxyDeps | { error: string } {
  const config = { allowedOrigin: env.ALLOWED_ORIGIN || '*' };
  if (env.FIXTURE_FILE || env.ALERTS_FIXTURE_FILE || env.VEHICLES_FIXTURE_FILE) {
    const trips = env.FIXTURE_FILE;
    const alerts = env.ALERTS_FIXTURE_FILE;
    const vehicles = env.VEHICLES_FIXTURE_FILE;
    return createDeps(async (spec) => {
      const file = spec.id === 'alerts' ? alerts : 'kind' in spec ? vehicles : trips;
      if (!file) throw new Error(`no fixture file set for the ${spec.id} feed`);
      return new Uint8Array(await readFile(file));
    }, config);
  }
  if (!env.TFNSW_API_KEY) return { error: 'TFNSW_API_KEY is not set on the server.' };
  return createDeps(tfnswFetcher(env.TFNSW_API_KEY), config);
}

/** Toll prices and car parks (v206): only with TFNSW_ROADS=on and a key. */
export function roadsFromEnv(env: Record<string, string | undefined>): RoadsDeps | undefined {
  return env.TFNSW_ROADS === 'on' && env.TFNSW_API_KEY ? createRoadsDeps(env.TFNSW_API_KEY, env.ALLOWED_ORIGIN || '*') : undefined;
}
