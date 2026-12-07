/**
 * Builds data/walkgraph.bin from the Overpass tiles in data/osm (scripts/fetch-osm.sh).
 *   npm run build-walkgraph [-- --in data/osm --out data/walkgraph.bin]
 * Needs several GB of memory for all of Sydney: the npm script sets --max-old-space-size.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildWalkGraph, serializeWalkGraph, type OsmElement } from '@transit/engine';

const arg = (name: string, def: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : def;
};
const dir = arg('in', 'data/osm');
const out = arg('out', 'data/walkgraph.bin');
const files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
if (files.length === 0) { console.error(`No .json tiles in ${dir}. Run: bash scripts/fetch-osm.sh`); process.exit(1); }

function* elements(): Generator<OsmElement> {
  for (const f of files) {
    const j = JSON.parse(readFileSync(join(dir, f), 'utf8')) as { elements?: OsmElement[] };
    if (!Array.isArray(j.elements)) { console.error(`Skipping ${f}: no elements array`); continue; }
    // Nodes of a tile first, then its ways, so a way never precedes the nodes it needs within the build's own pass.
    yield* j.elements;
  }
}
const t0 = Date.now();
const { graph, stats } = buildWalkGraph(elements());
const bytes = serializeWalkGraph(graph);
writeFileSync(out, bytes);
console.log(`${files.length} tiles -> ${stats.ways} walkable ways, ${stats.nodes} nodes, ${stats.edges} directed edges`);
console.log(`${stats.mainNodes} nodes in the main network; ${stats.droppedSmallPieces} small disconnected pieces ignored for snapping`);
console.log(`Wrote ${out}: ${(bytes.length / 1e6).toFixed(1)} MB in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
if (stats.nodes < 1000) { console.error('Very few nodes: the tiles look empty or the wrong area.'); process.exit(2); }
