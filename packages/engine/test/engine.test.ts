import { describe, expect, it } from 'vitest';
import {
  activeServiceFlags,
  BaselineWalkEstimator,
  dateKey,
  StopIndex,
  TransitEngine,
  weekdayOf,
  type PatternTrip,
  type ServiceCalendar,
  type Timetable,
  type TimetableStop,
  type TransitLeg,
} from '../src/index';

// ---------------------------------------------------------------------------
// Synthetic network
//
//   A ---- B ---- C ---- D        L1 runs west to east (every 10 min)
//                 |
//                 E               L2 runs south to north from C (every 10 min)
//                 |
//                 F               L3 is a slow direct bus from A to F
//
// Neighbouring stops are about 1 km apart, so no stop is within walking transfer range
// of another unless a test builds it that way.
// ---------------------------------------------------------------------------

const BASE_LAT = -33.8;
const BASE_LON = 151.0;
const KM_LON = 0.011; // about 1 km of longitude at Sydney's latitude
const KM_LAT = 0.009; // about 1 km of latitude

const hm = (hours: number, minutes: number, seconds = 0): number => hours * 3600 + minutes * 60 + seconds;

const makeStop = (id: string, dLat: number, dLon: number): TimetableStop => ({
  id,
  name: `Stop ${id}`,
  lat: BASE_LAT + dLat,
  lon: BASE_LON + dLon,
});

/** One trip per first departure; every stop is reached at first departure + offset. */
const makeTrips = (prefix: string, serviceIndex: number, firstDeps: number[], offsets: number[]): PatternTrip[] =>
  firstDeps.map((first, i) => {
    const times = offsets.map((offset) => first + offset);
    return { tripId: `${prefix}-${i}`, serviceIndex, arr: times, dep: times };
  });

const every10Minutes = (startMinutes: number, count: number): number[] =>
  Array.from({ length: count }, (_, i) => hm(8, startMinutes + i * 10));

const weekdays = (overrides: Partial<ServiceCalendar> = {}): ServiceCalendar => ({
  id: 'WK',
  weekdays: [false, true, true, true, true, true, false],
  startDate: 20260101,
  endDate: 20261231,
  added: [],
  removed: [],
  ...overrides,
});

function network(service: Partial<ServiceCalendar> = {}): Timetable {
  return {
    formatVersion: 1,
    generatedAt: '2026-12-03T00:00:00Z',
    stops: [
      makeStop('A', 0, 0),
      makeStop('B', 0, KM_LON),
      makeStop('C', 0, 2 * KM_LON),
      makeStop('D', 0, 3 * KM_LON),
      makeStop('E', KM_LAT, 2 * KM_LON),
      makeStop('F', 2 * KM_LAT, 2 * KM_LON),
    ],
    routes: [
      { id: 'R1', shortName: 'L1', longName: 'Line 1', mode: 'rail' },
      { id: 'R2', shortName: 'L2', longName: 'Line 2', mode: 'rail' },
      { id: 'R3', shortName: 'L3', longName: 'Line 3', mode: 'bus' },
    ],
    services: [weekdays(service)],
    patterns: [
      // L1: A, B, C, D at 0, 4, 8, 12 minutes after departure. Trips 08:00 to 09:00.
      { routeIndex: 0, stops: [0, 1, 2, 3], trips: makeTrips('L1', 0, every10Minutes(0, 7), [0, 240, 480, 720]) },
      // L2: C, E, F at 0, 4, 8 minutes. First trip leaves C at 08:12.
      { routeIndex: 1, stops: [2, 4, 5], trips: makeTrips('L2', 0, every10Minutes(12, 7), [0, 240, 480]) },
      // L3: slow direct A to F, one trip at 08:00, arriving 08:40.
      { routeIndex: 2, stops: [0, 5], trips: makeTrips('L3', 0, [hm(8, 0)], [0, 2400]) },
    ],
  };
}

// Points about 55 m south of a stop, so each end of a journey has a short walk.
const nearA = { lat: BASE_LAT - 0.0005, lon: BASE_LON };
const nearD = { lat: BASE_LAT - 0.0005, lon: BASE_LON + 3 * KM_LON };
const nearF = { lat: BASE_LAT + 2 * KM_LAT - 0.0005, lon: BASE_LON + 2 * KM_LON };

const THURSDAY = '2026-12-03';
const SUNDAY = '2026-12-06';

const transitLegs = (legs: ReturnType<TransitEngine['plan']>[number]['legs']): TransitLeg[] =>
  legs.filter((leg): leg is TransitLeg => leg.kind === 'transit');

// ---------------------------------------------------------------------------
// Journey search
// ---------------------------------------------------------------------------

describe('TransitEngine.plan', () => {
  it('leaves out zero-length walks when the query points sit exactly on stops', () => {
    const engine = new TransitEngine(network());
    const origin = { lat: BASE_LAT, lon: BASE_LON };
    const destination = { lat: BASE_LAT, lon: BASE_LON + 3 * KM_LON };
    const journeys = engine.plan({ origin, destination, date: THURSDAY, departAt: hm(7, 55) });
    expect(journeys.length).toBeGreaterThan(0);
    expect(journeys[0].legs.map((leg) => leg.kind)).toEqual(['transit']);
  });

  it('finds a direct journey with correct vehicle times', () => {
    const engine = new TransitEngine(network());
    const journeys = engine.plan({ origin: nearA, destination: nearD, date: THURSDAY, departAt: hm(7, 55) });

    expect(journeys).toHaveLength(1);
    const journey = journeys[0];
    expect(journey.legs.map((leg) => leg.kind)).toEqual(['walk', 'transit', 'walk']);
    expect(journey.transfers).toBe(0);

    const [ride] = transitLegs(journey.legs);
    expect(ride.routeShortName).toBe('L1');
    expect(ride.departSec).toBe(hm(8, 0));
    expect(ride.arriveSec).toBe(hm(8, 12));
    expect(ride.status).toBe('scheduled');
    expect(ride.stops.map((s) => s.name)).toEqual(['Stop A', 'Stop B', 'Stop C', 'Stop D']);
  });

  it('puts each stop\'s parent station on the leg stops, so alerts that name a station can be matched', () => {
    const tt = network();
    tt.stops = tt.stops.map((s) => (s.id === 'A' ? { ...s, parent: 'STN-A' } : s.id === 'D' ? { ...s, parent: 'STN-D' } : s));
    const engine = new TransitEngine(tt);
    const [ride] = transitLegs(engine.plan({ origin: nearA, destination: nearD, date: THURSDAY, departAt: hm(7, 55) })[0].legs);
    expect(ride.stops.map((s) => s.parentStopId)).toEqual(['STN-A', undefined, undefined, 'STN-D']);
    expect(ride.from.parentStopId).toBe('STN-A');
    expect(ride.to.parentStopId).toBe('STN-D');
    expect('parentStopId' in (ride.stops[1] as object)).toBe(false);
  });

  it('starts the access walk just before the vehicle leaves, not at the query time', () => {
    const engine = new TransitEngine(network());
    const [journey] = engine.plan({ origin: nearA, destination: nearD, date: THURSDAY, departAt: hm(7, 0) });

    const [accessWalk] = journey.legs;
    expect(accessWalk.kind).toBe('walk');
    expect(accessWalk.arriveSec).toBe(hm(8, 0));
    expect(journey.departSec).toBeGreaterThan(hm(7, 55));
  });

  it('keeps the access buffer free before the first vehicle when asked to', () => {
    // The walk takes about 55 s, so leaving at 07:59:00 reaches the stop at 07:59:55 for the 08:00 trip.
    const departAt = hm(7, 59);
    // Plain baseline walking (about 55 s here) so the timing below is exact.
    const walkEstimator = new BaselineWalkEstimator();
    const tight = new TransitEngine(network(), { walkEstimator }).plan({ origin: nearA, destination: nearD, date: THURSDAY, departAt });
    expect(transitLegs(tight[0].legs)[0].departSec).toBe(hm(8, 0));

    const safe = new TransitEngine(network(), { walkEstimator, accessBufferSec: 120 }).plan({
      origin: nearA,
      destination: nearD,
      date: THURSDAY,
      departAt,
    });
    expect(transitLegs(safe[0].legs)[0].departSec).toBe(hm(8, 10));
    expect(safe[0].legs[0].arriveSec).toBe(hm(8, 10) - 120);
  });

  it('chains legs in time order with no gaps going backwards', () => {
    const engine = new TransitEngine(network());
    for (const journey of engine.plan({ origin: nearA, destination: nearF, date: THURSDAY, departAt: hm(7, 55) })) {
      for (let i = 1; i < journey.legs.length; i++) {
        expect(journey.legs[i].departSec).toBeGreaterThanOrEqual(journey.legs[i - 1].arriveSec);
      }
    }
  });

  it('offers a fast journey with a transfer and a slower direct one (pareto set)', () => {
    const engine = new TransitEngine(network());
    const journeys = engine.plan({ origin: nearA, destination: nearF, date: THURSDAY, departAt: hm(7, 55) });

    expect(journeys).toHaveLength(2);

    const [fast, slow] = journeys;
    expect(fast.transfers).toBe(1);
    expect(transitLegs(fast.legs).map((leg) => leg.routeShortName)).toEqual(['L1', 'L2']);
    // L1 reaches C at 08:08, the 60 s transfer buffer makes 08:09, so the 08:12 L2 is caught.
    expect(transitLegs(fast.legs)[1].departSec).toBe(hm(8, 12));
    expect(transitLegs(fast.legs)[1].arriveSec).toBe(hm(8, 20));

    expect(slow.transfers).toBe(0);
    expect(transitLegs(slow.legs).map((leg) => leg.routeShortName)).toEqual(['L3']);
    expect(slow.arriveSec).toBeGreaterThan(fast.arriveSec);
  });

  it('respects maxTransfers', () => {
    const engine = new TransitEngine(network());
    const journeys = engine.plan({
      origin: nearA,
      destination: nearF,
      date: THURSDAY,
      departAt: hm(7, 55),
      maxTransfers: 0,
    });

    expect(journeys).toHaveLength(1);
    expect(transitLegs(journeys[0].legs)[0].routeShortName).toBe('L3');
  });

  it('returns nothing when the last vehicle has already gone', () => {
    const engine = new TransitEngine(network());
    const journeys = engine.plan({ origin: nearA, destination: nearD, date: THURSDAY, departAt: hm(10, 0) });
    expect(journeys).toEqual([]);
  });

  it('returns nothing on a day the service does not run', () => {
    const engine = new TransitEngine(network());
    expect(engine.plan({ origin: nearA, destination: nearD, date: SUNDAY, departAt: hm(7, 55) })).toEqual([]);
  });

  it('runs a service on an exception date even on a non-running weekday', () => {
    const engine = new TransitEngine(network({ added: [20261206] }));
    const journeys = engine.plan({ origin: nearA, destination: nearD, date: SUNDAY, departAt: hm(7, 55) });
    expect(journeys).toHaveLength(1);
  });

  it('suppresses a service on a removed date', () => {
    const engine = new TransitEngine(network({ removed: [20261203] }));
    expect(engine.plan({ origin: nearA, destination: nearD, date: THURSDAY, departAt: hm(7, 55) })).toEqual([]);
  });

  it('offers a walk-only journey for a short trip, and no phantom transit leg', () => {
    const engine = new TransitEngine(network());
    const nearbyDestination = { lat: BASE_LAT + 0.0045, lon: BASE_LON }; // about 500 m north of A
    const journeys = engine.plan({
      origin: { lat: BASE_LAT, lon: BASE_LON },
      destination: nearbyDestination,
      date: THURSDAY,
      departAt: hm(7, 55),
    });

    expect(journeys).toHaveLength(1);
    expect(journeys[0].legs.map((leg) => leg.kind)).toEqual(['walk']);
    expect(journeys[0].status).toBe('predicted');
    expect(journeys[0].transfers).toBe(0);
  });

  it('reports an arrival range that brackets the expected arrival', () => {
    const engine = new TransitEngine(network());
    const [journey] = engine.plan({ origin: nearA, destination: nearD, date: THURSDAY, departAt: hm(7, 55) });

    expect(journey.arrivalRange.optimisticSec).toBeLessThanOrEqual(journey.arrivalRange.expectedSec);
    expect(journey.arrivalRange.conservativeSec).toBeGreaterThan(journey.arrivalRange.expectedSec);
    expect(journey.arrivalRange.expectedSec).toBe(journey.arriveSec);
  });

  it('returns nothing when no stop is within walking range of the origin', () => {
    const engine = new TransitEngine(network());
    const farAway = { lat: -34.5, lon: 150.0 };
    expect(engine.plan({ origin: farAway, destination: nearD, date: THURSDAY, departAt: hm(7, 55) })).toEqual([]);
  });
});

describe('walking transfers between nearby stops', () => {
  /** R1: X0 to X1. R2: Y0 to Y1. X1 and Y0 are 200 m apart, so riders must walk between them. */
  function walkTransferNetwork(): Timetable {
    return {
      formatVersion: 1,
      generatedAt: '2026-12-03T00:00:00Z',
      stops: [
        makeStop('X0', 0, 0),
        makeStop('X1', 0, 2 * KM_LON),
        makeStop('Y0', 0.0018, 2 * KM_LON), // about 200 m north of X1
        makeStop('Y1', 0.0018, 4 * KM_LON),
      ],
      routes: [
        { id: 'R1', shortName: 'R1', longName: 'Route 1', mode: 'bus' },
        { id: 'R2', shortName: 'R2', longName: 'Route 2', mode: 'bus' },
      ],
      services: [weekdays()],
      patterns: [
        { routeIndex: 0, stops: [0, 1], trips: makeTrips('R1', 0, [hm(8, 0)], [0, 600]) },
        { routeIndex: 1, stops: [2, 3], trips: makeTrips('R2', 0, [hm(8, 20)], [0, 600]) },
      ],
    };
  }

  it('walks between stops and catches the connecting vehicle', () => {
    const engine = new TransitEngine(walkTransferNetwork());
    const journeys = engine.plan({
      origin: { lat: BASE_LAT - 0.0005, lon: BASE_LON },
      destination: { lat: BASE_LAT + 0.0018 - 0.0005, lon: BASE_LON + 4 * KM_LON },
      date: THURSDAY,
      departAt: hm(7, 55),
    });

    expect(journeys).toHaveLength(1);
    const journey = journeys[0];
    expect(journey.legs.map((leg) => leg.kind)).toEqual(['walk', 'transit', 'walk', 'transit', 'walk']);
    expect(journey.transfers).toBe(1);

    const [first, second] = transitLegs(journey.legs);
    expect(first.arriveSec).toBe(hm(8, 10));
    expect(second.departSec).toBe(hm(8, 20));
    expect(second.arriveSec).toBe(hm(8, 30));
  });

  it('misses the connection when the transfer walk is too long', () => {
    const network = walkTransferNetwork();
    // Move the connecting departure to 08:11, earlier than 08:10 plus the 200 s walk and the 120 s buffer.
    network.patterns[1].trips = makeTrips('R2', 0, [hm(8, 11)], [0, 600]);
    const engine = new TransitEngine(network);
    const journeys = engine.plan({
      origin: { lat: BASE_LAT - 0.0005, lon: BASE_LON },
      destination: { lat: BASE_LAT + 0.0018 - 0.0005, lon: BASE_LON + 4 * KM_LON },
      date: THURSDAY,
      departAt: hm(7, 55),
    });

    expect(journeys).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Building blocks
// ---------------------------------------------------------------------------

describe('service calendar', () => {
  it('computes dates and weekdays without timezone effects', () => {
    expect(dateKey('2026-12-03')).toBe(20261203);
    expect(weekdayOf('2026-12-03')).toBe(4); // Thursday
    expect(weekdayOf('2026-12-06')).toBe(0); // Sunday
  });

  it('rejects malformed dates', () => {
    expect(() => dateKey('03/12/2026')).toThrow();
    expect(() => weekdayOf('2026-1-3')).toThrow();
  });

  it('applies weekly pattern, date range and exceptions', () => {
    const services = [
      weekdays(),
      weekdays({ id: 'EXPIRED', endDate: 20261130 }),
      weekdays({ id: 'REMOVED', removed: [20261203] }),
      weekdays({ id: 'ADDED', added: [20261206] }),
    ];
    expect(Array.from(activeServiceFlags(services, '2026-12-03'))).toEqual([1, 0, 0, 1]);
    expect(Array.from(activeServiceFlags(services, '2026-12-06'))).toEqual([0, 0, 0, 1]);
  });
});

describe('StopIndex', () => {
  const points = [
    { lat: -33.8, lon: 151.0 },
    { lat: -33.8, lon: 151.0035 }, // about 320 m east
    { lat: -33.8, lon: 151.02 }, // about 1.8 km east
  ];

  it('finds points within a radius, nearest first', () => {
    const index = new StopIndex(points);
    const found = index.within({ lat: -33.8, lon: 151.0 }, 500);
    expect(found.map((f) => f.index)).toEqual([0, 1]);
    expect(found[0].distanceM).toBeLessThan(found[1].distanceM);
  });

  it('returns nothing when no point is in range', () => {
    expect(new StopIndex(points).within({ lat: -34.0, lon: 150.0 }, 500)).toEqual([]);
  });
});

/** R1: X0 to X1 at 08:00. R2: Y0 to Y1 at 08:20. X1 and Y0 are 200 m apart. */
function walkTransferNetworkForTests(): Timetable {
  return {
    formatVersion: 1,
    generatedAt: '2026-12-03T00:00:00Z',
    stops: [
      makeStop('X0', 0, 0),
      makeStop('X1', 0, 2 * KM_LON),
      makeStop('Y0', 0.0018, 2 * KM_LON),
      makeStop('Y1', 0.0018, 4 * KM_LON),
    ],
    routes: [
      { id: 'R1', shortName: 'R1', longName: 'Route 1', mode: 'bus' },
      { id: 'R2', shortName: 'R2', longName: 'Route 2', mode: 'bus' },
    ],
    services: [weekdays()],
    patterns: [
      { routeIndex: 0, stops: [0, 1], trips: makeTrips('R1', 0, [hm(8, 0)], [0, 600]) },
      { routeIndex: 1, stops: [2, 3], trips: makeTrips('R2', 0, [hm(8, 20)], [0, 600]) },
    ],
  };
}

describe('same-stop changes', () => {
  it('needs the same-stop time when changing vehicle without walking', () => {
    const query = { origin: nearA, destination: nearF, date: THURSDAY, departAt: hm(7, 55) };
    // L1 reaches C at 08:08 and L2 leaves C at 08:12: a 4 minute change.
    const normal = new TransitEngine(network()).plan(query);
    const normalRides = transitLegs(normal[0].legs);
    expect(normalRides.map((leg) => leg.routeShortName)).toEqual(['L1', 'L2']);
    expect(normalRides[1].departSec).toBe(hm(8, 12));

    // Asking for 5 minutes at the same stop makes that change impossible, so the 08:22 L2 is used.
    const strict = new TransitEngine(network(), { sameStopTransferSec: 300 }).plan(query);
    const strictRides = transitLegs(strict[0].legs);
    expect(strictRides.map((leg) => leg.routeShortName)).toEqual(['L1', 'L2']);
    expect(strictRides[1].departSec).toBe(hm(8, 22));
  });
});

describe('separate transfer walking', () => {
  it('uses the transfer estimator for changes between stops, and the main one for the origin walk', () => {
    const slow = new BaselineWalkEstimator({ fixedSec: 600 });
    const fast = new BaselineWalkEstimator();
    const origin = { lat: BASE_LAT - 0.0005, lon: BASE_LON };
    const destination = { lat: BASE_LAT + 0.0018 - 0.0005, lon: BASE_LON + 4 * KM_LON };
    const query = { origin, destination, date: THURSDAY, departAt: hm(7, 45) };
    const timetable = walkTransferNetworkForTests();
    // The 200 m change between X1 and Y0 takes about 200 s with fast walking, so the 08:20 bus is caught.
    const withFast = new TransitEngine(timetable, { walkEstimator: slow, transferWalkEstimator: fast }).plan(query);
    expect(withFast.length).toBeGreaterThan(0);
    // With 600 s of fixed time on the change, the 08:20 bus is missed.
    const withSlow = new TransitEngine(timetable, { walkEstimator: fast, transferWalkEstimator: slow }).plan(query);
    expect(withSlow).toEqual([]);
  });
});

describe('BaselineWalkEstimator', () => {
  it('adds the fixed time to real walks but not to standing at the stop', () => {
    const estimator = new BaselineWalkEstimator({ fixedSec: 100 });
    const here = { lat: BASE_LAT, lon: BASE_LON };
    expect(estimator.estimate(here, here).expectedSec).toBe(0);
    const base = new BaselineWalkEstimator().estimate(here, { lat: BASE_LAT + 0.0018, lon: BASE_LON }).expectedSec;
    expect(estimator.estimate(here, { lat: BASE_LAT + 0.0018, lon: BASE_LON }).expectedSec).toBe(base + 100);
  });

  it('produces an ordered optimistic <= expected <= conservative range', () => {
    const estimate = new BaselineWalkEstimator().estimate(
      { lat: -33.8, lon: 151.0 },
      { lat: -33.791, lon: 151.0 }, // about 1 km north
    );
    expect(estimate.optimisticSec).toBeLessThan(estimate.expectedSec);
    expect(estimate.expectedSec).toBeLessThan(estimate.conservativeSec);
    // 1 km straight line, x1.3 circuity, at 1.3 m/s is about 1000 s.
    expect(estimate.expectedSec).toBeGreaterThan(950);
    expect(estimate.expectedSec).toBeLessThan(1050);
    expect(estimate.confidence).toBeLessThan(0.5);
  });

  it('returns zero for identical points', () => {
    const point = { lat: -33.8, lon: 151.0 };
    expect(new BaselineWalkEstimator().estimate(point, point).expectedSec).toBe(0);
  });
});

describe('a last walk that ends at a stop (v219)', () => {
  it('uses the access walking estimate, not the change-between-stops one', () => {
    const t = network();
    const wharf = makeStop('W', 0.0015, 3 * KM_LON);
    t.stops.push(wharf);
    const plain = new BaselineWalkEstimator();
    const longer = {
      estimate: (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => {
        const e = plain.estimate(a, b);
        return { ...e, distanceM: e.distanceM * 2, expectedSec: e.expectedSec * 2 };
      },
    };
    const engine = new TransitEngine(t, { walkEstimator: longer, transferWalkEstimator: plain });
    const origin = { name: 'o', lat: t.stops[0]!.lat, lon: t.stops[0]!.lon };
    const destination = { name: 'wharf', lat: wharf.lat, lon: wharf.lon };
    const journey = engine.plan({ origin, destination, date: '2026-12-07', departAt: hm(8, 0) }).find((j) => j.legs.some((l) => l.kind === 'transit'))!;
    const last = journey.legs.at(-1)!;
    const expected = longer.estimate(t.stops[3]!, destination);
    expect(last.kind).toBe('walk');
    expect(last.kind === 'walk' && last.distanceM).toBe(expected.distanceM);
    expect(last.arriveSec - last.departSec).toBe(expected.expectedSec);
  });
});

describe('changes between stops checked on footpaths (v220)', () => {
  it('searches again when the checked walk misses the connection', () => {
    const t = network();
    t.stops.push(makeStop('C2', 0.0013, 2 * KM_LON));
    t.patterns[1]!.stops = [t.stops.length - 1, 4, 5];
    const plain = new BaselineWalkEstimator();
    const slow = {
      estimate: (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => {
        const e = plain.estimate(a, b);
        return { ...e, distanceM: e.distanceM * 3, expectedSec: e.expectedSec * 3 };
      },
    };
    const query = { origin: t.stops[0]!, destination: t.stops[4]!, date: '2026-12-07', departAt: hm(8, 0) };
    const second = (engine: TransitEngine) => {
      const legs = engine.plan(query).find((j) => j.legs.filter((l) => l.kind === 'transit').length === 2)!.legs;
      return { ride: legs.filter((l) => l.kind === 'transit')[1]!, walk: legs.find((l, i) => i > 0 && i < legs.length - 1 && l.kind === 'walk')! };
    };
    const without = second(new TransitEngine(t, { transferWalkEstimator: plain }));
    const checked = second(new TransitEngine(t, { transferWalkEstimator: plain, transferCheckEstimator: slow }));
    expect(checked.ride.departSec).toBeGreaterThan(without.ride.departSec);
    expect(checked.walk.kind === 'walk' && checked.walk.distanceM).toBe(slow.estimate(t.stops[2]!, t.stops.at(-1)!).distanceM);
  });
});
