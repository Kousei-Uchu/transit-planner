import { describe, expect, it } from 'vitest';
import { buildCompactRoadGraph, nearestCompactNode, routeCompact } from '../src/compactRoad';
import { driveSteps } from '../src/driveSteps';
import { DEFAULT_TURN_COSTS, type OsmData } from '../src/roadGraph';

/** A place given in metres east and north of the start. */
const at = (x: number, y: number) => ({ lat: -33.87 + y / 111_195, lon: 151.2 + x / (111_195 * Math.cos((-33.87 * Math.PI) / 180)) });
type Way = [name: string, nodes: number[], tags?: Record<string, string>];

function steps(places: Record<number, [number, number]>, ways: Way[], from: number, to: number) {
  const data: OsmData = {
    nodes: Object.entries(places).map(([id, [x, y]]) => ({ id: Number(id), ...at(x, y) })),
    ways: ways.map(([name, nodes, tags], i) => ({ id: 100 + i, nodes, tags: { highway: 'residential', ...(name ? { name } : {}), ...tags } })),
  };
  const g = buildCompactRoadGraph(data);
  const find = (id: number) => nearestCompactNode(g, at(...places[id]!).lat, at(...places[id]!).lon, 1)!;
  return driveSteps(g, routeCompact(g, find(from), find(to))!);
}

describe('driving steps', () => {
  it('says nothing about a bend with no other road, and gives each turn and its distance', () => {
    // East along First, which bends north by itself, then left into Second at a crossing.
    const got = steps(
      { 1: [0, 0], 2: [200, 0], 3: [200, 200], 4: [200, 400], 5: [0, 200], 6: [400, 200] },
      [['First Street', [1, 2, 3]], ['First Street', [3, 4]], ['Second Street', [6, 3, 5]]],
      1, 5,
    );
    expect(got.map((s) => s.text)).toEqual(['Head east on First Street', 'Turn left onto Second Street', 'Arrive at your destination']);
    expect(got[0]!.metres).toBeCloseTo(400, -1);
    expect(got[1]!.metres).toBeCloseTo(200, -1);
  });

  it('counts roundabout exits passed, and not the road come in on', () => {
    // A diamond driven clockwise (as in Australia): in from the west, past the north road, out to the east.
    const got = steps(
      { 1: [-200, 0], 2: [-20, 0], 3: [0, 20], 4: [20, 0], 5: [0, -20], 6: [0, 200], 7: [200, 0], 8: [0, -200] },
      [
        ['West Road', [1, 2]], ['North Road', [3, 6]], ['East Road', [4, 7]], ['South Road', [5, 8]],
        ['', [2, 3, 4, 5, 2], { junction: 'roundabout' }],
      ],
      1, 7,
    );
    expect(got[1]).toMatchObject({ kind: 'roundabout', exit: 2, text: 'At the roundabout, take the 2nd exit onto East Road' });
    expect(got).toHaveLength(3);
  });

  it('names a motorway exit by where the signs point', () => {
    // The ramp ends at node 4 and runs on as a street, so there is a destination that can be driven from.
    const got = steps(
      { 1: [0, 0], 2: [0, 500], 3: [0, 1000], 4: [-60, 700], 5: [-90, 800] },
      [
        ['M1', [1, 2, 3], { highway: 'motorway' }],
        ['', [2, 4], { highway: 'motorway_link', oneway: 'yes', destination: 'Newtown' }],
        ['King Street', [4, 5]],
      ],
      1, 5,
    );
    expect(got[1]).toMatchObject({ kind: 'exit', text: 'Take the exit on the left towards Newtown' });
  });

  it('calls two quick turns across a median one U-turn', () => {
    // East along the near side, across a 15 m gap, then west along the far side.
    const got = steps(
      { 1: [0, 0], 2: [200, 0], 3: [300, 0], 4: [200, 15], 5: [0, 15], 6: [300, 15], 7: [-100, 15] },
      [
        ['High Street', [1, 2, 3], { oneway: 'yes' }],
        ['', [2, 4]],
        ['High Street', [6, 4, 5], { oneway: 'yes' }],
        ['High Street', [5, 7]],
      ],
      1, 7,
    );
    expect(got[1]).toMatchObject({ kind: 'uturn', text: 'Make a U-turn onto High Street' });
  });

  it('will go a little further to avoid cutting through a lane', () => {
    // Two ways from 1 to 4: straight on along the street, or a slightly shorter zig-zag through a lane.
    const data: OsmData = {
      nodes: ([[1, 0, 0], [2, 100, 0], [3, 200, 100], [4, 300, 100], [5, 100, 100]] as const).map(([id, x, y]) => ({ id, ...at(x, y) })),
      ways: [
        { id: 1, nodes: [1, 2], tags: { highway: 'residential', name: 'Main Street' } },
        { id: 2, nodes: [2, 5, 3], tags: { highway: 'residential', name: 'Back Lane' } },
        { id: 3, nodes: [3, 4], tags: { highway: 'residential', name: 'Main Street' } },
        { id: 4, nodes: [2, 3], tags: { highway: 'residential', name: 'Wide Street', maxspeed: '35' } },
      ],
    };
    const g = buildCompactRoadGraph(data);
    const find = (id: number) => { const n = data.nodes[id - 1]!; return nearestCompactNode(g, n.lat, n.lon, 1)!; };
    const names = (turnCosts?: typeof DEFAULT_TURN_COSTS) =>
      driveSteps(g, routeCompact(g, find(1), find(4), turnCosts ? { turnCosts } : {})!).map((s) => s.road);
    expect(names()).toContain('Back Lane');
    expect(names(DEFAULT_TURN_COSTS)).not.toContain('Back Lane');
  });

  it('keeps quiet going straight through a crossroads, and announces a new name', () => {
    const got = steps(
      { 1: [0, 0], 2: [200, 0], 3: [400, 0], 4: [200, 200], 5: [200, -200] },
      [['Old Street', [1, 2]], ['New Street', [2, 3]], ['Cross Street', [4, 2, 5]]],
      1, 3,
    );
    expect(got.map((s) => s.text)).toEqual(['Head east on Old Street', 'Continue onto New Street', 'Arrive at your destination']);
  });
});
