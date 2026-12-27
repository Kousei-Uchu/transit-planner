import { describe, expect, it } from 'vitest';
import { buildRoadGraph, DEFAULT_TRAFFIC_FACTOR, haversine, nearestNode, parseMaxspeed, routeRoad, type OsmData, type OsmWay } from '../src/roadGraph';
import { NO_DRIVE_PREFS, type DrivePrefs } from '../src/drivingPrefs';
import { DEFAULT_CYCLE_PROFILE } from '../src/cycling';
import { licenceSpeedKmh } from '../src/licence';

// Near the equator 0.001 degrees is about 111 m. Node 4 sits off to one side, so 1-4-3 is longer than 1-2-3.
const nodes = [
  { id: 1, lat: 0, lon: 0 },
  { id: 2, lat: 0, lon: 0.001 },
  { id: 3, lat: 0, lon: 0.002 },
  { id: 4, lat: 0.001, lon: 0.001 },
];
const map = (ways: OsmWay[]): OsmData => ({ nodes, ways });
const direct = (tags: Record<string, string>): OsmWay => ({ id: 10, nodes: [1, 2, 3], tags });
const around = (tags: Record<string, string>): OsmWay => ({ id: 20, nodes: [1, 4, 3], tags });
const go = (data: OsmData, mode: 'drive' | 'cycle', from: number, to: number, options = {}) => {
  const g = buildRoadGraph(data, mode, options);
  return routeRoad(g, g.ids.indexOf(from), g.ids.indexOf(to));
};
const prefs = (set: DrivePrefs['set']): DrivePrefs => ({ ...NO_DRIVE_PREFS, set });

describe('road graph, driving', () => {
  it('takes the faster road, reading posted speeds and class defaults', () => {
    const data = map([direct({ highway: 'residential' }), around({ highway: 'motorway' })]);
    expect(go(data, 'drive', 1, 3)!.nodeIds).toEqual([1, 4, 3]);
    expect(go(data, 'drive', 1, 3)!.metres).toBeCloseTo(haversine(0, 0, 0.001, 0.001) * 2, 0);
    const signed = map([direct({ highway: 'residential', maxspeed: '80' }), around({ highway: 'primary', maxspeed: '40 km/h' })]);
    expect(go(signed, 'drive', 1, 3)!.nodeIds).toEqual([1, 2, 3]);
  });

  it('respects one-way streets and motorways, and leaves out private and driveway ways', () => {
    const data = map([direct({ highway: 'residential', oneway: 'yes' })]);
    expect(go(data, 'drive', 1, 3)).toBeDefined();
    expect(go(data, 'drive', 3, 1)).toBeUndefined();
    expect(go(map([direct({ highway: 'residential', oneway: '-1' })]), 'drive', 1, 3)).toBeUndefined();
    expect(go(map([direct({ highway: 'motorway' })]), 'drive', 3, 1)).toBeUndefined();
    expect(go(map([direct({ highway: 'residential', access: 'private' })]), 'drive', 1, 3)).toBeUndefined();
    expect(go(map([direct({ highway: 'service', service: 'driveway' })]), 'drive', 1, 3)).toBeUndefined();
    expect(go(map([direct({ highway: 'footway' })]), 'drive', 1, 3)).toBeUndefined();
  });

  it('applies the avoid list: avoid costs time, never removes the road', () => {
    const data = map([direct({ highway: 'residential' }), around({ highway: 'motorway', toll: 'yes' })]);
    expect(go(data, 'drive', 1, 3, { drive: prefs({ toll: 'avoid' }) })!.nodeIds).toEqual([1, 2, 3]);
    expect(go(data, 'drive', 1, 3, { drive: prefs({ motorway: 'never' }) })!.nodeIds).toEqual([1, 2, 3]);
    const only = map([around({ highway: 'motorway' })]);
    expect(go(only, 'drive', 1, 3, { drive: prefs({ motorway: 'avoid' }) })).toBeDefined();
    expect(go(only, 'drive', 1, 3, { drive: prefs({ motorway: 'never' }) })).toBeUndefined();
  });

  it('adds the roundabout penalty when avoided', () => {
    const avoided = go(map([direct({ highway: 'residential', junction: 'roundabout' }), around({ highway: 'residential' })]), 'drive', 1, 3, {
      drive: prefs({ roundabout: 'avoid' }),
    })!;
    expect(avoided.nodeIds).toEqual([1, 4, 3]);
  });
});

describe('road graph, cycling', () => {
  it('prefers a separated path when safer, and the short main road when faster', () => {
    const data = map([direct({ highway: 'primary' }), around({ highway: 'cycleway' })]);
    expect(go(data, 'cycle', 1, 3)!.nodeIds).toEqual([1, 4, 3]);
    expect(go(data, 'cycle', 1, 3, { cycle: { ...DEFAULT_CYCLE_PROFILE, style: 'faster' } })!.nodeIds).toEqual([1, 2, 3]);
  });

  it('pushes the bike along a footpath and reports how far, and goes the wrong way on a one-way street', () => {
    const foot = go(map([{ id: 40, nodes: [1, 2], tags: { highway: 'footway' } }]), 'cycle', 1, 2)!;
    expect(foot.pushedMetres).toBeCloseTo(foot.metres);
    expect(foot.seconds).toBeCloseTo(foot.metres / 1.2);
    const contra = go(map([direct({ highway: 'residential', oneway: 'yes' })]), 'cycle', 3, 1)!;
    expect(contra.pushedMetres).toBeGreaterThan(0);
  });

  it('uses node heights for hills', () => {
    const hill = { nodes: nodes.map((n) => (n.id === 2 ? { ...n, ele: 11 } : { ...n, ele: 0 })), ways: [direct({ highway: 'cycleway' })] };
    const up = go(hill, 'cycle', 1, 3)!;
    const flat = go(map([direct({ highway: 'cycleway' })]), 'cycle', 1, 3)!;
    expect(up.seconds).toBeGreaterThan(flat.seconds);
  });
});

describe('helpers', () => {
  it('snaps to the nearest node with an edge and gives up beyond the limit', () => {
    const g = buildRoadGraph(map([direct({ highway: 'residential' })]), 'drive');
    expect(g.ids[nearestNode(g, 0, 0.00105)!]).toBe(2);
    expect(nearestNode(g, 1, 1)).toBeUndefined();
    expect(g.ids).not.toContain(4);
  });

  it('reads only plain km/h limits', () => {
    expect(parseMaxspeed('60')).toBe(60);
    expect(parseMaxspeed('50 km/h')).toBe(50);
    expect(parseMaxspeed('30 mph')).toBeUndefined();
    expect(parseMaxspeed('signals')).toBeUndefined();
  });
});

describe('road graph, turn restrictions', () => {
  // A cross: west 1 - centre 2 - east 3 along ways 10 and 11 (split at the centre, as OpenStreetMap splits a "from" way at its via node), with way 20 running from the centre to north node 4.
  // Route 1 to 4 is the turn from way 10 onto way 20; a longer loop through 5 and 6 is the way round.
  const extra = [{ id: 5, lat: -0.001, lon: 0.001 }, { id: 6, lat: -0.001, lon: 0 }];
  const base: OsmWay[] = [
    { id: 10, nodes: [1, 2], tags: { highway: 'residential' } },
    { id: 11, nodes: [2, 3], tags: { highway: 'residential', maxspeed: '5' } },
    { id: 20, nodes: [2, 4], tags: { highway: 'residential' } },
    { id: 30, nodes: [1, 6, 5, 2], tags: { highway: 'residential', maxspeed: '10', oneway: 'yes' } },
  ];
  const rel = (kind: string, to = 20, extraTags: Record<string, string> = {}) => ({
    id: 99,
    tags: { type: 'restriction', restriction: kind, ...extraTags },
    members: [
      { type: 'way' as const, ref: 10, role: 'from' },
      { type: 'node' as const, ref: 2, role: 'via' },
      { type: 'way' as const, ref: to, role: 'to' },
    ],
  });
  const world = (relations: ReturnType<typeof rel>[]): OsmData => ({ nodes: [...nodes, ...extra], ways: base, relations });
  const ids = (data: OsmData, mode: 'drive' | 'cycle' = 'drive') => go(data, mode, 1, 4)?.nodeIds;

  it('takes the direct turn with no restriction', () => {
    expect(ids(world([]))).toEqual([1, 2, 4]);
  });

  it('goes round a banned turn, and only for the way the ban names', () => {
    expect(ids(world([rel('no_left_turn')]))).toEqual([1, 6, 5, 2, 4]);
    expect(go(world([rel('no_left_turn')]), 'drive', 3, 4)!.nodeIds).toEqual([3, 2, 4]);
  });

  it('allows only the named turn for an only_ restriction', () => {
    const onlyStraight = rel('only_straight_on', 11);
    expect(ids(world([onlyStraight]))).toEqual([1, 6, 5, 2, 4]);
    expect(go(world([onlyStraight]), 'drive', 1, 3)!.nodeIds).toEqual([1, 2, 3]);
  });

  it('skips restrictions that except this mode, and ones that are for another', () => {
    expect(ids(world([rel('no_left_turn', 20, { except: 'motorcar' })]))).toEqual([1, 2, 4]);
    expect(ids(world([rel('no_left_turn')]), 'cycle')).toEqual([1, 2, 4]);
  });

  it('stops a u-turn only when the restriction is a no_u_turn', () => {
    const uTurn = { id: 98, tags: { type: 'restriction', restriction: 'no_u_turn' }, members: [
      { type: 'way' as const, ref: 10, role: 'from' }, { type: 'node' as const, ref: 2, role: 'via' }, { type: 'way' as const, ref: 10, role: 'to' }] };
    const data: OsmData = { nodes, ways: [{ id: 10, nodes: [1, 2, 3], tags: { highway: 'residential' } }], relations: [uTurn] };
    expect(go(data, 'drive', 1, 3)!.nodeIds).toEqual([1, 2, 3]);
  });
});

describe('road graph, lights, licence caps and tolled distance', () => {
  const road = (tags: Record<string, string>, lit = false): OsmData => ({
    nodes: nodes.map((n) => (lit && n.id === 2 ? { ...n, tags: { highway: 'traffic_signals' } } : n)),
    ways: [direct(tags)],
  });

  it('adds a wait for each set of lights passed, and not when it is turned off', () => {
    const free = { trafficFactor: 1 }; // the lights wait is checked on its own, without the traffic factor
    const dark = go(road({ highway: 'residential' }), 'drive', 1, 3, free)!.seconds;
    expect(go(road({ highway: 'residential' }, true), 'drive', 1, 3, free)!.seconds).toBeCloseTo(dark + 15);
    expect(go(road({ highway: 'residential' }, true), 'drive', 1, 3, { ...free, signalSeconds: 40 })!.seconds).toBeCloseTo(dark + 40);
    expect(go(road({ highway: 'residential' }, true), 'drive', 1, 3, { ...free, signalSeconds: 0 })!.seconds).toBeCloseTo(dark);
  });

  it('multiplies driving times by the traffic factor (1.13 unless told otherwise) and leaves cycling alone', () => {
    const free = go(road({ highway: 'residential' }), 'drive', 1, 3, { trafficFactor: 1 })!;
    const dflt = go(road({ highway: 'residential' }), 'drive', 1, 3)!;
    expect(DEFAULT_TRAFFIC_FACTOR).toBe(1.13);
    expect(dflt.seconds / free.seconds).toBeCloseTo(1.13, 5);
    expect(dflt.metres).toBeCloseTo(free.metres);
    expect(go(road({ highway: 'residential' }), 'drive', 1, 3, { trafficFactor: 1.5 })!.seconds / free.seconds).toBeCloseTo(1.5, 5);
    expect(go(road({ highway: 'cycleway' }), 'cycle', 1, 3)!.seconds).toBeCloseTo(go(road({ highway: 'cycleway' }), 'cycle', 1, 3, { trafficFactor: 2 })!.seconds);
  });

  it('plans with the lower of the posted limit and the licence cap', () => {
    const open = go(road({ highway: 'trunk', maxspeed: '100' }), 'drive', 1, 3)!;
    const learner = go(road({ highway: 'trunk', maxspeed: '100' }), 'drive', 1, 3, { licence: 'L' })!;
    expect(learner.seconds).toBeGreaterThan(open.seconds);
    expect(learner.seconds / open.seconds).toBeCloseTo(100 / licenceSpeedKmh(100, 'L'), 2);
    expect(licenceSpeedKmh(100, 'L')).toBeLessThan(100);
    const slow = go(road({ highway: 'residential', maxspeed: '40' }), 'drive', 1, 3)!;
    expect(go(road({ highway: 'residential', maxspeed: '40' }), 'drive', 1, 3, { licence: 'L' })!.seconds).toBeCloseTo(slow.seconds);
  });

  it('reports the distance on toll roads', () => {
    const tolled = go(road({ highway: 'motorway', toll: 'yes' }), 'drive', 1, 3)!;
    expect(tolled.tolledMetres).toBeCloseTo(tolled.metres);
    expect(go(road({ highway: 'motorway' }), 'drive', 1, 3)!.tolledMetres).toBe(0);
    const withRule = map([direct({ highway: 'motorway', toll: 'yes' })]);
    expect(go({ ...withRule, relations: [{ id: 1, tags: { type: 'restriction', restriction: 'no_u_turn' }, members: [
      { type: 'way', ref: 10, role: 'from' }, { type: 'node', ref: 2, role: 'via' }, { type: 'way', ref: 10, role: 'to' }] }] }, 'drive', 1, 3)!.tolledMetres).toBeCloseTo(tolled.metres);
  });
});

describe('road graph, avoided areas and preferred streets', () => {
  // Node 4 is the way round; the direct road 1-2-3 is a little shorter and the same class.
  const data = map([direct({ highway: 'residential' }), around({ highway: 'residential' })]);
  const near2 = { lat: 0, lon: 0.001, radiusMetres: 30 };

  it('leaves an avoided area when a way round costs less than three times as much, and never enters a never area', () => {
    expect(go(data, 'drive', 1, 3)!.nodeIds).toEqual([1, 2, 3]);
    expect(go(data, 'drive', 1, 3, { avoidAreas: [{ ...near2, strength: 'avoid' }] })!.nodeIds).toEqual([1, 4, 3]);
    expect(go(data, 'cycle', 1, 3, { avoidAreas: [{ ...near2, strength: 'never' }] })!.nodeIds).toEqual([1, 4, 3]);
  });

  it('still goes through an avoided area when there is no other way, but not a never area', () => {
    const only = map([direct({ highway: 'residential' })]);
    expect(go(only, 'drive', 1, 3, { avoidAreas: [{ ...near2, strength: 'avoid' }] })).toBeDefined();
    expect(go(only, 'drive', 1, 3, { avoidAreas: [{ ...near2, strength: 'never' }] })).toBeUndefined();
  });

  it('favours a named street, ignoring case, and ignores empty names', () => {
    // The direct road is slow (40), so the longer named road only wins once its cost is cut by the preference.
    const named = map([direct({ highway: 'residential', maxspeed: '40' }), around({ highway: 'residential', name: 'Park Road' })]);
    expect(go(named, 'drive', 1, 3)!.nodeIds).toEqual([1, 2, 3]);
    expect(go(named, 'drive', 1, 3, { preferStreets: ['Park Road'] })!.nodeIds).toEqual([1, 4, 3]);
    expect(go(named, 'drive', 1, 3, { preferStreets: [' PARK ROAD '] })!.nodeIds).toEqual([1, 4, 3]);
    const only = map([around({ highway: 'cycleway', name: 'Park Road' })]);
    expect(go(only, 'cycle', 1, 3, { preferStreets: ['park road'] })!.cost).toBeCloseTo(go(only, 'cycle', 1, 3)!.cost * 0.8);
    expect(go(named, 'drive', 1, 3, { preferStreets: ['', ' '] })!.nodeIds).toEqual([1, 2, 3]);
  });
});
