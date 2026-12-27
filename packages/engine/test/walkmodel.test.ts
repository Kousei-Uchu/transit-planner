import { describe, expect, it } from 'vitest';
import {
  BaselineWalkEstimator, PersonalWalkEstimator, TUNED_TRANSFER_WALK_OPTIONS, TUNED_WALK_OPTIONS, TreeWalkEstimator, personalisedWalking, addObservation, calibrationSummary, emptyCalibration,
  evaluateTarget, haversineMeters, parseCalibration, parseWalkModel, walkModelId, calibrationMatchesModel,
  type CalibrationState, type QuantileWalkModel, type WalkObservation,
} from '../src';

const A = { lat: -33.884, lon: 151.206 };
const B = { lat: -33.884, lon: 151.2165 }; // about 970 m east
const base = new BaselineWalkEstimator({ speedMps: 1, circuity: 1, fixedSec: 0 });

/** A walk that took `ratio` times as long as planned. */
const walk = (ratio: number, plannedSec = 600): WalkObservation => ({ straightM: 700, plannedSec, actualSec: plannedSec * ratio });
function log(ratios: number[]): CalibrationState {
  return ratios.reduce((s, r) => addObservation(s, walk(r)).state, emptyCalibration());
}

describe('addObservation', () => {
  it('keeps a plain walk and leaves the old state untouched', () => {
    const s0 = emptyCalibration();
    const r = addObservation(s0, walk(1.2));
    expect(r.accepted).toBe(true);
    expect(r.state.logRatios).toHaveLength(1);
    expect(r.state.logRatios[0]).toBeCloseTo(Math.log(1.2), 10);
    expect(s0.logRatios).toHaveLength(0);
  });

  it('rejects walks that tell nothing, with a reason', () => {
    const s = emptyCalibration();
    expect(addObservation(s, { straightM: 10, plannedSec: 600, actualSec: 600 })).toMatchObject({ accepted: false, reason: expect.stringContaining('too short') });
    expect(addObservation(s, { straightM: 700, plannedSec: 20, actualSec: 20 }).accepted).toBe(false);
    expect(addObservation(s, walk(0.2)).accepted).toBe(false);
    expect(addObservation(s, walk(3)).reason).toContain('interrupted');
    expect(addObservation(s, { straightM: 700, plannedSec: 600, actualSec: 0 }).accepted).toBe(false);
    expect(addObservation(s, { straightM: NaN, plannedSec: 600, actualSec: 600 }).accepted).toBe(false);
  });

  it('keeps only the newest observations', () => {
    let s = emptyCalibration();
    for (let i = 0; i < 12; i++) s = addObservation(s, walk(1 + i / 100), { maxObservations: 10 }).state;
    expect(s.logRatios).toHaveLength(10);
    expect(s.logRatios[9]).toBeCloseTo(Math.log(1.11), 10);
    expect(s.logRatios[0]).toBeCloseTo(Math.log(1.02), 10);
  });
});

describe('parseCalibration', () => {
  it('round-trips through JSON and rejects anything else', () => {
    const s = log([1.1, 0.9]);
    expect(parseCalibration(JSON.parse(JSON.stringify(s)))).toEqual(s);
    for (const bad of [null, 'x', {}, { version: 2, logRatios: [] }, { version: 1, logRatios: ['a'] }, { version: 1, logRatios: [Infinity] }, { version: 1, logRatios: [9] }]) {
      expect(parseCalibration(bad)).toBeUndefined();
    }
  });
});

describe('calibrationSummary', () => {
  it('is neutral with no data', () => {
    expect(calibrationSummary(emptyCalibration())).toMatchObject({ n: 0, factor: 1, spreadWeight: 0, confidence: 0.3 });
  });

  it('moves towards the person gradually: a slow walker is not believed after one walk', () => {
    const one = calibrationSummary(log([1.5])).factor;
    const many = calibrationSummary(log(Array(40).fill(1.5))).factor;
    expect(one).toBeGreaterThan(1);
    expect(one).toBeLessThan(1.15);
    expect(many).toBeGreaterThan(1.4);
    expect(many).toBeLessThanOrEqual(1.5);
  });

  it('is not thrown by one odd walk among many', () => {
    const s = calibrationSummary(log([...Array(20).fill(1.1), 2.4]));
    expect(s.factor).toBeGreaterThan(1.05);
    expect(s.factor).toBeLessThan(1.1);
  });

  it('keeps the factor inside its bounds', () => {
    const fast = calibrationSummary(log(Array(100).fill(0.45)), { minFactor: 0.8 });
    expect(fast.factor).toBe(0.8);
    const slow = calibrationSummary(log(Array(100).fill(2.4)), { maxFactor: 1.5 });
    expect(slow.factor).toBe(1.5);
  });

  it('uses the person\'s own spread only after enough walks, and confidence rises with data', () => {
    expect(calibrationSummary(log([1, 1.1, 0.9])).spreadWeight).toBe(0);
    const s = calibrationSummary(log([0.8, 0.9, 1, 1.1, 1.2, 1, 1, 0.9, 1.1, 1]));
    expect(s.spreadWeight).toBeGreaterThan(0.5);
    expect(s.optimisticRatio).toBeLessThan(1);
    expect(s.conservativeRatio).toBeGreaterThan(1);
    expect(s.confidence).toBeGreaterThan(calibrationSummary(log([1])).confidence);
    expect(s.confidence).toBeLessThan(0.8);
  });
});

describe('PersonalWalkEstimator', () => {
  const baseline = base.estimate(A, B);

  it('returns the baseline untouched with no data', () => {
    expect(new PersonalWalkEstimator(base, calibrationSummary(emptyCalibration())).estimate(A, B)).toEqual(baseline);
  });

  it('scales the expected time by the personal pace and keeps the range ordered', () => {
    const est = new PersonalWalkEstimator(base, calibrationSummary(log(Array(40).fill(1.3)))).estimate(A, B);
    expect(est.expectedSec).toBeGreaterThan(Math.round(baseline.expectedSec * 1.2));
    expect(est.expectedSec).toBeLessThanOrEqual(Math.round(baseline.expectedSec * 1.3));
    expect(est.optimisticSec).toBeLessThanOrEqual(est.expectedSec);
    expect(est.conservativeSec).toBeGreaterThanOrEqual(est.expectedSec);
    expect(est.distanceM).toBe(baseline.distanceM);
    expect(est.confidence).toBeGreaterThan(baseline.confidence);
  });

  it('leaves a zero-length walk at zero', () => {
    const est = new PersonalWalkEstimator(base, calibrationSummary(log(Array(40).fill(1.3)))).estimate(A, A);
    expect(est.expectedSec).toBe(0);
  });

  it('does not compound: observations are against the baseline, so the same pace gives the same answer however often it is applied', () => {
    const summary = calibrationSummary(log(Array(40).fill(1.3)));
    const once = new PersonalWalkEstimator(base, summary).estimate(A, B);
    const again = new PersonalWalkEstimator(base, summary).estimate(A, B);
    expect(again).toEqual(once);
  });
});

// A small hand-made model: one feature (straight-line metres). Under 500 m the walk is 10% quicker than the baseline, over
// 500 m it is 20% slower. The quantiles sit 10% below and 15% above the middle.
const leaf = (v: number) => ({ v });
const split = (t: number, lo: number, hi: number): QuantileWalkModel['targets']['expected'] => ({
  base: 0,
  trees: [{ nodes: [{ f: 0, t, l: 1, r: 2 }, leaf(lo), leaf(hi)] }],
});
const MODEL: QuantileWalkModel = {
  version: 1,
  features: ['straightM'],
  targets: {
    optimistic: split(500, Math.log(0.8), Math.log(1.08)),
    expected: split(500, Math.log(0.9), Math.log(1.2)),
    conservative: split(500, Math.log(1.05), Math.log(1.38)),
  },
  confidence: 0.7,
};

describe('parseWalkModel', () => {
  it('accepts a good model and returns it', () => {
    expect(parseWalkModel(JSON.parse(JSON.stringify(MODEL)))).toEqual(MODEL);
  });

  it('refuses a model it cannot trust, in plain words', () => {
    const copy = (): any => JSON.parse(JSON.stringify(MODEL));
    expect(() => parseWalkModel(null)).toThrow('not an object');
    expect(() => parseWalkModel({ ...copy(), version: 2 })).toThrow('version 2');
    expect(() => parseWalkModel({ ...copy(), features: ['speedOfSound'] })).toThrow('unknown feature "speedOfSound"');
    expect(() => parseWalkModel({ ...copy(), features: [] })).toThrow('features is empty');
    const loop = copy(); loop.targets.expected.trees[0].nodes[1] = { f: 0, t: 1, l: 0, r: 2 };
    expect(() => parseWalkModel(loop)).toThrow('child index must point later');
    const wide = copy(); wide.targets.optimistic.trees[0].nodes[0].f = 3;
    expect(() => parseWalkModel(wide)).toThrow('feature index out of range');
    const noBase = copy(); delete noBase.targets.conservative.base;
    expect(() => parseWalkModel(noBase)).toThrow('conservative: base is not a number');
    expect(() => parseWalkModel({ ...copy(), confidence: 2 })).toThrow('confidence');
  });
});

describe('evaluateTarget', () => {
  it('adds the base and one leaf per tree, going left at or below the threshold and right above it', () => {
    const t = { base: 1, trees: [
      { nodes: [{ f: 0, t: 5, l: 1, r: 2 }, { v: 0.5 }, { v: 2 }] },
      { nodes: [{ v: 0.25 }] },
    ] };
    expect(evaluateTarget(t, [5])).toBeCloseTo(1.75, 10);
    expect(evaluateTarget(t, [5.0001])).toBeCloseTo(3.25, 10);
    expect(evaluateTarget(t, [NaN])).toBeCloseTo(3.25, 10);
  });
});

describe('TreeWalkEstimator', () => {
  const short = { lat: A.lat, lon: A.lon + 0.0036 }; // about 330 m
  it('corrects the baseline by the model for each quantile', () => {
    const tree = new TreeWalkEstimator(base, MODEL);
    const b = base.estimate(A, short);
    expect(haversineMeters(A, short)).toBeLessThan(500);
    const e = tree.estimate(A, short);
    expect(e.expectedSec).toBe(Math.round(b.expectedSec * 0.9));
    expect(e.optimisticSec).toBe(Math.round(b.expectedSec * 0.8));
    expect(e.conservativeSec).toBe(Math.round(b.expectedSec * 1.05));
    const f = tree.estimate(A, B);
    expect(f.expectedSec).toBe(Math.round(base.estimate(A, B).expectedSec * 1.2));
    expect(f.confidence).toBe(0.7);
  });

  it('puts crossing quantiles in order and leaves a zero walk at zero', () => {
    const crossed: QuantileWalkModel = { ...MODEL, targets: { optimistic: MODEL.targets.conservative, expected: MODEL.targets.expected, conservative: MODEL.targets.optimistic } };
    const e = new TreeWalkEstimator(base, crossed).estimate(A, B);
    expect(e.optimisticSec).toBeLessThanOrEqual(e.expectedSec);
    expect(e.expectedSec).toBeLessThanOrEqual(e.conservativeSec);
    expect(new TreeWalkEstimator(base, MODEL).estimate(A, A).expectedSec).toBe(0);
  });

  it('can be wrapped by the personal calibration, which then scales the model', () => {
    const personal = new PersonalWalkEstimator(new TreeWalkEstimator(base, MODEL), calibrationSummary(log(Array(40).fill(1.2))));
    const modelOnly = new TreeWalkEstimator(base, MODEL).estimate(A, B).expectedSec;
    expect(personal.estimate(A, B).expectedSec).toBeGreaterThan(modelOnly);
  });
});

describe('personalisedWalking', () => {
  const tuned = new BaselineWalkEstimator(TUNED_WALK_OPTIONS);
  const tunedTransfer = new BaselineWalkEstimator(TUNED_TRANSFER_WALK_OPTIONS);

  it('with nothing given, behaves exactly like the engine defaults', () => {
    const p = personalisedWalking();
    expect(p.walk.estimate(A, B)).toEqual(tuned.estimate(A, B));
    expect(p.transferWalk.estimate(A, B)).toEqual(tunedTransfer.estimate(A, B));
    expect(personalisedWalking({ summary: calibrationSummary(emptyCalibration()) }).walk.estimate(A, B)).toEqual(tuned.estimate(A, B));
  });

  it('applies the personal pace on top, and the reference stays free of it', () => {
    const summary = calibrationSummary(log(Array(40).fill(1.3)));
    const p = personalisedWalking({ summary });
    expect(p.referenceWalk.estimate(A, B)).toEqual(tuned.estimate(A, B));
    expect(p.walk.estimate(A, B).expectedSec).toBeGreaterThan(tuned.estimate(A, B).expectedSec);
    expect(p.transferWalk.estimate(A, B).expectedSec).toBeGreaterThan(tunedTransfer.estimate(A, B).expectedSec);
  });

  it('puts the model under the personal pace, and the reference includes the model but not the pace', () => {
    const summary = calibrationSummary(log(Array(40).fill(1.1)));
    const p = personalisedWalking({ model: MODEL, summary });
    const modelOnly = personalisedWalking({ model: MODEL });
    expect(p.referenceWalk.estimate(A, B)).toEqual(modelOnly.walk.estimate(A, B));
    expect(p.walk.estimate(A, B).expectedSec).toBeGreaterThan(modelOnly.walk.estimate(A, B).expectedSec);
  });
});

describe('which model a log was made with (v75)', () => {
  const model = (base: number, note = 'a') => parseWalkModel({
    version: 1, features: ['straightM'], note,
    targets: { optimistic: { base, trees: [] }, expected: { base, trees: [] }, conservative: { base, trees: [] } },
  });

  it('has no model id without a model, and an empty log then carries none', () => {
    expect(walkModelId()).toBeUndefined();
    expect(emptyCalibration()).toEqual({ version: 1, logRatios: [] });
    expect(calibrationMatchesModel(emptyCalibration(), undefined)).toBe(true);
  });

  it('gives the same id for the same numbers, whatever the note, and a different id when a number changes', () => {
    expect(walkModelId(model(0.1))).toMatch(/^m-[0-9a-f]{8}$/);
    expect(walkModelId(model(0.1, 'x'))).toBe(walkModelId(model(0.1, 'y')));
    expect(walkModelId(model(0.1))).not.toBe(walkModelId(model(0.2)));
  });

  it('keeps the model id through new observations and through JSON', () => {
    const id = walkModelId(model(0.1));
    const added = addObservation(emptyCalibration(id), walk(1.1)).state;
    expect(added.modelId).toBe(id);
    expect(parseCalibration(JSON.parse(JSON.stringify(added)))).toEqual(added);
    expect(calibrationMatchesModel(added, id)).toBe(true);
    expect(calibrationMatchesModel(added, undefined)).toBe(false);
    expect(calibrationMatchesModel(emptyCalibration(), id)).toBe(false);
  });

  it('refuses a stored model id that is not a short non-empty string', () => {
    for (const bad of [5, '', 'x'.repeat(65), null]) expect(parseCalibration({ version: 1, logRatios: [], modelId: bad })).toBeUndefined();
  });
});
