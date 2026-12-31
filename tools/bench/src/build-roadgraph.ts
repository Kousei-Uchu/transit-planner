/**
 * Writes the compact driving road file the phone will load (M10k step 2, v166) from data/osm-roads (bash scripts/fetch-roads.sh):
 *   npm run build-roadgraph [-- --in data/osm-roads --out data/roadgraph.bin]
 * Then check it: npm run check-roadgraph -- --bin data/roadgraph.bin
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildCompactRoadGraph, decodeRoadGraph, encodeRoadGraph, overpassToOsm, parseParks, tagBannedWays, type OverpassElement } from '../../../packages/app-core/src';

const arg = (name: string, fallback: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : fallback;
};
const dir = arg('in', 'data/osm-roads');
const out = arg('out', 'data/roadgraph.bin');
const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')).sort() : [];
if (files.length === 0) { console.error(`No .json tiles in ${dir}. Run: bash scripts/fetch-roads.sh`); process.exit(1); }

const t0 = Date.now();
const lists = files.map((f) => (JSON.parse(readFileSync(join(dir, f), 'utf8')) as { elements?: OverpassElement[] }).elements ?? []);
let osm = overpassToOsm(lists);
// v198: roads inside the parks a learner may not drive in (npm run fetch-parks).
if (existsSync('data/parks.json')) {
  const parks = parseParks(JSON.parse(readFileSync('data/parks.json', 'utf8')));
  const result = tagBannedWays(osm, parks);
  osm = result.data;
  console.log(`Parks: ${parks.map((p) => p.name).join(', ') || 'none found'}; ${result.tagged} roads closed to learners`);
} else {
  console.log('No data/parks.json: learner routes will not avoid the banned parks. Run: npm run fetch-parks');
}
const bytes = encodeRoadGraph(buildCompactRoadGraph(osm));
writeFileSync(out, bytes);
console.log(`${files.length} tiles read, ${out} written in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
const t1 = Date.now();
const g = decodeRoadGraph(readFileSync(out));
console.log(`${g.latE7.length} nodes, ${g.edgeTo.length} directed edges, ${g.wayId.length} roads, ${g.tagSets.length} tag sets, ${g.rules.size} turn rules`);
console.log(`file ${(bytes.length / 1e6).toFixed(1)} MB, read back in ${Date.now() - t1} ms`);
