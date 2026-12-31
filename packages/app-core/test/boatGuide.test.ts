import { describe, expect, it } from 'vitest';
import { startBoatGuide, stepBoatGuide, type BoatGuide } from '../src/boatGuide';
import { closedEdges, parseParks, tagBannedWays } from '../src/roadBlocks';
import { buildCompactRoadGraph, routeCompact } from '../src/compactRoad';

// East 1 km, then north 1 km, in dense points like a planned route.
const LAT = -33.85, LON = 151.2;
const dLat = 1 / 111_320, dLon = dLat / Math.cos((LAT * Math.PI) / 180);
const at = (x: number, y: number) => ({ lat: LAT + y * dLat, lon: LON + x * dLon });
const path = [...Array.from({ length: 51 }, (_, i) => at(i * 20, 0)), ...Array.from({ length: 50 }, (_, i) => at(1000, (i + 1) * 20))];

const step = (g: BoatGuide, x: number, y: number, t: number) => stepBoatGuide(g, { ...at(x, y), accuracyM: 5, speedMps: 5 }, t * 1000, 10);

describe('boat guidance', () => {
  it('reduces the line to its turning points', () => {
    expect(startBoatGuide(path).session.waypoints).toHaveLength(3);
  });

  it('announces the turn once, then arrival', () => {
    let { guide, view } = step(startBoatGuide(path), 800, 0, 0);
    expect(view.speech).toMatch(/turn to port 90 degrees/);
    ({ guide, view } = step(guide, 850, 0, 10));
    expect(view.speech).toBeUndefined();
    ({ guide, view } = step(guide, 1000, 1000, 200));
    expect(view.status).toBe('arrived');
  });

  it('moves to the next leg after a wide corner', () => {
    const { view } = step(startBoatGuide(path), 1060, 300, 0);
    expect(view.headingDeg).toBe(0);
    expect(view.status).toBe('on_route');
  });

  it('says once that the boat is off route, and reports a lost position', () => {
    let { guide, view } = step(startBoatGuide(path), 500, 400, 0);
    expect(view.status).toBe('off_route');
    expect(view.speech).toBeDefined();
    ({ guide, view } = step(guide, 500, 420, 5));
    expect(view.speech).toBeUndefined();
    expect(stepBoatGuide(guide, undefined, 500_000, 10).view.status).toBe('lost');
  });
});

describe('road blocks', () => {
  // A square block: 1-2 is the short way, 1-3-4-2 the long way.
  const node = (id: number, x: number, y: number) => ({ id, ...at(x, y) });
  const way = (id: number, nodes: number[]) => ({ id, nodes, tags: { highway: 'residential' } });
  const data = { nodes: [node(1, 0, 0), node(2, 200, 0), node(3, 0, 200), node(4, 200, 200)], ways: [way(10, [1, 2]), way(11, [1, 3, 4, 2])], relations: [] };

  it('routes around a closed stretch but not a crossing one', () => {
    const g = buildCompactRoadGraph(data);
    const from = g.latE7.findIndex((v, i) => Math.abs(v / 1e7 - LAT) < 1e-6 && Math.abs(g.lonE7[i]! / 1e7 - LON) < 1e-6);
    const to = g.latE7.findIndex((v, i) => Math.abs(v / 1e7 - LAT) < 1e-6 && Math.abs(g.lonE7[i]! / 1e7 - at(200, 0).lon) < 1e-6);
    const line = (a: { lat: number; lon: number }, b: { lat: number; lon: number }): [number, number][] => [[a.lat, a.lon], [b.lat, b.lon]];
    const shut = closedEdges(g, [line(at(0, 0), at(200, 0))]);
    expect(routeCompact(g, from, to, {})!.metres).toBeCloseTo(200, -1);
    expect(routeCompact(g, from, to, { closedEdges: shut })!.metres).toBeCloseTo(600, -1);
    expect(closedEdges(g, [line(at(100, -50), at(100, 50))]).some((v) => v === 1)).toBe(false);
  });

  it('tags only roads wholly inside a park', () => {
    const corners = [at(-50, -50), at(250, -50), at(250, 50), at(-50, 50), at(-50, -50)];
    const parks = parseParks({ elements: [{ tags: { name: 'Test Park' }, geometry: corners }] });
    const result = tagBannedWays(data, parks);
    expect(result.tagged).toBe(1);
    expect(result.data.ways.find((w) => w.id === 10)!.tags).toHaveProperty('learner_ban', 'yes');
  });
});
