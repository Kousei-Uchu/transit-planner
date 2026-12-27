import { describe, expect, it } from 'vitest';
import {
  streetNameOf, LANDMARK, landmarkKindOf, poiKindOf, type OsmLandmarkElement,
  CROSSING, EDGE_BRIDGE, EDGE_TUNNEL, GraphWalkEstimator, ROAD_CLASS, WalkRouter, buildWalkGraph, crossingKindOf, deserializeWalkGraph, EDGE_LINK, EDGE_SHARED, EDGE_NO_FOOTPATH, isNoFootpathCode, isSharedPathCode,
  edgeCodeOf, isWalkableWay, roadClassOfCode, serializeWalkGraph,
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

describe('crossing kinds (v75)', () => {
  const nodeAt = (r: number, c: number, tags: Record<string, string>): OsmElement => ({ type: 'node', id: id(r, c), lat: LAT0 + r * STEP, lon: LON0 + c * STEP, tags });

  it('reads the kind from the tags, strongest first', () => {
    expect(crossingKindOf(undefined)).toBe(CROSSING.none);
    expect(crossingKindOf({ highway: 'bus_stop' })).toBe(CROSSING.none);
    expect(crossingKindOf({ highway: 'traffic_signals' })).toBe(CROSSING.signals);
    expect(crossingKindOf({ highway: 'crossing', crossing: 'traffic_signals' })).toBe(CROSSING.signals);
    expect(crossingKindOf({ highway: 'crossing', crossing: 'uncontrolled', 'crossing:signals': 'yes' })).toBe(CROSSING.signals);
    expect(crossingKindOf({ highway: 'crossing', crossing: 'zebra' })).toBe(CROSSING.zebra);
    expect(crossingKindOf({ highway: 'crossing', crossing: 'uncontrolled', 'crossing:markings': 'zebra' })).toBe(CROSSING.zebra);
    expect(crossingKindOf({ highway: 'crossing', crossing: 'marked' })).toBe(CROSSING.marked);
    expect(crossingKindOf({ highway: 'crossing' })).toBe(CROSSING.marked);
    expect(crossingKindOf({ highway: 'crossing', crossing: 'uncontrolled' })).toBe(CROSSING.uncontrolled);
    expect(crossingKindOf({ highway: 'crossing', crossing: 'unmarked' })).toBe(CROSSING.unmarked);
    // v85: rail wins over the road tags on the same node.
    expect(crossingKindOf({ railway: 'level_crossing' })).toBe(CROSSING.rail);
    expect(crossingKindOf({ railway: 'crossing', highway: 'crossing', crossing: 'zebra' })).toBe(CROSSING.rail);
    expect(crossingKindOf({ railway: 'tram_crossing' })).toBe(CROSSING.rail);
    expect(crossingKindOf({ railway: 'station' })).toBe(CROSSING.none);
    // The new value only adds to the old ones, so graph files made before v85 keep their meaning.
    expect([CROSSING.signals, CROSSING.zebra, CROSSING.marked, CROSSING.uncontrolled, CROSSING.unmarked]).toEqual([1, 2, 3, 4, 5]);
  });

  it('lists the crossings on a routed walk in order, with distances along it', () => {
    const els = grid([nodeAt(0, 3, { highway: 'crossing', crossing: 'traffic_signals' }), nodeAt(0, 6, { highway: 'crossing', crossing: 'uncontrolled' })]);
    const router = new WalkRouter(buildWalkGraph(els).graph);
    const r = router.walk(at(0, 0), at(0, 9))!;
    expect(r.crossings.map((c) => c.kind)).toEqual(['signals', 'uncontrolled']);
    expect(r.crossings[0]!.alongM).toBeGreaterThan(3 * 83 - 5);
    expect(r.crossings[0]!.alongM).toBeLessThan(3 * 83 + 5);
    expect(r.crossings[1]!.alongM).toBeGreaterThan(r.crossings[0]!.alongM + 3 * 83 - 8);
    expect(r.crossings[1]!.alongM).toBeLessThan(r.distanceM);
  });

  it('counts the straight bit from the start point before the first node', () => {
    const els = grid([nodeAt(0, 0, { highway: 'crossing', crossing: 'zebra' })]);
    const router = new WalkRouter(buildWalkGraph(els).graph);
    const start = { lat: LAT0 - 0.0001, lon: LON0 }; // about 11 m south of the node
    const r = router.walk(start, at(0, 5))!;
    expect(r.crossings).toHaveLength(1);
    expect(r.crossings[0]!.alongM).toBeGreaterThan(9);
    expect(r.crossings[0]!.alongM).toBeLessThan(13);
  });

  it('has none on a walk with no mapped crossing, and none at all from an old graph file', () => {
    const { graph } = buildWalkGraph(grid());
    expect(new WalkRouter(graph).walk(at(0, 0), at(0, 5))!.crossings).toEqual([]);
    const { crossing: _drop, ...old } = buildWalkGraph(grid([nodeAt(0, 2, { highway: 'crossing' })])).graph;
    expect(new WalkRouter(old).walk(at(0, 0), at(0, 5))!.crossings).toEqual([]);
  });

  it('survives the binary round trip, and still reads the older WGR1 format', () => {
    const { graph } = buildWalkGraph(grid([nodeAt(2, 2, { highway: 'crossing', crossing: 'zebra' })]));
    const bytes = serializeWalkGraph(graph);
    expect(String.fromCharCode(...bytes.slice(0, 4))).toBe('WGR7'); // later files also hold edge codes, names, roads beside footpaths and landmarks; WGR2 is covered below
    expect(Array.from(deserializeWalkGraph(bytes).crossing!)).toEqual(Array.from(graph.crossing!));
    const { crossing: _drop, edgeCode: _dropCodes, nameId: _dropIds, names: _dropNames, besideNameId: _dropBeside, besideClass: _dropBesideClass, landmarkNode: _dl1, landmarkKind: _dl2, landmarkNameId: _dl3, pointLat: _p1, pointLon: _p2, pointKind: _p3, pointNameId: _p4, ...old } = graph;
    const oldBytes = serializeWalkGraph(old);
    expect(String.fromCharCode(...oldBytes.slice(0, 4))).toBe('WGR1');
    expect(deserializeWalkGraph(oldBytes).crossing).toBeUndefined();
    expect(() => deserializeWalkGraph(bytes.slice(0, bytes.length - 4))).toThrow(/expected/);
  });
});

describe('junctions on a route (v76)', () => {
  // Row 0 is the south edge of the grid, so going east every street leaves to the north, which is the left.
  const router = new WalkRouter(buildWalkGraph(grid()).graph);

  it('finds the side streets on the left of a route going east, and none at its ends', () => {
    const r = router.walk(at(0, 0), at(0, 5))!;
    expect(r.junctions.map((j) => j.side)).toEqual(['left', 'left', 'left', 'left']);
    expect(r.junctions[0]!.alongM).toBeGreaterThan(83 - 4);
    expect(r.junctions[0]!.alongM).toBeLessThan(83 + 4);
  });

  it('puts the street turned into on the side of the turn', () => {
    const r = router.walk(at(0, 0), at(5, 3))!; // east along row 0, then north up column 3 (a left turn at column 3)
    const own = r.junctions.find((j) => Math.abs(j.alongM - 3 * 83) < 5)!;
    expect(own.side).toBe('left');
  });

  it('reports both sides in the middle of the grid, and ignores bends', () => {
    const mid = router.walk(at(5, 0), at(5, 4))!; // along row 5: streets north and south at every column
    expect(mid.junctions.every((j) => j.side === 'both')).toBe(true);
    // A zigzag street (a turn of about 70 degrees at every node) with no side streets has no junctions: bends are not junctions.
    const zig: OsmElement[] = [
      ...Array.from({ length: 45 }, (_, i): OsmElement => ({ type: 'node', id: 100 + i, lat: LAT0 + (i % 2) * 0.0002, lon: LON0 + i * 0.0001 })),
      { type: 'way', id: 1, nodes: Array.from({ length: 45 }, (_, i) => 100 + i), tags: { highway: 'footway' } },
    ];
    const lone = new WalkRouter(buildWalkGraph(zig).graph);
    const w = lone.walk({ lat: LAT0, lon: LON0 }, { lat: LAT0, lon: LON0 + 44 * 0.0001 })!;
    expect(w).toBeDefined();
    expect(w.junctions).toEqual([]);
  });

  it('counts only the spur on a straight street, not the straight-on or the way back', () => {
    // 45 nodes about 9 m apart going east, with a spur going north from the 20th.
    const nodes: OsmElement[] = Array.from({ length: 45 }, (_, i): OsmElement => ({ type: 'node', id: i + 1, lat: LAT0, lon: LON0 + i * 0.0001 }));
    nodes.push({ type: 'node', id: 100, lat: LAT0 + 0.0003, lon: LON0 + 19 * 0.0001 });
    const t: OsmElement[] = [
      ...nodes,
      { type: 'way', id: 1, nodes: Array.from({ length: 45 }, (_, i) => i + 1), tags: { highway: 'residential' } },
      { type: 'way', id: 2, nodes: [20, 100], tags: { highway: 'residential' } },
    ];
    const tr = new WalkRouter(buildWalkGraph(t).graph);
    const w = tr.walk({ lat: LAT0, lon: LON0 }, { lat: LAT0, lon: LON0 + 44 * 0.0001 })!;
    expect(w.junctions.map((j) => j.side)).toEqual(['left']);
    const back = tr.walk({ lat: LAT0, lon: LON0 + 44 * 0.0001 }, { lat: LAT0, lon: LON0 })!;
    expect(back.junctions.map((j) => j.side)).toEqual(['right']);
  });
});

describe('road class and grade separation per edge (v78)', () => {
  it('maps tags to a class, and notes bridges and tunnels that really separate grade', () => {
    const cls = (t: Record<string, string> | undefined): number => roadClassOfCode(edgeCodeOf(t));
    expect(cls({ highway: 'footway' })).toBe(ROAD_CLASS.path);
    expect(cls({ highway: 'steps' })).toBe(ROAD_CLASS.path);
    expect(cls({ highway: 'cycleway' })).toBe(ROAD_CLASS.path);
    expect(cls({ railway: 'platform' })).toBe(ROAD_CLASS.path); // no highway tag at all
    expect(cls({ highway: 'service' })).toBe(ROAD_CLASS.service);
    expect(cls({ highway: 'pedestrian' })).toBe(ROAD_CLASS.pedestrian);
    expect(cls({ highway: 'residential' })).toBe(ROAD_CLASS.local);
    expect(cls({ highway: 'living_street' })).toBe(ROAD_CLASS.local);
    expect(cls({ highway: 'tertiary_link' })).toBe(ROAD_CLASS.collector);
    expect(cls({ highway: 'secondary' })).toBe(ROAD_CLASS.arterial);
    expect(cls({ highway: 'primary' })).toBe(ROAD_CLASS.main);
    expect(cls({ highway: 'trunk', foot: 'yes' })).toBe(ROAD_CLASS.trunk);
    expect(cls({ highway: 'something_new' })).toBe(ROAD_CLASS.unknown); // unknown is not "small"
    expect(cls(undefined)).toBe(ROAD_CLASS.unknown);

    expect(edgeCodeOf({ highway: 'footway', bridge: 'yes' }) & EDGE_BRIDGE).toBe(EDGE_BRIDGE);
    expect(edgeCodeOf({ highway: 'footway', bridge: 'viaduct' }) & EDGE_BRIDGE).toBe(EDGE_BRIDGE);
    expect(edgeCodeOf({ highway: 'footway', tunnel: 'yes' }) & EDGE_TUNNEL).toBe(EDGE_TUNNEL);
    expect(roadClassOfCode(edgeCodeOf({ highway: 'primary', bridge: 'yes' }))).toBe(ROAD_CLASS.main); // the bit does not change the class
    for (const t of [{ bridge: 'no' }, { tunnel: 'no' }, { tunnel: 'building_passage' }, { tunnel: 'covered' }, {}] as Array<Record<string, string>>) {
      expect(edgeCodeOf({ highway: 'footway', ...t }) & (EDGE_BRIDGE | EDGE_TUNNEL)).toBe(0);
    }
  });

  it('keeps the code of every edge in both directions, and counts classes once per way', () => {
    const els = grid([], (r, c, h): Record<string, string> => (h && r === 0 ? { highway: 'footway', bridge: 'yes' } : { highway: 'residential' }));
    const { graph, stats } = buildWalkGraph(els);
    expect(graph.edgeCode!.length).toBe(graph.targets.length);
    // Row 0 is 9 edges of footway on a bridge; the other 9 rows and 10 columns are 9 edges each of residential. Row 0's nodes are shared with the columns.
    expect(stats.roadClasses!.path).toBe(9);
    expect(stats.roadClasses!.local).toBe(9 * 9 + 10 * 9);
    expect(stats.gradeSeparated).toEqual({ bridge: 9, tunnel: 0 });
    // The two directions of the first row-0 edge both carry the code.
    const a = 0; // node (0,0)
    const codes: number[] = [];
    for (let e = graph.offsets[a]!; e < graph.offsets[a + 1]!; e++) codes.push(graph.edgeCode![e]!);
    expect(codes.some((x) => roadClassOfCode(x) === ROAD_CLASS.path && (x & EDGE_BRIDGE) !== 0)).toBe(true);
  });

  it('round-trips as WGR3 (without names), and still reads WGR2 and WGR1 files', () => {
    const { graph: full } = buildWalkGraph(grid());
    const graph = { ...full }; delete graph.nameId; delete graph.names; delete graph.besideNameId; delete graph.besideClass; delete graph.landmarkNode; delete graph.landmarkKind; delete graph.landmarkNameId; delete graph.pointLat; delete graph.pointLon; delete graph.pointKind; delete graph.pointNameId; // a v78 graph
    const bytes = serializeWalkGraph(graph);
    expect(String.fromCharCode(...bytes.slice(0, 4))).toBe('WGR3');
    const back = deserializeWalkGraph(bytes);
    expect(Array.from(back.edgeCode!)).toEqual(Array.from(graph.edgeCode!));
    expect(Array.from(back.crossing!)).toEqual(Array.from(graph.crossing!));
    expect(Array.from(back.targets)).toEqual(Array.from(graph.targets));

    const v75 = { ...graph }; delete v75.edgeCode;
    const v75Bytes = serializeWalkGraph(v75);
    expect(String.fromCharCode(...v75Bytes.slice(0, 4))).toBe('WGR2');
    const read75 = deserializeWalkGraph(v75Bytes);
    expect(read75.edgeCode).toBeUndefined();
    expect(read75.crossing).toBeDefined();

    const v43 = { ...graph }; delete v43.edgeCode; delete v43.crossing;
    const read43 = deserializeWalkGraph(serializeWalkGraph(v43));
    expect(read43.edgeCode).toBeUndefined();
    expect(read43.crossing).toBeUndefined();

    expect(() => deserializeWalkGraph(bytes.slice(0, bytes.length - 4))).toThrow(/expected/);
    const noCrossing = { ...graph }; delete noCrossing.crossing;
    expect(() => serializeWalkGraph(noCrossing)).toThrow(/crossings/);
    expect(() => serializeWalkGraph({ ...graph, edgeCode: new Uint8Array(3) })).toThrow(/edgeCode/);
  });
});

describe('side streets ignore paths and service lanes when road classes are known (v78)', () => {
  // 45 nodes about 9 m apart going east on a residential street. Spurs leave north (left) from node 10, 20 (twice, east and west of
  // the node would not be separate, so one each) and 30, 35, tagged differently.
  const spurs: Array<[number, Record<string, string>]> = [
    [10, { highway: 'footway' }], // sidewalk-like path
    [20, { highway: 'residential' }], // a real street
    [30, { highway: 'service' }], // a lane
    [35, { highway: 'tertiary' }], // a bigger street
  ];
  function street(spurTags: Array<[number, Record<string, string>]> = spurs, mainTags: Record<string, string> = { highway: 'residential' }): OsmElement[] {
    const els: OsmElement[] = Array.from({ length: 45 }, (_, i): OsmElement => ({ type: 'node', id: i + 1, lat: LAT0, lon: LON0 + i * 0.0001 }));
    els.push({ type: 'way', id: 1, nodes: Array.from({ length: 45 }, (_, i) => i + 1), tags: mainTags });
    spurTags.forEach(([at, tags], k) => {
      els.push({ type: 'node', id: 100 + k, lat: LAT0 + 0.0003, lon: LON0 + (at - 1) * 0.0001 });
      els.push({ type: 'way', id: 2 + k, nodes: [at, 100 + k], tags });
    });
    return els;
  }
  const from = { lat: LAT0, lon: LON0 }, to = { lat: LAT0, lon: LON0 + 44 * 0.0001 };
  const along = (m: number): number => m * 9.3; // about 9.3 m per node at this latitude
  const nearNode = (j: { alongM: number }): number => Math.round(j.alongM / along(1)) + 1;

  it('counts the residential and tertiary spurs only, by default', () => {
    const router = new WalkRouter(buildWalkGraph(street()).graph);
    const w = router.walk(from, to)!;
    expect(w.junctions.map(nearNode)).toEqual([20, 35]);
    expect(w.junctions.every((j) => j.side === 'left')).toBe(true);
  });

  it('can be told that footpaths and lanes count', () => {
    const g = buildWalkGraph(street()).graph;
    expect(new WalkRouter(g, { junctionMinClass: ROAD_CLASS.path }).walk(from, to)!.junctions.map(nearNode)).toEqual([10, 20, 30, 35]);
    expect(new WalkRouter(g, { junctionMinClass: ROAD_CLASS.collector }).walk(from, to)!.junctions.map(nearNode)).toEqual([35]);
  });

  it('counts everything, as v77 did, when the file has no road classes', () => {
    const g = buildWalkGraph(street()).graph;
    delete g.edgeCode;
    expect(new WalkRouter(g).walk(from, to)!.junctions.map(nearNode)).toEqual([10, 20, 30, 35]);
  });

  it('counts an unknown class (it is not known to be small)', () => {
    const g = buildWalkGraph(street([[15, { highway: 'residential' }]])).graph;
    for (let i = 0; i < g.edgeCode!.length; i++) g.edgeCode![i] = ROAD_CLASS.unknown; // as if every way had an unrecognised highway value
    expect(new WalkRouter(g).walk(from, to)!.junctions.map(nearNode)).toEqual([15]);
    // Whereas a spur known to be a path does not count (the default test above), so unknown is treated differently from path.
    expect(new WalkRouter(buildWalkGraph(street([[15, { highway: 'footway' }]])).graph).walk(from, to)!.junctions).toEqual([]);
  });

  it('still counts the footpath the route turns onto, because the route runs along it', () => {
    // Go north up the footpath spur at node 10 rather than along the street.
    const router = new WalkRouter(buildWalkGraph(street()).graph);
    const w = router.walk(from, { lat: LAT0 + 0.0003, lon: LON0 + 9 * 0.0001 })!;
    expect(w.junctions.map(nearNode)).toEqual([10]);
    expect(w.junctions[0]!.side).toBe('left');
  });

  it('turns "the second street on the left" from a count that skips the footpath', async () => {
    const { buildManoeuvres, junctionFeatures } = await import('../../app-core/src/guidance').then(async (g) => ({ buildManoeuvres: g.buildManoeuvres, junctionFeatures: (await import('../../app-core/src/walkFeatures')).junctionFeatures }));
    // Spurs: a footpath at 10, streets at 20 and 30; the route turns up the street at 30.
    const g = buildWalkGraph(street([[10, { highway: 'footway' }], [20, { highway: 'residential' }], [30, { highway: 'residential' }]])).graph;
    const w = new WalkRouter(g).walk(from, { lat: LAT0 + 0.0003, lon: LON0 + 29 * 0.0001 })!;
    const turn = buildManoeuvres(w.path, junctionFeatures(w.junctions)).find((m) => m.kind === 'turn')!;
    expect(turn.reference).toEqual({ kind: 'count', n: 2, side: 'left' });
    const old = new WalkRouter({ ...g, edgeCode: undefined } as typeof g).walk(from, { lat: LAT0 + 0.0003, lon: LON0 + 29 * 0.0001 })!;
    const oldTurn = buildManoeuvres(old.path, junctionFeatures(old.junctions)).find((m) => m.kind === 'turn')!;
    expect(oldTurn.reference).toEqual({ kind: 'count', n: 3, side: 'left' }); // the v77 count, too high by the footpath
  });
});

describe('implicit crossings: a road crossed with no crossing node (v79)', () => {
  // A footpath going east (45 nodes, about 9.2 m apart, ids 1 to 45: a graph piece needs 40 nodes to be a snap target) and a road
  // through its 23rd node going north-south (ids 101, 102, 23, 104, 105). Going east, the south half of the road is on the right and the north half on the left.
  const D = 0.0001, C = 22; // C is the index of the shared node
  function map(opts: { path?: Record<string, string>; north?: Record<string, string> | null; south?: Record<string, string> | null; mid?: Record<string, string> } = {}): OsmElement[] {
    const els: OsmElement[] = Array.from({ length: 45 }, (_, i): OsmElement => ({
      type: 'node', id: i + 1, lat: LAT0, lon: LON0 + i * D, ...(i === C && opts.mid ? { tags: opts.mid } : {}),
    }));
    els.push({ type: 'way', id: 1, nodes: Array.from({ length: 45 }, (_, i) => i + 1), tags: opts.path ?? { highway: 'footway' } });
    for (const [ids, lats] of [[[101, 102], [-2 * D, -D]], [[104, 105], [D, 2 * D]]] as const) {
      ids.forEach((nid, k) => els.push({ type: 'node', id: nid, lat: LAT0 + lats[k]!, lon: LON0 + C * D }));
    }
    const road = { highway: 'residential' };
    const south = opts.south === undefined ? road : opts.south, north = opts.north === undefined ? road : opts.north;
    if (south) els.push({ type: 'way', id: 2, nodes: [101, 102, C + 1], tags: south });
    if (north) els.push({ type: 'way', id: 3, nodes: [C + 1, 104, 105], tags: north });
    return els;
  }
  const start = { lat: LAT0, lon: LON0 }, end = { lat: LAT0, lon: LON0 + 44 * D };
  const run = (els: OsmElement[], options = {}) => new WalkRouter(buildWalkGraph(els).graph, options).walk(start, end)!;

  it('finds a footpath going straight across a street, with its class and distance along the walk', () => {
    const w = run(map());
    expect(w.implicitCrossings.length).toBe(1);
    expect(w.implicitCrossings[0]!.roadClass).toBe('local');
    expect(w.implicitCrossings[0]!.alongM).toBeGreaterThan(C * 9.24 - 4);
    expect(w.implicitCrossings[0]!.alongM).toBeLessThan(C * 9.24 + 4);
    expect(w.crossings).toEqual([]); // mapped crossings are separate
  });

  it('leaves a mapped crossing to crossingsAlong', () => {
    const w = run(map({ mid: { highway: 'crossing', crossing: 'zebra' } }));
    expect(w.implicitCrossings).toEqual([]);
    expect(w.crossings.map((c) => c.kind)).toEqual(['zebra']);
  });

  it('reports the biggest road class met, and only roads at or above the minimum', () => {
    expect(run(map({ north: { highway: 'secondary' } })).implicitCrossings[0]!.roadClass).toBe('arterial');
    expect(run(map({ north: { highway: 'service' }, south: { highway: 'service' } })).implicitCrossings).toEqual([]); // lanes are not roads here
    expect(run(map({ north: { highway: 'service' }, south: { highway: 'service' } }), { implicitMinClass: ROAD_CLASS.service }).implicitCrossings.length).toBe(1);
    expect(run(map({ north: { highway: 'pedestrian' }, south: { highway: 'pedestrian' } })).implicitCrossings).toEqual([]);
    expect(run(map({ north: { highway: 'pedestrian' }, south: { highway: 'pedestrian' } }), { implicitMinClass: ROAD_CLASS.pedestrian }).implicitCrossings.length).toBe(1);
    expect(run(map({ north: { highway: 'footway' }, south: { highway: 'footway' } })).implicitCrossings).toEqual([]); // a path crossing a path
  });

  it('needs a road on both sides: a path ending at a road, or a route turning onto it, is not a crossing', () => {
    expect(run(map({ north: null })).implicitCrossings).toEqual([]);
    expect(run(map({ south: null })).implicitCrossings).toEqual([]);
    const turn = new WalkRouter(buildWalkGraph(map()).graph).walk(start, { lat: LAT0 + 2 * D, lon: LON0 + C * D })!; // east, then north along the road
    expect(turn.implicitCrossings).toEqual([]);
  });

  it('is silent where the path turns sharply at the road rather than going across', () => {
    // East along the footpath, then north up a second footpath that leaves the shared node (a turn of about 85 degrees) beside the road.
    const els = [
      ...map(),
      { type: 'node', id: 200, lat: LAT0 + D, lon: LON0 + C * D + 0.00001 } as OsmElement,
      { type: 'node', id: 201, lat: LAT0 + 2 * D, lon: LON0 + C * D + 0.00001 } as OsmElement,
      { type: 'way', id: 9, nodes: [C + 1, 200, 201], tags: { highway: 'footway' } } as OsmElement,
    ];
    const w = new WalkRouter(buildWalkGraph(els).graph).walk(start, { lat: LAT0 + 2 * D, lon: LON0 + C * D + 0.00001 })!;
    expect(w.implicitCrossings).toEqual([]);
    expect(run(map()).implicitCrossings.length).toBe(1); // the straight version still crosses
  });

  it('is silent where one of the ways is a bridge or tunnel (no road to cross), or the class is unknown', () => {
    expect(run(map({ path: { highway: 'footway', bridge: 'yes' } })).implicitCrossings).toEqual([]);
    expect(run(map({ path: { highway: 'footway', tunnel: 'yes' } })).implicitCrossings).toEqual([]);
    expect(run(map({ north: { highway: 'residential', bridge: 'yes' }, south: { highway: 'residential', tunnel: 'yes' } })).implicitCrossings).toEqual([]);
    const g = buildWalkGraph(map()).graph;
    for (let i = 0; i < g.edgeCode!.length; i++) g.edgeCode![i] = ROAD_CLASS.unknown;
    expect(new WalkRouter(g).walk(start, end)!.implicitCrossings).toEqual([]);
  });

  it('finds nothing from a graph file without road classes (unknown, not none)', () => {
    const g = buildWalkGraph(map()).graph;
    delete g.edgeCode;
    expect(new WalkRouter(g).walk(start, end)!.implicitCrossings).toEqual([]);
  });

  it('does not count a route that runs along the street itself', () => {
    const w = run(map({ path: { highway: 'residential' } })); // the east-west way is a street too: crossing two streets is not "a road with no crossing"
    expect(w.implicitCrossings).toEqual([]);
  });
});

describe('street names per edge (v80)', () => {
  it('reads a name from the tags, tidied and capped', () => {
    expect(streetNameOf({ name: 'George Street' })).toBe('George Street');
    expect(streetNameOf({ name: '  George   Street \n' })).toBe('George Street');
    expect(streetNameOf({ name: '   ' })).toBeUndefined();
    expect(streetNameOf({ highway: 'footway' })).toBeUndefined();
    expect(streetNameOf(undefined)).toBeUndefined();
    expect(streetNameOf({ name: 'x'.repeat(200) })!.length).toBe(80);
  });

  // 45 nodes east, 9.2 m apart: George Street (residential) to node 23, then an unnamed footway to 34, then Park Road (secondary).
  const D = 0.0001;
  function street(): OsmElement[] {
    const els: OsmElement[] = Array.from({ length: 45 }, (_, i): OsmElement => ({ type: 'node', id: i + 1, lat: LAT0, lon: LON0 + i * D }));
    const way = (id: number, a: number, b: number, tags: Record<string, string>): OsmElement => ({ type: 'way', id, nodes: Array.from({ length: b - a + 1 }, (_, i) => a + i), tags });
    els.push(way(1, 1, 23, { highway: 'residential', name: 'George Street' }), way(2, 23, 34, { highway: 'footway' }), way(3, 34, 45, { highway: 'secondary', name: 'Park Road' }));
    return els;
  }
  const from = { lat: LAT0, lon: LON0 }, to = { lat: LAT0, lon: LON0 + 44 * D };

  it('shares one table entry between ways of the same name, and counts what it kept', () => {
    const els = [...street(), { type: 'way', id: 4, nodes: [1, 2], tags: { highway: 'residential', name: 'George Street' } } as OsmElement];
    const { graph, stats } = buildWalkGraph(els);
    expect(graph.names).toEqual(['', 'George Street', 'Park Road']);
    expect(stats.streetNames!.distinct).toBe(2);
    // 22 + 11 + 11 + 1 (a second way over the first edge) = 45 ways-edges, of which 34 are named.
    expect(stats.streetNames!.namedEdgeShare).toBeCloseTo(34 / 45, 5);
    expect(buildWalkGraph(grid()).stats.streetNames).toEqual({ distinct: 0, namedEdgeShare: 0 });
  });

  it('cuts a routed walk into stretches by name, with class and distance along the walk', () => {
    const w = new WalkRouter(buildWalkGraph(street()).graph).walk(from, to)!;
    expect(w.streets.map((x) => x.name)).toEqual(['George Street', undefined, 'Park Road']);
    expect(w.streets.map((x) => x.roadClass)).toEqual(['local', 'path', 'arterial']);
    expect(w.streets[0]!.fromM).toBeLessThan(2);
    expect(w.streets[0]!.toM).toBeGreaterThan(22 * 9.24 - 3);
    expect(w.streets[0]!.toM).toBeLessThan(22 * 9.24 + 3);
    expect(w.streets[1]!.fromM).toBeCloseTo(w.streets[0]!.toM, 5);
    expect(w.streets[2]!.toM).toBeCloseTo(w.distanceM, 0);
    // The other way round too.
    const back = new WalkRouter(buildWalkGraph(street()).graph).walk(to, from)!;
    expect(back.streets.map((x) => x.name)).toEqual(['Park Road', undefined, 'George Street']);
  });

  it('prefers the named way where two ways share an edge (a footway drawn over a street)', () => {
    const els = street();
    // The unnamed footway over nodes 5 to 6 is listed first, so its edge comes first in the graph.
    const withOverlap: OsmElement[] = [...els.filter((e) => e.type === 'node'), { type: 'way', id: 99, nodes: [5, 6], tags: { highway: 'footway' } } as OsmElement, ...els.filter((e) => e.type === 'way')];
    const w = new WalkRouter(buildWalkGraph(withOverlap).graph).walk(from, to)!;
    expect(w.streets.map((x) => x.name)).toEqual(['George Street', undefined, 'Park Road']); // one stretch, not split at the overlap
    expect(w.streets[0]!.roadClass).toBe('local');
  });

  it('gives no stretches from a file without names or without road classes', () => {
    const g = buildWalkGraph(street()).graph;
    const noNames = { ...g }; delete noNames.names; delete noNames.nameId;
    expect(new WalkRouter(noNames).walk(from, to)!.streets).toEqual([]);
    const noCodes = { ...g }; delete noCodes.edgeCode;
    expect(new WalkRouter(noCodes).walk(from, to)!.streets).toEqual([]);
  });

  it('round-trips the names, including accents, scripts and characters outside the basic plane', () => {
    const els = street();
    (els[els.length - 3] as { tags: Record<string, string> }).tags.name = "Rue de l'Église 🙂 路";
    const { graph } = buildWalkGraph(els);
    const bytes = serializeWalkGraph(graph);
    expect(String.fromCharCode(...bytes.slice(0, 4))).toBe('WGR7');
    const back = deserializeWalkGraph(bytes);
    // A v81 file (no landmarks) still loads, as WGR5, and a v80 file (no roads beside footpaths either) as WGR4.
    const v81 = { ...graph }; delete v81.pointLat; delete v81.pointLon; delete v81.pointKind; delete v81.pointNameId; delete v81.landmarkNode; delete v81.landmarkKind; delete v81.landmarkNameId;
    const v81Bytes = serializeWalkGraph(v81);
    expect(String.fromCharCode(...v81Bytes.slice(0, 4))).toBe('WGR5');
    expect(deserializeWalkGraph(v81Bytes).landmarkNode).toBeUndefined();
    expect(Array.from(deserializeWalkGraph(v81Bytes).besideClass!)).toEqual(Array.from(graph.besideClass!));
    const v80 = { ...v81 }; delete v80.besideNameId; delete v80.besideClass;
    const v80Bytes = serializeWalkGraph(v80);
    expect(String.fromCharCode(...v80Bytes.slice(0, 4))).toBe('WGR4');
    expect(deserializeWalkGraph(v80Bytes).names).toEqual(back.names);
    expect(deserializeWalkGraph(v80Bytes).besideNameId).toBeUndefined();
    expect(back.names).toEqual(['', "Rue de l'Église 🙂 路", 'Park Road']);
    expect(Array.from(back.nameId!)).toEqual(Array.from(graph.nameId!));
    expect(Array.from(back.edgeCode!)).toEqual(Array.from(graph.edgeCode!));
    // Mixed with the other readers: unaligned input still loads.
    const shifted = new Uint8Array(bytes.length + 3); shifted.set(bytes, 3);
    expect(deserializeWalkGraph(shifted.subarray(3)).names).toEqual(back.names);
  });

  it('switches to 32-bit ids when there are more than 65,535 names', () => {
    const { graph } = buildWalkGraph(street());
    const count = 70_000;
    const names = [''].concat(Array.from({ length: count }, (_, i) => `Street ${i}`));
    const ids = new Uint32Array(graph.targets.length);
    for (let i = 0; i < ids.length; i++) ids[i] = 1 + ((i * 1597) % count);
    const big = { ...graph, names, nameId: ids };
    const back = deserializeWalkGraph(serializeWalkGraph(big));
    expect(back.nameId).toBeInstanceOf(Uint32Array);
    expect(back.names!.length).toBe(count + 1);
    expect(back.names![count]).toBe(`Street ${count - 1}`);
    expect(Array.from(back.nameId!)).toEqual(Array.from(ids));
    expect(deserializeWalkGraph(serializeWalkGraph(graph)).nameId).toBeInstanceOf(Uint16Array);
  });

  it('refuses a name table that does not hang together', () => {
    const { graph } = buildWalkGraph(street());
    expect(() => serializeWalkGraph({ ...graph, nameId: undefined })).toThrow(/names and nameId/);
    expect(() => serializeWalkGraph({ ...graph, names: ['x', 'George Street'] })).toThrow(/empty string/);
    expect(() => serializeWalkGraph({ ...graph, nameId: new Uint16Array(3) })).toThrow(/nameId has 3/);
    expect(() => serializeWalkGraph({ ...graph, nameId: new Uint16Array(graph.targets.length).fill(9) })).toThrow(/not in the name table/);
    const noCodes = { ...graph }; delete noCodes.edgeCode;
    expect(() => serializeWalkGraph(noCodes)).toThrow(/edge codes/);
    const bytes = serializeWalkGraph(graph);
    expect(() => deserializeWalkGraph(bytes.slice(0, bytes.length - 4))).toThrow(/expected/);
    // A file whose name id points past the table: corrupt the first non-zero id in place.
    const bad = bytes.slice();
    const view = new DataView(bad.buffer);
    const n = graph.nodeCount, m = graph.targets.length, pad = (x: number): number => (x + 3) & ~3;
    const nameIds = 16 + n * 8 + pad(n) * 2 + (n + 1) * 4 + m * 8 + pad(m) + pad(n) + pad(m) + 8;
    view.setUint16(nameIds, 999, true);
    expect(() => deserializeWalkGraph(bad)).toThrow(/outside its name table/);
  });
});

describe('the road beside a sidewalk names it (v81)', () => {
  // A sidewalk about 7.7 m north of George Street running east, round the corner, then about 7.4 m west of Smith Street running
  // north. The roads are not connected to the sidewalk: the walk is on the sidewalk only, as in Sydney's mapped CBD.
  const D = 0.0001, UP = 0.00008, OFF = 0.00007;
  function corner(sidewalkTags: Record<string, string> = { highway: 'footway', footway: 'sidewalk' }, roads: { george?: Record<string, string>; smith?: Record<string, string> } = {}): OsmElement[] {
    const els: OsmElement[] = [];
    for (let i = 0; i <= 24; i++) els.push({ type: 'node', id: 1 + i, lat: LAT0 + OFF, lon: LON0 + i * D });
    for (let j = 1; j <= 24; j++) els.push({ type: 'node', id: 100 + j, lat: LAT0 + OFF + j * UP, lon: LON0 + 24 * D });
    for (let k = 0; k <= 6; k++) els.push({ type: 'node', id: 500 + k, lat: LAT0, lon: LON0 - D + k * 5 * D }); // George, to past Smith
    for (let k = 0; k <= 5; k++) els.push({ type: 'node', id: 600 + k, lat: LAT0 + k * 0.0005, lon: LON0 + 24.8 * D }); // Smith, north
    els.push({ type: 'way', id: 1, nodes: [...Array.from({ length: 25 }, (_, i) => 1 + i), ...Array.from({ length: 24 }, (_, j) => 101 + j)], tags: sidewalkTags });
    els.push({ type: 'way', id: 2, nodes: Array.from({ length: 7 }, (_, k) => 500 + k), tags: roads.george ?? { highway: 'residential', name: 'George Street' } });
    els.push({ type: 'way', id: 3, nodes: Array.from({ length: 6 }, (_, k) => 600 + k), tags: roads.smith ?? { highway: 'residential', name: 'Smith Street' } });
    return els;
  }
  const start = { lat: LAT0 + OFF, lon: LON0 }, end = { lat: LAT0 + OFF + 24 * UP, lon: LON0 + 24 * D };

  it('gives each stretch of an unnamed sidewalk the name and class of the road beside it, split at the corner', () => {
    const { graph, stats } = buildWalkGraph(corner());
    const w = new WalkRouter(graph).walk(start, end)!;
    expect(w.streets.map((s) => s.name)).toEqual(['George Street', 'Smith Street']);
    expect(w.streets.map((s) => s.roadClass)).toEqual(['local', 'local']);
    expect(w.streets.every((s) => s.beside === true)).toBe(true);
    expect(w.streets[0]!.toM).toBeGreaterThan(24 * 9.24 - 3);
    expect(w.streets[0]!.toM).toBeLessThan(24 * 9.24 + 3);
    expect(w.streets[1]!.toM).toBeCloseTo(w.distanceM, 0);
    expect(stats.beside).toEqual({ edges: 48, shareOfUnnamedPaths: 1 });
    // Switched off, the sidewalk is unnamed again.
    expect(new WalkRouter(graph, { besideNames: false }).walk(start, end)!.streets.map((s) => s.name)).toEqual([undefined]);
  });

  it('takes the class of the road beside it, so a sidewalk of a main road is a main road', () => {
    const w = new WalkRouter(buildWalkGraph(corner(undefined, { george: { highway: 'primary', name: 'Parramatta Road' } })).graph).walk(start, end)!;
    expect(w.streets.map((s) => [s.name, s.roadClass])).toEqual([['Parramatta Road', 'main'], ['Smith Street', 'local']]);
  });

  it('keeps a footpath\'s own name, and leaves service lanes, paths and unnamed roads out', () => {
    expect(new WalkRouter(buildWalkGraph(corner({ highway: 'footway', name: 'Goods Line' })).graph).walk(start, end)!.streets.map((s) => s.name)).toEqual(['Goods Line']);
    const lanes = corner(undefined, { george: { highway: 'service', name: 'Kensington Lane' }, smith: { highway: 'residential' } });
    expect(new WalkRouter(buildWalkGraph(lanes).graph).walk(start, end)!.streets.map((s) => s.name)).toEqual([undefined]);
    const paths = corner(undefined, { george: { highway: 'footway', name: 'Harbour Walk' }, smith: { highway: 'cycleway', name: 'Bourke Street Cycleway' } });
    expect(new WalkRouter(buildWalkGraph(paths).graph).walk(start, end)!.streets.map((s) => s.name)).toEqual([undefined]);
  });

  it('uses the narrow distance for a path not tagged as a sidewalk', () => {
    // 7.7 m from George and 7.4 m from Smith: inside both limits.
    expect(new WalkRouter(buildWalkGraph(corner({ highway: 'footway' })).graph).walk(start, end)!.streets.map((s) => s.name)).toEqual(['George Street', 'Smith Street']);
    // Move the roads about 14 m away: a sidewalk still takes them (limit 20 m), a park path does not (limit 10 m).
    const far = (tags: Record<string, string>): OsmElement[] => corner(tags).map((e) => {
      if (e.type !== 'node') return e;
      const n = e as { id: number; lat: number; lon: number };
      if (n.id >= 500 && n.id < 600) return { ...n, type: 'node', lat: n.lat - 0.00006 } as OsmElement;
      if (n.id >= 600) return { ...n, type: 'node', lon: n.lon + 0.00007 } as OsmElement;
      return e;
    });
    expect(new WalkRouter(buildWalkGraph(far({ highway: 'footway', footway: 'sidewalk' })).graph).walk(start, end)!.streets.map((s) => s.name)).toEqual(['George Street', 'Smith Street']);
    expect(new WalkRouter(buildWalkGraph(far({ highway: 'footway' })).graph).walk(start, end)!.streets.map((s) => s.name)).toEqual([undefined]);
  });

  it('does not borrow across levels: a footbridge does not take the name of the street under it', () => {
    const w = new WalkRouter(buildWalkGraph(corner({ highway: 'footway', footway: 'sidewalk', bridge: 'yes' })).graph).walk(start, end)!;
    expect(w.streets.map((s) => s.name)).toEqual([undefined]);
    // Both on a bridge: the sidewalk of a road bridge does take the road's name.
    const both = corner({ highway: 'footway', footway: 'sidewalk', bridge: 'yes' }, { george: { highway: 'residential', name: 'George Street', bridge: 'yes' } });
    expect(new WalkRouter(buildWalkGraph(both).graph).walk(start, end)!.streets.map((s) => s.name)).toEqual(['George Street', undefined]);
  });

  it('does not name a path that crosses a road, or one that only lines up with a road\'s end', () => {
    // A footpath running north across George Street, through its middle: perpendicular, so no name.
    const els: OsmElement[] = [];
    for (let j = 0; j <= 44; j++) els.push({ type: 'node', id: 1 + j, lat: LAT0 - 0.001 + j * 0.00005, lon: LON0 + 10 * D });
    els.push({ type: 'way', id: 1, nodes: Array.from({ length: 45 }, (_, j) => 1 + j), tags: { highway: 'footway' } });
    els.push({ type: 'node', id: 500, lat: LAT0, lon: LON0 }, { type: 'node', id: 501, lat: LAT0, lon: LON0 + 20 * D });
    els.push({ type: 'way', id: 2, nodes: [500, 501], tags: { highway: 'residential', name: 'George Street' } });
    const { graph, stats } = buildWalkGraph(els);
    expect(new WalkRouter(graph).walk({ lat: LAT0 - 0.001, lon: LON0 + 10 * D }, { lat: LAT0 + 0.0012, lon: LON0 + 10 * D })!.streets.map((s) => s.name)).toEqual([undefined]);
    expect(stats.beside!.edges).toBe(0);
  });

  it('round-trips the roads beside footpaths through the file', () => {
    const { graph } = buildWalkGraph(corner());
    const back = deserializeWalkGraph(serializeWalkGraph(graph));
    expect(Array.from(back.besideNameId!)).toEqual(Array.from(graph.besideNameId!));
    expect(Array.from(back.besideClass!)).toEqual(Array.from(graph.besideClass!));
    expect(new WalkRouter(back).walk(start, end)!.streets).toEqual(new WalkRouter(graph).walk(start, end)!.streets);
    const broken = { ...graph }; delete broken.besideClass;
    expect(() => serializeWalkGraph(broken)).toThrow(/besideNameId, besideClass/);
  });
});

describe('landmarks: station entrances (v82)', () => {
  const tagged = (r: number, c: number, tags: Record<string, string>): OsmElement => ({ type: 'node', id: id(r, c), lat: LAT0 + r * STEP, lon: LON0 + c * STEP, tags });

  it('reads a station entrance from the tags and nothing else', () => {
    expect(landmarkKindOf({ railway: 'train_station_entrance' })).toBe(LANDMARK.station_entrance);
    expect(landmarkKindOf({ railway: 'subway_entrance', name: 'Martin Place' })).toBe(LANDMARK.station_entrance);
    expect(landmarkKindOf({ entrance: 'main' })).toBe(LANDMARK.none); // a building door is not a station entrance
    expect(landmarkKindOf({ railway: 'station' })).toBe(LANDMARK.none);
    expect(landmarkKindOf(undefined)).toBe(LANDMARK.none);
  });

  it('finds the entrances a route passes, with their names and distance along, each once', () => {
    const els = grid([
      tagged(0, 3, { railway: 'train_station_entrance', name: 'Eddy Avenue' }),
      tagged(0, 6, { railway: 'subway_entrance' }),
      tagged(5, 5, { railway: 'train_station_entrance', name: 'Elsewhere' }), // not on the route
    ]);
    const { graph, stats } = buildWalkGraph(els);
    expect(stats.landmarks).toEqual({ byKind: { station_entrance: 3 }, named: 2 });
    const w = new WalkRouter(graph).walk(at(0, 0), at(0, 8))!;
    expect(w.landmarks.map((l) => [l.kind, l.name, l.offM])).toEqual([['station_entrance', 'Eddy Avenue', 0], ['station_entrance', undefined, 0]]);
    expect(w.landmarks[0]!.alongM).toBeCloseTo(3 * 83.1, -1);
    expect(w.landmarks[1]!.alongM).toBeCloseTo(6 * 83.1, -1);
    expect(w.crossings).toEqual([]); // an entrance is not a crossing
  });

  it('includes an entrance one short step off the route, and not a far one', () => {
    // An entrance node 0.00008 degrees (about 9 m) north of (0, 4) on a stub footpath, and another about 33 m north of (0, 6).
    const stub = (nid: number, c: number, dLat: number, name: string): OsmElement[] => [
      { type: 'node', id: nid, lat: LAT0 + dLat, lon: LON0 + c * STEP, tags: { railway: 'train_station_entrance', name } },
      { type: 'way', id: nid, nodes: [id(0, c), nid], tags: { highway: 'footway' } },
    ];
    const { graph } = buildWalkGraph(grid([...stub(9001, 4, 0.00008, 'Near'), ...stub(9002, 6, 0.0003, 'Far')]));
    const router = new WalkRouter(graph);
    const w = router.walk(at(0, 0), at(0, 8))!;
    expect(w.landmarks.map((l) => l.name)).toEqual(['Near']);
    expect(w.landmarks[0]!.offM).toBeGreaterThan(8);
    expect(w.landmarks[0]!.offM).toBeLessThan(10);
    expect(w.landmarks[0]!.alongM).toBeCloseTo(4 * 83.1, -1);
    expect(new WalkRouter(graph, { landmarkNearM: 40 }).walk(at(0, 0), at(0, 8))!.landmarks.map((l) => l.name)).toEqual(['Near', 'Far']);
  });

  it('reports an entrance once, at its own place, when route nodes on either side are also within reach of it', () => {
    // 45 nodes about 9.2 m apart on one footway; the entrance is node 11, so nodes 10 and 12 are one short edge from it.
    const D = 0.0001;
    const els: OsmElement[] = Array.from({ length: 45 }, (_, i): OsmElement => ({ type: 'node', id: i + 1, lat: LAT0, lon: LON0 + i * D, ...(i === 10 ? { tags: { railway: 'train_station_entrance', name: 'Here' } } : {}) }));
    els.push({ type: 'way', id: 1, nodes: Array.from({ length: 45 }, (_, i) => i + 1), tags: { highway: 'footway' } });
    const w = new WalkRouter(buildWalkGraph(els).graph).walk({ lat: LAT0, lon: LON0 }, { lat: LAT0, lon: LON0 + 44 * D })!;
    expect(w.landmarks.map((l) => [l.name, l.offM])).toEqual([['Here', 0]]);
    expect(w.landmarks[0]!.alongM).toBeCloseTo(10 * 9.24, 0);
  });

  it('round-trips the landmarks, gives none for older files, and refuses broken ones', () => {
    const { graph } = buildWalkGraph(grid([tagged(0, 3, { railway: 'train_station_entrance', name: 'Eddy Avenue' }), tagged(0, 6, { railway: 'subway_entrance' })]));
    const back = deserializeWalkGraph(serializeWalkGraph(graph));
    expect(Array.from(back.landmarkNode!)).toEqual(Array.from(graph.landmarkNode!));
    expect(Array.from(back.landmarkKind!)).toEqual([1, 1]);
    expect(back.names![back.landmarkNameId![0]!]).toBe('Eddy Avenue');
    expect(new WalkRouter(back).walk(at(0, 0), at(0, 8))!.landmarks).toEqual(new WalkRouter(graph).walk(at(0, 0), at(0, 8))!.landmarks);
    const old = { ...graph }; delete old.landmarkNode; delete old.landmarkKind; delete old.landmarkNameId; delete old.pointLat; delete old.pointLon; delete old.pointKind; delete old.pointNameId;
    expect(new WalkRouter(old).walk(at(0, 0), at(0, 8))!.landmarks).toEqual([]);
    expect(() => serializeWalkGraph({ ...graph, landmarkNode: Uint32Array.from([graph.landmarkNode![1]!, graph.landmarkNode![0]!]) })).toThrow(/sorted/);
    expect(() => serializeWalkGraph({ ...graph, landmarkKind: Uint8Array.from([1, 9]) })).toThrow(/not known/);
    // A file whose kind byte was damaged is refused on reading.
    const v82 = { ...graph }; delete v82.pointLat; delete v82.pointLon; delete v82.pointKind; delete v82.pointNameId; // the last block is the landmarks
    const bytes = serializeWalkGraph(v82);
    expect(String.fromCharCode(...bytes.slice(0, 4))).toBe('WGR6');
    const c = graph.landmarkNode!.length, width = 2, pad = (x: number) => (x + 3) & ~3;
    const kindAt = bytes.length - pad(c * width) - pad(c);
    const bad = bytes.slice(); bad[kindAt] = 7;
    expect(() => deserializeWalkGraph(bad)).toThrow(/landmark kind/);
  });
});

describe('landmarks from the landmark download: parks, buildings, lone entrances (v83)', () => {
  // A park outline whose south edge is `gapDeg` north of row 0, from column 2 to column 5.
  const park = (gapDeg: number, tags: Record<string, string> = { leisure: 'park', name: 'Hyde Park' }, id = 1): OsmLandmarkElement => {
    const s = LAT0 + gapDeg, n = s + 0.002, w = LON0 + 2 * STEP, e = LON0 + 5 * STEP;
    return { type: 'way', id, tags, geometry: [{ lat: s, lon: w }, { lat: s, lon: e }, { lat: n, lon: e }, { lat: n, lon: w }, { lat: s, lon: w }] };
  };
  const route = (graph: ReturnType<typeof buildWalkGraph>['graph'], opts = {}) => new WalkRouter(graph, opts).walk(at(0, 0), at(0, 8))!;

  it('takes only named parks and public buildings, and station entrances named or not', () => {
    expect(poiKindOf({ leisure: 'park', name: 'Hyde Park' })).toBe(LANDMARK.park);
    expect(poiKindOf({ leisure: 'park' })).toBe(LANDMARK.none);
    expect(poiKindOf({ amenity: 'townhall', name: 'Sydney Town Hall' })).toBe(LANDMARK.public_building);
    expect(poiKindOf({ amenity: 'place_of_worship', name: "St Mary's Cathedral" })).toBe(LANDMARK.public_building);
    expect(poiKindOf({ tourism: 'museum', name: 'Australian Museum' })).toBe(LANDMARK.public_building);
    expect(poiKindOf({ shop: 'mall', name: 'Westfield' })).toBe(LANDMARK.public_building);
    expect(poiKindOf({ amenity: 'cafe', name: 'A Cafe' })).toBe(LANDMARK.none); // no shops or cafes
    expect(poiKindOf({ railway: 'subway_entrance' })).toBe(LANDMARK.station_entrance);
  });

  it('reports a park the walk passes where it comes into reach and where it leaves it', () => {
    const { graph, stats } = buildWalkGraph(grid(), [park(0.00009)]); // edge about 10 m north of row 0
    expect(stats.pointLandmarks!.byKind).toEqual({ park: 1 });
    const lms = route(graph).landmarks;
    expect(lms.every((l) => l.kind === 'park' && l.name === 'Hyde Park' && l.node === undefined)).toBe(true);
    expect(lms.map((l) => Math.round(l.alongM / 83.1))).toEqual([2, 5]);
    expect(lms[0]!.offM).toBeGreaterThan(9);
    expect(lms[0]!.offM).toBeLessThan(11);
    // 40 m away it is out of reach; with a 50 m reach it is in.
    const far = buildWalkGraph(grid(), [park(0.00036)]).graph;
    expect(route(far).landmarks).toEqual([]);
    expect(route(far, { landmarkPointM: 50 }).landmarks.length).toBeGreaterThan(0);
  });

  it('reads relation outlines, ignores nameless parks, and counts a feature seen in two tiles once', () => {
    const rel: OsmLandmarkElement = { type: 'relation', id: 7, tags: { amenity: 'townhall', name: 'Sydney Town Hall' }, members: [{ geometry: park(0.00009).geometry }] };
    const { graph, stats } = buildWalkGraph(grid(), [rel, rel, park(0.00009, { leisure: 'park' }, 2)]);
    expect(stats.pointLandmarks!.byKind).toEqual({ public_building: 1 });
    expect(new Set(route(graph).landmarks.map((l) => l.name))).toEqual(new Set(['Sydney Town Hall']));
  });

  it('keeps an entrance that is a walking node as a node landmark, and a lone one as a point', () => {
    const onWay: OsmLandmarkElement = { type: 'node', id: id(0, 3), lat: LAT0, lon: LON0 + 3 * STEP, tags: { railway: 'train_station_entrance', name: 'Eddy Avenue' } };
    const lone: OsmLandmarkElement = { type: 'node', id: 99_999, lat: LAT0 + 0.00009, lon: LON0 + 6 * STEP, tags: { railway: 'train_station_entrance' } };
    const { graph, stats } = buildWalkGraph(grid(), [onWay, lone]);
    expect(stats.landmarks!.byKind).toEqual({ station_entrance: 1 });
    expect(stats.pointLandmarks).toEqual({ byKind: { station_entrance: 1 }, points: 1 });
    const lms = route(graph).landmarks;
    expect(lms.map((l) => [l.name, l.node !== undefined, Math.round(l.alongM / 83.1)])).toEqual([['Eddy Avenue', true, 3], [undefined, false, 6]]);
  });

  it('keeps outline points about 25 m apart', () => {
    const { stats } = buildWalkGraph(grid(), [park(0.00009)]);
    // Outline: 2 x 249 m + 2 x 222 m, about 942 m, so about 38 points.
    expect(stats.pointLandmarks!.points).toBeGreaterThan(34);
    expect(stats.pointLandmarks!.points).toBeLessThan(42);
  });

  it('round-trips the point landmarks and refuses a bad kind', () => {
    const { graph } = buildWalkGraph(grid(), [park(0.00009)]);
    const bytes = serializeWalkGraph(graph);
    expect(String.fromCharCode(...bytes.slice(0, 4))).toBe('WGR7');
    const back = deserializeWalkGraph(bytes);
    expect(Array.from(back.pointLat!)).toEqual(Array.from(graph.pointLat!));
    expect(Array.from(back.pointKind!)).toEqual(Array.from(graph.pointKind!));
    expect(route(back).landmarks).toEqual(route(graph).landmarks);
    expect(() => serializeWalkGraph({ ...graph, pointKind: new Uint8Array(graph.pointKind!.length).fill(9) })).toThrow(/not known/);
    const bad = bytes.slice(); const c = graph.pointLat!.length, pad = (x: number) => (x + 3) & ~3;
    bad[bytes.length - pad(c * 2) - pad(c)] = 0;
    expect(() => deserializeWalkGraph(bad)).toThrow(/point landmark kind/);
  });
});

describe('rail crossings on a walk (v85)', () => {
  it('reports a level crossing node the walk passes, and it survives the file round trip', () => {
    const els = grid().map((e) => (e.type === 'node' && e.id === id(0, 4) ? { ...e, tags: { railway: 'level_crossing' } } : e));
    const { graph, stats } = buildWalkGraph(els);
    expect(stats.crossings).toEqual({ rail: 1 });
    const walk = new WalkRouter(graph).walk(at(0, 0), at(0, 8))!;
    expect(walk.crossings.map((x) => [x.kind, Math.round(x.alongM / 83.1)])).toEqual([['rail', 4]]);
    const back = new WalkRouter(deserializeWalkGraph(serializeWalkGraph(graph))).walk(at(0, 0), at(0, 8))!;
    expect(back.crossings).toEqual(walk.crossings);
  });
});

describe('slip lanes and shared paths (v85)', () => {
  const D = 0.0001, C = 22;
  function map(opts: { path?: Record<string, string>; road?: Record<string, string>; mid?: Record<string, string> } = {}): OsmElement[] {
    const els: OsmElement[] = Array.from({ length: 45 }, (_, i): OsmElement => ({
      type: 'node', id: i + 1, lat: LAT0, lon: LON0 + i * D, ...(i === C && opts.mid ? { tags: opts.mid } : {}),
    }));
    els.push({ type: 'way', id: 1, nodes: Array.from({ length: 45 }, (_, i) => i + 1), tags: opts.path ?? { highway: 'footway' } });
    for (const [ids, lats] of [[[101, 102], [-2 * D, -D]], [[104, 105], [D, 2 * D]]] as const) {
      ids.forEach((nid, k) => els.push({ type: 'node', id: nid, lat: LAT0 + lats[k]!, lon: LON0 + C * D }));
    }
    const road = opts.road ?? { highway: 'residential' };
    els.push({ type: 'way', id: 2, nodes: [101, 102, C + 1], tags: road });
    els.push({ type: 'way', id: 3, nodes: [C + 1, 104, 105], tags: road });
    return els;
  }
  const start = { lat: LAT0, lon: LON0 }, end = { lat: LAT0, lon: LON0 + 44 * D };
  const run = (els: OsmElement[]) => new WalkRouter(buildWalkGraph(els).graph).walk(start, end)!;

  it('marks link roads and shared paths in the edge code, and nothing else', () => {
    expect(edgeCodeOf({ highway: 'tertiary_link' }) & EDGE_LINK).toBe(EDGE_LINK);
    expect(edgeCodeOf({ highway: 'tertiary' }) & EDGE_LINK).toBe(0);
    expect(roadClassOfCode(edgeCodeOf({ highway: 'primary_link' }))).toBe(ROAD_CLASS.main); // the class is unchanged
    expect(edgeCodeOf({ highway: 'cycleway', foot: 'designated' }) & EDGE_SHARED).toBe(EDGE_SHARED);
    expect(edgeCodeOf({ highway: 'footway', bicycle: 'yes' }) & EDGE_SHARED).toBe(EDGE_SHARED);
    expect(edgeCodeOf({ highway: 'path', bicycle: 'designated', foot: 'designated' }) & EDGE_SHARED).toBe(EDGE_SHARED);
    expect(edgeCodeOf({ highway: 'cycleway' }) & EDGE_SHARED).toBe(0); // bikes only
    expect(edgeCodeOf({ highway: 'footway' }) & EDGE_SHARED).toBe(0);
    expect(edgeCodeOf({ highway: 'footway', bicycle: 'yes', segregated: 'yes' }) & EDGE_SHARED).toBe(0);
    expect(edgeCodeOf({ highway: 'residential', bicycle: 'yes' }) & EDGE_SHARED).toBe(0); // a road is not a shared path
  });

  it('calls a mapped crossing of a link road a slip crossing, and an ordinary one not', () => {
    const mid = { highway: 'crossing', crossing: 'uncontrolled' };
    expect(run(map({ mid, road: { highway: 'tertiary_link' } })).crossings.map((c) => c.slip)).toEqual([true]);
    expect(run(map({ mid })).crossings.map((c) => c.slip)).toEqual([undefined]);
  });

  it('calls an unmarked crossing of a link road a slip crossing', () => {
    const w = run(map({ road: { highway: 'secondary_link' } }));
    expect(w.implicitCrossings.map((c) => [c.roadClass, c.slip])).toEqual([['arterial', true]]);
    expect(run(map()).implicitCrossings.map((c) => c.slip)).toEqual([undefined]);
  });

  it('reports the stretch on a shared path, and none on a plain footpath or a segregated one', () => {
    const w = run(map({ path: { highway: 'cycleway', foot: 'designated' } }));
    expect(w.sharedPaths.length).toBe(1);
    expect(w.sharedPaths[0]!.fromM).toBeLessThan(2);
    expect(w.sharedPaths[0]!.toM).toBeGreaterThan(44 * 9.24 - 5);
    expect(run(map()).sharedPaths).toEqual([]);
    expect(run(map({ path: { highway: 'cycleway', foot: 'designated', segregated: 'yes' } })).sharedPaths).toEqual([]);
  });

  it('survives the file round trip without a format change', () => {
    const graph = buildWalkGraph(map({ path: { highway: 'cycleway', foot: 'designated' } })).graph;
    const bytes = serializeWalkGraph(graph);
    const back = new WalkRouter(deserializeWalkGraph(bytes)).walk(start, end)!;
    expect(back.sharedPaths).toEqual(new WalkRouter(graph).walk(start, end)!.sharedPaths);
    expect(back.sharedPaths.length).toBe(1);
  });
});

describe('busway crossings and roads with no footpath (v86)', () => {
  const D = 0.0001, C = 22;
  function map(opts: { path?: Record<string, string>; busway?: Record<string, string> | null; mid?: Record<string, string> } = {}): OsmElement[] {
    const els: OsmElement[] = Array.from({ length: 45 }, (_, i): OsmElement => ({
      type: 'node', id: i + 1, lat: LAT0, lon: LON0 + i * D, ...(i === C && opts.mid ? { tags: opts.mid } : {}),
    }));
    els.push({ type: 'way', id: 1, nodes: Array.from({ length: 45 }, (_, i) => i + 1), tags: opts.path ?? { highway: 'footway' } });
    for (const [ids, lats] of [[[101, 102], [-2 * D, -D]], [[104, 105], [D, 2 * D]]] as const) {
      ids.forEach((nid, k) => els.push({ type: 'node', id: nid, lat: LAT0 + lats[k]!, lon: LON0 + C * D }));
    }
    if (opts.busway !== null) els.push({ type: 'way', id: 2, nodes: [101, 102, C + 1, 104, 105], tags: opts.busway ?? { highway: 'busway' } });
    return els;
  }
  const start = { lat: LAT0, lon: LON0 }, end = { lat: LAT0, lon: LON0 + 44 * D };
  const run = (els: OsmElement[]) => new WalkRouter(buildWalkGraph(els).graph).walk(start, end)!;

  it('finds a mapped crossing of a busway, though the busway itself is not walkable', () => {
    const w = run(map({ mid: { highway: 'crossing', crossing: 'zebra' } }));
    expect(w.crossings.map((c) => [c.kind, Math.round(c.alongM / 9.24)])).toEqual([['busway', 22]]);
    expect(run(map({ busway: null, mid: { highway: 'crossing', crossing: 'zebra' } })).crossings.map((c) => c.kind)).toEqual(['zebra']);
    // A bus_guideway counts too; an ordinary road does not.
    expect(run(map({ busway: { highway: 'bus_guideway' } })).crossings.map((c) => c.kind)).toEqual(['busway']);
    expect(run(map({ busway: { highway: 'residential' } })).crossings).toEqual([]);
  });

  it('keeps a rail crossing as rail, and does not add a crossing where no busway touches the walk', () => {
    expect(run(map({ mid: { railway: 'level_crossing' } })).crossings.map((c) => c.kind)).toEqual(['rail']);
    expect(run(map({ busway: null })).crossings).toEqual([]);
  });

  it('marks a road with no footpath in its tags, and nothing that merely lacks a sidewalk tag', () => {
    const has = (tags: Record<string, string>) => isNoFootpathCode(edgeCodeOf(tags));
    expect(has({ highway: 'residential', sidewalk: 'no' })).toBe(true);
    expect(has({ highway: 'tertiary', sidewalk: 'none' })).toBe(true);
    expect(has({ highway: 'residential', 'sidewalk:both': 'no' })).toBe(true);
    expect(has({ highway: 'residential', 'sidewalk:left': 'no', 'sidewalk:right': 'no' })).toBe(true);
    expect(has({ highway: 'residential', 'sidewalk:left': 'no' })).toBe(false); // the other side may have one
    expect(has({ highway: 'residential', sidewalk: 'separate' })).toBe(false);
    expect(has({ highway: 'residential', sidewalk: 'both' })).toBe(false);
    expect(has({ highway: 'residential' })).toBe(false); // unknown: say nothing
    expect(has({ highway: 'footway', sidewalk: 'no' })).toBe(false); // a footpath is not a road
    expect(isSharedPathCode(edgeCodeOf({ highway: 'residential', sidewalk: 'no' }))).toBe(false); // the bit is shared with EDGE_SHARED
    expect(edgeCodeOf({ highway: 'residential', sidewalk: 'no' }) & EDGE_NO_FOOTPATH).toBe(EDGE_NO_FOOTPATH);
  });

  it('reports the stretch walked on such a road, and none on a road with a sidewalk or an unknown one', () => {
    const w = run(map({ path: { highway: 'residential', sidewalk: 'no' }, busway: null }));
    expect(w.noFootpath.length).toBe(1);
    expect(w.noFootpath[0]!.fromM).toBeLessThan(2);
    expect(w.noFootpath[0]!.toM).toBeGreaterThan(44 * 9.24 - 5);
    expect(w.sharedPaths).toEqual([]);
    expect(run(map({ path: { highway: 'residential', sidewalk: 'both' }, busway: null })).noFootpath).toEqual([]);
    expect(run(map({ path: { highway: 'residential' }, busway: null })).noFootpath).toEqual([]);
  });
});
