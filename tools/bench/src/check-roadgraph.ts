/**
 * Builds the DRIVING road graph from data/osm-roads (bash scripts/fetch-roads.sh) and routes 12 known Sydney trips, so you can compare
 * distance and time with a map app (M10k step 1, v160). Prints no key. Needs about 8 GB of memory for all of Greater Sydney:
 *   npm run check-roadgraph [-- --in data/osm-roads]
 * The expected distances are APPROXIMATE, from memory of typical road trips (not measured): the check only fails when a trip cannot be
 * routed, when the average speed is not believable (under 12 or over 90 km/h), or when the distance is more than 40 percent from the
 * approximate one. A pass means "plausible", not "right": compare the printed figures with a map app yourself.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildRoadGraph, decodeRoadGraph, nearestCompactNode, nearestNode, overpassToOsm, routeCompact, routeRoad, type OverpassElement } from '../../../packages/app-core/src';

const arg = (name: string, fallback: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : fallback;
};
const t0 = Date.now();
const secs = (): number => Math.round((Date.now() - t0) / 1000);
// With --bin, route on the compact file the phone will load; without it, build the plain graph from the tiles.
const bin = arg('bin', '');
let snap: (lat: number, lon: number) => number | undefined;
let route: (from: number, to: number) => { metres: number; seconds: number; tolledMetres: number } | undefined;
if (bin) {
  if (!existsSync(bin)) { console.error(`No ${bin}. Run: npm run build-roadgraph`); process.exit(1); }
  const g = decodeRoadGraph(readFileSync(bin));
  console.log(`${bin}: ${g.latE7.length} nodes, ${g.edgeTo.length} directed edges, ${g.rules.size} turn rules (${secs()} s)\n`);
  snap = (lat, lon) => nearestCompactNode(g, lat, lon, 1000);
  route = (from, to) => routeCompact(g, from, to);
} else {
  const dir = arg('in', 'data/osm-roads');
  if (!existsSync(dir)) { console.error(`No ${dir}. Run: bash scripts/fetch-roads.sh`); process.exit(1); }
  const files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
  if (files.length === 0) { console.error(`No .json tiles in ${dir}. Run: bash scripts/fetch-roads.sh`); process.exit(1); }
  const lists: OverpassElement[][] = [];
  for (const f of files) lists.push((JSON.parse(readFileSync(join(dir, f), 'utf8')) as { elements?: OverpassElement[] }).elements ?? []);
  const data = overpassToOsm(lists);
  console.log(`${files.length} tiles: ${data.nodes.length} nodes, ${data.ways.length} roads, ${data.relations?.length ?? 0} turn restrictions (${secs()} s)`);
  const graph = buildRoadGraph(data, 'drive');
  const edges = graph.adj.reduce((n, a) => n + a.length, 0);
  console.log(`graph: ${graph.ids.length} nodes, ${edges} directed edges, ${graph.rules.size} turn rules (${secs()} s)\n`);
  snap = (lat, lon) => nearestNode(graph, lat, lon, 1000);
  route = (from, to) => routeRoad(graph, from, to);
}

type Place = [string, number, number];
const P: Record<string, Place> = {
  town: ['Town Hall', -33.8731, 151.2065], parra: ['Parramatta', -33.8150, 151.0010], bondi: ['Bondi Beach', -33.8915, 151.2767],
  airport: ['Domestic Terminal', -33.9346, 151.1811], manly: ['Manly Wharf', -33.7993, 151.2859], chats: ['Chatswood', -33.7969, 151.1834],
  junction: ['Bondi Junction', -33.8914, 151.2477], penrith: ['Penrith', -33.7512, 150.6942], liverpool: ['Liverpool', -33.9246, 150.9240],
  hornsby: ['Hornsby', -33.7027, 151.0993], cronulla: ['Cronulla', -34.0540, 151.1520], sutherland: ['Sutherland', -34.0310, 151.0577],
  blacktown: ['Blacktown', -33.7688, 150.9063],
};
// [from, to, approximate road km]
const TRIPS: [string, string, number][] = [
  ['town', 'parra', 24], ['town', 'bondi', 8], ['town', 'airport', 10], ['town', 'manly', 17], ['chats', 'junction', 12], ['parra', 'penrith', 28],
  ['liverpool', 'town', 32], ['hornsby', 'town', 27], ['cronulla', 'sutherland', 13], ['blacktown', 'parra', 13], ['town', 'chats', 11], ['airport', 'liverpool', 28],
];
let bad = 0;
for (const [a, b, approx] of TRIPS) {
  const A = P[a]!; const B = P[b]!;
  const from = snap(A[1], A[2]); const to = snap(B[1], B[2]);
  const label = `${A[0]} to ${B[0]}`.padEnd(30);
  if (from === undefined || to === undefined) { console.log(`${label} NO ROAD NODE within 1 km of ${from === undefined ? A[0] : B[0]} (is that area downloaded?)`); bad++; continue; }
  const started = Date.now();
  const r = route(from, to);
  const took = Date.now() - started;
  if (!r) { console.log(`${label} NO ROUTE`); bad++; continue; }
  const km = r.metres / 1000; const min = r.seconds / 60; const kmh = km / (min / 60);
  const off = Math.abs(km - approx) / approx;
  const flag = kmh < 12 || kmh > 90 || off > 0.4 ? 'CHECK' : 'ok';
  if (flag === 'CHECK') bad++;
  console.log(`${label} ${km.toFixed(1).padStart(5)} km  ${min.toFixed(0).padStart(3)} min  ${kmh.toFixed(0).padStart(3)} km/h  tolled ${(r.tolledMetres / 1000).toFixed(1)} km  (approx ${approx} km)  ${flag}  [${took} ms]`);
}
console.log(bad === 0 ? '\nAll trips routed and look plausible. Now compare a few with a map app.' : `\n${bad} trip(s) need a look.`);
process.exit(bad === 0 ? 0 : 1);
