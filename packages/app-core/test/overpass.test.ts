import { describe, expect, it } from 'vitest';
import { overpassToOsm, type OverpassElement } from '../src/overpass';
import { buildRoadGraph, nearestNode, routeRoad } from '../src/roadGraph';

const tileA: OverpassElement[] = [
  { type: 'node', id: 1, lat: 0, lon: 0 },
  { type: 'node', id: 2, lat: 0, lon: 0.001, tags: { highway: 'traffic_signals' } },
  { type: 'way', id: 10, nodes: [1, 2, 3], tags: { highway: 'residential' } },
];
const tileB: OverpassElement[] = [
  { type: 'node', id: 2, lat: 0, lon: 0.001 }, // same node again, no tags
  { type: 'node', id: 3, lat: 0, lon: 0.002 },
  { type: 'relation', id: 20, tags: { type: 'restriction', restriction: 'no_left_turn' }, members: [{ type: 'way', ref: 10, role: 'from' }] },
  { type: 'relation', id: 21, tags: { type: 'route' }, members: [] },
];

describe('overpassToOsm', () => {
  it('merges tiles, keeps the tagged copy of a shared node and only turn restrictions', () => {
    const d = overpassToOsm([tileA, tileB]);
    expect(d.nodes).toHaveLength(3);
    expect(d.nodes.find((n) => n.id === 2)!.tags).toEqual({ highway: 'traffic_signals' });
    expect(d.relations!.map((r) => r.id)).toEqual([20]);
  });
  it('drops node references that never arrived, and ways left with fewer than two nodes', () => {
    const d = overpassToOsm([[{ type: 'node', id: 1, lat: 0, lon: 0 }, { type: 'way', id: 1, nodes: [1, 99], tags: { highway: 'service' } }]]);
    expect(d.ways).toHaveLength(0);
    const e = overpassToOsm([tileA]); // node 3 is missing from tile A alone
    expect(e.ways[0]!.nodes).toEqual([1, 2]);
  });
  it('gives data that the road graph can route on', () => {
    const g = buildRoadGraph(overpassToOsm([tileA, tileB]), 'drive');
    const a = nearestNode(g, 0, 0)!;
    const b = nearestNode(g, 0, 0.002)!;
    expect(routeRoad(g, a, b)!.metres).toBeGreaterThan(200);
  });
});
