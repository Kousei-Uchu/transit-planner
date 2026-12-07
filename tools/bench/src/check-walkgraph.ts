/**
 * Compares the pedestrian graph with the walking estimates the engine uses today, on real stops.
 *   npm run check-walkgraph [-- --graph data/walkgraph.bin --timetable data/timetable.bin --pairs 400]
 * Prints how often the graph answered, the ratio of graph time to baseline time, the biggest disagreements, and a few
 * named walks you can check on a map. It judges nothing: the numbers have to be compared with the TfNSW Trip Planner
 * (compare-tp) before the app uses the graph.
 */
import { readFileSync } from 'node:fs';
import {
  BaselineWalkEstimator, GraphWalkEstimator, TUNED_WALK_OPTIONS, WalkRouter, decodeTimetable, deserializeWalkGraph, haversineMeters,
} from '@transit/engine';

const arg = (name: string, def: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : def;
};
const graph = deserializeWalkGraph(new Uint8Array(readFileSync(arg('graph', 'data/walkgraph.bin'))));
const timetable = decodeTimetable(new Uint8Array(readFileSync(arg('timetable', 'data/timetable.bin'))));
const pairsWanted = Number(arg('pairs', '400'));
const router = new WalkRouter(graph);
const base = new BaselineWalkEstimator(TUNED_WALK_OPTIONS);
// Fallback is the same tuned baseline the engine uses today, so fallbacks match the current numbers exactly.
const est = new GraphWalkEstimator(router, base);
console.log(`Graph: ${graph.nodeCount} nodes, ${graph.targets.length} edges. Timetable: ${timetable.stops.length} stops.`);

// Only stops inside the area the graph covers (a small test download covers a small box).
let minLat = 90, maxLat = -90, minLon = 180, maxLon = -180;
for (let i = 0; i < graph.nodeCount; i++) {
  if (!graph.main[i]) continue;
  const la = graph.latMicro[i]! / 1e6, lo = graph.lonMicro[i]! / 1e6;
  if (la < minLat) minLat = la; if (la > maxLat) maxLat = la; if (lo < minLon) minLon = lo; if (lo > maxLon) maxLon = lo;
}
const inside = (p: { lat: number; lon: number }): boolean => p.lat > minLat + 0.002 && p.lat < maxLat - 0.002 && p.lon > minLon + 0.002 && p.lon < maxLon - 0.002;
const stopsIn = timetable.stops.filter(inside);
console.log(`Graph covers lat ${minLat.toFixed(3)}..${maxLat.toFixed(3)}, lon ${minLon.toFixed(3)}..${maxLon.toFixed(3)}: ${stopsIn.length} stops inside.`);
if (stopsIn.length < 20) { console.error('Too few stops inside the graph area to compare.'); process.exit(2); }

// Deterministic pseudo-random stop pairs 100 to 600 m apart.
let seed = 12345;
const rnd = (): number => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const rows: { a: string; b: string; straight: number; g: number; b0: number; gd: number }[] = [];
for (let tries = 0; rows.length < pairsWanted && tries < pairsWanted * 200; tries++) {
  const a = stopsIn[Math.floor(rnd() * stopsIn.length)]!;
  const b = stopsIn[Math.floor(rnd() * stopsIn.length)]!;
  const d = haversineMeters(a, b);
  if (d < 100 || d > 600) continue;
  const g = est.estimate(a, b);
  const x = base.estimate(a, b);
  if (g.confidence < 0.5) continue; // fallback answer: nothing to compare
  rows.push({ a: a.name, b: b.name, straight: d, g: g.expectedSec, b0: x.expectedSec, gd: g.distanceM });
}
const total = est.counts.routed + est.counts.fallback;
console.log(`\n${rows.length} stop pairs 100 to 600 m apart (routed pairs are compared below): graph answered ${est.counts.routed} (${((100 * est.counts.routed) / Math.max(1, total)).toFixed(0)}%), fell back to baseline ${est.counts.fallback}`);
console.log(`  fallback reasons: no path within ${router.snapRadiusM} m of an end ${est.counts.noSnap}, no route ${est.counts.noRoute}, route too winding ${est.counts.tooLong}`);
const ratios = rows.map((r) => r.g / r.b0).sort((x, y) => x - y);
const q = (p: number): number => ratios[Math.floor(p * (ratios.length - 1))] ?? NaN;
console.log(`graph time / current baseline time: p10 ${q(0.1).toFixed(2)}  median ${q(0.5).toFixed(2)}  p90 ${q(0.9).toFixed(2)}`);
const detours = rows.map((r) => r.gd / r.straight).sort((x, y) => x - y);
console.log(`graph path / straight line: median ${detours[Math.floor(detours.length / 2)]?.toFixed(2)} (baseline assumes 1.30)`);
console.log('\nBiggest disagreements (graph vs current baseline):');
for (const r of [...rows].sort((x, y) => Math.abs(y.g - y.b0) - Math.abs(x.g - x.b0)).slice(0, 8)) {
  console.log(`  ${Math.round(r.straight)} m straight: graph ${r.g}s (${Math.round(r.gd)} m) vs baseline ${r.b0}s   ${r.a} -> ${r.b}`);
}

// Named walks to look at on a map.
const find = (needle: string) => timetable.stops.find((s) => s.name.toLowerCase().includes(needle));
console.log('\nNamed walks:');
for (const [x, y] of [['central station platform 1', 'central station platform 24'], ['town hall station platform 1', 'town hall, park st, stand k'], ['parramatta station platform 1', 'parramatta station, stand b2']] as const) {
  const a = find(x), b = find(y);
  if (!a || !b) { console.log(`  (stop not found: ${!a ? x : y})`); continue; }
  const g = est.estimate(a, b), s = base.estimate(a, b);
  const dg = router.diagnose(a, b);
  console.log(`  ${a.name} -> ${b.name}: ${g.confidence >= 0.5 ? 'graph' : 'FALLBACK'} ${g.expectedSec}s / ${g.distanceM} m, baseline ${s.expectedSec}s / ${s.distanceM} m [${dg.reason}, snap ${Math.round(dg.snapFromM ?? -1)} m / ${Math.round(dg.snapToM ?? -1)} m]`);
}
