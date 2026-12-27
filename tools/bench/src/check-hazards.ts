/** Fetches the open incidents and roadworks and says what was read. Needs TFNSW_API_KEY. Prints no key. */
import { parseHazards } from '../../../packages/app-core/src/trafficHazards';

const key = process.env.TFNSW_API_KEY;
if (!key) throw new Error('TFNSW_API_KEY not set');
const base = 'https://api.transport.nsw.gov.au/v1/live/hazards';
let failed = false;
for (const layer of ['incident', 'roadwork']) {
  let read = false;
  // The guide names files; the API portal's paths are not in it, so both spellings are tried.
  for (const url of [`${base}/${layer}/open`, `${base}/${layer}-open.json`]) {
    const res = await fetch(url, { headers: { Authorization: `apikey ${key}` } });
    if (!res.ok) {
      console.log(`${url}: HTTP ${res.status}`);
      continue;
    }
    const json = (await res.json()) as { features?: unknown[] };
    const hazards = parseHazards(json);
    const inNsw = hazards.filter((h) => h.at[0] < -28 && h.at[0] > -38 && h.at[1] > 140 && h.at[1] < 154);
    console.log(`${url}: ${json.features?.length ?? 0} features, ${hazards.length} read, ${inNsw.length} inside NSW, ` +
      `${hazards.filter((h) => h.closed).length} closed, ${hazards.filter((h) => h.delayMin).length} with a delay, ` +
      `${hazards.filter((h) => h.lines.length).length} with lines`);
    read = hazards.length > 0 && inNsw.length === hazards.length;
    break;
  }
  if (!read) failed = true;
}
process.exit(failed ? 1 : 0);
