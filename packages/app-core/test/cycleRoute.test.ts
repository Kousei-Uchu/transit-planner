import { describe, expect, it } from 'vitest';
import { buildCompactRoadGraph, decodeRoadGraph, encodeRoadGraph } from '../src/compactRoad';
import { addHeights, nearestCycleNode, routeCycle } from '../src/cycleRoute';
import { DEFAULT_CYCLE_PROFILE } from '../src/cycling';

const at = (x: number, y: number) => ({ lat: y / 111_320, lon: x / 111_320 });
// A busy road straight across, and a longer cycleway looping beside it.
const graph = (roadTags: Record<string, string>, pathTags: Record<string, string> = { highway: 'cycleway' }) =>
  decodeRoadGraph(encodeRoadGraph(buildCompactRoadGraph({
    nodes: [{ id: 1, ...at(0, 0) }, { id: 2, ...at(1000, 0) }, { id: 3, ...at(0, 200) }, { id: 4, ...at(1000, 200) }],
    ways: [
      { id: 1, nodes: [1, 2], tags: roadTags },
      { id: 2, nodes: [1, 3, 4, 2], tags: pathTags },
    ],
  }, 'cycle')));
const ride = (g: ReturnType<typeof graph>, style: 'safer' | 'faster', a = at(0, 0), b = at(1000, 0)) =>
  routeCycle(g, nearestCycleNode(g, a.lat, a.lon)!, nearestCycleNode(g, b.lat, b.lon)!, { ...DEFAULT_CYCLE_PROFILE, style })!;

describe('cycling routes', () => {
  it('takes the cycleway when safer, the road when faster', () => {
    const g = graph({ highway: 'primary' });
    expect(Math.abs(ride(g, 'safer').metres - 1400)).toBeLessThan(5);
    expect(Math.abs(ride(g, 'faster').metres - 1000)).toBeLessThan(5);
    expect(g.landmarks).toBeUndefined();
  });

  it('pushes the bike against a one-way street, and says where', () => {
    const g = graph({ highway: 'residential', oneway: 'yes' }, { highway: 'footway', foot: 'no' });
    const back = ride(g, 'safer', at(1000, 0), at(0, 0));
    expect(back.walking).toEqual([[0, 1]]);
    expect(Math.abs(back.walkingMetres - 1000)).toBeLessThan(5);
    expect(ride(g, 'safer').walking).toEqual([]);
  });

  it('has no route where the bike may neither be ridden nor pushed', () => {
    const g = graph({ highway: 'motorway' }, { highway: 'path', access: 'private' });
    expect(nearestCycleNode(g, 0, 0)).toBeUndefined();
  });
});

describe('surfaces and hills', () => {
  it('avoids gravel only when asked, and says how much of it there is', () => {
    const g = graph({ highway: 'residential', surface: 'asphalt' }, { highway: 'cycleway', surface: 'gravel' });
    const paved = routeCycle(g, nearestCycleNode(g, 0, 0)!, nearestCycleNode(g, at(1000, 0).lat, at(1000, 0).lon)!, { ...DEFAULT_CYCLE_PROFILE, avoidUnpaved: true })!;
    expect(paved.unpavedMetres).toBe(0);
    const g2 = graph({ highway: 'primary' }, { highway: 'cycleway', surface: 'gravel' });
    expect(ride(g2, 'safer').unpavedMetres).toBeGreaterThan(1000);
  });

  it('goes round a hill, counts the climb, and keeps it in the file', () => {
    // A straight path over a steep hill, and a flat one looping round it.
    const data = {
      nodes: [{ id: 1, ...at(0, 0) }, { id: 2, ...at(250, 0) }, { id: 3, ...at(500, 0) }, { id: 4, ...at(750, 0) }, { id: 5, ...at(1000, 0) }, { id: 6, ...at(0, 200) }, { id: 7, ...at(1000, 200) }],
      ways: [{ id: 1, nodes: [1, 2, 3, 4, 5], tags: { highway: 'cycleway' } }, { id: 2, nodes: [1, 6, 7, 5], tags: { highway: 'cycleway' } }],
    };
    const built = buildCompactRoadGraph(data, 'cycle');
    addHeights(built, (lat, lon) => (Math.abs(lat) < 0.0001 ? Math.max(0, 200 - Math.abs(lon * 111_320 - 500) / 2.5) : 0));
    const g = decodeRoadGraph(encodeRoadGraph(built));
    expect(ride(g, 'faster').metres).toBeGreaterThan(1300);
    const over = ride(g, 'faster', at(0, 0), at(500, 0));
    expect(over.climbM).toBeGreaterThan(20);
    expect(over.steepestPercent).toBeGreaterThan(3);
    expect(over.profile![0]![0]).toBe(0);
  });
});
