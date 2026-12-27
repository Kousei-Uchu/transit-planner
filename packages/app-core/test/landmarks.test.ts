import { describe, expect, it } from 'vitest';
import { buildManoeuvres, instructionFor, type Manoeuvre, type PathFeature } from '../src/guidance';
import { junctionFeatures, landmarkFeatures } from '../src/walkFeatures';

const turnAt = (f: PathFeature): Manoeuvre => ({
  kind: 'turn', turn: 'left', bearingChange: -90, headingDeg: 0, alongM: 100, position: { lat: -33.9, lon: 151.2 }, fromPreviousM: 100,
  reference: { kind: 'landmark', feature: f },
});
const at = (name?: string) => instructionFor(turnAt({ alongM: 100, kind: 'station_entrance', ...(name ? { name } : {}) }), 'prepare').text;

describe('station entrances in the words (v82)', () => {
  it('chooses the phrase from what the mapped name already says', () => {
    expect(at('Eddy Avenue')).toBe('Get ready to turn left at the Eddy Avenue station entrance.');
    expect(at()).toBe('Get ready to turn left at the station entrance.');
    expect(at('Central Station Eddy Avenue Entrance')).toBe('Get ready to turn left at the Central Station Eddy Avenue Entrance.');
    expect(at('Wynyard Exit 3')).toBe('Get ready to turn left at the Wynyard Exit 3.');
    expect(at('Wynyard Station')).toBe('Get ready to turn left at the Wynyard Station entrance.');
    expect(at('Entranceway Road')).toBe('Get ready to turn left at the Entranceway Road station entrance.'); // whole words only
  });

  it('turns graph landmarks into features, name kept only when there is one', () => {
    expect(landmarkFeatures([
      { node: 1, kind: 'station_entrance', name: 'Eddy Avenue', alongM: 50, offM: 0, lat: -33.9, lon: 151.2 },
      { node: 2, kind: 'station_entrance', alongM: 80, offM: 9, lat: -33.9, lon: 151.2 },
    ])).toEqual([{ alongM: 50, kind: 'station_entrance', name: 'Eddy Avenue' }, { alongM: 80, kind: 'station_entrance' }]);
  });
});

describe('from a routed walk to "turn left at the Eddy Avenue station entrance" (v82)', () => {
  it('uses an entrance at the corner ahead of counting streets, and counts streets without it', async () => {
    const { buildWalkGraph, WalkRouter } = await import('@transit/engine');
    const LAT0 = -33.884, LON0 = 151.206, STEP = 0.0009;
    const nid = (r: number, c: number): number => 1000 + r * 10 + c;
    const build = (entrance: boolean) => {
      const els: import('@transit/engine').OsmElement[] = [];
      for (let r = 0; r < 10; r++) for (let c = 0; c < 10; c++) els.push({ type: 'node', id: nid(r, c), lat: LAT0 + r * STEP, lon: LON0 + c * STEP });
      if (entrance) els.push({ type: 'node', id: 9001, lat: LAT0 + 0.00008, lon: LON0 + 3 * STEP, tags: { railway: 'train_station_entrance', name: 'Eddy Avenue' } }, { type: 'way', id: 9001, nodes: [nid(0, 3), 9001], tags: { highway: 'footway' } });
      let w = 1;
      for (let r = 0; r < 10; r++) els.push({ type: 'way', id: w++, nodes: Array.from({ length: 10 }, (_, c) => nid(r, c)), tags: { highway: 'residential' } });
      for (let c = 0; c < 10; c++) els.push({ type: 'way', id: w++, nodes: Array.from({ length: 10 }, (_, r) => nid(r, c)), tags: { highway: 'residential' } });
      return new WalkRouter(buildWalkGraph(els).graph);
    };
    const say = (router: InstanceType<typeof WalkRouter>): string => {
      const walk = router.walk({ lat: LAT0, lon: LON0 }, { lat: LAT0 + 5 * STEP, lon: LON0 + 3 * STEP })!;
      const ms = buildManoeuvres(walk.path, [...junctionFeatures(walk.junctions), ...landmarkFeatures(walk.landmarks)]);
      return instructionFor(ms.find((m) => m.kind === 'turn')!, 'prepare').text;
    };
    expect(say(build(true))).toBe('Get ready to turn left at the Eddy Avenue station entrance.');
    expect(say(build(false))).not.toMatch(/entrance/);
  });
});

describe('parks and public buildings from the landmark download (v83)', () => {
  it('say "turn left at Hyde Park" at the park corner, and drop a nameless one', async () => {
    expect(landmarkFeatures([
      { kind: 'park', name: 'Hyde Park', alongM: 40, offM: 10, lat: -33.9, lon: 151.2 },
      { kind: 'public_building', alongM: 60, offM: 5, lat: -33.9, lon: 151.2 },
    ])).toEqual([{ alongM: 40, kind: 'landmark', name: 'Hyde Park' }]);

    const { buildWalkGraph, WalkRouter } = await import('@transit/engine');
    const LAT0 = -33.884, LON0 = 151.206, STEP = 0.0009;
    const nid = (r: number, c: number): number => 1000 + r * 10 + c;
    const els: import('@transit/engine').OsmElement[] = [];
    for (let r = 0; r < 10; r++) for (let c = 0; c < 10; c++) els.push({ type: 'node', id: nid(r, c), lat: LAT0 + r * STEP, lon: LON0 + c * STEP });
    let w = 1;
    for (let r = 0; r < 10; r++) els.push({ type: 'way', id: w++, nodes: Array.from({ length: 10 }, (_, c) => nid(r, c)), tags: { highway: 'residential' } });
    for (let c = 0; c < 10; c++) els.push({ type: 'way', id: w++, nodes: Array.from({ length: 10 }, (_, r) => nid(r, c)), tags: { highway: 'residential' } });
    // The park's south-east corner is about 10 m from the corner of row 0 and column 3, where the walk turns north.
    const s = LAT0 + 0.00009, n = s + 0.002, west = LON0 + 0.2 * STEP, east = LON0 + 2.9 * STEP;
    const parkEl = { type: 'way', id: 1, tags: { leisure: 'park', name: 'Hyde Park' }, geometry: [{ lat: s, lon: west }, { lat: s, lon: east }, { lat: n, lon: east }, { lat: n, lon: west }, { lat: s, lon: west }] };
    const router = new WalkRouter(buildWalkGraph(els, [parkEl]).graph);
    const walk = router.walk({ lat: LAT0, lon: LON0 + 5 * STEP }, { lat: LAT0 + 5 * STEP, lon: LON0 + 3 * STEP })!; // west along row 0, then north: a right turn
    const ms = buildManoeuvres(walk.path, [...junctionFeatures(walk.junctions), ...landmarkFeatures(walk.landmarks)]);
    expect(instructionFor(ms.find((m) => m.kind === 'turn')!, 'prepare').text).toBe('Get ready to turn right at Hyde Park.');
  });
});
