/**
 * Fetches Park&Ride car parks and says what was read. Needs TFNSW_API_KEY. Prints no key.
 * v159: the first real run (17 Dec) had 2 of the first 5 ids answer HTTP 404 (retired car parks) and 3 answer HTTP 200 that
 * parseCarPark could not read, so this now tries up to 15 ids, treats 404 as "retired, skipped", and for a reply it cannot read prints
 * the field names and a short sample (car park data, no key) so the reader can be fixed against the real shape.
 */
import { parseCarPark } from '../../../packages/app-core/src/parking';

const key = process.env.TFNSW_API_KEY;
if (!key) throw new Error('TFNSW_API_KEY not set');
const headers = { Authorization: `apikey ${key}` };
const base = 'https://api.transport.nsw.gov.au/v1/carpark';
const list = await fetch(base, { headers });
if (!list.ok) throw new Error(`${base}: HTTP ${list.status}`);
const ids = Object.keys((await list.json()) as Record<string, string>);
console.log(`${ids.length} car parks listed`);
const shape = (v: unknown, depth = 0): string =>
  v && typeof v === 'object' && !Array.isArray(v) && depth < 2
    ? `{${Object.entries(v as Record<string, unknown>).map(([k, x]) => `${k}:${shape(x, depth + 1)}`).join(', ')}}`
    : Array.isArray(v) ? 'array' : typeof v;
let read = 0;
let unreadable = 0;
let retired = 0;
let shown = 0;
for (const id of ids.slice(0, 15)) {
  await new Promise((r) => setTimeout(r, 1000)); // the service limits how fast it is asked
  const res = await fetch(`${base}?facility=${encodeURIComponent(id)}`, { headers });
  if (res.status === 404) { retired++; console.log(`${id}: HTTP 404 (retired or not served, skipped)`); continue; }
  if (!res.ok) { unreadable++; console.log(`${id}: HTTP ${res.status}`); continue; }
  const body: unknown = await res.json();
  const park = parseCarPark(body);
  if (park) { read++; console.log(`${park.name}: ${park.free ?? '?'} of ${park.spaces ?? '?'} free, ${park.checked ?? 'no time'}`); continue; }
  unreadable++;
  console.log(`${id}: HTTP 200 but not read by parseCarPark`);
  if (shown++ < 2) { console.log(`   fields: ${shape(body)}`); console.log(`   sample: ${JSON.stringify(body).slice(0, 400)}`); }
}
console.log(`read ${read}, unreadable ${unreadable}, retired ${retired}`);
process.exit(read > 0 && unreadable === 0 ? 0 : 1);
