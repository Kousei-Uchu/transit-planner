import { describe, expect, it } from 'vitest';
import {
  addDays,
  TransitEngine,
  type JourneyQuery,
  type PatternTrip,
  type ServiceCalendar,
  type Timetable,
  type TransitLeg,
} from '../src/index';

// ---------------------------------------------------------------------------
// Synthetic network: two stops 8 km apart, one pattern A -> B.
//
// Service WK runs Monday to Friday. Its trips:
//   N1  leaves A 23:30, reaches B 25:10   crosses midnight, but leaves A before midnight
//   N2  leaves A 24:20, reaches B 25:20   crosses midnight, leaves A after midnight (00:20)
//   D1  leaves A 22:00, reaches B 23:00   does not cross midnight
//   M1  leaves A 05:00, reaches B 06:00   next morning's first run
//
// Dates used (2026): Fri 11 Dec, Sat 12 Dec, Sun 13 Dec, Mon 14 Dec, Tue 15 Dec.
// ---------------------------------------------------------------------------

const hm = (hours: number, minutes: number): number => hours * 3600 + minutes * 60;

const A = { id: 'f:A', name: 'Stop A', lat: -33.8, lon: 151.0 };
const B = { id: 'f:B', name: 'Stop B', lat: -33.8, lon: 151.088 };

const trip = (id: string, serviceIndex: number, depA: number, arrB: number): PatternTrip => ({
  tripId: `f:${id}`,
  serviceIndex,
  arr: [depA, arrB],
  dep: [depA, arrB],
});

const weekdays = (overrides: Partial<ServiceCalendar> = {}): ServiceCalendar => ({
  id: 'WK',
  weekdays: [false, true, true, true, true, true, false],
  startDate: 20260101,
  endDate: 20261231,
  added: [],
  removed: [],
  ...overrides,
});

function timetable(service: ServiceCalendar = weekdays()): Timetable {
  return {
    formatVersion: 1,
    generatedAt: '2026-12-07T00:00:00Z',
    stops: [A, B],
    routes: [{ id: 'f:R', shortName: 'N1', longName: 'Night bus', mode: 'bus' }],
    patterns: [
      {
        routeIndex: 0,
        stops: [0, 1],
        trips: [
          trip('M1', 0, hm(5, 0), hm(6, 0)),
          trip('D1', 0, hm(22, 0), hm(23, 0)),
          trip('N1', 0, hm(23, 30), hm(25, 10)),
          trip('N2', 0, hm(24, 20), hm(25, 20)),
        ].sort((a, b) => (a.dep[0] as number) - (b.dep[0] as number)),
      },
    ],
    services: [service],
  };
}

function query(date: string, departAt: number, extra: Partial<JourneyQuery> = {}): JourneyQuery {
  return {
    origin: { lat: A.lat, lon: A.lon },
    destination: { lat: B.lat, lon: B.lon },
    date,
    departAt,
    maxDirectWalkM: 0,
    // The default 4 hour window would end before the 05:00 morning run, which some tests expect to find.
    maxDurationSec: 12 * 3600,
    ...extra,
  };
}

const transitLeg = (journey: { legs: unknown[] }): TransitLeg =>
  journey.legs.find((leg) => (leg as TransitLeg).kind === 'transit') as TransitLeg;

describe('addDays', () => {
  it('crosses month, year and leap-day boundaries', () => {
    expect(addDays('2026-12-01', -1)).toBe('2026-11-30');
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-12-15', 0)).toBe('2026-12-15');
  });

  it('rejects a malformed date', () => {
    expect(() => addDays('15/12/2026', 1)).toThrow();
  });
});

describe('previous-day trips', () => {
  it('only keeps runs that cross midnight', () => {
    expect(new TransitEngine(timetable()).overnightTripCount).toBe(2);
    expect(new TransitEngine(timetable(), { previousDayTrips: false }).overnightTripCount).toBe(0);
  });

  it('catches a run that started yesterday, on the query date clock', () => {
    // Saturday has no service, so only Friday night's runs exist. N2 leaves A at 00:20 on Saturday.
    const engine = new TransitEngine(timetable());
    const journeys = engine.plan(query('2026-12-12', 0));
    expect(journeys).toHaveLength(1);
    const leg = transitLeg(journeys[0] as { legs: unknown[] });
    expect(leg.tripId).toBe('f:N2');
    expect(leg.serviceDayOffset).toBe(-1);
    expect(leg.departSec).toBe(hm(0, 20));
    expect(leg.arriveSec).toBe(hm(1, 20));
    expect(leg.patternIndex).toBe(0); // the real pattern, so route shapes still line up
    expect(leg.stops.map((s) => s.stopId)).toEqual(['f:A', 'f:B']);
  });

  it('ignores yesterday when the service did not run yesterday', () => {
    const engine = new TransitEngine(timetable());
    // Sunday: Saturday had no service, and Sunday has none either.
    expect(engine.plan(query('2026-12-13', 0))).toHaveLength(0);
    // Monday: Sunday had no service, but Monday does (M1 at 05:00, no previous-day run).
    const monday = engine.plan(query('2026-12-14', 0));
    expect(transitLeg(monday[0] as { legs: unknown[] }).tripId).toBe('f:M1');
    expect(transitLeg(monday[0] as { legs: unknown[] }).serviceDayOffset).toBeUndefined();
  });

  it('is off when the option is off', () => {
    const engine = new TransitEngine(timetable(), { previousDayTrips: false });
    expect(engine.plan(query('2026-12-12', 0))).toHaveLength(0);
  });

  it('respects calendar exceptions on yesterday', () => {
    // Friday 11 Dec removed: nothing ran that night.
    const removed = new TransitEngine(timetable(weekdays({ removed: [20261211] })));
    expect(removed.plan(query('2026-12-12', 0))).toHaveLength(0);
    // Sunday 13 Dec given Saturday 12 Dec service by an added date: Saturday night runs continue into Sunday.
    const added = new TransitEngine(timetable(weekdays({ added: [20261212] })));
    const sunday = added.plan(query('2026-12-13', 0));
    expect(transitLeg(sunday[0] as { legs: unknown[] }).serviceDayOffset).toBe(-1);
  });

  it('prefers the earlier of a previous-day run and today\'s first run', () => {
    // Tuesday: Monday night's N2 (00:20) beats today's M1 (05:00).
    const engine = new TransitEngine(timetable());
    const journeys = engine.plan(query('2026-12-15', 0));
    expect(journeys).toHaveLength(1);
    expect(transitLeg(journeys[0] as { legs: unknown[] }).tripId).toBe('f:N2');
    // Leaving at 02:00 the night run has gone, so today's M1 is used.
    const later = engine.plan(query('2026-12-15', hm(2, 0)));
    expect(transitLeg(later[0] as { legs: unknown[] }).tripId).toBe('f:M1');
    expect(transitLeg(later[0] as { legs: unknown[] }).serviceDayOffset).toBeUndefined();
  });

  it('never boards a previous-day run before its shifted departure time', () => {
    // N1 leaves A at 23:30 yesterday, which is before midnight today, so it cannot be boarded at all.
    const engine = new TransitEngine(timetable());
    const journeys = engine.plan(query('2026-12-12', 0));
    expect(journeys.every((j) => transitLeg(j as { legs: unknown[] }).tripId !== 'f:N1')).toBe(true);
  });

  it('is unaffected for ordinary daytime searches', () => {
    const on = new TransitEngine(timetable()).plan(query('2026-12-15', hm(4, 0)));
    const off = new TransitEngine(timetable(), { previousDayTrips: false }).plan(query('2026-12-15', hm(4, 0)));
    expect(on.map((j) => [j.departSec, j.arriveSec])).toEqual(off.map((j) => [j.departSec, j.arriveSec]));
  });
});

describe('previous-day trips with live data', () => {
  const engine = new TransitEngine(timetable());
  const tuesday = '2026-12-15';
  const mondayKey = '20261214';
  const tuesdayKey = '20261215';

  it('avoids a previous-day run cancelled for yesterday', () => {
    const journeys = engine.plan(query(tuesday, 0, { live: { N2: { start: mondayKey, cancelled: true, stops: [] } } }));
    expect(transitLeg(journeys[0] as { legs: unknown[] }).tripId).toBe('f:M1');
  });

  it('does not let today\'s update, or an update with no start date, touch yesterday\'s run', () => {
    for (const start of [tuesdayKey, undefined]) {
      const live = { N2: { ...(start ? { start } : {}), cancelled: true, stops: [] as [] } };
      const journeys = engine.plan(query(tuesday, 0, { live }));
      const leg = transitLeg(journeys[0] as { legs: unknown[] });
      expect(leg.tripId).toBe('f:N2');
      expect(leg.serviceDayOffset).toBe(-1);
    }
  });

  it('catches a delayed previous-day run that the timetable would miss', () => {
    // Leaving at 00:20:50 the scheduled 00:20 run has gone; a 10 minute delay (live 00:30) can be caught.
    const departAt = hm(0, 20) + 50;
    const plain = engine.plan(query(tuesday, departAt));
    expect(transitLeg(plain[0] as { legs: unknown[] }).tripId).toBe('f:M1');
    const delayed = engine.plan(query(tuesday, departAt, { live: { N2: { start: mondayKey, delay: 600, stops: [] } } }));
    const leg = transitLeg(delayed[0] as { legs: unknown[] });
    expect(leg.tripId).toBe('f:N2');
    expect(leg.serviceDayOffset).toBe(-1);
    expect(leg.departSec).toBe(hm(0, 20)); // result legs keep timetable times
  });
});
