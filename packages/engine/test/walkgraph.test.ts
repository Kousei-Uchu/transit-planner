import { describe, expect, it } from 'vitest';
import {
  GraphWalkEstimator, WalkRouter, buildWalkGraph, deserializeWalkGraph, isWalkableWay, serializeWalkGraph,
  type OsmElement,
} from '../src';

// A 10 x 10 street grid, 0.0009 degrees (about 83 m east-west, 100 m north-south) apart, near Central Station.
const LAT0 = -33.884, LON0 = 151.206, STEP = 0.0009;
const id = (r: number, c: number): number => 1000 + r * 10 + c;
function grid(extra: OsmElement[] = [], tagsFor: (r: number, c: number, horizontal: boolean) => Record<string, string> = () => ({ highway: 'residential' })): OsmElement[] {
  const els: OsmElement[] = [];
  for (let r = 0; r < 10; r++) for (let c = 0; c < 10; c++) els.push({ type: 'node', id: id(r, c), lat: LAT0 + r * STEP, lon: LON0 + c * STEP });
  let w = 1;
  for (let r = 0; r < 10; r++) els.push({ type: 'way', id: w++, nodes: Array.from({ length: 10 }, (_, c) => id(r, c)), tags: tagsFor(r, 0, true) });
  for (let c = 0; c < 10; c++) els.push({ type: 'way', id: w++, nodes: Array.from({ length: 10 }, (_, r) => id(r, c)), tags: tagsFor(0, c, false) });
  return [...els, ...extra];
}
const at = (r: number, c: number) => ({ lat: LAT0 + r * STEP, lon: LON0 + c * STEP });

describe('isWalkableWay', () => {
  it('accepts paths and streets, rejects motorways, private and foot=no', () => {
    expect(isWalkableWay({ highway: 'footway' })).toBe(true);
    expect(isWalkableWay({ highway: 'steps' })).toBe(true);
    expect(isWalkableWay({ highway: 'residential' })).toBe(true);
    expect(isWalkableWay({ highway: 'motorway' })).toBe(false);
    expect(isWalkableWay({ highway: 'trunk' })).toBe(false);
    expect(isWalkableWay({ highway: 'trunk', foot: 'yes' })).toBe(true);
    expect(isWalkableWay({ highway: 'residential', foot: 'no' })).toBe(false);
    expect(isWalkableWay({ highway: 'service', access: 'private' })).toBe(false);
    expect(isWalkableWay({ highway: 'service', service: 'driveway' })).toBe(false);
    expect(isWalkableWay({ railway: 'platform' })).toBe(true);
    expect(isWalkableWay({ building: 'yes' })).toBe(false);
    expect(isWalkableWay(undefined)).toBe(false);
  });
});

describe('buildWalkGraph and WalkRouter', () => {
  it('builds a connected graph and routes along it', () => {
    const { graph, stats } = buildWalkGraph(grid());
    expect(stats.nodes).toBe(100);
    expect(stats.mainNodes).toBe(100);
    const router = new WalkRouter(graph);
    const r = router.walk(at(0, 0), at(0, 9))!;
    // 9 blocks of 0.0009 degrees of longitude, about 83 m each at this latitude.
    expect(r.distanceM).toBeGreaterThan(740);
    expect(r.distanceM).toBeLessThan(760);
    expect(r.seconds).toBeCloseTo(r.distanceM / 1.25, 0);
  });

  it('goes around a missing street instead of through it', () => {
    // Remove the middle of the horizontal street at row 5 by not connecting it (foot=no way splits nothing): use foot=no on row 0.
    const els = grid([], (r, c, h): Record<string, string> => (h && r === 0 ? { highway: "residential", foot: "no" } : { highway: "residential" }));
    const { graph } = buildWalkGraph(els);
    const router = new WalkRouter(graph);
    // Row 0 cannot be walked along, so (0,0) to (0,9) goes up one block (about 100 m), across row 1 and back down: about 200 m more than the 748 m straight run.
    const r = router.walk(at(0, 0), at(0, 9))!;
    expect(r.distanceM).toBeGreaterThan(9 * 83 + 150);
  });

  it('takes steps slowly and traffic signals add waiting', () => {
    const plain = new WalkRouter(buildWalkGraph(grid()).graph);
    const base = plain.walk(at(0, 0), at(0, 5))!.seconds;
    const stepsGraph = buildWalkGraph(grid([], (r, c, h): Record<string, string> => (h && r === 0 ? { highway: "steps" } : { highway: "residential" }))).graph;
    // Steps along row 0 cost 1.6x, so the router may leave row 0, but the cost cannot be below plain.
    expect(new WalkRouter(stepsGraph).walk(at(0, 0), at(0, 5))!.seconds).toBeGreaterThanOrEqual(base);
    const signals = grid([{ type: 'node', id: id(0, 3), lat: LAT0, lon: LON0 + 3 * STEP, tags: { highway: 'traffic_signals' } }]);
    // The later duplicate node entry replaces the plain one in the map, so the signal applies.
    const withSignals = new WalkRouter(buildWalkGraph(signals).graph).walk(at(0, 0), at(0, 5))!.seconds;
    expect(withSignals).toBeGreaterThan(base + 15);
  });

  it('does not snap to small isolated pieces', () => {
    const island: OsmElement[] = [
      { type: 'node', id: 9001, lat: LAT0 + 0.05, lon: LON0 }, { type: 'node', id: 9002, lat: LAT0 + 0.05, lon: LON0 + 0.0005 },
      { type: 'way', id: 900, nodes: [9001, 9002], tags: { highway: 'footway' } },
    ];
    const { graph, stats } = buildWalkGraph(grid(island));
    expect(stats.droppedSmallPieces).toBe(1);
    const router = new WalkRouter(graph);
    expect(router.snap({ lat: LAT0 + 0.05, lon: LON0 })).toBeUndefined();
  });

  it('returns undefined far from any path', () => {
    const router = new WalkRouter(buildWalkGraph(grid()).graph);
    expect(router.walk({ lat: -33.5, lon: 151 }, at(1, 1))).toBeUndefined();
  });

  it('survives a binary round trip', () => {
    const { graph } = buildWalkGraph(grid());
    const copy = deserializeWalkGraph(serializeWalkGraph(graph));
    expect(copy.nodeCount).toBe(graph.nodeCount);
    expect(Array.from(copy.targets)).toEqual(Array.from(graph.targets));
    expect(Array.from(copy.lengthM)).toEqual(Array.from(graph.lengthM));
    const a = new WalkRouter(graph).walk(at(1, 1), at(8, 7))!;
    const b = new WalkRouter(copy).walk(at(1, 1), at(8, 7))!;
    expect(b.seconds).toBeCloseTo(a.seconds, 6);
    expect(() => deserializeWalkGraph(new Uint8Array(20))).toThrow(/bad header/);
  });
});

describe('GraphWalkEstimator', () => {
  const router = new WalkRouter(buildWalkGraph(grid()).graph);

  it('uses the graph when it can and reports the path length', () => {
    const est = new GraphWalkEstimator(router);
    const e = est.estimate(at(0, 0), at(5, 5));
    expect(est.counts.routed).toBe(1);
    expect(e.distanceM).toBeGreaterThan(900); // 5 blocks across + 5 up on a grid, not the diagonal
    expect(e.optimisticSec).toBeLessThan(e.expectedSec);
    expect(e.conservativeSec).toBeGreaterThan(e.expectedSec);
  });

  it('falls back to the baseline off the network and never throws', () => {
    const est = new GraphWalkEstimator(router);
    const e = est.estimate({ lat: -33.5, lon: 151 }, { lat: -33.5, lon: 151.002 });
    expect(est.counts.fallback).toBe(1);
    expect(e.expectedSec).toBeGreaterThan(0);
  });

  it('caches repeated pairs', () => {
    const est = new GraphWalkEstimator(router);
    est.estimate(at(0, 0), at(3, 3));
    est.estimate(at(0, 0), at(3, 3));
    expect(est.counts.routed).toBe(1);
  });

  it('adds no fixed time to a walk of a few metres', () => {
    const est = new GraphWalkEstimator(router);
    const e = est.estimate(at(2, 2), { lat: at(2, 2).lat + 0.00003, lon: at(2, 2).lon });
    expect(e.expectedSec).toBeLessThan(10);
  });
});
