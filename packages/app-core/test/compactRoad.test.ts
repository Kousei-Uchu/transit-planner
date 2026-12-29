import { describe, expect, it } from 'vitest';
import { buildCompactRoadGraph, decodeRoadGraph, encodeRoadGraph, nearestCompactNode, routeCompact } from '../src/compactRoad';
import { NO_DRIVE_PREFS, type DrivePrefs } from '../src/drivingPrefs';
import { buildRoadGraph, routeRoad, type OsmData, type OsmNode, type OsmRelation, type OsmWay, type RoadOptions } from '../src/roadGraph';

/** A made-up town: a grid with a mix of road classes, one-ways, tolls, roundabouts, lights and turn bans. Same seed, same town. */
function town(seed: number, size = 9): OsmData {
  let s = seed;
  const rand = (): number => (s = (s * 48271) % 2147483647) / 2147483647;
  const pick = <T>(list: T[]): T => list[Math.floor(rand() * list.length)]!;
  const id = (x: number, y: number): number => 1 + y * size + x;
  const nodes: OsmNode[] = [];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    nodes.push({ id: id(x, y), lat: y * 0.001 + rand() * 0.0002, lon: x * 0.001 + rand() * 0.0002, ...(rand() < 0.15 ? { tags: { highway: 'traffic_signals' } } : {}) });
  }
  const ways: OsmWay[] = [];
  const way = (ns: number[]): void => {
    const tags: Record<string, string> = { highway: pick(['motorway', 'primary', 'secondary', 'residential', 'service']), name: pick(['High Street', 'Café Road', 'Park Road']) };
    if (rand() < 0.2) tags.oneway = pick(['yes', '-1']);
    if (rand() < 0.15) tags.toll = 'yes';
    if (rand() < 0.15) tags.surface = 'gravel';
    if (rand() < 0.1) tags.junction = 'roundabout';
    if (rand() < 0.3) tags.maxspeed = pick(['40', '60', '80']);
    if (rand() < 0.2) tags.lanes = '4';
    ways.push({ id: 1000 + ways.length, nodes: ns, tags });
  };
  for (let y = 0; y < size; y++) for (let x = 0; x + 1 < size; x++) { way([id(x, y), id(x + 1, y)]); way([id(y, x), id(y, x + 1)]); }
  const relations: OsmRelation[] = [];
  for (let i = 0; i < size * 3; i++) {
    const from = pick(ways);
    const via = from.nodes[1]!;
    const to = pick(ways.filter((w) => w.nodes.includes(via)));
    relations.push({ id: i, tags: { type: 'restriction', restriction: pick(['no_left_turn', 'only_straight_on', 'no_u_turn']) }, members: [
      { type: 'way', ref: from.id, role: 'from' }, { type: 'node', ref: via, role: 'via' }, { type: 'way', ref: to.id, role: 'to' }] });
  }
  return { nodes, ways, relations };
}

const osm = (degrees: number): number => Math.round(degrees * 1e7) / 1e7;

/** The same town with three bend points along every road, so most nodes offer no choice of where to go. */
function withBends(data: OsmData): OsmData {
  const byId = new Map(data.nodes.map((n) => [n.id, n]));
  const nodes = [...data.nodes];
  let next = 100_000;
  const ways = data.ways.map((w) => {
    const a = byId.get(w.nodes[0]!)!, b = byId.get(w.nodes[1]!)!;
    const bends = [0.25, 0.5, 0.75].map((t) => {
      // Rounded to OpenStreetMap's seven decimals, which is what the file keeps: otherwise a bend on the edge of an avoided
      // area can count as inside for one graph and outside for the other.
      nodes.push({ id: next, lat: osm(a.lat + (b.lat - a.lat) * t), lon: osm(a.lon + (b.lon - a.lon) * t) });
      return next++;
    });
    return { ...w, nodes: [a.id, ...bends, b.id] };
  });
  // A turn rule's via node is a junction, which keeps its id, so the rules still apply.
  return { ...data, nodes, ways };
}

const prefs = (set: DrivePrefs['set']): DrivePrefs => ({ ...NO_DRIVE_PREFS, maxRoundaboutExits: 2, set });
const CHOICES: [string, RoadOptions][] = [
  ['defaults', {}],
  ['avoid tolls and motorways', { drive: prefs({ toll: 'avoid', motorway: 'avoid', unsealed: 'avoid' }) }],
  ['never motorways or big roundabouts', { drive: prefs({ motorway: 'never', bigRoundabout: 'never', roundabout: 'avoid' }) }],
  ['avoid complicated junctions', { drive: prefs({ complicated: 'avoid', unsignalledRoundabout: 'avoid', multiLaneRoundabout: 'avoid' }) }],
  ['learner, no traffic, long lights', { licence: 'L', trafficFactor: 1, signalSeconds: 40 }],
  ['areas and favourite streets', { preferStreets: ['café road'], avoidAreas: [{ lat: 0.004, lon: 0.004, radiusMetres: 250, strength: 'never' }, { lat: 0.002, lon: 0.006, radiusMetres: 200, strength: 'avoid' }] }],
];

describe('compact road graph', () => {
  it.each(CHOICES)('routes the same as the plain graph, from one file: %s', (_name, options) => {
    let compared = 0;
    for (let seed = 1; seed <= 6; seed++) {
      const data = town(seed);
      const plain = buildRoadGraph(data, 'drive', options);
      const compact = decodeRoadGraph(encodeRoadGraph(buildCompactRoadGraph(data)));
      const at = new Map(plain.ids.map((nodeId, i) => [nodeId, i]));
      for (let k = 0; k < 40; k++) {
        const a = data.nodes[(k * 17 + seed) % data.nodes.length]!;
        const b = data.nodes[(k * 31 + 40) % data.nodes.length]!;
        const pa = at.get(a.id), pb = at.get(b.id);
        const ca = nearestCompactNode(compact, a.lat, a.lon, 1, options), cb = nearestCompactNode(compact, b.lat, b.lon, 1);
        if (pa === undefined || pb === undefined || plain.adj[pa]!.length === 0 || cb === undefined) continue;
        expect(ca).toBeDefined();
        const want = routeRoad(plain, pa, pb);
        const got = routeCompact(compact, ca!, cb, options);
        expect(got === undefined).toBe(want === undefined);
        if (!want || !got) continue;
        compared++;
        expect(got.cost).toBeCloseTo(want.cost, 2);
        expect(got.seconds).toBeCloseTo(want.seconds, 2);
        expect(got.metres).toBeCloseTo(want.metres, 2);
        expect(got.tolledMetres).toBeCloseTo(want.tolledMetres, 2);
      }
    }
    expect(compared).toBeGreaterThan(50);
  });

  it('finds the same least cost with and without landmarks, on a larger town', () => {
    for (const [, options] of CHOICES) {
      const file = encodeRoadGraph(buildCompactRoadGraph(town(11, 25)));
      const marked = decodeRoadGraph(file);
      expect(marked.landmarks?.count).toBeGreaterThan(3);
      const unmarked = { ...marked, landmarks: undefined };
      for (let k = 0; k < 60; k++) {
        const a = (k * 97) % marked.latE7.length, b = (k * 389 + 200) % marked.latE7.length;
        const got = routeCompact(marked, a, b, options), want = routeCompact(unmarked, a, b, options);
        expect(got === undefined).toBe(want === undefined);
        if (got && want) expect(got.cost).toBeCloseTo(want.cost, 6);
      }
    }
  });

  it('routes the same as the plain graph when roads have bends between junctions', () => {
    for (const [, options] of CHOICES) {
      for (let seed = 1; seed <= 4; seed++) {
        const data = withBends(town(seed));
        const plain = buildRoadGraph(data, 'drive', options);
        const compact = buildCompactRoadGraph(data);
        const at = new Map(plain.ids.map((nodeId, i) => [nodeId, i]));
        for (let k = 0; k < 60; k++) {
          const a = data.nodes[(k * 37 + seed) % data.nodes.length]!;
          const b = data.nodes[(k * 101 + 40) % data.nodes.length]!;
          const pa = at.get(a.id), pb = at.get(b.id);
          const ca = nearestCompactNode(compact, a.lat, a.lon, 1, options), cb = nearestCompactNode(compact, b.lat, b.lon, 1);
          if (pa === undefined || pb === undefined || ca === undefined || cb === undefined) continue;
          const want = routeRoad(plain, pa, pb);
          const got = routeCompact(compact, ca, cb, options);
          expect(got === undefined).toBe(want === undefined);
          if (!want || !got) continue;
          expect(got.cost).toBeCloseTo(want.cost, 2);
          expect(got.edges).toHaveLength(got.path.length - 1);
        }
      }
    }
  });

  it('takes a toll road only when it saves enough time', () => {
    // A straight toll road and a free one about a tenth longer, at the same speed.
    const g = buildCompactRoadGraph({
      nodes: [{ id: 1, lat: 0, lon: 0 }, { id: 2, lat: 0, lon: 0.01 }, { id: 3, lat: 0, lon: 0.02 }, { id: 4, lat: 0.0046, lon: 0.01 }],
      ways: [
        { id: 1, nodes: [1, 2, 3], tags: { highway: 'primary', toll: 'yes' } },
        { id: 2, nodes: [1, 4, 3], tags: { highway: 'primary' } },
      ],
    });
    const a = nearestCompactNode(g, 0, 0, 1)!, b = nearestCompactNode(g, 0, 0.02, 1)!;
    expect(routeCompact(g, a, b)!.tolledMetres).toBeGreaterThan(0);
    expect(routeCompact(g, a, b, { tollFactor: 1.2 })!.tolledMetres).toBe(0);
    expect(routeCompact(g, a, b, { tollFactor: 1.05 })!.tolledMetres).toBeGreaterThan(0);
  });

  it('keeps names with letters outside ASCII, and reads from an unaligned buffer', () => {
    const file = encodeRoadGraph(buildCompactRoadGraph(town(3)));
    const shifted = new Uint8Array(file.length + 1);
    shifted.set(file, 1);
    const g = decodeRoadGraph(shifted.subarray(1));
    expect(g.tagSets.some((t) => t.name === 'Café Road')).toBe(true);
  });

  it('refuses a file that is not a road graph or is cut short', () => {
    const file = encodeRoadGraph(buildCompactRoadGraph(town(3)));
    expect(() => decodeRoadGraph(new Uint8Array(16))).toThrow(/Not a road graph/);
    expect(() => decodeRoadGraph(file.slice(0, file.length - 40))).toThrow(/cut short/);
  });
});
