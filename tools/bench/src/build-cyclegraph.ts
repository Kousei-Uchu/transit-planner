/**
 * Writes the cycling road file (v188) from the road tiles and the path tiles together, with ground heights (v192):
 *   npm run extract-osm && npm run fetch-elevation && npm run build-cyclegraph
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { addHeights, buildCompactRoadGraph, encodeRoadGraph, overpassToOsm, type OverpassElement } from '../../../packages/app-core/src';
import { GridElevation } from '../../../packages/engine/src/elevationgrid';

const tiles = (dir: string) => {
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')).sort() : [];
  if (files.length === 0) { console.error(`No .json tiles in ${dir}. Run: ${dir.endsWith('roads') ? 'bash scripts/fetch-roads.sh' : 'npm run extract-osm'}`); process.exit(1); }
  return files.map((f) => (JSON.parse(readFileSync(join(dir, f), 'utf8')) as { elements?: OverpassElement[] }).elements ?? []);
};
const g = buildCompactRoadGraph(overpassToOsm([...tiles('data/osm-roads'), ...tiles('data/osm-paths')]), 'cycle');

// SRTM tiles: one degree square, 3601 x 3601 big-endian heights, north row first, named by their south-west corner.
const SIDE = 3601;
const held = new Map<string, GridElevation | null>();
const heightM = (lat: number, lon: number): number | undefined => {
  const south = Math.floor(lat), west = Math.floor(lon);
  const name = `${south < 0 ? 'S' : 'N'}${String(Math.abs(south)).padStart(2, '0')}${west < 0 ? 'W' : 'E'}${String(Math.abs(west)).padStart(3, '0')}`;
  let tile = held.get(name);
  if (tile === undefined) {
    const file = `data/elevation/${name}.hgt.gz`;
    tile = null;
    if (existsSync(file)) {
      const raw = gunzipSync(readFileSync(file));
      const heights = new Int16Array(SIDE * SIDE);
      for (let i = 0; i < heights.length; i++) heights[i] = raw.readInt16BE(i * 2);
      tile = new GridElevation({ northLat: south + 1, westLon: west, cellDeg: 1 / (SIDE - 1), cols: SIDE, rows: SIDE, heights, noData: -32768 });
    }
    held.set(name, tile);
  }
  return tile?.heightM(lat, lon);
};
if (existsSync('data/elevation')) {
  const found = addHeights(g, heightM);
  console.log(`heights for ${((100 * found) / g.latE7.length).toFixed(1)}% of nodes`);
  if (found < g.latE7.length * 0.95) { console.error('Height tiles are missing. Run: npm run fetch-elevation'); process.exit(1); }
} else console.log('No data/elevation: hills will not be counted. Run: npm run fetch-elevation');

const bytes = encodeRoadGraph(g);
writeFileSync('data/cyclegraph.bin', bytes);
console.log(`data/cyclegraph.bin: ${(bytes.length / 1e6).toFixed(1)} MB, ${g.latE7.length} nodes, ${g.wayId.length} ways`);
