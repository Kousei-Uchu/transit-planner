import { haversineMeters } from './geo';
import type { LatLon, WalkEstimate } from './types';
import { CROSSING, STEPS_TIME_FACTOR, type CrossingName, type WalkGraph, type WalkRouter } from './walkgraph';
import { BaselineWalkEstimator, TUNED_WALK_OPTIONS, type BaselineWalkOptions, type WalkEstimator } from './walking';

/**
 * X8 (docs/walking-graph.md, "Decision, Q22"): our own walking formula, boosted by OpenStreetMap features. The tuned
 * baseline stays the base and the fallback. Where the walking graph can route a walk, the estimate is the baseline's time
 * plus a correction for what the real path has that the baseline assumes away or averages: the real path length instead
 * of straight line x circuity, steps, crossings and their waits, and (given a height source) climbs and descents.
 *
 * Every constant below is a first guess, not a result. `fitFeatureWeights` is how they are meant to be checked: it keeps a
 * feature only if it makes held-out walks closer to the times they really took.
 */

/** Heights for the gradient feature. None is chosen or licence-checked yet (docs/walking-graph.md), so nothing is bundled. */
export interface ElevationSource {
  /** Metres above sea level at a point, or undefined where the source has no value. */
  heightM(lat: number, lon: number): number | undefined;
}

/** What the real path has, in seconds relative to the baseline's own assumptions. Positive means slower than the baseline. */
export interface FeatureSeconds {
  /** Real path length instead of straight line x the baseline's circuity, at the baseline's speed. Can be negative. */
  path: number;
  /** Extra time on steps (`STEPS_TIME_FACTOR` - 1 times their length at the baseline's speed). */
  steps: number;
  /** Crossing waits on the path, minus the waits the baseline's fixed time is assumed to include. Can be negative. */
  crossings: number;
  /** Slope effect by Tobler's walking function, or 0 with no height source. Can be negative (downhill). */
  gradient: number;
}
export const FEATURE_NAMES = ['path', 'steps', 'crossings', 'gradient'] as const;
export type FeatureName = (typeof FEATURE_NAMES)[number];

/** How much of each feature's seconds to apply. 1 is "as modelled", 0 is "ignore it". */
export type FeatureWeights = Record<FeatureName, number>;
export const DEFAULT_FEATURE_WEIGHTS: FeatureWeights = { path: 1, steps: 1, crossings: 1, gradient: 1 };

/** Seconds waited entering a crossing node, by kind. First guesses. */
export const CROSSING_WAIT_SEC: Record<CrossingName, number> = { none: 0, signals: 20, zebra: 5, marked: 8, uncontrolled: 6, unmarked: 6, rail: 10, busway: 10 };
const CROSSING_NAMES = Object.keys(CROSSING) as CrossingName[];
const waitOfKind = (kind: number): number => CROSSING_WAIT_SEC[CROSSING_NAMES.find((n) => CROSSING[n] === kind) ?? 'none'];

export interface FeaturedWalkOptions {
  baseline?: BaselineWalkOptions;
  weights?: Partial<FeatureWeights>;
  elevation?: ElevationSource;
  /** Slope is judged over stretches of path at least this long (metres), because one short edge on a 5 m or 30 m height grid gives a noisy slope. Default 30. */
  gradientSpanM?: number;
  /** Crossings per km of straight line, and their mean wait in seconds, that the baseline's fixed time is assumed to cover. Guesses. */
  assumedCrossingsPerKm?: number;
  assumedMeanWaitSec?: number;
  /** A routed walk longer than this multiple of the straight line plus 400 m is treated as a bad route. Default 3. */
  maxDetour?: number;
  /** The corrected time is kept between these multiples of the baseline's. Default 0.6 and 2.5. */
  minRatio?: number;
  maxRatio?: number;
  cacheSize?: number;
}

/** Tobler's hiking function as a time multiplier against flat ground: 1 on the flat, more uphill, a little less gentle downhill. Slope is rise over run. */
export function toblerTimeFactor(slope: number): number {
  const s = Math.max(-0.35, Math.min(0.35, slope));
  const speed = Math.exp(-3.5 * Math.abs(s + 0.05));
  const flat = Math.exp(-3.5 * 0.05);
  return Math.min(3, flat / speed);
}

export interface RouteFeatures extends FeatureSeconds {
  straightM: number;
  pathM: number;
  stepsM: number;
  crossingCount: number;
  climbM: number;
  descentM: number;
}

/**
 * The features of a route along `nodes`, plus the straight bits to and from the snapped nodes (`snapM`, total). Seconds are at
 * `speedMps` against a baseline that assumes `circuity`.
 */
export function routeFeatures(
  graph: WalkGraph, nodes: readonly number[], straightM: number, snapM: number,
  o: { speedMps: number; circuity: number; assumedCrossingsPerKm: number; assumedMeanWaitSec: number; elevation?: ElevationSource; gradientSpanM?: number },
): RouteFeatures {
  let pathM = snapM, stepsM = 0, crossingWait = 0, crossingCount = 0, gradient = 0, climbM = 0, descentM = 0;
  const spanM = o.gradientSpanM ?? 30;
  let spanStart: number | undefined, spanLen = 0;
  for (let i = 0; i + 1 < nodes.length; i++) {
    const u = nodes[i]!, v = nodes[i + 1]!;
    let edge = -1;
    for (let e = graph.offsets[u]!; e < graph.offsets[u + 1]!; e++) {
      if (graph.targets[e] === v && (edge < 0 || graph.lengthM[e]! < graph.lengthM[edge]!)) edge = e;
    }
    if (edge < 0) continue;
    const len = graph.lengthM[edge]!;
    pathM += len;
    if (graph.steps[edge]) stepsM += len;
    const kind = graph.crossing?.[v] ?? 0;
    if (kind !== CROSSING.none) { crossingWait += waitOfKind(kind); crossingCount++; }
    if (o.elevation && len > 0) {
      // Slope is taken over a stretch of at least spanM, from the height where the stretch starts to where it ends. A node
      // with no height ends the stretch without counting it.
      const hOf = (n: number): number | undefined => o.elevation!.heightM(graph.latMicro[n]! / 1e6, graph.lonMicro[n]! / 1e6);
      if (spanStart === undefined) { spanStart = hOf(u); spanLen = 0; }
      const hv = hOf(v);
      if (spanStart !== undefined && hv !== undefined) {
        spanLen += len;
        if (spanLen >= spanM || i + 2 >= nodes.length) {
          const rise = hv - spanStart;
          if (rise > 0) climbM += rise; else descentM -= rise;
          gradient += (spanLen / o.speedMps) * (toblerTimeFactor(rise / spanLen) - 1);
          spanStart = undefined; spanLen = 0;
        }
      } else { spanStart = undefined; spanLen = 0; }
    }
  }
  return {
    straightM, pathM, stepsM, crossingCount, climbM, descentM,
    path: (pathM - straightM * o.circuity) / o.speedMps,
    steps: (stepsM * (STEPS_TIME_FACTOR - 1)) / o.speedMps,
    crossings: crossingWait - o.assumedCrossingsPerKm * (straightM / 1000) * o.assumedMeanWaitSec,
    gradient,
  };
}

/**
 * The baseline, boosted by what the walking graph knows about the real path. A walk the graph cannot route (no snap, no
 * route, an absurd detour, a walk under 15 m) gets the baseline's own answer, so a journey never disappears.
 */
export class FeaturedWalkEstimator implements WalkEstimator {
  private readonly baseline: WalkEstimator;
  private readonly weights: FeatureWeights;
  private readonly speedMps: number;
  private readonly circuity: number;
  private readonly o: Required<Pick<FeaturedWalkOptions, 'assumedCrossingsPerKm' | 'assumedMeanWaitSec' | 'maxDetour' | 'minRatio' | 'maxRatio' | 'cacheSize'>>;
  private readonly elevation: ElevationSource | undefined;
  private readonly gradientSpanM: number | undefined;
  private readonly cache = new Map<string, WalkEstimate>();
  readonly counts = { boosted: 0, fallback: 0 };

  constructor(private readonly router: WalkRouter, options: FeaturedWalkOptions = {}) {
    const b = options.baseline ?? TUNED_WALK_OPTIONS;
    this.baseline = new BaselineWalkEstimator(b);
    this.speedMps = b.speedMps ?? 1.3;
    this.circuity = b.circuity ?? 1.3;
    this.weights = { ...DEFAULT_FEATURE_WEIGHTS, ...options.weights };
    this.elevation = options.elevation;
    this.gradientSpanM = options.gradientSpanM;
    this.o = {
      assumedCrossingsPerKm: options.assumedCrossingsPerKm ?? 4, assumedMeanWaitSec: options.assumedMeanWaitSec ?? 12,
      maxDetour: options.maxDetour ?? 3, minRatio: options.minRatio ?? 0.6, maxRatio: options.maxRatio ?? 2.5, cacheSize: options.cacheSize ?? 20_000,
    };
  }

  /** The features of a walk, or undefined when the graph cannot route it. For fitting, and for showing why a walk takes as long as it does. */
  features(from: LatLon, to: LatLon): RouteFeatures | undefined {
    const straight = haversineMeters(from, to);
    if (straight < 15) return undefined;
    const a = this.router.snap(from), b = this.router.snap(to);
    if (!a || !b) return undefined;
    const r = this.router.route(a.node, b.node, ((straight * this.o.maxDetour + 400) / this.router.speedMps) * STEPS_TIME_FACTOR + 120);
    if (!r || r.distanceM + a.distanceM + b.distanceM > straight * this.o.maxDetour + 400) return undefined;
    return routeFeatures(this.router.graph, r.nodes, straight, a.distanceM + b.distanceM, { speedMps: this.speedMps, circuity: this.circuity, ...this.o, ...(this.elevation ? { elevation: this.elevation } : {}), ...(this.gradientSpanM !== undefined ? { gradientSpanM: this.gradientSpanM } : {}) });
  }

  estimate(from: LatLon, to: LatLon): WalkEstimate {
    const key = `${from.lat.toFixed(5)},${from.lon.toFixed(5)}|${to.lat.toFixed(5)},${to.lon.toFixed(5)}`;
    const hit = this.cache.get(key);
    if (hit) return hit;
    const base = this.baseline.estimate(from, to);
    const f = base.expectedSec > 0 ? this.features(from, to) : undefined;
    let out = base;
    if (f) {
      const w = this.weights;
      const raw = base.expectedSec + w.path * f.path + w.steps * f.steps + w.crossings * f.crossings + w.gradient * f.gradient;
      const expected = Math.round(Math.max(base.expectedSec * this.o.minRatio, Math.min(base.expectedSec * this.o.maxRatio, raw)));
      const k = expected / base.expectedSec;
      out = { distanceM: Math.round(f.pathM), optimisticSec: Math.round(base.optimisticSec * k), expectedSec: expected, conservativeSec: Math.round(base.conservativeSec * k), confidence: Math.max(base.confidence, 0.5) };
      this.counts.boosted++;
    } else this.counts.fallback++;
    if (this.cache.size >= this.o.cacheSize) this.cache.delete(this.cache.keys().next().value as string);
    this.cache.set(key, out);
    return out;
  }
}

// ---------------------------------------------------------------------------
// Fitting: keep a feature only if it earns its place
// ---------------------------------------------------------------------------

export interface FeatureSample {
  features: FeatureSeconds;
  baselineSec: number;
  /** What the walk really took (or what the reference, such as the TfNSW Trip Planner, said). */
  actualSec: number;
}

export interface FitOptions {
  /** Share of samples held back to judge on. Default 0.3. */
  testShare: number;
  /** A feature is kept only if it cuts the held-out mean absolute error by at least this share. Default 0.02. */
  minImprovement: number;
  /** Fewer samples than this is refused. Default 60. */
  minSamples: number;
  seed: number;
  /** Weights are kept between 0 and this. Default 3. */
  maxWeight: number;
}
export const DEFAULT_FIT_OPTIONS: FitOptions = { testShare: 0.3, minImprovement: 0.02, minSamples: 60, seed: 1, maxWeight: 3 };

export interface FitResult {
  weights: FeatureWeights;
  /** In the order they were added. A feature not listed is ignored (weight 0). */
  kept: FeatureName[];
  samples: number;
  heldOut: number;
  /** Mean absolute error in seconds on the held-out samples: the baseline alone, and with the kept features. */
  baselineError: number;
  fittedError: number;
  improvement: number;
}

/** Solves A x = b by Gauss-Jordan elimination with partial pivoting. A is small (at most 4 x 4). */
function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[p]![c]!)) p = r;
    [M[c], M[p]] = [M[p]!, M[c]!];
    const d = M[c]![c]!;
    if (Math.abs(d) < 1e-12) continue;
    for (let k = c; k <= n; k++) M[c]![k] = M[c]![k]! / d;
    for (let r = 0; r < n; r++) if (r !== c) { const f = M[r]![c]!; for (let k = c; k <= n; k++) M[r]![k] = M[r]![k]! - f * M[c]![k]!; }
  }
  return M.map((row) => row[n]!);
}

/** Least squares of the residual (actual - baseline) on the chosen features, with a small ridge so collinear features stay tame. */
function leastSquares(samples: readonly FeatureSample[], names: readonly FeatureName[], maxWeight: number): number[] {
  const n = names.length;
  const A = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const b = new Array<number>(n).fill(0);
  for (const s of samples) {
    const r = s.actualSec - s.baselineSec;
    for (let i = 0; i < n; i++) {
      const xi = s.features[names[i]!];
      b[i]! += xi * r;
      for (let j = 0; j < n; j++) A[i]![j]! += xi * s.features[names[j]!];
    }
  }
  for (let i = 0; i < n; i++) A[i]![i]! += 1e-6 + 1e-3 * A[i]![i]!;
  return solve(A, b).map((w) => Math.max(0, Math.min(maxWeight, Number.isFinite(w) ? w : 0)));
}

function mae(samples: readonly FeatureSample[], weights: FeatureWeights): number {
  let sum = 0;
  for (const s of samples) {
    const predicted = s.baselineSec + FEATURE_NAMES.reduce((t, k) => t + weights[k] * s.features[k], 0);
    sum += Math.abs(s.actualSec - predicted);
  }
  return samples.length ? sum / samples.length : 0;
}

function shuffled<T>(items: readonly T[], seed: number): T[] {
  const out = [...items];
  let a = seed >>> 0;
  const next = (): number => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(next() * (i + 1)); [out[i], out[j]] = [out[j]!, out[i]!]; }
  return out;
}

/**
 * Forward selection on a fixed split. Starting from the baseline alone (every weight 0), it adds the feature that cuts the
 * held-out error most, refits on the training samples, and stops when the next feature gains less than `minImprovement`.
 * A feature that does not help on walks it was not fitted to is left out. Throws on too few samples.
 */
export function fitFeatureWeights(samples: readonly FeatureSample[], options: Partial<FitOptions> = {}): FitResult {
  const o = { ...DEFAULT_FIT_OPTIONS, ...options };
  const usable = samples.filter((s) => s.baselineSec > 0 && s.actualSec > 0 && FEATURE_NAMES.every((k) => Number.isFinite(s.features[k])));
  if (usable.length < o.minSamples) throw new Error(`Only ${usable.length} usable walks; at least ${o.minSamples} are needed to fit the features.`);
  const order = shuffled(usable, o.seed);
  const nTest = Math.max(1, Math.round(order.length * o.testShare));
  const test = order.slice(0, nTest), train = order.slice(nTest);
  const none: FeatureWeights = { path: 0, steps: 0, crossings: 0, gradient: 0 };
  const baselineError = mae(test, none);
  let kept: FeatureName[] = [];
  let weights = none;
  let current = baselineError;
  for (;;) {
    let best: { name: FeatureName; weights: FeatureWeights; error: number } | undefined;
    for (const name of FEATURE_NAMES) {
      if (kept.includes(name)) continue;
      const names = [...kept, name];
      const fitted = leastSquares(train, names, o.maxWeight);
      const w: FeatureWeights = { ...none };
      names.forEach((k, i) => { w[k] = fitted[i]!; });
      const error = mae(test, w);
      if (!best || error < best.error) best = { name, weights: w, error };
    }
    if (!best || (current - best.error) / Math.max(current, 1e-9) < o.minImprovement) break;
    kept = [...kept, best.name];
    weights = best.weights;
    current = best.error;
  }
  return { weights, kept, samples: usable.length, heldOut: test.length, baselineError, fittedError: current, improvement: baselineError > 0 ? (baselineError - current) / baselineError : 0 };
}
