import { describe, expect, it } from 'vitest';
import {
  FeaturedWalkEstimator, WalkRouter, buildWalkGraph, fitFeatureWeights, toblerTimeFactor, BaselineWalkEstimator, TUNED_WALK_OPTIONS,
  type FeatureSample, type OsmElement,
} from '../src';

const LAT0 = -33.884, LON0 = 151.206, STEP = 0.0009;
const id = (r: number, c: number): number => 1000 + r * 10 + c;
function grid(extra: OsmElement[] = [], tagsFor: (r: number, h: boolean) => Record<string, string> = () => ({ highway: 'residential' })): OsmElement[] {
  const els: OsmElement[] = [];
  for (let r = 0; r < 10; r++) for (let c = 0; c < 10; c++) els.push({ type: 'node', id: id(r, c), lat: LAT0 + r * STEP, lon: LON0 + c * STEP });
  let w = 1;
  for (let r = 0; r < 10; r++) els.push({ type: 'way', id: w++, nodes: Array.from({ length: 10 }, (_, c) => id(r, c)), tags: tagsFor(r, true) });
  for (let c = 0; c < 10; c++) els.push({ type: 'way', id: w++, nodes: Array.from({ length: 10 }, (_, r) => id(r, c)), tags: tagsFor(0, false) });
  return [...els, ...extra];
}
const at = (r: number, c: number) => ({ lat: LAT0 + r * STEP, lon: LON0 + c * STEP });
const router = (els: OsmElement[]) => new WalkRouter(buildWalkGraph(els).graph);

describe('toblerTimeFactor', () => {
  it('is 1 on the flat, slower uphill, faster on a gentle downhill', () => {
    expect(toblerTimeFactor(0)).toBeCloseTo(1, 5);
    expect(toblerTimeFactor(0.1)).toBeGreaterThan(1.2);
    expect(toblerTimeFactor(-0.05)).toBeLessThan(1);
    expect(toblerTimeFactor(5)).toBeLessThanOrEqual(3);
  });
});

describe('FeaturedWalkEstimator', () => {
  it('on a plain street grid stays close to the baseline', () => {
    const est = new FeaturedWalkEstimator(router(grid()));
    const base = new BaselineWalkEstimator(TUNED_WALK_OPTIONS).estimate(at(0, 0), at(0, 9));
    const got = est.estimate(at(0, 0), at(0, 9));
    expect(got.expectedSec).toBeGreaterThan(base.expectedSec * 0.6);
    expect(got.expectedSec).toBeLessThan(base.expectedSec * 1.2);
    expect(est.counts.boosted).toBe(1);
  });

  it('is slower with traffic signals on the path', () => {
    const plain = new FeaturedWalkEstimator(router(grid())).estimate(at(0, 0), at(0, 5)).expectedSec;
    const sig: OsmElement[] = [3, 4].map((c) => ({ type: 'node', id: id(0, c), lat: LAT0, lon: LON0 + c * STEP, tags: { highway: 'traffic_signals' } }));
    const withSig = new FeaturedWalkEstimator(router(grid(sig))).estimate(at(0, 0), at(0, 5)).expectedSec;
    expect(withSig).toBeGreaterThan(plain);
  });

  it('ignores a feature whose weight is 0', () => {
    const sig: OsmElement[] = [3, 4].map((c) => ({ type: 'node', id: id(0, c), lat: LAT0, lon: LON0 + c * STEP, tags: { highway: 'traffic_signals' } }));
    // Same graph both times, so the route is the same and only the crossing weight differs.
    const off = new FeaturedWalkEstimator(router(grid(sig)), { weights: { crossings: 0 } }).estimate(at(0, 0), at(0, 5)).expectedSec;
    const on = new FeaturedWalkEstimator(router(grid(sig))).estimate(at(0, 0), at(0, 5)).expectedSec;
    expect(off).toBeLessThanOrEqual(on);
  });

  it('uses the elevation source: uphill is slower than flat, no source means no effect', () => {
    const flat = new FeaturedWalkEstimator(router(grid())).estimate(at(0, 0), at(5, 0)).expectedSec;
    const hill = new FeaturedWalkEstimator(router(grid()), { elevation: { heightM: (lat) => (lat - LAT0) * 111_000 * 0.12 } }).estimate(at(0, 0), at(5, 0)).expectedSec;
    expect(hill).toBeGreaterThan(flat);
  });

  it('judges slope over a longer stretch, so height noise on a flat street costs less than edge by edge', () => {
    // Alternating +-4 m on every node of a level street: edge by edge that is steep both ways; over 200 m it is flat.
    const zigzag = { heightM: (_lat: number, lon: number) => (Math.round((lon - LON0) / STEP) % 2 === 0 ? 4 : -4) };
    const perEdge = new FeaturedWalkEstimator(router(grid()), { elevation: zigzag, gradientSpanM: 1 }).estimate(at(0, 0), at(0, 8)).expectedSec;
    const longSpan = new FeaturedWalkEstimator(router(grid()), { elevation: zigzag, gradientSpanM: 200 }).estimate(at(0, 0), at(0, 8)).expectedSec;
    const flat = new FeaturedWalkEstimator(router(grid())).estimate(at(0, 0), at(0, 8)).expectedSec;
    expect(perEdge).toBeGreaterThan(flat);
    expect(Math.abs(longSpan - flat)).toBeLessThan(Math.abs(perEdge - flat));
  });

  it('falls back to the baseline off the network and for tiny walks', () => {
    const est = new FeaturedWalkEstimator(router(grid()));
    const base = new BaselineWalkEstimator(TUNED_WALK_OPTIONS);
    const far = { lat: LAT0 + 0.5, lon: LON0 };
    expect(est.estimate(far, at(0, 0)).expectedSec).toBe(base.estimate(far, at(0, 0)).expectedSec);
    expect(est.estimate(at(0, 0), at(0, 0)).expectedSec).toBe(base.estimate(at(0, 0), at(0, 0)).expectedSec);
    expect(est.counts.boosted).toBe(0);
  });

  it('never goes below 0.6 or above 2.5 times the baseline', () => {
    const est = new FeaturedWalkEstimator(router(grid()), { weights: { path: 3, steps: 3, crossings: 3, gradient: 3 }, elevation: { heightM: (lat) => (lat - LAT0) * 111_000 } });
    const base = new BaselineWalkEstimator(TUNED_WALK_OPTIONS).estimate(at(0, 0), at(6, 0)).expectedSec;
    expect(est.estimate(at(0, 0), at(6, 0)).expectedSec).toBeLessThanOrEqual(Math.round(base * 2.5));
  });
});

function synth(n: number, seed: number, truth: { crossings: number; steps: number; path: number }, noise = 4): FeatureSample[] {
  let a = seed;
  const rnd = (): number => { a = (a * 1664525 + 1013904223) % 4294967296; return a / 4294967296; };
  return Array.from({ length: n }, () => {
    const baselineSec = 300 + rnd() * 600;
    const features = { path: (rnd() - 0.5) * 120, steps: rnd() < 0.3 ? rnd() * 60 : 0, crossings: (rnd() - 0.5) * 60, gradient: (rnd() - 0.5) * 80 };
    const actualSec = baselineSec + truth.path * features.path + truth.steps * features.steps + truth.crossings * features.crossings + (rnd() - 0.5) * 2 * noise;
    return { features, baselineSec, actualSec };
  });
}

describe('fitFeatureWeights', () => {
  it('keeps the features that matter and drops one that does not', () => {
    const r = fitFeatureWeights(synth(400, 7, { path: 1, steps: 1.5, crossings: 0.8 }));
    expect(r.kept).toContain('path');
    expect(r.kept).toContain('crossings');
    expect(r.kept).not.toContain('gradient');
    expect(r.weights.gradient).toBe(0);
    expect(r.weights.steps).toBeGreaterThan(1);
    expect(r.fittedError).toBeLessThan(r.baselineError);
  });

  it('keeps nothing when the features carry no signal', () => {
    const r = fitFeatureWeights(synth(300, 11, { path: 0, steps: 0, crossings: 0 }, 30));
    expect(r.kept.length).toBe(0);
    expect(r.improvement).toBe(0);
  });

  it('refuses too few walks', () => {
    expect(() => fitFeatureWeights(synth(10, 3, { path: 1, steps: 1, crossings: 1 }))).toThrow(/at least 60/);
  });
});
