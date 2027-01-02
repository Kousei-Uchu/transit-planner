import { haversineMeters } from './geo';
import { BaselineWalkEstimator, TUNED_TRANSFER_WALK_OPTIONS, TUNED_WALK_OPTIONS, type WalkEstimator } from './walking';
import type { LatLon, WalkEstimate } from './types';

/**
 * Personalised walking prediction (M7, docs/walking-prediction.md). Two independent pieces, both behind the same
 * `WalkEstimator` interface the search already uses, so the search code does not change:
 *
 * 1. Personal calibration: a few lines of robust statistics over the person's own observed walks. Everything stays on
 *    the device, no model file and no training data needed. `PersonalWalkEstimator` scales another estimator.
 * 2. A population model: gradient-boosted quantile trees trained offline (LightGBM) and exported as JSON, evaluated here in
 *    plain TypeScript. `TreeWalkEstimator` corrects a baseline estimator with it. No such model exists yet.
 *
 * Both only ever correct a *baseline* estimate, so an observation must be recorded against the baseline's number and
 * never against an already personalised one, or the correction would compound on every walk.
 */

// ---------------------------------------------------------------------------
// Personal calibration
// ---------------------------------------------------------------------------

/** One walk the person really did. */
export interface WalkObservation {
  /** Straight-line metres between the start and the end. */
  straightM: number;
  /** What the baseline estimator expected for this walk, in seconds (before any personal correction). */
  plannedSec: number;
  /** How long it really took, in seconds. */
  actualSec: number;
  /** Optional label for the part of a trip it was. Not used in the maths yet. */
  kind?: 'access' | 'transfer' | 'egress' | 'other';
  /** When it happened, milliseconds since 1970. Optional, for the person's own records. */
  atMs?: number;
}

/**
 * Everything kept on the device: the log of how far each walk was off the baseline, as natural logs of
 * actual / planned, oldest first. Plain JSON, so any storage works.
 */
export interface CalibrationState {
  version: 1;
  logRatios: number[];
  /**
   * Which population model the log was made against (`walkModelId`), or absent when there was none (the baseline alone).
   * A log is only valid for the model it was made with (docs/walking-prediction.md section 4).
   */
  modelId?: string;
}

export interface CalibrationOptions {
  /** Newest observations kept. Older ones drop off so a change in fitness or shoes can show up. Default 200. */
  maxObservations?: number;
  /** How many observations it takes to trust the person's own figure as much as the baseline. Default 8. */
  priorStrength?: number;
  /** Bounds on the personal speed factor (ratio of actual to planned). Defaults 0.6 and 1.8. */
  minFactor?: number;
  maxFactor?: number;
  /** Walks planned shorter than this many seconds, or straighter than this many metres, are too short to tell anything. Defaults 30 and 30. */
  minPlannedSec?: number;
  minStraightM?: number;
  /** A walk this much quicker or slower than planned (ratio) was probably not a plain walk (a shop stop, a lift ride). Defaults 0.4 and 2.5. */
  outlierLow?: number;
  outlierHigh?: number;
  /** Fewest observations before the person's own spread replaces the baseline's range. Default 5. */
  minForSpread?: number;
}

const DEFAULTS: Required<CalibrationOptions> = {
  maxObservations: 200, priorStrength: 8, minFactor: 0.6, maxFactor: 1.8, minPlannedSec: 30, minStraightM: 30,
  outlierLow: 0.4, outlierHigh: 2.5, minForSpread: 5,
};

export function emptyCalibration(modelId?: string): CalibrationState {
  return modelId === undefined ? { version: 1, logRatios: [] } : { version: 1, logRatios: [], modelId };
}

export interface AddResult {
  state: CalibrationState;
  accepted: boolean;
  /** Plain-language reason when the walk was not used. */
  reason?: string;
}

/** Adds one observation. Returns a new state; the old one is not changed. */
export function addObservation(state: CalibrationState, obs: WalkObservation, options: CalibrationOptions = {}): AddResult {
  const o = { ...DEFAULTS, ...options };
  const reject = (reason: string): AddResult => ({ state, accepted: false, reason });
  if (![obs.straightM, obs.plannedSec, obs.actualSec].every(Number.isFinite)) return reject('The walk had a missing or invalid number.');
  if (obs.plannedSec < o.minPlannedSec || obs.straightM < o.minStraightM) return reject('The walk was too short to learn from.');
  if (obs.actualSec <= 0) return reject('The walk took no time.');
  const ratio = obs.actualSec / obs.plannedSec;
  if (ratio < o.outlierLow) return reject('The walk was much quicker than possible for a plain walk.');
  if (ratio > o.outlierHigh) return reject('The walk took far longer than planned, so it was probably interrupted.');
  const logRatios = [...state.logRatios, Math.log(ratio)].slice(-o.maxObservations);
  return { state: { ...state, version: 1, logRatios }, accepted: true };
}

/** Checks something read back from storage. Returns undefined when it is not a usable state. */
export function parseCalibration(value: unknown): CalibrationState | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const v = value as { version?: unknown; logRatios?: unknown; modelId?: unknown };
  if (v.version !== 1 || !Array.isArray(v.logRatios)) return undefined;
  if (!v.logRatios.every((x) => typeof x === 'number' && Number.isFinite(x) && Math.abs(x) < 5)) return undefined;
  if (v.modelId === undefined) return { version: 1, logRatios: v.logRatios as number[] };
  if (typeof v.modelId !== 'string' || v.modelId.length === 0 || v.modelId.length > 64) return undefined;
  return { version: 1, logRatios: v.logRatios as number[], modelId: v.modelId };
}

/** Same JSON as `JSON.stringify`, but with object keys in sorted order, so equal models always give equal text. */
function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/**
 * A short fingerprint of a population model's numbers (its features, trees and confidence; not its free-text note), such
 * as "m-1a2b3c4d". It changes whenever the model's behaviour could change, so nobody has to remember to bump a name.
 * Undefined for no model. A 32-bit hash is plenty to notice a replaced file; it is not a security measure.
 */
export function walkModelId(model?: QuantileWalkModel): string | undefined {
  if (!model) return undefined;
  const { note: _note, ...behaviour } = model;
  const text = stableStringify(behaviour);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `m-${h.toString(16).padStart(8, '0')}`;
}

/** True when a log was made against the given model (or against none, when both are undefined). */
export function calibrationMatchesModel(state: CalibrationState, modelId?: string): boolean {
  return state.modelId === modelId;
}

function quantile(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

/** What the log says, ready to use. */
export interface CalibrationSummary {
  /** Number of walks it is built from. */
  n: number;
  /** Multiply the baseline's expected time by this. 1 with no data. */
  factor: number;
  /** How far the person's own spread is trusted, 0 to 1. 0 means the baseline's optimistic and conservative ratios are kept. */
  spreadWeight: number;
  /** Optimistic and conservative times as a multiple of the personal expected time, from the person's own quick and slow walks. */
  optimisticRatio: number;
  conservativeRatio: number;
  /** 0 to 1. 0.3 with no data (the baseline's own figure), rising towards 0.8. */
  confidence: number;
}

export function calibrationSummary(state: CalibrationState, options: CalibrationOptions = {}): CalibrationSummary {
  const o = { ...DEFAULTS, ...options };
  const n = state.logRatios.length;
  if (n === 0) return { n: 0, factor: 1, spreadWeight: 0, optimisticRatio: 1, conservativeRatio: 1, confidence: 0.3 };
  const sorted = [...state.logRatios].sort((a, b) => a - b);
  const median = quantile(sorted, 0.5);
  const shrink = n / (n + o.priorStrength);
  const factor = Math.min(o.maxFactor, Math.max(o.minFactor, Math.exp(median * shrink)));
  // Spread: how much quicker the person's quick walks and slower their slow walks are than their typical one.
  const enough = n >= o.minForSpread;
  const spreadWeight = enough ? shrink : 0;
  const optimisticRatio = Math.min(0.97, Math.max(0.6, Math.exp(quantile(sorted, 0.1) - median)));
  const conservativeRatio = Math.max(1.05, Math.min(2, Math.exp(quantile(sorted, 0.9) - median)));
  return { n, factor, spreadWeight, optimisticRatio, conservativeRatio, confidence: 0.3 + 0.5 * (n / (n + 20)) };
}

/**
 * Scales another estimator by the person's own walking pace. With no observations it returns the other estimator's
 * answer unchanged. The range follows the person's own quick and slow walks once there are enough of them, blended with
 * the other estimator's range until then.
 */
export class PersonalWalkEstimator implements WalkEstimator {
  constructor(private readonly base: WalkEstimator, private readonly summary: CalibrationSummary) {}

  estimate(from: LatLon, to: LatLon): WalkEstimate {
    const b = this.base.estimate(from, to);
    const s = this.summary;
    if (s.n === 0 || b.expectedSec <= 0) return b;
    const expectedSec = Math.round(b.expectedSec * s.factor);
    const baseOpt = b.optimisticSec / b.expectedSec;
    const baseCons = b.conservativeSec / b.expectedSec;
    const opt = s.spreadWeight * s.optimisticRatio + (1 - s.spreadWeight) * baseOpt;
    const cons = s.spreadWeight * s.conservativeRatio + (1 - s.spreadWeight) * baseCons;
    return {
      distanceM: b.distanceM,
      optimisticSec: Math.round(expectedSec * Math.min(opt, 1)),
      expectedSec,
      conservativeSec: Math.round(expectedSec * Math.max(cons, 1)),
      confidence: Math.max(b.confidence, s.confidence),
    };
  }
}

// ---------------------------------------------------------------------------
// Population model: quantile trees, evaluated in plain TypeScript
// ---------------------------------------------------------------------------

/** Inputs a model may use. The model file lists the ones it needs, in order. */
export const WALK_FEATURES = [
  'straightM', 'logStraightM', 'baselineExpectedSec', 'baselineDistanceM', 'fromLat', 'fromLon', 'toLat', 'toLon',
] as const;
export type WalkFeature = (typeof WALK_FEATURES)[number];

/** A split goes left when the feature is at most `t` (as LightGBM does), and right for a missing value. A leaf holds `v`. */
export type TreeNode = { f: number; t: number; l: number; r: number } | { v: number };

export interface QuantileTarget {
  /** Added to the sum of the trees. Trees hold the learning rate already. */
  base: number;
  trees: { nodes: TreeNode[] }[];
}

/**
 * The exported model file. Each target predicts the natural log of (actual walking time / baseline expected time) at
 * one quantile, so the model corrects the baseline instead of replacing it.
 */
export interface QuantileWalkModel {
  version: 1;
  /** Which inputs the trees read, by position. */
  features: WalkFeature[];
  targets: { optimistic: QuantileTarget; expected: QuantileTarget; conservative: QuantileTarget };
  /** Confidence reported with its estimates, 0 to 1. Default 0.6. */
  confidence?: number;
  /** Free text: what it was trained on and when. Not used. */
  note?: string;
}

const MAX_TREE_NODES = 100_000;

function checkTarget(name: string, t: unknown, featureCount: number): QuantileTarget {
  const bad = (why: string): never => { throw new Error(`Walking model: target ${name}: ${why}`); };
  if (typeof t !== 'object' || t === null) return bad('missing');
  const target = t as { base?: unknown; trees?: unknown };
  if (typeof target.base !== 'number' || !Number.isFinite(target.base)) bad('base is not a number');
  if (!Array.isArray(target.trees)) return bad('trees is not a list');
  target.trees.forEach((tree: unknown, ti: number) => {
    const nodes = (tree as { nodes?: unknown } | null)?.nodes;
    if (!Array.isArray(nodes) || nodes.length === 0) bad(`tree ${ti} has no nodes`);
    if ((nodes as unknown[]).length > MAX_TREE_NODES) bad(`tree ${ti} is too large`);
    (nodes as TreeNode[]).forEach((n, i) => {
      if ('v' in n) {
        if (typeof n.v !== 'number' || !Number.isFinite(n.v)) bad(`tree ${ti} node ${i}: leaf value is not a number`);
        return;
      }
      if (!Number.isInteger(n.f) || n.f < 0 || n.f >= featureCount) bad(`tree ${ti} node ${i}: feature index out of range`);
      if (typeof n.t !== 'number' || !Number.isFinite(n.t)) bad(`tree ${ti} node ${i}: threshold is not a number`);
      // Children must come later in the list. That guarantees every walk down a tree ends.
      for (const c of [n.l, n.r]) {
        if (!Number.isInteger(c) || c <= i || c >= (nodes as TreeNode[]).length) bad(`tree ${ti} node ${i}: child index must point later in the list`);
      }
    });
  });
  return target as QuantileTarget;
}

/** Checks a model read from JSON and returns it typed. Throws an Error with a plain message when it is not usable. */
export function parseWalkModel(value: unknown): QuantileWalkModel {
  if (typeof value !== 'object' || value === null) throw new Error('Walking model: not an object');
  const m = value as Partial<QuantileWalkModel>;
  if (m.version !== 1) throw new Error(`Walking model: version ${String(m.version)} is not supported`);
  if (!Array.isArray(m.features) || m.features.length === 0) throw new Error('Walking model: features is empty');
  for (const f of m.features) {
    if (!(WALK_FEATURES as readonly string[]).includes(f)) throw new Error(`Walking model: unknown feature "${String(f)}"`);
  }
  const targets = m.targets as Record<string, unknown> | undefined;
  if (!targets) throw new Error('Walking model: targets is missing');
  const out: QuantileWalkModel = {
    version: 1,
    features: m.features,
    targets: {
      optimistic: checkTarget('optimistic', targets.optimistic, m.features.length),
      expected: checkTarget('expected', targets.expected, m.features.length),
      conservative: checkTarget('conservative', targets.conservative, m.features.length),
    },
  };
  if (m.confidence !== undefined) {
    if (typeof m.confidence !== 'number' || m.confidence < 0 || m.confidence > 1) throw new Error('Walking model: confidence must be 0 to 1');
    out.confidence = m.confidence;
  }
  if (typeof m.note === 'string') out.note = m.note;
  return out;
}

/** Sum of one target's trees for one input row. NaN in a row goes right at every split. */
export function evaluateTarget(target: QuantileTarget, row: readonly number[]): number {
  let sum = target.base;
  for (const tree of target.trees) {
    let i = 0;
    for (;;) {
      const node = tree.nodes[i]!;
      if ('v' in node) { sum += node.v; break; }
      const x = row[node.f]!;
      i = x <= node.t ? node.l : node.r;
    }
  }
  return sum;
}

/** The inputs for one walk, in the order `features` lists them. Training and serving both use this, so they cannot disagree. */
export function walkFeatureRow(features: readonly WalkFeature[], from: LatLon, to: LatLon, baseline: WalkEstimate): number[] {
  const straightM = haversineMeters(from, to);
  const values: Record<WalkFeature, number> = {
    straightM, logStraightM: Math.log(Math.max(straightM, 1)), baselineExpectedSec: baseline.expectedSec, baselineDistanceM: baseline.distanceM,
    fromLat: from.lat, fromLon: from.lon, toLat: to.lat, toLon: to.lon,
  };
  return features.map((f) => values[f]);
}

/**
 * Corrects a baseline estimator with a trained quantile model. Each quantile's prediction is a log ratio against the
 * baseline's expected time. The three are put in order (optimistic, expected, conservative) in case the trees cross.
 * A walk the baseline puts at zero stays zero.
 */
export class TreeWalkEstimator implements WalkEstimator {
  constructor(private readonly base: WalkEstimator, private readonly model: QuantileWalkModel) {}

  estimate(from: LatLon, to: LatLon): WalkEstimate {
    const b = this.base.estimate(from, to);
    if (b.expectedSec <= 0) return b;
    const row = walkFeatureRow(this.model.features, from, to, b);
    const t = this.model.targets;
    const ratios = [evaluateTarget(t.optimistic, row), evaluateTarget(t.expected, row), evaluateTarget(t.conservative, row)].sort((x, y) => x - y);
    const [lo, mid, hi] = ratios.map((r) => Math.round(b.expectedSec * Math.exp(Math.max(-2, Math.min(2, r))))) as [number, number, number];
    return { distanceM: b.distanceM, optimisticSec: lo, expectedSec: mid, conservativeSec: hi, confidence: Math.max(b.confidence, this.model.confidence ?? 0.6) };
  }
}

// ---------------------------------------------------------------------------
// Putting it together
// ---------------------------------------------------------------------------

export interface PersonalisedWalking {
  /** For `EngineOptions.walkEstimator` (access and egress walks). */
  walk: WalkEstimator;
  /** For `EngineOptions.transferWalkEstimator` (changing vehicle). */
  transferWalk: WalkEstimator;
  /**
   * What sits directly under the personal pace: the tuned baseline, corrected by the population model when there is one.
   * A walk's `plannedSec` must come from these, never from `walk` or `transferWalk`, or the personal pace would compound.
   * Because the log is relative to this reference, a log made with one model is not valid for another: clear it when the
   * model changes (docs/walking-prediction.md section 4).
   */
  referenceWalk: WalkEstimator;
  referenceTransferWalk: WalkEstimator;
}

/**
 * The estimators the engine should use. Layers, bottom to top: the tuned baseline, the population model if given, the
 * person's own pace if given and not empty. With neither, `walk` and `transferWalk` behave exactly like the engine's defaults.
 */
export function personalisedWalking(input: { summary?: CalibrationSummary; model?: QuantileWalkModel; access?: WalkEstimator } = {}): PersonalisedWalking {
  const underneath = (b: WalkEstimator): WalkEstimator => (input.model ? new TreeWalkEstimator(b, input.model) : b);
  const top = (r: WalkEstimator): WalkEstimator => (input.summary && input.summary.n > 0 ? new PersonalWalkEstimator(r, input.summary) : r);
  // `access` replaces the base for walks to the first stop and from the last (v217: footpath distances). Transfers stay on the
  // formula: the engine works out every stop-to-stop walk when it is built, far too many to route on a phone.
  const referenceWalk = underneath(input.access ?? new BaselineWalkEstimator(TUNED_WALK_OPTIONS));
  const referenceTransferWalk = underneath(new BaselineWalkEstimator(TUNED_TRANSFER_WALK_OPTIONS));
  return { walk: top(referenceWalk), transferWalk: top(referenceTransferWalk), referenceWalk, referenceTransferWalk };
}
