/**
 * Asks TfNSW's Toll Calculator to price routes from our own router. Needs data/roadgraph.bin and your key; the key is not printed.
 *   TFNSW_API_KEY="your key" npm run check-tolls
 * The match address is assumed from the route one (/v2/roads/toll_calc/route, seen in jxeeno/nsw-toll-calc-demo): not yet run.
 * The full replies are saved in data/toll-check.json.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { decodeRoadGraph, nearestCompactNode, routeCompact } from '../../../packages/app-core/src/compactRoad';
import { encodePolyline } from '../../../packages/app-core/src/polyline';

const key = process.env.TFNSW_API_KEY?.trim();
if (!key) { console.error('Set TFNSW_API_KEY first.'); process.exit(1); }
const g = decodeRoadGraph(readFileSync('data/roadgraph.bin'));

const TRIPS: [string, [number, number], [number, number]][] = [
  ['Town Hall to Parramatta', [-33.8731, 151.2065], [-33.815, 151.001]],
  ['Chatswood to Town Hall', [-33.7969, 151.1834], [-33.8731, 151.2065]],
  ['Hornsby to Town Hall', [-33.7027, 151.0993], [-33.8731, 151.2065]],
  ['Liverpool to Town Hall', [-33.9246, 150.924], [-33.8731, 151.2065]],
  ['Airport to Parramatta', [-33.9346, 151.1811], [-33.815, 151.001]],
  ['Blacktown to Liverpool', [-33.7688, 150.9063], [-33.9246, 150.924]],
];

const departureTime = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
const replies: Record<string, unknown> = {};
for (const [name, a, b] of TRIPS) {
  const from = nearestCompactNode(g, a[0], a[1], 1000), to = nearestCompactNode(g, b[0], b[1], 1000);
  const r = from === undefined || to === undefined ? undefined : routeCompact(g, from, to);
  if (!r) { console.log(`${name}: no route of our own`); continue; }
  const res = await fetch('https://api.transport.nsw.gov.au/v2/roads/toll_calc/match', {
    method: 'POST',
    headers: { Authorization: `apikey ${key}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ polyline: encodePolyline(r.points), vehicleClass: 'A', departureTime }),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  if (!res.ok) { console.log(`${name}: HTTP ${res.status} ${text.slice(0, 300)}`); replies[name] = { status: res.status, text }; continue; }
  const body = JSON.parse(text);
  replies[name] = body;
  const m = body.match ?? body;
  console.log(`${name}: ours ${(r.metres / 1000).toFixed(1)} km, ${(r.tolledMetres / 1000).toFixed(1)} tolled | theirs ${(m.distance / 1000).toFixed(1)} km, confidence ${m.confidence}, ${m.minChargeInCents} to ${m.maxChargeInCents} cents`);
}
writeFileSync('data/toll-check.json', JSON.stringify(replies, null, 1));
console.log('\nFull replies: data/toll-check.json');
