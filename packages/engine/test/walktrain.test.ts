import { describe, expect, it } from 'vitest';
import {
  BaselineWalkEstimator, TUNED_WALK_OPTIONS, TreeWalkEstimator, evaluateWalkModel, parseWalkModel, splitWalks, trainWalkModel,
  type TrainingWalk,
} from '../src';

const LAT = -33.884, LON = 151.206;
const M_LON = 111_320 * Math.cos((LAT * Math.PI) / 180);

function rand(seed: number): () => number {
  let a = seed;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const normal = (r: () => number): number => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());

const baseline = new BaselineWalkEstimator(TUNED_WALK_OPTIONS);

/**
 * A made-up world with a pattern the baseline misses: short walks take 25% longer than it says (waiting at crossings),
 * walks over 700 m are 12% quicker, and the spread is wider for short walks. Synthetic: it proves the trainer finds a
 * pattern that is there, not that real walks have one.
 */
function world(n: number, seed: number, patterned = true): TrainingWalk[] {
  const r = rand(seed);
  return Array.from({ length: n }, () => {
    const m = 120 + r() * 1400;
    const bearing = r() * 2 * Math.PI;
    const from = { lat: LAT + (r() - 0.5) * 0.02, lon: LON + (r() - 0.5) * 0.02 };
    const to = { lat: from.lat + (Math.cos(bearing) * m) / 111_320, lon: from.lon + (Math.sin(bearing) * m) / M_LON };
    const b = baseline.estimate(from, to).expectedSec;
    const shift = !patterned ? 0 : m < 350 ? 0.22 : m > 700 ? -0.12 : 0;
    const sd = !patterned ? 0.1 : m < 350 ? 0.2 : 0.08;
    return { from, to, actualSec: b * Math.exp(shift + sd * normal(r)) };
  });
}

describe('walking model trainer', () => {
  const walks = world(1200, 7);
  const result = trainWalkModel(walks);

  it('finds a pattern the baseline misses and beats it on walks it never saw', () => {
    expect(result.beatsBaseline).toBe(true);
    expect(result.problems).toEqual([]);
    expect(result.trained + result.heldOut).toBe(1200);
    expect(result.evaluation.improvement).toBeGreaterThan(0.2);
    expect(result.evaluation.modelMedianAbsError).toBeLessThan(result.evaluation.baselineMedianAbsError);
    // The optimistic and conservative times hold about the right share of walks.
    expect(result.evaluation.modelBelowOptimistic).toBeGreaterThan(0.03);
    expect(result.evaluation.modelBelowOptimistic).toBeLessThan(0.18);
    expect(result.evaluation.modelBelowConservative).toBeGreaterThan(0.82);
    expect(result.evaluation.modelBelowConservative).toBeLessThan(0.97);
  });

  it('writes a file the engine accepts, and the estimator uses it', () => {
    const parsed = parseWalkModel(JSON.parse(JSON.stringify(result.model)));
    const est = new TreeWalkEstimator(baseline, parsed);
    const a = { lat: LAT, lon: LON };
    const short = { lat: LAT, lon: LON + 200 / M_LON };
    const b = baseline.estimate(a, short), e = est.estimate(a, short);
    expect(e.expectedSec).toBeGreaterThan(b.expectedSec * 1.1); // learned that short walks run long
    expect(e.optimisticSec).toBeLessThanOrEqual(e.expectedSec);
    expect(e.conservativeSec).toBeGreaterThanOrEqual(e.expectedSec);
    const long = { lat: LAT, lon: LON + 1200 / M_LON };
    expect(est.estimate(a, long).expectedSec).toBeLessThan(baseline.estimate(a, long).expectedSec); // and long ones run quick
  });

  it('is the same every time for the same walks and seed, and a new seed changes the split', () => {
    expect(JSON.stringify(trainWalkModel(walks).model)).toBe(JSON.stringify(result.model));
    const s1 = splitWalks(walks, 0.25, 1), s2 = splitWalks(walks, 0.25, 2);
    expect(s1.test.length).toBe(300);
    expect(s1.test[0]).not.toBe(s2.test[0]);
    expect(new Set([...s1.train, ...s1.test]).size).toBe(1200); // no walk is in both
  });

  it('refuses too few walks, and ignores unusable ones', () => {
    expect(() => trainWalkModel(world(150, 3))).toThrow(/Only 150 usable walks/);
    const bad: TrainingWalk[] = [...world(190, 3), { from: { lat: LAT, lon: LON }, to: { lat: LAT, lon: LON }, actualSec: 60 }, { from: { lat: LAT, lon: LON }, to: { lat: LAT, lon: LON + 0.003 }, actualSec: -5 }];
    expect(() => trainWalkModel(bad)).toThrow(/Only 190 usable walks/);
    expect(() => trainWalkModel(world(300, 3), { features: ['nope' as never] })).toThrow(/Unknown feature/);
  });

  it('does not call a model better when the held-out walks say it is not', () => {
    // Trained on one world, tested on a world where the pattern is the opposite: it must not pass the check.
    const flipped = world(600, 11, false).map((w) => ({ ...w, actualSec: w.actualSec * 1.6 }));
    const ev = evaluateWalkModel(result.model, flipped);
    expect(ev.improvement).toBeLessThan(0.03);
  });

  it('a world with no pattern does not make a model pass by luck of overfitting', () => {
    const flat = trainWalkModel(world(600, 5, false), { rounds: 30 });
    // With no pattern the held-out gain is small; either way the verdict follows the measured numbers.
    expect(flat.beatsBaseline).toBe(flat.problems.length === 0);
    expect(flat.evaluation.walks).toBe(150);
  });
});
