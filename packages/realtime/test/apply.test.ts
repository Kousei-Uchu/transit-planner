import { describe, expect, it } from 'vitest';
import type { Journey, Place, TransitLeg, WalkLeg } from '@transit/engine';
import { applyLive, formatDelay, journeyLiveNote, legLiveNote, liveRequestFor, liveUrl, stripFeedPrefix, feedsForModes, fetchLive } from '../src';
import type { LiveResponse, LiveTrip } from '../src';

const place = (id: string): Place => ({ name: id, lat: 0, lon: 0, stopId: `f:${id}` });

function transit(tripId: string, stopIds: string[], depart: number, arrive: number, mode: TransitLeg['mode'] = 'rail'): TransitLeg {
  return {
    kind: 'transit', routeId: 'R', routeShortName: 'T1', mode, tripId: `f:${tripId}`, patternIndex: 0,
    from: place(stopIds[0] as string), to: place(stopIds[stopIds.length - 1] as string),
    departSec: depart, arriveSec: arrive, stops: stopIds.map(place), status: 'scheduled',
  };
}
function walk(depart: number, arrive: number): WalkLeg {
  return {
    kind: 'walk', from: place('x'), to: place('y'), departSec: depart, arriveSec: arrive, distanceM: 100, status: 'scheduled',
    estimate: { distanceM: 100, optimisticSec: 0, expectedSec: arrive - depart, conservativeSec: 0, confidence: 0.3 },
  };
}
function journey(legs: Journey['legs']): Journey {
  const first = legs[0]!; const last = legs[legs.length - 1]!;
  return {
    legs, departSec: first.departSec, arriveSec: last.arriveSec, durationSec: last.arriveSec - first.departSec,
    transfers: 0, walkSec: 0, walkM: 0, status: 'scheduled',
    arrivalRange: { optimisticSec: last.arriveSec, expectedSec: last.arriveSec, conservativeSec: last.arriveSec },
  };
}
const response = (trips: Record<string, LiveTrip>): LiveResponse => ({ v: 1, fetchedAtMs: 1_000, feeds: [], trips });

describe('stripFeedPrefix', () => {
  it('removes only the first prefix', () => {
    expect(stripFeedPrefix('sydneytrains:12-3')).toBe('12-3');
    expect(stripFeedPrefix('buses:a:b')).toBe('a:b');
    expect(stripFeedPrefix('bare')).toBe('bare');
  });
});

describe('applyLive: single leg', () => {
  const j = journey([transit('T1', ['a', 'b', 'c'], 36000, 36600)]);

  it('uses per-stop delays at boarding and alighting', () => {
    const out = applyLive(j, response({ T1: { stops: [['a', 0, 60, 0], ['b', 120, 120, 0], ['c', 180, 180, 0]] } }), '2026-12-07');
    const leg = out.legs[0] as TransitLeg;
    expect(leg.live).toMatchObject({ departDelaySec: 60, arriveDelaySec: 180, departSec: 36060, arriveSec: 36780, estimated: false });
    expect(out.live).toMatchObject({ coverage: 'full', arriveSec: 36780, arriveDelaySec: 180 });
    expect(out.status).toBe('official_realtime');
    expect(leg.departSec).toBe(36000); // scheduled fields untouched
  });

  it('carries a delay forward over stops the feed does not list', () => {
    const out = applyLive(j, response({ T1: { stops: [['a', 0, 300, 0]] } }), '20261207');
    const leg = out.legs[0] as TransitLeg;
    expect(leg.live).toMatchObject({ departDelaySec: 300, arriveDelaySec: 300, estimated: true });
  });

  it('takes the delay in force from updates before the first listed stop of the leg', () => {
    const out = applyLive(j, response({ T1: { stops: [['earlier', 0, 240, 0], ['a', null, null, 2], ['c', null, null, 2]] } }), '2026-12-07');
    const leg = out.legs[0] as TransitLeg;
    expect(leg.live).toMatchObject({ departDelaySec: 240, arriveDelaySec: 240, estimated: true });
  });

  it('falls back to the trip-level delay', () => {
    const out = applyLive(j, response({ T1: { delay: 90, stops: [] } }), '2026-12-07');
    expect((out.legs[0] as TransitLeg).live).toMatchObject({ departDelaySec: 90, arriveDelaySec: 90, estimated: true });
  });

  it('reports cancellation', () => {
    const out = applyLive(j, response({ T1: { cancelled: true, stops: [] } }), '2026-12-07');
    expect((out.legs[0] as TransitLeg).live?.cancelled).toBe(true);
    expect(out.live?.anyCancelled).toBe(true);
    expect(journeyLiveNote(out)).toMatch(/cancelled/i);
  });

  it('flags a skipped boarding stop', () => {
    const out = applyLive(j, response({ T1: { stops: [['a', null, null, 1], ['b', 60, 60, 0], ['c', 60, 60, 0]] } }), '2026-12-07');
    const leg = out.legs[0] as TransitLeg;
    expect(leg.live?.boardingSkipped).toBe(true);
    expect(legLiveNote(leg)).toMatch(/not stop/);
  });

  it('ignores a run for another service date', () => {
    const out = applyLive(j, response({ T1: { start: '20261208', stops: [['a', 600, 600, 0], ['c', 600, 600, 0]] } }), '2026-12-07');
    expect((out.legs[0] as TransitLeg).live).toBeUndefined();
    expect(out.live?.coverage).toBe('none');
    expect(out.status).toBe('scheduled');
  });

  it('reports no live data when the trip is absent or says nothing', () => {
    expect(applyLive(j, response({}), '2026-12-07').live?.coverage).toBe('none');
    expect(applyLive(j, response({ T1: { stops: [['a', null, null, 2]] } }), '2026-12-07').live?.coverage).toBe('none');
  });

  it('is idempotent and does not mutate its input', () => {
    const r = response({ T1: { stops: [['a', 60, 60, 0], ['c', 60, 60, 0]] } });
    const once = applyLive(j, r, '2026-12-07');
    expect(applyLive(once, r, '2026-12-07')).toEqual(once);
    expect(j.live).toBeUndefined();
    expect((j.legs[0] as TransitLeg).live).toBeUndefined();
  });
});

describe('applyLive: connections', () => {
  // Leg 1 arrives 36600, 120 s walk, leg 2 leaves 36840 (120 s spare).
  const j = journey([
    transit('A', ['a', 'b'], 36000, 36600),
    walk(36600, 36720),
    transit('B', ['c', 'd'], 36840, 37500, 'bus'),
  ]);
  const trip = (delay: number): LiveTrip => ({ stops: [['a', delay, delay, 0], ['b', delay, delay, 0]] });

  it('is ok when the first leg is on time', () => {
    const out = applyLive(j, response({ A: trip(0) }), '2026-12-07');
    expect(out.live?.connections).toEqual([{ legIndex: 0, slackSec: 120, level: 'ok' }]);
    expect(out.live?.coverage).toBe('partial');
    expect(out.status).toBe('scheduled'); // second leg has no live data, so not fully live
  });

  it('is tight when the first leg is late enough to leave under a minute spare', () => {
    expect(applyLive(j, response({ A: trip(90) }), '2026-12-07').live?.connections[0]).toMatchObject({ slackSec: 30, level: 'tight' });
  });

  it('is missed when the first leg arrives after the next departs', () => {
    const out = applyLive(j, response({ A: trip(300) }), '2026-12-07');
    expect(out.live?.connections[0]).toMatchObject({ slackSec: -180, level: 'missed' });
    expect(journeyLiveNote(out)).toMatch(/miss/);
  });

  it('is missed when the next service is cancelled', () => {
    const out = applyLive(j, response({ A: trip(0), B: { cancelled: true, stops: [] } }), '2026-12-07');
    expect(out.live?.connections[0]?.level).toBe('missed');
  });

  it('shifts the final walk with a late arrival', () => {
    const withEgress = journey([transit('A', ['a', 'b'], 36000, 36600), walk(36600, 36900)]);
    const out = applyLive(withEgress, response({ A: trip(120) }), '2026-12-07');
    expect(out.live).toMatchObject({ arriveSec: 37020, arriveDelaySec: 120 });
  });
});

describe('formatting', () => {
  it('formats delays', () => {
    expect(formatDelay(10)).toBe('on time');
    expect(formatDelay(180)).toBe('3 min late');
    expect(formatDelay(-120)).toBe('2 min early');
  });
});

describe('client', () => {
  const j = journey([transit('A', ['a', 'b'], 36000, 36600), walk(36600, 36700), transit('B', ['c', 'd'], 36800, 37000, 'bus')]);

  it('asks only for trip ids and modes', () => {
    const request = liveRequestFor([j]);
    expect(request).toEqual({ modes: ['bus', 'rail'], tripIds: ['A', 'B'] });
    const url = new URL(liveUrl('https://x.example/api/delays', request, '2026-12-07'));
    expect(url.searchParams.get('trips')).toBe('A,B');
    expect(url.searchParams.get('date')).toBe('20261207');
    expect([...url.searchParams.keys()].sort()).toEqual(['date', 'modes', 'trips']);
  });

  it('maps modes to feeds', () => {
    expect(feedsForModes(['metro']).map((f) => f.id)).toEqual(['metro']);
    expect(feedsForModes(['rail']).map((f) => f.id)).toEqual(['sydneytrains', 'nswtrains']);
  });

  it('returns null without transit legs and validates the response', async () => {
    expect(await fetchLive('https://x.example', [journey([walk(0, 10)])], '2026-12-07')).toBeNull();
    const ok = { v: 1, fetchedAtMs: 1, feeds: [], trips: {} };
    const good = await fetchLive('https://x.example', [j], '2026-12-07', { fetchImpl: async () => new Response(JSON.stringify(ok)) });
    expect(good?.v).toBe(1);
    await expect(fetchLive('https://x.example', [j], '2026-12-07', { fetchImpl: async () => new Response('{}') })).rejects.toThrow(/format/);
    await expect(fetchLive('https://x.example', [j], '2026-12-07', { fetchImpl: async () => new Response('no', { status: 503 }) })).rejects.toThrow(/503/);
  });
});
