import { describe, expect, it } from 'vitest';
import type { Journey, Place, TransitLeg } from '@transit/engine';
import { alertsForJourney, applyLive, shiftDateKey } from '../src';
import type { LiveAlert, LiveResponse, LiveTrip } from '../src';

// A previous-day run, as the engine reports it: 00:20 to 01:20 on the query date (Tuesday 15 Dec),
// but a trip that started on Monday 14 Dec.
const DATE = '2026-12-15';
const place = (id: string): Place => ({ name: id, lat: 0, lon: 0, stopId: `f:${id}` });

function nightLeg(offset: -1 | undefined): TransitLeg {
  return {
    kind: 'transit', routeId: 'f:R1', routeShortName: 'N1', mode: 'bus', tripId: 'f:N2', patternIndex: 0,
    ...(offset ? { serviceDayOffset: offset } : {}),
    from: place('a'), to: place('b'), departSec: 1200, arriveSec: 4800, stops: [place('a'), place('b')], status: 'scheduled',
  };
}

function journey(leg: TransitLeg): Journey {
  return {
    legs: [leg], departSec: leg.departSec, arriveSec: leg.arriveSec, durationSec: leg.arriveSec - leg.departSec,
    transfers: 0, walkSec: 0, walkM: 0, status: 'scheduled',
    arrivalRange: { optimisticSec: leg.arriveSec, expectedSec: leg.arriveSec, conservativeSec: leg.arriveSec },
  };
}

const response = (trips: Record<string, LiveTrip>): LiveResponse => ({ v: 1, fetchedAtMs: 1_000, feeds: [], trips });
const delayed: LiveTrip = { delay: 300, stops: [] };

describe('shiftDateKey', () => {
  it('moves a date by whole days across boundaries, from either date format', () => {
    expect(shiftDateKey('2026-12-15', -1)).toBe('20261214');
    expect(shiftDateKey('20260101', -1)).toBe('20251231');
    expect(shiftDateKey('2028-03-01', -1)).toBe('20280229');
    expect(shiftDateKey('2026-12-31', 1)).toBe('20270101');
  });
});

describe('applyLive: previous-day legs', () => {
  const night = journey(nightLeg(-1));

  it('uses an update that names the previous day as its start', () => {
    const out = applyLive(night, response({ N2: { ...delayed, start: '20261214' } }), DATE);
    expect((out.legs[0] as TransitLeg).live).toMatchObject({ departDelaySec: 300, arriveDelaySec: 300 });
    expect(out.live?.coverage).toBe('full');
  });

  it('ignores an update for today, and one with no start date', () => {
    for (const trip of [{ ...delayed, start: '20261215' }, delayed]) {
      const out = applyLive(night, response({ N2: trip }), DATE);
      expect((out.legs[0] as TransitLeg).live).toBeUndefined();
      expect(out.live?.coverage).toBe('none');
    }
  });

  it('still treats an ordinary leg the old way', () => {
    const day = journey(nightLeg(undefined));
    const today = applyLive(day, response({ N2: { ...delayed, start: '20261215' } }), DATE);
    expect((today.legs[0] as TransitLeg).live).toMatchObject({ departDelaySec: 300 });
    const noStart = applyLive(day, response({ N2: delayed }), DATE);
    expect((noStart.legs[0] as TransitLeg).live).toMatchObject({ departDelaySec: 300 });
    const yesterday = applyLive(day, response({ N2: { ...delayed, start: '20261214' } }), DATE);
    expect((yesterday.legs[0] as TransitLeg).live).toBeUndefined();
  });
});

describe('alertsForJourney: previous-day legs', () => {
  const alert = (tripStart: string): LiveAlert => ({
    id: tripStart, effect: 'reduced_service', header: 'Trip alert', periods: [], entities: [{ trip: 'N2', tripStart }],
  });

  it('matches a trip alert by the day the run started', () => {
    const night = journey(nightLeg(-1));
    expect(alertsForJourney(night, [alert('20261214')], DATE).matched).toHaveLength(1);
    expect(alertsForJourney(night, [alert('20261215')], DATE).matched).toHaveLength(0);
  });

  it('keeps matching ordinary legs by the query date', () => {
    const day = journey(nightLeg(undefined));
    expect(alertsForJourney(day, [alert('20261215')], DATE).matched).toHaveLength(1);
    expect(alertsForJourney(day, [alert('20261214')], DATE).matched).toHaveLength(0);
  });
});
