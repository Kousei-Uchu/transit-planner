import { describe, expect, it } from 'vitest';
import { buildCompactRoadGraph, nearestCompactNode, routeCompact } from '../src/compactRoad';
import { CYCLE_OFF_ROUTE_M, INITIAL_DRIVE_STATE, startDriveGuide, stepDriveGuide } from '../src/driveGuide';
import { driveSteps } from '../src/driveSteps';

const at = (x: number, y: number) => ({ lat: -33.87 + y / 111_320, lon: 151.2 + x / (111_320 * Math.cos((-33.87 * Math.PI) / 180)) });
const g = buildCompactRoadGraph({
  nodes: [{ id: 1, ...at(0, 0) }, { id: 2, ...at(300, 0) }, { id: 3, ...at(600, 0) }],
  ways: [{ id: 1, nodes: [1, 2, 3], tags: { highway: 'residential', name: 'Main Street' } }],
});
const node = (x: number) => { const p = at(x, 0); return nearestCompactNode(g, p.lat, p.lon, 1)!; };
const route = routeCompact(g, node(0), node(600))!;
/** The second stretch, from the middle point to the end, is one to push. */
const guide = startDriveGuide(g, route, driveSteps(g, route), [[1, 2]]);

function ride(places: [number, number][]) {
  let state = INITIAL_DRIVE_STATE;
  return places.map(([x, y], i) => {
    const out = stepDriveGuide(guide, state, { ...at(x, y), tSec: i, speedMps: 5 });
    state = out.state;
    return out.view;
  });
}

describe('cycling guide', () => {
  it('says once where to get off and push, and shows it until the stretch ends', () => {
    const views = ride([[100, 0], [290, 0], [310, 0], [330, 0]]);
    expect(views.map((v) => v.pushing ?? false)).toEqual([false, false, true, true]);
    expect(views.filter((v) => v.speech === 'Get off and push your bike here.')).toHaveLength(1);
  });

  it('counts as off the route sooner than a car would', () => {
    const away = CYCLE_OFF_ROUTE_M + 5;
    expect(ride([[100, 0], [110, away], [120, away], [130, away]]).at(-1)!.status).toBe('off_route');
  });

  it('gives no lane advice', () => {
    expect(guide.lanes).toEqual([]);
  });
});
