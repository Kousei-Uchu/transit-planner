import { haversineMeters } from './geo';
import type { LatLon, WalkEstimate } from './types';
import { BaselineWalkEstimator, TUNED_WALK_OPTIONS, type WalkEstimator } from './walking';
import { WALK_FEATURES, evaluateTarget, walkFeatureRow, type QuantileTarget, type QuantileWalkModel, type TreeNode, type WalkFeature } from './walkmodel';

/**
 * Trains the population walking model (docs/walking-prediction.md section 6): gradient-boosted quantile trees that predict
 * the natural log of (actual walking time / baseline expected time) at the 10th, 50th and 90th percentile, written in the
 * file format `parseWalkModel` reads. Plain TypeScript, no dependency, deterministic for a given seed. Runs offline on a
 * computer (`npm run train-walk-model`), never on the phone.
 *
 * Trees are grown on the sign of the pinball-loss gradient and each leaf then holds the q-quantile of the residuals that
 * reach it (LightGBM's leaf renewal), so every leaf is itself a quantile estimate.
 */

/** One walk the person (or a data set) really did. */
export interface TrainingWalk {
  from: LatLon;
  to: LatLon;
  /** Seconds the walk really took. */
  actualSec: number;
}

export interface TrainOptions {
  features: WalkFeature[];
  /** The estimator the model corrects: the same one it will sit on top of in the app. */
  baseline: WalkEstimator;
  rounds: number;
  learningRate: number;
  maxDepth: number;
  minLeaf: number;
  /** Candidate split points per feature. */
  bins: number;
  /** Fewer walks than this is refused: a plain pace factor does as well (docs/walking-prediction.md section 6). */
  minWalks: number;
  /** Share of walks held back to test on. */
  testShare: number;
  seed: number;
  /** The model must improve the pinball loss by at least this share on the held-out walks. */
  minImprovement: number;
  /** The held-out share of walks below the optimistic (nominal 0.1) and the conservative (nominal 0.9) time may be this far from nominal. */
  coverageTolerance: number;
}

export const DEFAULT_TRAIN_OPTIONS: TrainOptions = {
  features: ['logStraightM', 'baselineExpectedSec', 'fromLat', 'fromLon', 'toLat', 'toLon'],
  baseline: new BaselineWalkEstimator(TUNED_WALK_OPTIONS),
  rounds: 60, learningRate: 0.1, maxDepth: 3, minLeaf: 15, bins: 24, minWalks: 200, testShare: 0.25, seed: 1,
  minImprovement: 0.03, coverageTolerance: 0.08,
};

const QUANTILES = { optimistic: 0.1, expected: 0.5, conservative: 0.9 } as const;
type Name = keyof typeof QUANTILES;

export interface ModelEvaluation {
  walks: number;
  /** Mean pinball loss over the three quantiles, in log ratio units. Lower is better. */
  baselineLoss: number;
  modelLoss: number;
  /** (baseline - model) / baseline. */
  improvement: number;
  /** Share of walks that took less than the optimistic time, and less than the conservative time. Nominal 0.1 and 0.9. */
  modelBelowOptimistic: number;
  modelBelowConservative: number;
  baselineBelowOptimistic: number;
  baselineBelowConservative: number;
  /** Median absolute error of the expected time, in log ratio units. */
  baselineMedianAbsError: number;
  modelMedianAbsError: number;
}

export interface TrainResult {
  model: QuantileWalkModel;
  trained: number;
  heldOut: number;
  evaluation: ModelEvaluation;
  /** True only when the model beats the baseline on walks it never saw, by the margin and coverage in the options. */
  beatsBaseline: boolean;
  /** Plain-language reasons it does not, when it does not. */
  problems: string[];
}

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A fixed shuffle, then the first `testShare` of walks held back. The same walks and seed always split the same way. */
export function splitWalks<T>(walks: readonly T[], testShare: number, seed: number): { train: T[]; test: T[] } {
  const order = walks.map((_, i) => i);
  const next = rng(seed);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  const nTest = Math.max(1, Math.round(walks.length * testShare));
  return { test: order.slice(0, nTest).map((i) => walks[i]!), train: order.slice(nTest).map((i) => walks[i]!) };
}

function quantileOf(values: number[], q: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

const pinball = (y: number, pred: number, q: number): number => (y >= pred ? q * (y - pred) : (1 - q) * (pred - y));

/** Candidate thresholds for one feature: midpoints between evenly spaced distinct values. */
function thresholds(column: number[], bins: number): number[] {
  const distinct = [...new Set(column)].sort((a, b) => a - b);
  if (distinct.length < 2) return [];
  const step = Math.max(1, Math.floor(distinct.length / bins));
  const out: number[] = [];
  for (let i = step; i < distinct.length; i += step) out.push((distinct[i - 1]! + distinct[i]!) / 2);
  return out;
}

/** One tree: grown on `g` (the gradient sign) by variance reduction, leaves holding `lr` times the q-quantile of the residuals. */
function growTree(rows: number[][], g: number[], resid: number[], q: number, o: TrainOptions, cands: number[][]): { nodes: TreeNode[] } {
  const nodes: TreeNode[] = [];
  const build = (idx: number[], depth: number): number => {
    const at = nodes.length;
    nodes.push({ v: 0 });
    const leaf = (): number => {
      nodes[at] = { v: o.learningRate * quantileOf(idx.map((i) => resid[i]!), q) };
      return at;
    };
    if (depth >= o.maxDepth || idx.length < 2 * o.minLeaf) return leaf();
    let sum = 0;
    for (const i of idx) sum += g[i]!;
    let best: { f: number; t: number; gain: number } | undefined;
    for (let f = 0; f < cands.length; f++) {
      for (const t of cands[f]!) {
        let ls = 0, ln = 0;
        for (const i of idx) if (rows[i]![f]! <= t) { ls += g[i]!; ln++; }
        const rn = idx.length - ln;
        if (ln < o.minLeaf || rn < o.minLeaf) continue;
        const gain = (ls * ls) / ln + ((sum - ls) * (sum - ls)) / rn;
        if (!best || gain > best.gain) best = { f, t, gain };
      }
    }
    if (!best || best.gain <= (sum * sum) / idx.length + 1e-12) return leaf();
    const left: number[] = [], right: number[] = [];
    for (const i of idx) (rows[i]![best.f]! <= best.t ? left : right).push(i);
    // Children are added after the parent, so every child index is later in the list, as `parseWalkModel` requires.
    const l = build(left, depth + 1);
    const r = build(right, depth + 1);
    nodes[at] = { f: best.f, t: best.t, l, r };
    return at;
  };
  build(rows.map((_, i) => i), 0);
  return { nodes };
}

function trainTarget(rows: number[][], y: number[], q: number, o: TrainOptions): QuantileTarget {
  const base = quantileOf(y, q);
  const target: QuantileTarget = { base, trees: [] };
  const pred = y.map(() => base);
  const cands = o.features.map((_, f) => thresholds(rows.map((r) => r[f]!), o.bins));
  for (let round = 0; round < o.rounds; round++) {
    const resid = y.map((v, i) => v - pred[i]!);
    const g = resid.map((r) => (r > 0 ? q : q - 1));
    const tree = growTree(rows, g, resid, q, o, cands);
    target.trees.push(tree);
    for (let i = 0; i < rows.length; i++) pred[i] = pred[i]! + evaluateTarget({ base: 0, trees: [tree] }, rows[i]!);
  }
  return target;
}

interface Prepared { rows: number[][]; y: number[]; baselines: WalkEstimate[] }

function prepare(walks: readonly TrainingWalk[], o: TrainOptions): Prepared {
  const rows: number[][] = [], y: number[] = [], baselines: WalkEstimate[] = [];
  for (const w of walks) {
    const b = o.baseline.estimate(w.from, w.to);
    // A walk the baseline puts at zero, or one with no usable time, teaches nothing (the estimator leaves zero walks alone).
    if (!(b.expectedSec > 0) || !(w.actualSec > 0) || !(haversineMeters(w.from, w.to) > 0)) continue;
    rows.push(walkFeatureRow(o.features, w.from, w.to, b));
    y.push(Math.log(w.actualSec / b.expectedSec));
    baselines.push(b);
  }
  return { rows, y, baselines };
}

const median = (v: number[]): number => quantileOf(v, 0.5);

/** How a model does on walks, against the baseline's own numbers. The model's three quantiles are put in order, as the estimator does. */
export function evaluateWalkModel(model: QuantileWalkModel, walks: readonly TrainingWalk[], options: Partial<TrainOptions> = {}): ModelEvaluation {
  const o = { ...DEFAULT_TRAIN_OPTIONS, ...options, features: model.features };
  const { rows, y, baselines } = prepare(walks, o);
  let bl = 0, ml = 0, mbo = 0, mbc = 0, bbo = 0, bbc = 0;
  const bErr: number[] = [], mErr: number[] = [];
  rows.forEach((row, i) => {
    const t = model.targets;
    const [lo, mid, hi] = [evaluateTarget(t.optimistic, row), evaluateTarget(t.expected, row), evaluateTarget(t.conservative, row)].sort((a, b) => a - b) as [number, number, number];
    const b = baselines[i]!;
    const blo = Math.log(b.optimisticSec / b.expectedSec), bhi = Math.log(b.conservativeSec / b.expectedSec);
    bl += pinball(y[i]!, blo, 0.1) + pinball(y[i]!, 0, 0.5) + pinball(y[i]!, bhi, 0.9);
    ml += pinball(y[i]!, lo, 0.1) + pinball(y[i]!, mid, 0.5) + pinball(y[i]!, hi, 0.9);
    if (y[i]! < lo) mbo++;
    if (y[i]! < hi) mbc++;
    if (y[i]! < blo) bbo++;
    if (y[i]! < bhi) bbc++;
    bErr.push(Math.abs(y[i]!));
    mErr.push(Math.abs(y[i]! - mid));
  });
  const n = Math.max(1, rows.length);
  return {
    walks: rows.length, baselineLoss: bl / (3 * n), modelLoss: ml / (3 * n), improvement: bl > 0 ? (bl - ml) / bl : 0,
    modelBelowOptimistic: mbo / n, modelBelowConservative: mbc / n, baselineBelowOptimistic: bbo / n, baselineBelowConservative: bbc / n,
    baselineMedianAbsError: median(bErr), modelMedianAbsError: median(mErr),
  };
}

/**
 * Trains on a share of the walks and tests on the rest. The model is only worth shipping when `beatsBaseline` is true.
 * Throws a plain Error when there are too few usable walks.
 */
export function trainWalkModel(walks: readonly TrainingWalk[], options: Partial<TrainOptions> = {}): TrainResult {
  const o: TrainOptions = { ...DEFAULT_TRAIN_OPTIONS, ...options };
  for (const f of o.features) if (!(WALK_FEATURES as readonly string[]).includes(f)) throw new Error(`Unknown feature "${f}"`);
  const usable = prepare(walks, o).y.length;
  if (usable < o.minWalks) throw new Error(`Only ${usable} usable walks; at least ${o.minWalks} are needed before a model can beat a plain pace factor.`);
  const { train, test } = splitWalks(walks, o.testShare, o.seed);
  const data = prepare(train, o);
  const targets = {} as Record<Name, QuantileTarget>;
  (Object.keys(QUANTILES) as Name[]).forEach((name) => { targets[name] = trainTarget(data.rows, data.y, QUANTILES[name], o); });
  const model: QuantileWalkModel = {
    version: 1, features: o.features, targets,
    note: `Quantile trees on ${data.y.length} walks (${test.length} held out), ${o.rounds} rounds, depth ${o.maxDepth}, seed ${o.seed}.`,
  };
  const evaluation = evaluateWalkModel(model, test, o);
  const problems: string[] = [];
  if (evaluation.improvement < o.minImprovement) problems.push(`It improves the held-out loss by ${(evaluation.improvement * 100).toFixed(1)}%, under the ${(o.minImprovement * 100).toFixed(0)}% required.`);
  if (Math.abs(evaluation.modelBelowOptimistic - 0.1) > o.coverageTolerance) problems.push(`${(evaluation.modelBelowOptimistic * 100).toFixed(0)}% of held-out walks were quicker than its optimistic time (should be about 10%).`);
  if (Math.abs(evaluation.modelBelowConservative - 0.9) > o.coverageTolerance) problems.push(`${(evaluation.modelBelowConservative * 100).toFixed(0)}% of held-out walks were quicker than its conservative time (should be about 90%).`);
  return { model, trained: data.y.length, heldOut: evaluation.walks, evaluation, beatsBaseline: problems.length === 0, problems };
}
