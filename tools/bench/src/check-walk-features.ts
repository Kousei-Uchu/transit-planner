/**
 * X8: what the feature-boosted walk estimate does on real stops, before anything is fitted or switched on.
 *   npm run check-walk-features [-- --graph data/walkgraph.bin --timetable data/timetable.bin --pairs 400]
 * For stop pairs 100 to 600 m apart inside the graph's area it prints how many walks the graph could route, the share of
 * walks that hit the 0.6 / 2.5 x clamp, the median and spread of each feature's seconds (path, steps, crossings), the ratio of
 * boosted time to baseline time, and the biggest changes. It judges nothing: there is no elevation here, and whether the
 * boost is closer to real walking needs real walk times (npm run fit-walk-features).
 */
import { readFileSync } from 'node:fs';
import {
  BaselineWalkEstimator, FeaturedWalkEstimator, TUNED_WALK_OPTIONS, WalkRouter, decodeTimetable, deserializeWalkGraph, haversineMeters,
} from '@transit/engine';

const arg = (name: string, def: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : def;
};
const graph = deserializeWalkGraph(new Uint8Array(readFileSync(arg('graph', 'data/walkgraph.bin'))));
const timetable = decodeTimetable(new Uint8Array(readFileSync(arg('timetable', 'data/timetable.bin'))));
const pairsWanted = Number(arg('pairs', '400'));
const est = new FeaturedWalkEstimator(new WalkRouter(graph));
const base = new BaselineWalkEstimator(TUNED_WALK_OPTIONS);
console.log(`Graph: ${graph.nodeCount} nodes. Crossing kinds in file: ${graph.crossing ? 'yes' : 'NO (rebuild the graph; crossings will count as zero)'}.`);

let minLat = 90, maxLat = -90, minLon = 180, maxLon = -180;
for (let i = 0; i < graph.nodeCount; i++) {
  if (!graph.main[i]) continue;
  const la = graph.latMicro[i]! / 1e6, lo = graph.lonMicro[i]! / 1e6;
  if (la < minLat) minLat = la; if (la > maxLat) maxLat = la; if (lo < minLon) minLon = lo; if (lo > maxLon) maxLon = lo;
}
const stopsIn = timetable.stops.filter((p) => p.lat > minLat + 0.002 && p.lat < maxLat - 0.002 && p.lon > minLon + 0.002 && p.lon < maxLon - 0.002);
if (stopsIn.length < 20) { console.error('Too few stops inside the graph area to compare.'); process.exit(2); }

let seed = 12345;
const rnd = (): number => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
interface Row { a: string; b: string; straight: number; base: number; boosted: number; path: number; steps: number; crossings: number; clamped: boolean }
const rows: Row[] = [];
let tried = 0, unrouted = 0;
for (; rows.length < pairsWanted && tried < pairsWanted * 200; tried++) {
  const a = stopsIn[Math.floor(rnd() * stopsIn.length)]!, b = stopsIn[Math.floor(rnd() * stopsIn.length)]!;
  const d = haversineMeters(a, b);
  if (d < 100 || d > 600) continue;
  const f = est.features(a, b);
  if (!f) { unrouted++; continue; }
  const x = base.estimate(a, b).expectedSec, y = est.estimate(a, b).expectedSec;
  rows.push({ a: a.name, b: b.name, straight: d, base: x, boosted: y, path: f.path, steps: f.steps, crossings: f.crossings, clamped: y <= Math.round(x * 0.6) || y >= Math.round(x * 2.5) });
}
console.log(`\n${rows.length} pairs routed, ${unrouted} could not be routed by the graph (baseline used).`);
if (!rows.length) process.exit(0);
const q = (xs: number[], p: number): number => [...xs].sort((m, n) => m - n)[Math.floor(p * (xs.length - 1))] ?? NaN;
const line = (label: string, xs: number[], unit: string): void => console.log(`${label}: p10 ${q(xs, 0.1).toFixed(1)}  median ${q(xs, 0.5).toFixed(1)}  p90 ${q(xs, 0.9).toFixed(1)} ${unit}`);
line('path correction', rows.map((r) => r.path), 's');
line('steps correction', rows.map((r) => r.steps), 's');
line('crossings correction', rows.map((r) => r.crossings), 's');
line('boosted / baseline', rows.map((r) => r.boosted / r.base), 'x');
console.log(`Walks with steps on the path: ${rows.filter((r) => r.steps > 0).length}. Walks at the clamp: ${rows.filter((r) => r.clamped).length}.`);
console.log('\nBiggest changes (boosted vs baseline):');
for (const r of [...rows].sort((m, n) => Math.abs(n.boosted - n.base) - Math.abs(m.boosted - m.base)).slice(0, 8)) {
  console.log(`  ${Math.round(r.straight)} m straight: ${r.boosted}s vs ${r.base}s (path ${r.path.toFixed(0)}, steps ${r.steps.toFixed(0)}, crossings ${r.crossings.toFixed(0)})   ${r.a} -> ${r.b}`);
}
