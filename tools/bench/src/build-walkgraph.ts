/**
 * Builds data/walkgraph.bin from the Overpass tiles in data/osm (scripts/fetch-osm.sh).
 *   npm run build-walkgraph [-- --in data/osm --landmarks data/osm-landmarks --out data/walkgraph.bin]
 * Landmark tiles (scripts/fetch-landmarks.sh, v83) are read when the folder exists: parks, public buildings, lone entrances.
 * Needs several GB of memory for all of Sydney: the npm script sets --max-old-space-size.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildWalkGraph, serializeWalkGraph, type OsmElement, type OsmLandmarkElement } from '@transit/engine';

const arg = (name: string, def: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : def;
};
const dir = arg('in', 'data/osm');
const out = arg('out', 'data/walkgraph.bin');
const lmDir = arg('landmarks', 'data/osm-landmarks');
const buswayDir = arg('busways', 'data/osm-busways');
const buswayFiles = existsSync(buswayDir) ? readdirSync(buswayDir).filter((f) => f.endsWith('.json')).sort() : [];
const lmFiles = existsSync(lmDir) ? readdirSync(lmDir).filter((f) => f.endsWith('.json')).sort() : [];
const files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
if (files.length === 0) { console.error(`No .json tiles in ${dir}. Run: bash scripts/fetch-osm.sh`); process.exit(1); }

function* elements(): Generator<OsmElement> {
  for (const f of files) {
    const j = JSON.parse(readFileSync(join(dir, f), 'utf8')) as { elements?: OsmElement[] };
    if (!Array.isArray(j.elements)) { console.error(`Skipping ${f}: no elements array`); continue; }
    // Nodes of a tile first, then its ways, so a way never precedes the nodes it needs within the build's own pass.
    yield* j.elements;
  }
  // Busways (scripts/fetch-busways.sh, v86): not walkable, but a footpath node on one is a busway crossing.
  for (const f of buswayFiles) {
    const j = JSON.parse(readFileSync(join(buswayDir, f), 'utf8')) as { elements?: OsmElement[] };
    if (Array.isArray(j.elements)) yield* j.elements;
  }
}
function* landmarkElements(): Generator<OsmLandmarkElement> {
  for (const f of lmFiles) {
    const j = JSON.parse(readFileSync(join(lmDir, f), 'utf8')) as { elements?: OsmLandmarkElement[] };
    if (!Array.isArray(j.elements)) { console.error(`Skipping ${f}: no elements array`); continue; }
    yield* j.elements;
  }
}
const t0 = Date.now();
const { graph, stats } = buildWalkGraph(elements(), landmarkElements());
const bytes = serializeWalkGraph(graph);
writeFileSync(out, bytes);
console.log(`${files.length} tiles -> ${stats.ways} walkable ways, ${stats.nodes} nodes, ${stats.edges} directed edges`);
console.log(`${stats.mainNodes} nodes in the main network; ${stats.droppedSmallPieces} small disconnected pieces ignored for snapping`);
const kinds = Object.entries(stats.crossings ?? {}).map(([k, v]) => `${v} ${k}`).join(', ');
console.log(`Mapped crossings (nodes on a walkable way): ${kinds || 'none found'}${buswayFiles.length === 0 ? ' (no busway file: run bash scripts/fetch-busways.sh for busway crossings)' : ''}`);
const classes = Object.entries(stats.roadClasses ?? {}).filter(([, v]) => v > 0).map(([k, v]) => `${v} ${k}`).join(', ');
console.log(`Edges by road class (each way once): ${classes || 'none'}`);
console.log(`Grade-separated edges: ${stats.gradeSeparated?.bridge ?? 0} bridge, ${stats.gradeSeparated?.tunnel ?? 0} tunnel`);
console.log(`Street names: ${stats.streetNames?.distinct ?? 0} distinct, on ${((stats.streetNames?.namedEdgeShare ?? 0) * 100).toFixed(0)}% of edges`);
console.log(`Footpath edges named from the road beside them: ${stats.beside?.edges ?? 0} (${((stats.beside?.shareOfUnnamedPaths ?? 0) * 100).toFixed(0)}% of unnamed footpath edges)`);
const lm = stats.landmarks;
console.log(`Landmarks on walkable ways: ${Object.entries(lm?.byKind ?? {}).map(([k, v]) => `${v} ${k}`).join(', ') || 'none found'} (${lm?.named ?? 0} with a name)`);
const pl = stats.pointLandmarks;
console.log(`Landmarks from ${lmFiles.length} landmark tiles: ${Object.entries(pl?.byKind ?? {}).map(([k, v]) => `${v} ${k}`).join(', ') || 'none'} (${pl?.points ?? 0} points)${lmFiles.length === 0 ? ' - run: bash scripts/fetch-landmarks.sh' : ''}`);
console.log(`Wrote ${out}: ${(bytes.length / 1e6).toFixed(1)} MB in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
if (stats.nodes < 1000) { console.error('Very few nodes: the tiles look empty or the wrong area.'); process.exit(2); }
