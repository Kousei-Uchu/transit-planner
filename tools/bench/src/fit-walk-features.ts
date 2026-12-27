/**
 * X8: checks which OpenStreetMap features earn a place in the walking estimate, on walks with a known time.
 *   npm run fit-walk-features -- --walks data/walks.csv [--graph data/walkgraph.bin] [--min 60]
 * The walks file is CSV with a header: fromLat,fromLon,toLat,toLon,actualSec. actualSec should be what the walk really took
 * (your own recorded walks), or the TfNSW Trip Planner's figure with the risk that the model is fitted to its answers.
 * Prints the features kept, the weights, and the held-out error with and without them. It changes nothing: copy the weights
 * into the FeaturedWalkEstimator options only if the improvement is real. Needs data not in the repository.
 */
import { readFileSync } from 'node:fs';
import {
  BaselineWalkEstimator, FeaturedWalkEstimator, TUNED_WALK_OPTIONS, WalkRouter, deserializeWalkGraph, fitFeatureWeights, type FeatureSample,
} from '@transit/engine';

const arg = (name: string, def: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : def;
};
const walksPath = arg('walks', 'data/walks.csv');
const lines = readFileSync(walksPath, 'utf8').split(/\r?\n/).filter((l) => l.trim());
if (!/^fromLat,fromLon,toLat,toLon,actualSec/i.test(lines[0] ?? '')) { console.error('Expected the header fromLat,fromLon,toLat,toLon,actualSec'); process.exit(2); }
const router = new WalkRouter(deserializeWalkGraph(new Uint8Array(readFileSync(arg('graph', 'data/walkgraph.bin')))));
const est = new FeaturedWalkEstimator(router);
const base = new BaselineWalkEstimator(TUNED_WALK_OPTIONS);
const samples: FeatureSample[] = [];
let unrouted = 0;
for (const line of lines.slice(1)) {
  const [a, b, c, d, t] = line.split(',').map(Number);
  if ([a, b, c, d, t].some((x) => x === undefined || !Number.isFinite(x))) continue;
  const from = { lat: a!, lon: b! }, to = { lat: c!, lon: d! };
  const f = est.features(from, to);
  if (!f) { unrouted++; continue; }
  samples.push({ features: f, baselineSec: base.estimate(from, to).expectedSec, actualSec: t! });
}
console.log(`${samples.length} walks routed, ${unrouted} not routed (left out).`);
try {
  const r = fitFeatureWeights(samples, { minSamples: Number(arg('min', '60')) });
  console.log(`Kept: ${r.kept.join(', ') || 'none'}`);
  console.log('Weights:', JSON.stringify(Object.fromEntries(Object.entries(r.weights).map(([k, v]) => [k, Number(v.toFixed(2))]))));
  console.log(`Held-out error (${r.heldOut} walks): baseline ${r.baselineError.toFixed(1)} s, with features ${r.fittedError.toFixed(1)} s (${(100 * r.improvement).toFixed(1)}% better)`);
  if (!r.kept.length) console.log('No feature improved on the baseline: keep the baseline for planning.');
} catch (e) { console.error((e as Error).message); process.exit(2); }
