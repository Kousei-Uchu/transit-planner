import { describe, expect, it } from 'vitest';
import type { LatLon } from '@transit/engine';
import {
  GUIDANCE_WORDING, bearingDeg, buildManoeuvres, compassName, distancePhrase, instructionFor, keepGoingText,
  nextAnnouncement, timePhrase, turnKindFor, type AnnounceState, type PathFeature,
} from '../src/guidance';

// A local flat grid: metres east (x) and north (y) from an origin near Central, converted to lat/lon.
const LAT0 = -33.884;
const LON0 = 151.206;
const M_LAT = 111_320;
const M_LON = 111_320 * Math.cos((LAT0 * Math.PI) / 180);
const pt = (x: number, y: number): LatLon => ({ lat: LAT0 + y / M_LAT, lon: LON0 + x / M_LON });
const line = (...xy: [number, number][]): LatLon[] => xy.map(([x, y]) => pt(x, y));

describe('headings', () => {
  it('gives compass bearings', () => {
    expect(bearingDeg(pt(0, 0), pt(0, 100))).toBeCloseTo(0, 1);
    expect(bearingDeg(pt(0, 0), pt(100, 0))).toBeCloseTo(90, 1);
    expect(bearingDeg(pt(0, 0), pt(0, -100))).toBeCloseTo(180, 1);
    expect(compassName(45)).toBe('north-east');
    expect(compassName(359)).toBe('north');
  });
  it('classifies turn sizes', () => {
    expect(turnKindFor(90)).toBe('right');
    expect(turnKindFor(-90)).toBe('left');
    expect(turnKindFor(40)).toBe('slight_right');
    expect(turnKindFor(-140)).toBe('sharp_left');
    expect(turnKindFor(175)).toBe('u_turn');
  });
});

describe('buildManoeuvres', () => {
  it('gives start and arrive for a straight path, with no turns', () => {
    const m = buildManoeuvres(line([0, 0], [0, 100], [0, 300]));
    expect(m.map((x) => x.kind)).toEqual(['start', 'arrive']);
    expect(m[0]!.headingDeg).toBeCloseTo(0, 1);
    expect(m[1]!.alongM).toBeCloseTo(300, 0);
  });

  it('returns nothing for a path with no length', () => {
    expect(buildManoeuvres([])).toEqual([]);
    expect(buildManoeuvres(line([0, 0], [0, 1]))).toEqual([]);
  });

  it('finds a right turn and a left turn with their distances', () => {
    // North 200 m, east 150 m, then north again 100 m.
    const m = buildManoeuvres(line([0, 0], [0, 200], [150, 200], [150, 300]));
    expect(m.map((x) => x.turn)).toEqual([undefined, 'right', 'left', undefined]);
    expect(m[1]!.alongM).toBeCloseTo(200, 0);
    expect(m[1]!.fromPreviousM).toBeCloseTo(200, 0);
    expect(m[2]!.fromPreviousM).toBeCloseTo(150, 0);
    expect(m[1]!.bearingChange).toBeCloseTo(90, 0);
    expect(m[2]!.bearingChange).toBeCloseTo(-90, 0);
  });

  it('treats a curve made of small steps as one turn, and ignores a slight bend', () => {
    // A quarter circle of radius 30 m in 9 steps of 10 degrees each.
    const arc: [number, number][] = [[0, -60], [0, 0]];
    for (let a = 10; a <= 90; a += 10) arc.push([30 - 30 * Math.cos((a * Math.PI) / 180), 30 * Math.sin((a * Math.PI) / 180)]);
    arc.push([30, 30], [130, 30]);
    const curve = buildManoeuvres(line(...arc.map(([x, y]) => [x, y] as [number, number])));
    const turns = curve.filter((x) => x.kind === 'turn');
    expect(turns).toHaveLength(1);
    expect(turns[0]!.turn).toBe('right');
    expect(turns[0]!.bearingChange).toBeGreaterThan(70);

    // Small wiggles of 6 degrees never add up to a manoeuvre.
    const wiggle = buildManoeuvres(line([0, 0], [0, 100], [10, 200], [0, 300], [10, 400]));
    expect(wiggle.filter((x) => x.kind === 'turn')).toHaveLength(0);
  });

  it('ignores vertices closer than the minimum segment length', () => {
    const m = buildManoeuvres(line([0, 0], [0, 100], [1, 101], [0, 102], [0, 200]));
    expect(m.map((x) => x.kind)).toEqual(['start', 'arrive']);
  });

  it('reports a U-turn', () => {
    const m = buildManoeuvres(line([0, 0], [0, 100], [4, 100], [4, 0]));
    // Two right-angle steps 4 m apart form one sharp manoeuvre.
    const turns = m.filter((x) => x.kind === 'turn');
    expect(turns).toHaveLength(1);
    expect(turns[0]!.turn).toBe('u_turn');
  });
});

describe('references: landmark, then count, then time, then distance', () => {
  const path = line([0, 0], [0, 400], [200, 400]);
  const lights: PathFeature = { alongM: 395, kind: 'signals' };

  it('prefers a landmark near the turn', () => {
    const turn = buildManoeuvres(path, [lights, { alongM: 100, kind: 'junction', side: 'right' }])[1]!;
    expect(turn.reference.kind).toBe('landmark');
  });

  it('ignores a landmark that is too far away or has no name', () => {
    const far = buildManoeuvres(path, [{ alongM: 300, kind: 'signals' }])[1]!;
    expect(far.reference.kind).toBe('time');
    const unnamed = buildManoeuvres(path, [{ alongM: 400, kind: 'landmark' }])[1]!;
    expect(unnamed.reference.kind).toBe('time');
  });

  it('picks the closest of two landmarks', () => {
    const turn = buildManoeuvres(path, [
      { alongM: 385, kind: 'zebra' },
      { alongM: 399, kind: 'station_exit', name: 'Pitt Street' },
    ])[1]!;
    expect(turn.reference).toMatchObject({ kind: 'landmark', feature: { kind: 'station_exit' } });
  });

  it('counts side streets on the turning side, including the turn itself', () => {
    const junctions: PathFeature[] = [
      { alongM: 150, kind: 'junction', side: 'right' },
      { alongM: 280, kind: 'junction', side: 'left' }, // wrong side, not counted
      { alongM: 400, kind: 'junction', side: 'right' },
    ];
    const turn = buildManoeuvres(path, junctions)[1]!;
    expect(turn.reference).toEqual({ kind: 'count', n: 2, side: 'right' });
  });

  it('does not count when the turn is not at a junction, or when there are too many', () => {
    const noOwn = buildManoeuvres(path, [{ alongM: 150, kind: 'junction', side: 'right' }])[1]!;
    expect(noOwn.reference.kind).toBe('time');
    const many: PathFeature[] = [60, 120, 180, 240, 300, 400].map((a) => ({ alongM: a, kind: 'junction' as const, side: 'right' as const }));
    expect(buildManoeuvres(path, many)[1]!.reference.kind).toBe('time');
  });

  it('uses distance for a short stretch and time for a long one', () => {
    const short = buildManoeuvres(line([0, 0], [0, 50], [50, 50]))[1]!;
    expect(short.reference).toMatchObject({ kind: 'distance' });
    const long = buildManoeuvres(path)[1]!;
    expect(long.reference.kind).toBe('time');
    if (long.reference.kind === 'time') expect(long.reference.seconds).toBeCloseTo(400 / 1.25, 0);
  });
});

describe('phrases', () => {
  it('rounds time to what a person says', () => {
    expect(timePhrase(10)).toBe('a few seconds');
    expect(timePhrase(35)).toBe('half a minute');
    expect(timePhrase(60)).toBe('a minute');
    expect(timePhrase(120)).toBe('two minutes');
    expect(timePhrase(600)).toBe('ten minutes');
    expect(timePhrase(750)).toBe('13 minutes');
  });
  it('rounds distance and spells units for speech', () => {
    expect(distancePhrase(47)).toBe('50 m');
    expect(distancePhrase(3)).toBe('10 m');
    expect(distancePhrase(310)).toBe('300 m');
    expect(distancePhrase(820)).toBe('800 m');
    expect(distancePhrase(1240)).toBe('1.2 km');
    expect(distancePhrase(50, true)).toBe('50 metres');
    expect(distancePhrase(1240, true)).toBe('1.2 kilometres');
  });
});

describe('instructionFor', () => {
  const path = line([0, 0], [0, 400], [200, 400], [200, 460]);
  const withLights = buildManoeuvres(path, [{ alongM: 400, kind: 'signals' }]);
  const plain = buildManoeuvres(path);

  it('says the start and the arrival', () => {
    expect(instructionFor(plain[0]!, 'now').text).toBe('Head north.');
    expect(instructionFor(plain[plain.length - 1]!, 'now').text).toBe('You have arrived.');
    expect(instructionFor(plain[plain.length - 1]!, 'prepare').text).toBe('Your destination is just ahead.');
  });

  it('uses a landmark in all three stages', () => {
    const m = withLights[1]!;
    expect(instructionFor(m, 'early', { secondsToGo: 120 }).text).toBe('In about two minutes, turn right at the lights.');
    expect(instructionFor(m, 'prepare').text).toBe('Get ready to turn right at the lights.');
    expect(instructionFor(m, 'now').text).toBe('Turn right now.');
  });

  it('names a station exit', () => {
    const m = buildManoeuvres(line([0, 0], [0, 100], [100, 100]), [{ alongM: 100, kind: 'station_exit', name: 'Pitt Street' }])[1]!;
    expect(instructionFor(m, 'prepare').text).toBe('Get ready to turn left at the Pitt Street exit.'.replace('left', 'right'));
  });

  it('says counts, time and distance references', () => {
    const counted = buildManoeuvres(line([0, 0], [0, 400], [-200, 400]), [
      { alongM: 200, kind: 'junction', side: 'left' }, { alongM: 400, kind: 'junction', side: 'left' },
    ])[1]!;
    expect(instructionFor(counted, 'early', { secondsToGo: 80 }).text).toBe('In about a minute, take the second street on the left.');
    expect(instructionFor(plain[1]!, 'early', { secondsToGo: 300 }).text).toBe('In about five minutes, turn right.');
    const near = buildManoeuvres(line([0, 0], [0, 50], [50, 50]))[1]!;
    expect(instructionFor(near, 'early', { metresToGo: 47 }).text).toBe('In 50 m, turn right.');
    expect(instructionFor(near, 'early', { metresToGo: 47 }).spoken).toBe('In 50 metres, turn right.');
  });

  it('chains a second turn only when it is within about 15 seconds', () => {
    const close = buildManoeuvres(line([0, 0], [0, 100], [15, 100], [15, 200]));
    const closeIns = instructionFor(close[1]!, 'now', { next: close[2], speedMps: 1.25 });
    expect(closeIns.text).toBe('Turn right now, then left at the next corner.');
    const far = instructionFor(withLights[1]!, 'now', { next: withLights[2], speedMps: 1.25 });
    expect(far.text).toBe('Turn right now.');
  });

  it('says "around" for a U-turn', () => {
    const u = buildManoeuvres(line([0, 0], [0, 100], [4, 100], [4, 0]))[1]!;
    expect(instructionFor(u, 'now').text).toBe('Turn around now.');
  });

  it('reads wording from the table, so edits need no logic changes', () => {
    const custom = { ...GUIDANCE_WORDING, now: 'Go {dir}!' };
    expect(instructionFor(plain[1]!, 'now', {}, custom).text).toBe('Go right!');
  });

  it('keeps reassurance for long straights only', () => {
    expect(keepGoingText(60)).toBeNull();
    expect(keepGoingText(300)).toBe('Keep going. Nothing to do for the next five minutes.');
    expect(keepGoingText(640, 800)).toBe('Keep going for about 800 m, about 11 minutes.');
    expect(keepGoingText(640, 800, true)).toBe('Keep going for about 800 metres, about 11 minutes.');
  });
});

describe('nextAnnouncement', () => {
  // 600 m north to the first turn, then 300 m east, then 40 m north to the end.
  const path = line([0, 0], [0, 600], [300, 600], [300, 640]);
  const m = buildManoeuvres(path, [{ alongM: 600, kind: 'signals' }]);
  // m[0] start, m[1] right at 600 m, m[2] left at 900 m, m[3] arrive at 940 m.

  const run = (positions: number[]): string[] => {
    let state: AnnounceState = {};
    const said: string[] = [];
    for (const p of positions) {
      const r = nextAnnouncement(m, p, state);
      state = r.state;
      if (r.announcement) said.push(`${r.announcement.index}:${r.announcement.stage}`);
    }
    return said;
  };

  it('says early, prepare and now for a turn, each once, in order', () => {
    const said = run([0, 100, 400, 440, 445, 500, 560, 580, 590, 595, 600, 601]);
    expect(said).toEqual(['1:early', '1:prepare', '1:now']);
  });

  it('skips the early cue when the previous manoeuvre was close, and moves on to the next manoeuvre', () => {
    const said = run([590, 596, 640, 700, 750, 800, 880, 892, 898, 905]);
    expect(said).toContain('1:now');
    expect(said).toContain('2:prepare');
    expect(said).toContain('2:now');
    // The 300 m leg is longer than two minutes of walking (150 m), so there is an early cue for the second turn.
    expect(said.indexOf('2:early')).toBeLessThan(said.indexOf('2:prepare'));
  });

  it('replaces a skipped stage with the later one instead of going back', () => {
    let state: AnnounceState = {};
    const r = nextAnnouncement(m, 598, state);
    expect(r.announcement?.stage).toBe('now');
    state = r.state;
    expect(nextAnnouncement(m, 590, state).announcement).toBeNull();
  });

  it('announces the arrival and then falls silent', () => {
    const said = run([930, 936, 939, 940, 941]);
    expect(said).toContain('3:prepare');
    expect(said).toContain('3:now');
    expect(run([930, 936, 939, 940, 941]).filter((s) => s === '3:now')).toHaveLength(1);
  });

  it('says nothing when the next manoeuvre is far off and no early cue is due', () => {
    expect(run([0, 50, 100])).toEqual([]);
  });
});

describe('long winding paths', () => {
  it('does not read a long gentle winding stretch as one big turn', () => {
    // 5 degrees per step, 20 m steps, all the same way: 360 m round a very wide bend.
    const xy: [number, number][] = [[0, 0]];
    let h = 0;
    let x = 0;
    let y = 0;
    for (let i = 0; i < 18; i++) {
      h += 5;
      x += 20 * Math.sin((h * Math.PI) / 180);
      y += 20 * Math.cos((h * Math.PI) / 180);
      xy.push([x, y]);
    }
    const m = buildManoeuvres(line(...xy));
    // Several slight manoeuvres are fine, but none claims the whole 90 degrees.
    for (const t of m.filter((q) => q.kind === 'turn')) expect(Math.abs(t.bearingChange)).toBeLessThan(60);
  });
});
