import { readFileSync, writeFileSync } from 'node:fs';
import { parseWalkModel, trainWalkModel, type TrainingWalk } from '@transit/engine';

/**
 * Trains the population walking model from a file of real walks and writes the model file the app reads
 * (docs/walking-prediction.md section 6 and 11). Runs on a computer, never on the phone.
 *
 *   npm run train-walk-model -- walks.json model.json [--seed N] [--rounds N] [--depth N]
 *
 * walks.json: a list of { fromLat, fromLon, toLat, toLon, actualSec }. The model is written only when it beats the
 * baseline on walks held back from training; otherwise the reasons are printed and nothing is written (exit code 1).
 */
function main(): void {
  const args = process.argv.slice(2);
  const files = args.filter((a, i) => !a.startsWith('--') && !(args[i - 1] ?? '').startsWith('--'));
  const flag = (name: string): number | undefined => {
    const i = args.indexOf(`--${name}`);
    if (i < 0) return undefined;
    const v = Number(args[i + 1]);
    if (!Number.isFinite(v)) throw new Error(`--${name} needs a number`);
    return v;
  };
  const [input, output] = files;
  if (!input || !output) {
    console.error('Usage: npm run train-walk-model -- walks.json model.json [--seed N] [--rounds N] [--depth N]');
    process.exit(2);
  }
  const raw = JSON.parse(readFileSync(input, 'utf8')) as unknown;
  if (!Array.isArray(raw)) throw new Error('walks.json must be a list of walks');
  const num = (v: unknown, what: string, i: number): number => {
    if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`Walk ${i}: ${what} is not a number`);
    return v;
  };
  const walks: TrainingWalk[] = raw.map((w: Record<string, unknown>, i) => ({
    from: { lat: num(w.fromLat, 'fromLat', i), lon: num(w.fromLon, 'fromLon', i) },
    to: { lat: num(w.toLat, 'toLat', i), lon: num(w.toLon, 'toLon', i) },
    actualSec: num(w.actualSec, 'actualSec', i),
  }));
  const seed = flag('seed'), rounds = flag('rounds'), depth = flag('depth');
  const result = trainWalkModel(walks, { ...(seed !== undefined ? { seed } : {}), ...(rounds !== undefined ? { rounds } : {}), ...(depth !== undefined ? { maxDepth: depth } : {}) });
  const e = result.evaluation;
  const pct = (x: number): string => `${(x * 100).toFixed(1)}%`;
  console.log(`Trained on ${result.trained} walks, tested on ${result.heldOut} it had not seen.`);
  console.log(`Loss (log ratio, lower is better): baseline ${e.baselineLoss.toFixed(4)}, model ${e.modelLoss.toFixed(4)}, improvement ${pct(e.improvement)}.`);
  console.log(`Median error of the expected time: baseline ${pct(e.baselineMedianAbsError)}, model ${pct(e.modelMedianAbsError)} (log ratio).`);
  console.log(`Walks quicker than the optimistic time (nominal 10%): baseline ${pct(e.baselineBelowOptimistic)}, model ${pct(e.modelBelowOptimistic)}.`);
  console.log(`Walks quicker than the conservative time (nominal 90%): baseline ${pct(e.baselineBelowConservative)}, model ${pct(e.modelBelowConservative)}.`);
  if (!result.beatsBaseline) {
    console.log('NOT WRITTEN. The model does not beat the baseline on held-out walks:');
    for (const p of result.problems) console.log(`  - ${p}`);
    process.exit(1);
  }
  writeFileSync(output, JSON.stringify(parseWalkModel(result.model)));
  console.log(`Wrote ${output}. It still has to be bundled with the app and the web app, and a first real walk run against it.`);
}

main();
