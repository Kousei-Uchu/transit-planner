import { describe, expect, it } from 'vitest';
import type { Journey, LiveLegInfo, Place, TransitLeg, WalkLeg } from '@transit/engine';
import { describeNav, legTimeline, trackJourney, type PositionFix } from '../src/navigation';

const t = (h: number, m: number, s = 0): number => h * 3600 + m * 60 + s;
const place = (name: string, lat: number, lon: number): Place => ({ name, lat, lon });

// Near Central to Redfern. About 111 m per 0.001 degrees of latitude and 92 m per 0.001 of longitude.
const HOME = place('Home', -33.880, 151.200);
const A = place('Stop A', -33.884, 151.206); // about 740 m from home
const M1 = place('Middle', -33.890, 151.210);
const B = place('Stop B', -33.900, 151.220);
const C = place('Stop C', -33.9005, 151.2205); // a short change walk from B
const D = place('Stop D', -33.920, 151.240);
const DEST = place('Destination', -33.9205, 151.2405);

const walk = (from: Place, to: Place, depart: number, arrive: number, distanceM: number): WalkLeg => ({
  kind: 'walk', from, to, departSec: depart, arriveSec: arrive, distanceM,
  estimate: {} as WalkLeg['estimate'], status: 'scheduled',
});
const train = (route: string, stops: Place[], depart: number, arrive: number, live?: Partial<LiveLegInfo>): TransitLeg => ({
  kind: 'transit', routeId: route, routeShortName: route, mode: 'rail', tripId: `${route}-1`, patternIndex: 0,
  from: stops[0]!, to: stops[stops.length - 1]!, departSec: depart, arriveSec: arrive, stops, status: 'scheduled',
  ...(live ? { live: { departSec: depart, arriveSec: arrive, departDelaySec: 0, arriveDelaySec: 0, cancelled: false, boardingSkipped: false, alightingSkipped: false, estimated: false, fetchedAtMs: 0, ...live } } : {}),
});

/** Walk 08:00 to 08:08, T1 08:15 to 08:30, change walk to 08:33, T2 08:40 to 08:55, final walk to 08:58. */
function journey(overrides: { t1?: TransitLeg; t2?: TransitLeg } = {}): Journey {
  const legs = [
    walk(HOME, A, t(8, 0), t(8, 8), 740),
    overrides.t1 ?? train('T1', [A, M1, B], t(8, 15), t(8, 30)),
    walk(B, C, t(8, 30), t(8, 33), 70),
    overrides.t2 ?? train('T4', [C, D], t(8, 40), t(8, 55)),
    walk(D, DEST, t(8, 55), t(8, 58), 60),
  ];
  return {
    legs, departSec: t(8, 0), arriveSec: t(8, 58), durationSec: t(0, 58), transfers: 1, walkSec: 0, walkM: 0,
    arrivalRange: { optimisticSec: t(8, 58), expectedSec: t(8, 58), conservativeSec: t(8, 58) }, status: 'scheduled',
  };
}
const fix = (p: { lat: number; lon: number }, timeSec: number, accuracyM = 10): PositionFix => ({ lat: p.lat, lon: p.lon, accuracyM, timeSec });

describe('legTimeline', () => {
  it('keeps scheduled times when there is no live data', () => {
    const slots = legTimeline(journey());
    expect(slots[1]).toEqual({ start: t(8, 15), end: t(8, 30) });
    expect(slots[2]).toEqual({ start: t(8, 30), end: t(8, 33) });
  });

  it('pushes the walk after a late vehicle later, keeping its length', () => {
    const late = train('T1', [A, M1, B], t(8, 15), t(8, 30), { arriveSec: t(8, 42), arriveDelaySec: 720 });
    const slots = legTimeline(journey({ t1: late }));
    expect(slots[2]).toEqual({ start: t(8, 42), end: t(8, 45) });
  });
});

describe('before and during the first walk', () => {
  it('says how long until the journey starts', () => {
    const s = trackJourney(journey(), fix(HOME, t(7, 50)));
    expect(s.stage).toEqual({ kind: 'before', secondsToDeparture: 600 });
    expect(s.replan).toBeUndefined();
  });

  it('follows a walk and reports ample slack for the train', () => {
    const mid = { lat: (HOME.lat + A.lat) / 2, lon: (HOME.lon + A.lon) / 2 };
    const s = trackJourney(journey(), fix(mid, t(8, 3)));
    expect(s.stage.kind).toBe('walking');
    if (s.stage.kind === 'walking') {
      expect(s.stage.legIndex).toBe(0);
      expect(s.stage.remainingM).toBeGreaterThan(300);
      expect(s.stage.remainingM).toBeLessThan(450);
    }
    expect(s.risk?.level).toBe('ok');
    expect(s.risk?.legIndex).toBe(1);
  });

  it('asks for a re-plan when the walker cannot reach the stop in time', () => {
    // Still at the start with 5 minutes of the walk gone: 740 m cannot be done before the 08:15 train.
    const s = trackJourney(journey(), fix(HOME, t(8, 12)));
    expect(s.risk?.level).toBe('missed');
    expect(s.replan?.reason).toBe('will-miss-connection');
    expect(s.replan?.from.name).toBe('Stop A');
    expect(s.replan!.readyAtSec).toBeGreaterThan(t(8, 15));
  });

  it('flags a walker heading the wrong way as off route', () => {
    const wrongWay = { lat: HOME.lat + 0.01, lon: HOME.lon - 0.01 }; // well behind the start
    const s = trackJourney(journey(), fix(wrongWay, t(8, 3)));
    expect(s.stage.kind).toBe('off-route');
    expect(s.replan?.reason).toBe('off-route');
    expect(s.replan?.from.lat).toBeCloseTo(wrongWay.lat, 6);
    expect(s.replan?.readyAtSec).toBe(t(8, 3));
  });
});

describe('waiting at a stop', () => {
  it('is ok with minutes to spare', () => {
    const s = trackJourney(journey(), fix(A, t(8, 10)));
    expect(s.stage.kind).toBe('waiting');
    expect(s.risk).toMatchObject({ level: 'ok', legIndex: 1 });
    expect(s.replan).toBeUndefined();
  });

  it('calls a connection tight under two minutes of slack', () => {
    const s = trackJourney(journey(), fix(A, t(8, 13, 30)));
    expect(s.risk?.level).toBe('tight');
  });

  it('detects a vehicle missed while standing at the stop', () => {
    const s = trackJourney(journey(), fix(A, t(8, 17)));
    expect(s.stage).toMatchObject({ kind: 'waiting', legIndex: 1, missedVehicle: true });
    expect(s.replan).toMatchObject({ reason: 'missed-vehicle', readyAtSec: t(8, 17) });
  });

  it('does not call it missed during the grace period after departure', () => {
    const s = trackJourney(journey(), fix(A, t(8, 15, 30)));
    // Half a minute after departure the traveller may still be boarding, so nothing is flagged yet.
    expect(s.stage.kind).toBe('onboard');
    expect(s.replan).toBeUndefined();
  });

  it('uses the live departure time, not the scheduled one', () => {
    const delayed = train('T1', [A, M1, B], t(8, 15), t(8, 30), { departSec: t(8, 20), arriveSec: t(8, 35), departDelaySec: 300, arriveDelaySec: 300 });
    const s = trackJourney(journey({ t1: delayed }), fix(A, t(8, 17)));
    expect(s.stage).toMatchObject({ kind: 'waiting', missedVehicle: false, departSec: t(8, 20) });
  });
});

describe('on the train', () => {
  it('names the stop the train is at and how many follow', () => {
    const s = trackJourney(journey(), fix(M1, t(8, 22)));
    expect(s.stage).toMatchObject({ kind: 'onboard', legIndex: 1, atStop: true, stopsRemaining: 1, alightSec: t(8, 30) });
    if (s.stage.kind === 'onboard') expect(s.stage.nextStop.name).toBe('Middle');
  });

  it('says to get off at the final stop of the leg', () => {
    const s = trackJourney(journey(), fix(B, t(8, 29)));
    expect(s.stage).toMatchObject({ kind: 'onboard', atStop: true, stopsRemaining: 0 });
    expect(describeNav(s, journey())).toContain('Get off here');
  });

  it('warns that a delayed train will miss the change and re-plans from the next boarding stop', () => {
    // T1 now arrives 08:45, so the change walk ends 08:48 and the 08:40 T4 has gone.
    const late = train('T1', [A, M1, B], t(8, 15), t(8, 30), { arriveSec: t(8, 45), arriveDelaySec: 900 });
    const j = journey({ t1: late });
    const s = trackJourney(j, fix(M1, t(8, 22)));
    expect(s.risk).toMatchObject({ level: 'missed', legIndex: 3 });
    expect(s.replan?.reason).toBe('will-miss-connection');
    expect(s.replan?.from.name).toBe('Stop C');
    expect(s.replan?.readyAtSec).toBeGreaterThanOrEqual(t(8, 48));
    expect(describeNav(s, j)).toContain('miss');
  });

  it('keeps the plan when the delay still leaves a connection', () => {
    const late = train('T1', [A, M1, B], t(8, 15), t(8, 30), { arriveSec: t(8, 33), arriveDelaySec: 180 });
    const s = trackJourney(journey({ t1: late }), fix(M1, t(8, 22)));
    expect(s.risk?.level).not.toBe('missed');
    expect(s.replan).toBeUndefined();
  });

  it('reports a skipped alighting stop', () => {
    const skipped = train('T1', [A, M1, B], t(8, 15), t(8, 30), { alightingSkipped: true });
    const s = trackJourney(journey({ t1: skipped }), fix(M1, t(8, 22)));
    expect(s.stage).toMatchObject({ kind: 'onboard', alightingSkipped: true });
    expect(describeNav(s, journey({ t1: skipped }))).toContain('does not stop');
  });
});

describe('live disruption and arrival', () => {
  it('passes on the disruption found by the live matcher as a re-plan', () => {
    const j = journey();
    j.live = {
      arriveSec: t(8, 58), arriveDelaySec: 0, coverage: 'full', anyCancelled: true, connections: [], fetchedAtMs: 0,
      disruption: { kind: 'cancelled', legIndex: 3, from: C, readyAtSec: t(8, 33) },
    };
    const s = trackJourney(j, fix(M1, t(8, 22)));
    expect(s.replan).toMatchObject({ reason: 'cancelled', readyAtSec: t(8, 33) });
    expect(s.replan?.from.name).toBe('Stop C');
  });

  it('projects arrival from the live timetable', () => {
    const late = train('T4', [C, D], t(8, 40), t(8, 55), { arriveSec: t(9, 5), arriveDelaySec: 600 });
    const s = trackJourney(journey({ t2: late }), fix(M1, t(8, 22)));
    expect(s.etaSec).toBe(t(9, 8));
  });

  it('is arrived at the destination after the last leg', () => {
    expect(trackJourney(journey(), fix(DEST, t(9, 0))).stage).toEqual({ kind: 'arrived' });
  });

  it('does not say arrived when the time is up but the traveller is far away', () => {
    const s = trackJourney(journey(), fix(HOME, t(9, 30)));
    expect(s.stage.kind).toBe('off-route');
    expect(s.replan?.reason).toBe('off-route');
  });
});

describe('describeNav', () => {
  it('describes walking, waiting and arriving in plain words', () => {
    const j = journey();
    const mid = { lat: (HOME.lat + A.lat) / 2, lon: (HOME.lon + A.lon) / 2 };
    expect(describeNav(trackJourney(j, fix(mid, t(8, 3))), j)).toMatch(/^Walk \d+ m to Stop A\./);
    expect(describeNav(trackJourney(j, fix(A, t(8, 10))), j)).toBe('Board the T1 at Stop A at 08:15.');
    expect(describeNav(trackJourney(j, fix(DEST, t(9, 0))), j)).toBe('You have arrived.');
  });

  it('never uses dashes in its wording', () => {
    const j = journey();
    for (const f of [fix(HOME, t(7, 50)), fix(A, t(8, 17)), fix(M1, t(8, 22)), fix(HOME, t(8, 12))]) {
      expect(describeNav(trackJourney(j, f), j)).not.toMatch(/[\u2012-\u2015]/);
    }
  });
});
