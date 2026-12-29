import { describe, expect, it } from 'vitest';
import { buildCompactRoadGraph, routeCompact } from '../src/compactRoad';
import { NO_DRIVE_PREFS } from '../src/drivingPrefs';
import type { OsmData, RoadOptions } from '../src/roadGraph';

/** A square of streets with lights at every third corner and a tolled road every sixth row. */
function town(size: number): OsmData {
  const id = (x: number, y: number) => y * size + x + 1;
  const nodes = [], ways = [];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const tags: Record<string, string> = (x + y) % 3 === 0 ? { highway: 'traffic_signals' } : {};
    nodes.push({ id: id(x, y), lat: -33.9 + y * 0.002, lon: 151 + x * 0.002, tags });
  }
  for (let i = 0; i < size; i++) {
    const tags: Record<string, string> = i % 6 === 3 ? { highway: 'motorway', toll: 'yes', oneway: 'no' } : { highway: 'residential' };
    ways.push({ id: i + 1, nodes: Array.from({ length: size }, (_, x) => id(x, i)), tags });
    ways.push({ id: size + i + 1, nodes: Array.from({ length: size }, (_, y) => id(i, y)), tags: { highway: 'residential' } });
  }
  return { nodes, ways };
}

describe('landmarks that count traffic lights', () => {
  const g = buildCompactRoadGraph(town(30));
  const { landmarks: _, ...plain } = g;

  it('find routes that cost exactly what a search without them finds', () => {
    const choices: RoadOptions[] = [{}, { signalSeconds: 0 }, { signalSeconds: 40 }, { drive: { ...NO_DRIVE_PREFS, set: { toll: 'avoid' } } }];
    for (const [a, b] of [[0, 899], [29, 870], [95, 119], [600, 17]] as const) {
      for (const options of choices) {
        expect(routeCompact(g, a, b, options)!.cost).toBeCloseTo(routeCompact(plain, a, b, options)!.cost, 6);
      }
    }
  });
});
