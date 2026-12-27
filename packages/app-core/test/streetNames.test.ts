import { describe, expect, it } from 'vitest';
import { attachStreets, buildManoeuvres, instructionFor, spokenStreetName, type Manoeuvre, type StreetSpan } from '../src/guidance';
import { SLOW_STREET_CLASSES, junctionFeatures, streetSpans } from '../src/walkFeatures';

const turn = (alongM: number, t: Manoeuvre['turn'] = 'left'): Manoeuvre => ({
  kind: 'turn', turn: t, bearingChange: -90, headingDeg: 0, alongM, position: { lat: -33.9, lon: 151.2 }, fromPreviousM: alongM, reference: { kind: 'count', n: 2, side: 'left' },
});
const span = (name: string | undefined, fromM: number, toM: number, slow = true): StreetSpan => ({ ...(name ? { name } : {}), fromM, toM, slow });

describe('attachStreets (v80)', () => {
  const start: Manoeuvre = { kind: 'start', bearingChange: 0, headingDeg: 90, alongM: 0, position: { lat: -33.9, lon: 151.2 }, fromPreviousM: 0, reference: { kind: 'distance', metres: 0 } };

  it('names the slow street a turn leads onto, and touches nothing else', () => {
    const ms = [start, turn(100)];
    const out = attachStreets(ms, [span('Park Street', 0, 100), span('George Street', 100, 250)]);
    expect(out[1]!.onto).toBe('George Street');
    expect(out[0]).toBe(start); // start is returned as it was
    expect(ms[1]!.onto).toBeUndefined(); // input not changed
  });

  it('says nothing for a fast, unnamed, short or distant street, or a u-turn', () => {
    const only = (s: StreetSpan) => attachStreets([turn(100)], [s])[0]!.onto;
    expect(only(span('Parramatta Road', 100, 250, false))).toBeUndefined(); // not slow
    expect(only(span(undefined, 100, 250))).toBeUndefined(); // no name
    expect(only(span('Short Lane', 100, 110))).toBeUndefined(); // under 15 m past the turn
    expect(only(span('Far Street', 130, 300))).toBeUndefined(); // starts 30 m after the turn
    expect(only(span('Behind Street', 60, 200))).toBeUndefined(); // started 40 m before it
    expect(only(span('Near Street', 85, 200))).toBe('Near Street'); // 15 m before is within reach
    expect(attachStreets([turn(100, 'u_turn')], [span('George Street', 100, 250)])[0]!.onto).toBeUndefined();
  });

  it('takes the stretch that starts closest to the turn, and not the same name twice in a row', () => {
    expect(attachStreets([turn(100)], [span('A Street', 85, 200), span('B Street', 98, 200)])[0]!.onto).toBe('B Street');
    expect(attachStreets([turn(100)], [span('Same Street', 0, 95), span('Same Street', 95, 250)])[0]!.onto).toBeUndefined();
  });
});

describe('street names in the words (v80)', () => {
  const m = { ...turn(100), onto: 'George St' };

  it('says the name only when the manoeuvre is due, spelling out the last word for speech', () => {
    const now = instructionFor(m, 'now');
    expect(now.text).toBe('Turn left onto George St now.');
    expect(now.spoken).toBe('Turn left onto George Street now.');
    // The earlier stages keep the reference ladder and never carry the name: it is not the only cue.
    expect(instructionFor(m, 'early', { secondsToGo: 90 }).text).not.toMatch(/George/);
    expect(instructionFor(m, 'prepare').spoken).not.toMatch(/George/);
    expect(instructionFor(turn(100), 'now').text).toBe('Turn left now.');
    expect(instructionFor({ ...m, turn: 'u_turn' }, 'now').text).toBe('Turn around now.');
  });

  it('spells out only a last-word abbreviation', () => {
    expect(spokenStreetName('George St')).toBe('George Street');
    expect(spokenStreetName('Victoria Rd.')).toBe('Victoria Road');
    expect(spokenStreetName('St Marys Rd')).toBe('St Marys Road'); // a leading St is Saint
    expect(spokenStreetName('St Marys')).toBe('St Marys');
    expect(spokenStreetName('The Esplanade')).toBe('The Esplanade');
    expect(spokenStreetName('Broadway')).toBe('Broadway');
    expect(spokenStreetName('Main Hwy')).toBe('Main Highway');
  });

  it('keeps a following turn after the name', () => {
    const next = { ...turn(112, 'right'), fromPreviousM: 12 };
    expect(instructionFor(m, 'now', { next }).text).toBe('Turn left onto George St now, then right at the next corner.');
  });
});

describe('from a routed walk to "turn left onto Col 3 Street" (v80)', () => {
  it('uses the graph names for the slow street and leaves a fast one alone', async () => {
    const { buildWalkGraph, WalkRouter } = await import('@transit/engine');
    const LAT0 = -33.884, LON0 = 151.206, STEP = 0.0009;
    const nid = (r: number, c: number): number => 1000 + r * 10 + c;
    const build = (colHighway: string) => {
      const list: import('@transit/engine').OsmElement[] = [];
      for (let r = 0; r < 10; r++) for (let c = 0; c < 10; c++) list.push({ type: 'node', id: nid(r, c), lat: LAT0 + r * STEP, lon: LON0 + c * STEP });
      let w = 1;
      for (let r = 0; r < 10; r++) list.push({ type: 'way', id: w++, nodes: Array.from({ length: 10 }, (_, c) => nid(r, c)), tags: { highway: 'residential', name: `Row ${r} St` } });
      for (let c = 0; c < 10; c++) list.push({ type: 'way', id: w++, nodes: Array.from({ length: 10 }, (_, r) => nid(r, c)), tags: { highway: c === 3 ? colHighway : 'residential', name: `Col ${c} Rd` } });
      return new WalkRouter(buildWalkGraph(list).graph);
    };
    for (const [highway, expected] of [['residential', 'Turn left onto Col 3 Road now.'], ['secondary', 'Turn left now.']] as const) {
      const walk = build(highway).walk({ lat: LAT0, lon: LON0 }, { lat: LAT0 + 5 * STEP, lon: LON0 + 3 * STEP })!;
      const ms = attachStreets(buildManoeuvres(walk.path, junctionFeatures(walk.junctions)), streetSpans(walk.streets));
      const t = ms.find((m) => m.kind === 'turn')!;
      expect(instructionFor(t, 'now').spoken).toBe(expected);
    }
    expect(SLOW_STREET_CLASSES).toEqual(['pedestrian', 'local']);
    expect(streetSpans([{ name: 'X', roadClass: 'path', fromM: 0, toM: 9 }])[0]).toEqual({ name: 'X', fromM: 0, toM: 9, slow: false });
    expect(streetSpans([{ roadClass: 'local', fromM: 0, toM: 9 }])[0]).toEqual({ fromM: 0, toM: 9, slow: true });
  });
});

describe('a walk on sidewalks gets the street names of the roads beside them (v81)', () => {
  it('says "onto Smith Street" at the corner, and nothing for a main road beside the sidewalk', async () => {
    const { buildWalkGraph, WalkRouter } = await import('@transit/engine');
    const LAT0 = -33.884, LON0 = 151.206, D = 0.0001, UP = 0.00008, OFF = 0.00007;
    const build = (smith: Record<string, string>) => {
      const els: import('@transit/engine').OsmElement[] = [];
      for (let i = 0; i <= 24; i++) els.push({ type: 'node', id: 1 + i, lat: LAT0 + OFF, lon: LON0 + i * D });
      for (let j = 1; j <= 24; j++) els.push({ type: 'node', id: 100 + j, lat: LAT0 + OFF + j * UP, lon: LON0 + 24 * D });
      for (let k = 0; k <= 6; k++) els.push({ type: 'node', id: 500 + k, lat: LAT0, lon: LON0 - D + k * 5 * D });
      for (let k = 0; k <= 5; k++) els.push({ type: 'node', id: 600 + k, lat: LAT0 + k * 0.0005, lon: LON0 + 24.8 * D });
      els.push({ type: 'way', id: 1, nodes: [...Array.from({ length: 25 }, (_, i) => 1 + i), ...Array.from({ length: 24 }, (_, j) => 101 + j)], tags: { highway: 'footway', footway: 'sidewalk' } });
      els.push({ type: 'way', id: 2, nodes: Array.from({ length: 7 }, (_, k) => 500 + k), tags: { highway: 'residential', name: 'George Street' } });
      els.push({ type: 'way', id: 3, nodes: Array.from({ length: 6 }, (_, k) => 600 + k), tags: smith });
      return new WalkRouter(buildWalkGraph(els).graph);
    };
    const say = (router: InstanceType<typeof WalkRouter>): string => {
      const walk = router.walk({ lat: LAT0 + OFF, lon: LON0 }, { lat: LAT0 + OFF + 24 * UP, lon: LON0 + 24 * D })!;
      const ms = attachStreets(buildManoeuvres(walk.path, junctionFeatures(walk.junctions)), streetSpans(walk.streets));
      return instructionFor(ms.find((m) => m.kind === 'turn')!, 'now').spoken;
    };
    expect(say(build({ highway: 'residential', name: 'Smith St' }))).toBe('Turn left onto Smith Street now.');
    expect(say(build({ highway: 'primary', name: 'Smith St' }))).toBe('Turn left now.'); // a main road: no name, as before
  });
});
