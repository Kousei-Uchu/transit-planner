import { describe, expect, it } from 'vitest';
import { buildCompactRoadGraph, nearestCompactNode, routeCompact } from '../src/compactRoad';
import { INITIAL_DRIVE_STATE, startDriveGuide, stepDriveGuide, tunnelRuns, type DriveFix } from '../src/driveGuide';
import { driveSteps } from '../src/driveSteps';

/** Metres east and north of a point in Sydney. */
const at = (x: number, y: number) => ({ lat: -33.87 + y / 111_320, lon: 151.2 + x / (111_320 * Math.cos((-33.87 * Math.PI) / 180)) });

// East along Main Street with lights at the corner, then left (north) into Side Street.
const g = buildCompactRoadGraph({
  nodes: [
    { id: 1, ...at(0, 0) }, { id: 2, ...at(300, 0) }, { id: 3, ...at(600, 0), tags: { highway: 'traffic_signals' } },
    { id: 4, ...at(900, 0) }, { id: 5, ...at(600, 400) },
  ],
  ways: [
    { id: 1, nodes: [1, 2, 3, 4], tags: { highway: 'residential', name: 'Main Street' } },
    { id: 2, nodes: [3, 5], tags: { highway: 'residential', name: 'Side Street' } },
  ],
});
const node = (x: number, y: number) => { const p = at(x, y); return nearestCompactNode(g, p.lat, p.lon, 1)!; };
const route = routeCompact(g, node(0, 0), node(600, 400))!;
const steps = driveSteps(g, route);
const guide = startDriveGuide(g, route, steps);

/** Feeds positions one second apart and returns every reply. */
function drive(places: [number, number][], extra: Partial<DriveFix> = {}) {
  let state = INITIAL_DRIVE_STATE;
  return places.map(([x, y], i) => {
    const out = stepDriveGuide(guide, state, { ...at(x, y), tSec: i, speedMps: 12, ...extra });
    state = out.state;
    return out.view;
  });
}
const along: [number, number][] = [
  ...Array.from({ length: 50 }, (_, i): [number, number] => [i * 12, 0]),
  ...Array.from({ length: 34 }, (_, i): [number, number] => [600, i * 12]),
];

describe('driving guide', () => {
  it('turns the steps into manoeuvres with their places, limits and lights', () => {
    expect(guide.manoeuvres.map((m) => [m.kind, m.direction, Math.round(m.alongM / 10) * 10])).toEqual([
      ['turn', 'left', 600], ['arrive', undefined, 1000],
    ]);
    expect(guide.manoeuvres[0]).toMatchObject({ limitKmh: 50, signals: true, street: 'Side Street' });
  });

  it('warns early, then close, says each once, and arrives', () => {
    const views = drive(along);
    const speech = views.flatMap((v) => (v.speech ? [v.speech] : []));
    expect(speech.filter((s) => /turn left/i.test(s))).toHaveLength(3);
    expect(speech.join(' ')).toContain('at the next lights');
    expect(speech.filter((s) => s === 'You have arrived.')).toHaveLength(1);
    expect(views[views.length - 1]!.status).toBe('arrived');
    expect(views[10]).toMatchObject({ status: 'on_route', nextStep: 1 });
    expect(views[10]!.nextStepM).toBeCloseTo(480, -1);
  });

  it('asks for a new route after three fixes away from it, once said', () => {
    const views = drive([[0, 0], [100, 0], [200, 0], [220, 80], [230, 120], [240, 160], [250, 200]]);
    expect(views.map((v) => v.status).slice(3)).toEqual(['on_route', 'on_route', 'off_route', 'off_route']);
    expect(views.filter((v) => v.speech === 'You are off the route.')).toHaveLength(1);
    expect(views[6]!.reroute).toBe(true);
  });

  it('does not call it off route before the car has reached the route, or on a poor position', () => {
    expect(drive([[0, 200], [0, 190], [0, 180], [0, 170]]).every((v) => v.status === 'joining' && !v.reroute)).toBe(true);
    const poor = drive([[300, 300], [300, 300], [300, 300]], { accuracyM: 120 });
    expect(poor.every((v) => v.status === 'poor_signal' && v.speech === undefined)).toBe(true);
  });

  it('finds tunnels, and is slow to call a car off route inside one', () => {
    const under = buildCompactRoadGraph({
      nodes: [1, 2, 3, 4, 5].map((id) => ({ id, ...at((id - 1) * 200, 0) })),
      ways: [
        { id: 1, nodes: [1, 2], tags: { highway: 'primary' } },
        { id: 2, nodes: [2, 3, 4], tags: { highway: 'primary', tunnel: 'yes' } },
        { id: 3, nodes: [4, 5], tags: { highway: 'primary', tunnel: 'building_passage' } },
      ],
    });
    const find = (x: number) => { const p = at(x, 0); return nearestCompactNode(under, p.lat, p.lon, 1)!; };
    const r = routeCompact(under, find(0), find(800))!;
    expect(tunnelRuns(under, r)).toEqual([[1, 3]]);
    const tg = startDriveGuide(under, r, driveSteps(under, r));
    const inside = stepDriveGuide(tg, INITIAL_DRIVE_STATE, { ...at(300, 0), tSec: 0 });
    expect(inside.view.inTunnel).toBe(true);
    let state = inside.state;
    for (let t = 1; t <= 4; t++) {
      const out = stepDriveGuide(tg, state, { ...at(300, 90), tSec: t, accuracyM: 40 });
      state = out.state;
      expect(out.view).toMatchObject({ status: 'poor_signal', reroute: false });
    }
  });

  it('notices driving back the way you came, and says so once', () => {
    const views = drive([[0, 0], [100, 0], [200, 0], [300, 0], [260, 0], [220, 0], [180, 0], [140, 0]]);
    expect(views.map((v) => v.status).slice(4)).toEqual(['on_route', 'off_route', 'off_route', 'off_route']);
    expect(views.filter((v) => v.speech === 'You are going the wrong way.')).toHaveLength(1);
  });

  it('starts a new route the way the car is facing', () => {
    // A block: from node 1 the destination is just to the west, but the car is heading east.
    const block = buildCompactRoadGraph({
      nodes: [{ id: 1, ...at(0, 0) }, { id: 2, ...at(-100, 0) }, { id: 3, ...at(100, 0) }, { id: 4, ...at(100, 100) }, { id: 5, ...at(-100, 100) }],
      ways: [{ id: 1, nodes: [2, 1, 3, 4, 5, 2], tags: { highway: 'residential' } }],
    });
    const find = (x: number) => { const p = at(x, 0); return nearestCompactNode(block, p.lat, p.lon, 1)!; };
    expect(routeCompact(block, find(0), find(-100))!.metres).toBeCloseTo(100, 0);
    expect(routeCompact(block, find(0), find(-100), { heading: 90 })!.metres).toBeCloseTo(500, -1);
  });
});

describe('lanes while driving', () => {
  const marked = (turnKey: string) => buildCompactRoadGraph({
    nodes: [{ id: 1, ...at(0, 0) }, { id: 2, ...at(600, 0) }, { id: 3, ...at(900, 0) }, { id: 4, ...at(600, 400) }],
    ways: [
      { id: 1, nodes: [1, 2], tags: { highway: 'residential', name: 'Main Street', [turnKey]: 'left|through|through' } },
      { id: 2, nodes: [2, 3], tags: { highway: 'residential', name: 'Main Street' } },
      { id: 3, nodes: [2, 4], tags: { highway: 'residential', name: 'Side Street' } },
    ],
  });
  const run = (turnKey: string, end: [number, number]) => {
    const roads = marked(turnKey);
    const find = (x: number, y: number) => { const p = at(x, y); return nearestCompactNode(roads, p.lat, p.lon, 1)!; };
    const r = routeCompact(roads, find(0, 0), find(...end))!;
    const gd = startDriveGuide(roads, r, driveSteps(roads, r));
    let state = INITIAL_DRIVE_STATE;
    return Array.from({ length: 49 }, (_, i) => {
      const out = stepDriveGuide(gd, state, { ...at(i * 12, 0), tSec: i, speedMps: 12 });
      state = out.state;
      return out.view;
    });
  };

  it('shows the lanes near a turn and says which to use once', () => {
    const views = run('turn:lanes:forward', [600, 400]);
    expect(views[5]!.lanes).toBeUndefined(); // still 540 m short
    expect(views[40]!.lanes?.map((x) => x.role)).toEqual(['recommended', 'avoid', 'avoid']);
    expect(views.filter((v) => v.speech === 'Use the left lane.')).toHaveLength(1);
  });

  it('keeps out of the turn lane when going straight on', () => {
    expect(run('turn:lanes:forward', [900, 0])[40]!.laneText).toBe('Use the right two lanes.');
  });

  it('says nothing when a two-way road does not say which direction the lanes are for', () => {
    expect(run('turn:lanes', [600, 400]).some((v) => v.lanes)).toBe(false);
  });
});
