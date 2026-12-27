/**
 * Prints what the planner would say for one walk, from the real walk graph (v84). It answers the "tell me if you want a
 * script" checks in scripts/pending-tests.sh: are landmarks found, where, and how do the instructions read.
 *   npm run walk-guidance -- --from -33.8830,151.2060 --to -33.8688,151.2093 [--graph data/walkgraph.bin]
 * Coordinates are "lat,lon" (copy them from a map). Prints the length, each manoeuvre as it would be said at the
 * "prepare" stage, then the raw landmarks, crossings, junction counts and street stretches the words came from.
 */
import { readFileSync } from 'node:fs';
import { WalkRouter, deserializeWalkGraph, type LatLon } from '@transit/engine';
import {
  attachStreets, buildManoeuvres, crossingFeatures, instructionFor, junctionFeatures, landmarkFeatures, streetSpans,
} from '@transit/app-core';

const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const point = (name: string): LatLon => {
  const v = arg(name);
  const m = v?.match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
  if (!m) { console.error(`Give --${name} as "lat,lon", for example --${name} -33.8830,151.2060`); process.exit(1); }
  return { lat: Number(m[1]), lon: Number(m[2]) };
};
const file = arg('graph') ?? 'data/walkgraph.bin';
const from = point('from'), to = point('to');

const bytes = readFileSync(file);
const graph = deserializeWalkGraph(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
const router = new WalkRouter(graph);
const walk = router.walk(from, to);
if (!walk) { console.error('No walk found between those points (too far from a footpath, or not connected).'); process.exit(2); }

const features = [...junctionFeatures(walk.junctions), ...crossingFeatures(walk.crossings), ...landmarkFeatures(walk.landmarks)];
const ms = attachStreets(buildManoeuvres(walk.path, features), streetSpans(walk.streets));

console.log(`Walk: ${Math.round(walk.distanceM)} m, ${walk.path.length} points\n`);
console.log('Instructions (the "prepare" stage):');
ms.forEach((m, i) => {
  const text = instructionFor(m, 'prepare', { next: ms[i + 1] }).text;
  console.log(`  ${String(Math.round(m.alongM)).padStart(5)} m  ${text}`);
});
const row = (label: string, items: string[]) => {
  console.log(`\n${label} (${items.length}):`);
  for (const t of items) console.log(`  ${t}`);
};
row('Landmarks', walk.landmarks.map((l) => `${String(Math.round(l.alongM)).padStart(5)} m  ${l.kind}  ${l.name ?? '(no name)'}  ${Math.round(l.offM)} m off${l.node === undefined ? '  [point]' : ''}`));
row('Mapped crossings', walk.crossings.map((c) => `${String(Math.round(c.alongM)).padStart(5)} m  ${c.kind}${c.slip ? '  [slip lane]' : ''}`));
row('Unmarked road crossings', walk.implicitCrossings.map((c) => `${String(Math.round(c.alongM)).padStart(5)} m  ${c.roadClass}${c.slip ? '  [slip lane]' : ''}`));
row('On a road with no footpath (its own tags)', walk.noFootpath.map((s) => `${String(Math.round(s.fromM)).padStart(5)} to ${Math.round(s.toM)} m`));
row('Shared with cyclists', walk.sharedPaths.map((s) => `${String(Math.round(s.fromM)).padStart(5)} to ${Math.round(s.toM)} m`));
row('Streets', walk.streets.map((s) => `${String(Math.round(s.fromM)).padStart(5)} to ${Math.round(s.toM)} m  ${s.name ?? '(no name)'}  ${s.roadClass}`));
