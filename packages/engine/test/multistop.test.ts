import { describe, expect, it } from 'vitest';
import {
  TransitEngine, haversineMeters, planMultiStop, shiftJourney,
  type Journey, type JourneyPlanner, type JourneyQuery, type MultiStopRequest, type Timetable,
} from '../src/index';

const hm = (h: number, m = 0): number => h * 3600 + m * 60;

// ---------------------------------------------------------------- a fake planner with known, time-dependent travel

/**
 * Places sit on a plane (x in km, stored as longitude). A hop takes 600 s per km, plus waiting for the next 15 minute
 * departure slot, so leaving a little later can cost a whole slot. Optionally some places are unreachable.
 */
function fakePlanner(opts: { blocked?: Set<string>; log?: JourneyQuery[] } = {}): JourneyPlanner & { calls: number } {
  const self = {
    calls: 0,
    plan(q: JourneyQuery): Journey[] {
      self.calls++;
      opts.log?.push(q);
      const key = (p: { lat: number; lon: number }): string => `${p.lat.toFixed(4)},${p.lon.toFixed(4)}`;
      if (opts.blocked?.has(key(q.destination))) return [];
      const km = haversineMeters(q.origin, q.destination) / 1000;
      const slot = Math.ceil(q.departAt / 900) * 900;
      const arrive = slot + Math.round(km * 60) * 10;
      const from = { name: q.origin.name ?? 'o', lat: q.origin.lat, lon: q.origin.lon };
      const to = { name: q.destination.name ?? 'd', lat: q.destination.lat, lon: q.destination.lon };
      return [{
        legs: [{
          kind: 'walk', from, to, departSec: slot, arriveSec: arrive, distanceM: km * 1000, status: 'predicted',
          estimate: { distanceM: km * 1000, optimisticSec: arrive - slot, expectedSec: arrive - slot, conservativeSec: arrive - slot, confidence: 1 },
        }],
        departSec: slot, arriveSec: arrive, durationSec: arrive - slot, transfers: 1, walkSec: arrive - slot, walkM: km * 1000,
        arrivalRange: { optimisticSec: arrive, expectedSec: arrive, conservativeSec: arrive }, status: 'predicted',
      }];
    },
  };
  return self;
}

const KM_LON = 1000 / (111_320 * Math.cos((33.8 * Math.PI) / 180)); // 1 km of longitude here
const at = (xKm: number, yKm = 0) => ({ lat: -33.8 + yKm * 0.009, lon: 151 + xKm * KM_LON });
const START = { ...at(0), name: 'Start' };
const base = (stops: MultiStopRequest['stops'], extra: Partial<MultiStopRequest> = {}): MultiStopRequest => ({
  origin: START, date: '2026-12-03', departAt: hm(9), stops, ...extra,
});

describe('planMultiStop: fixed order', () => {
  it('chains each hop from the previous arrival plus its dwell', () => {
    const p = fakePlanner();
    const r = planMultiStop(p, base([{ ...at(1), dwellSec: 1200 }, { ...at(3), dwellSec: 0 }]));
    expect(r.ok).toBe(true);
    expect(r.method).toBe('fixed');
    const [v0, v1] = r.plan!.visits;
    expect(v0!.journey.departSec).toBe(hm(9)); // 09:00 is already a slot
    expect(v0!.arriveSec).toBe(hm(9) + 600);
    expect(v0!.departSec).toBe(v0!.arriveSec + 1200); // 09:30
    expect(v1!.journey.departSec).toBe(hm(9, 30)); // already on a 15 minute slot
    expect(v1!.arriveSec).toBe(hm(9, 30) + 1200); // 2 km more
    expect(r.plan!.finishSec).toBe(v1!.departSec);
    expect(r.plan!.durationSec).toBe(r.plan!.finishSec - hm(9));
    expect(r.searches).toBe(2);
  });

  it('waits for a place to open', () => {
    const r = planMultiStop(fakePlanner(), base([{ ...at(1), notBeforeSec: hm(10), dwellSec: 600 }]));
    const v = r.plan!.visits[0]!;
    expect(v.arriveSec).toBe(hm(9, 10));
    expect(v.waitSec).toBe(hm(10) - hm(9, 10));
    expect(v.departSec).toBe(hm(10) + 600);
  });

  it('reports a missed deadline, and which stop', () => {
    const r = planMultiStop(fakePlanner(), base([{ ...at(1) }, { ...at(5), arriveBySec: hm(9, 20) }]));
    expect(r.ok).toBe(false);
    expect(r.problem).toMatchObject({ kind: 'deadline', stopIndex: 1, arriveBySec: hm(9, 20) });
  });

  it('reports a stop that cannot be reached', () => {
    const blocked = new Set([`${at(2).lat.toFixed(4)},${at(2).lon.toFixed(4)}`]);
    const r = planMultiStop(fakePlanner({ blocked }), base([{ ...at(1) }, { ...at(2) }]));
    expect(r.ok).toBe(false);
    expect(r.problem).toEqual({ kind: 'unreachable', stopIndex: 1 });
  });

  it('handles no stops, and too many', () => {
    expect(planMultiStop(fakePlanner(), base([])).problem).toEqual({ kind: 'no-stops' });
    const many = Array.from({ length: 26 }, (_, i) => at(i));
    expect(planMultiStop(fakePlanner(), base(many)).problem).toMatchObject({ kind: 'too-many-stops' });
  });

  it('does not search for a stop at the same place as where it already is', () => {
    const p = fakePlanner();
    const r = planMultiStop(p, base([{ ...at(0, 0.0005) }, { ...at(2) }]));
    expect(r.ok).toBe(true);
    expect(r.searches).toBe(1);
    expect(r.plan!.visits[0]!.arriveSec).toBe(hm(9));
  });

  it('ends back at the start or at another place', () => {
    const home = planMultiStop(fakePlanner(), base([{ ...at(2) }], { end: 'origin' }));
    expect(home.plan!.endJourney).toBeDefined();
    expect(home.plan!.finishSec).toBe(home.plan!.endJourney!.arriveSec);
    expect(home.plan!.finishSec).toBe(hm(9, 50)); // out 2 km to 09:20, back on the 09:30 slot, 20 minutes
    const elsewhere = planMultiStop(fakePlanner(), base([{ ...at(2) }], { end: { ...at(5), name: 'Hotel' } }));
    expect(elsewhere.plan!.endJourney!.legs[0]!.to.name).toBe('Hotel');
  });
});

describe('planMultiStop: dates and midnight', () => {
  it('searches the next day after midnight and keeps one continuous clock', () => {
    const log: JourneyQuery[] = [];
    const r = planMultiStop(
      fakePlanner({ log }),
      base([{ ...at(2), dwellSec: 3600 }, { ...at(3) }], { departAt: hm(23, 30) }),
    );
    expect(r.ok).toBe(true);
    expect(log[0]!.date).toBe('2026-12-03');
    expect(log[0]!.departAt).toBe(hm(23, 30));
    // Second hop leaves at 23:30 + 20 min + 1 h = 00:50 next day, rounded up to a slot: 01:00.
    expect(log[1]!.date).toBe('2026-12-04');
    expect(log[1]!.departAt).toBe(hm(0, 50)); // the clock, minus the day already gone
    const v1 = r.plan!.visits[1]!;
    expect(v1.journey.departSec).toBe(86_400 + hm(1, 0));
    expect(v1.arriveSec).toBe(86_400 + hm(1, 0) + 600);
  });

  it('shiftJourney moves every time and leaves the original alone', () => {
    const j = fakePlanner().plan({ origin: at(0), destination: at(1), date: '2026-12-03', departAt: hm(9) })[0]!;
    const s = shiftJourney(j, 100);
    expect(s.arriveSec).toBe(j.arriveSec + 100);
    expect(s.legs[0]!.departSec).toBe(j.legs[0]!.departSec + 100);
    expect(s.arrivalRange.expectedSec).toBe(j.arrivalRange.expectedSec + 100);
    expect(shiftJourney(j, 0)).toBe(j);
    expect(j.legs[0]!.departSec).toBe(hm(9));
  });
});

// ---------------------------------------------------------------- free order

function rng(seed: number): () => number {
  let a = seed;
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function permutations<T>(xs: T[]): T[][] {
  if (xs.length <= 1) return [xs];
  return xs.flatMap((x, i) => permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p]));
}

function randomStops(seed: number, n: number): MultiStopRequest['stops'] {
  const r = rng(seed);
  return Array.from({ length: n }, () => ({
    ...at(r() * 8, r() * 4), dwellSec: Math.floor(r() * 4) * 300,
    notBeforeSec: r() < 0.3 ? hm(9) + Math.floor(r() * 6) * 600 : undefined,
  }));
}

describe('planMultiStop: free order', () => {
  it('finds a shorter order than the one given and says how much it saves', () => {
    // Given: far, near, middle. Best is to go out through near and middle to far.
    const stops = [{ ...at(6) }, { ...at(1) }, { ...at(3) }];
    const r = planMultiStop(fakePlanner(), base(stops, { order: 'free' }));
    expect(r.ok).toBe(true);
    expect(r.method).toBe('exact');
    expect(r.plan!.order).toEqual([1, 2, 0]);
    expect(r.given).toBeDefined();
    expect(r.savedSec).toBe(r.given!.finishSec - r.plan!.finishSec);
    expect(r.savedSec!).toBeGreaterThan(0);
  });

  it('keeps the given order when it is already the best, with zero saving', () => {
    const r = planMultiStop(fakePlanner(), base([{ ...at(1) }, { ...at(3) }, { ...at(6) }], { order: 'free' }));
    expect(r.plan!.order).toEqual([0, 1, 2]);
    expect(r.savedSec).toBe(0);
  });

  it('matches a brute-force search over every order (random cases, with dwell times and opening times)', () => {
    for (let seed = 1; seed <= 25; seed++) {
      const n = 3 + (seed % 3); // 3 to 5 stops
      const stops = randomStops(seed, n);
      const free = planMultiStop(fakePlanner(), base(stops, { order: 'free' }));
      let bestFinish = Infinity;
      for (const perm of permutations([...Array(n).keys()])) {
        const one = planMultiStop(fakePlanner(), base(perm.map((i) => stops[i]!)));
        if (one.ok) bestFinish = Math.min(bestFinish, one.plan!.finishSec);
      }
      expect(free.ok).toBe(true);
      expect(free.plan!.finishSec).toBe(bestFinish);
      expect(free.budgetExhausted).toBe(false);
    }
  });

  it('also matches when the trip ends back at the start', () => {
    for (let seed = 40; seed < 50; seed++) {
      const stops = randomStops(seed, 4);
      const free = planMultiStop(fakePlanner(), base(stops, { order: 'free', end: 'origin' }));
      let bestFinish = Infinity;
      for (const perm of permutations([0, 1, 2, 3])) {
        const one = planMultiStop(fakePlanner(), base(perm.map((i) => stops[i]!), { end: 'origin' }));
        if (one.ok) bestFinish = Math.min(bestFinish, one.plan!.finishSec);
      }
      expect(free.plan!.finishSec).toBe(bestFinish);
    }
  });

  it('keeps the given order on a tie', () => {
    // Two stops at the same distance either side of the start, ending back home: both orders take as long.
    const stops = [{ ...at(-2) }, { ...at(2) }];
    const r = planMultiStop(fakePlanner(), base(stops, { order: 'free' }));
    const swapped = planMultiStop(fakePlanner(), base([stops[1]!, stops[0]!]));
    expect(swapped.plan!.finishSec).toBe(r.given!.finishSec);
    expect(r.plan!.order).toEqual([0, 1]);
    expect(r.savedSec).toBe(0);
  });

  it('uses a deadline to rule out orders, and finds the one that works', () => {
    // The near stop must be reached by 09:20, so it has to be first even though it is listed last.
    const stops = [{ ...at(5) }, { ...at(1), arriveBySec: hm(9, 20) }];
    const fixed = planMultiStop(fakePlanner(), base(stops));
    expect(fixed.ok).toBe(false);
    const free = planMultiStop(fakePlanner(), base(stops, { order: 'free' }));
    expect(free.ok).toBe(true);
    expect(free.plan!.order).toEqual([1, 0]);
    expect(free.given).toBeUndefined();
    expect(free.savedSec).toBeUndefined();
  });

  it('says so when no order can meet the deadlines', () => {
    const stops = [{ ...at(5), arriveBySec: hm(9, 5) }, { ...at(6), arriveBySec: hm(9, 5) }];
    const r = planMultiStop(fakePlanner(), base(stops, { order: 'free' }));
    expect(r.ok).toBe(false);
    expect(r.problem).toBeDefined();
  });

  it('keeps pinned stops first and last', () => {
    const stops = [{ ...at(6), pin: 'first' as const }, { ...at(1) }, { ...at(3) }, { ...at(0.5), pin: 'last' as const }];
    const r = planMultiStop(fakePlanner(), base(stops, { order: 'free' }));
    expect(r.plan!.order[0]).toBe(0);
    expect(r.plan!.order[3]).toBe(3);
    // Given order has both pins in place, so it is the baseline; the middle two may swap.
    expect(r.given).toBeDefined();
  });

  it('rejects two stops pinned first', () => {
    const stops = [{ ...at(1), pin: 'first' as const }, { ...at(2), pin: 'first' as const }];
    expect(planMultiStop(fakePlanner(), base(stops, { order: 'free' })).problem).toEqual({ kind: 'bad-pins' });
  });

  it('ignores pins for a fixed order', () => {
    const stops = [{ ...at(1), pin: 'last' as const }, { ...at(2) }];
    expect(planMultiStop(fakePlanner(), base(stops)).plan!.order).toEqual([0, 1]);
  });

  it('prunes with the baseline, so it searches far fewer times than the worst case', () => {
    const stops = randomStops(7, 6);
    const r = planMultiStop(fakePlanner(), base(stops, { order: 'free' }));
    expect(r.method).toBe('exact');
    expect(r.searches).toBeLessThan(36 * 32); // n^2 * 2^(n-1)
  });
});

describe('planMultiStop: many stops (heuristic) and the search budget', () => {
  it('uses the heuristic above the exact limit and never does worse than the given order', () => {
    for (let seed = 100; seed < 106; seed++) {
      const stops = randomStops(seed, 8);
      const r = planMultiStop(fakePlanner(), base(stops, { order: 'free', exactUpTo: 6 }));
      expect(r.method).toBe('heuristic');
      expect(r.ok).toBe(true);
      expect(new Set(r.plan!.order).size).toBe(8);
      if (r.given) expect(r.plan!.finishSec).toBeLessThanOrEqual(r.given.finishSec);
    }
  });

  it('is close to exact on small cases when forced to use the heuristic', () => {
    let worse = 0;
    for (let seed = 200; seed < 215; seed++) {
      const stops = randomStops(seed, 5);
      const exact = planMultiStop(fakePlanner(), base(stops, { order: 'free' }));
      const heur = planMultiStop(fakePlanner(), base(stops, { order: 'free', exactUpTo: 0 }));
      expect(heur.method).toBe('heuristic');
      expect(heur.plan!.finishSec).toBeGreaterThanOrEqual(exact.plan!.finishSec);
      if (heur.plan!.finishSec > exact.plan!.finishSec + 900) worse++;
    }
    expect(worse).toBeLessThanOrEqual(3);
  });

  it('stops at the search budget and says so, returning the best order found', () => {
    const stops = randomStops(9, 6);
    const r = planMultiStop(fakePlanner(), base(stops, { order: 'free', maxSearches: 12 }));
    expect(r.searches).toBeLessThanOrEqual(12);
    expect(r.budgetExhausted).toBe(true);
  });
});

// ---------------------------------------------------------------- with the real engine

function lineNetwork(): Timetable {
  const stop = (i: number) => ({ id: `P${i}`, name: `Stop ${i}`, lat: -33.8, lon: 151 + i * KM_LON });
  const departures = (from: number, count: number) => Array.from({ length: count }, (_, i) => from + i * 600);
  const trips = (prefix: string, first: number[], offsets: number[]) =>
    first.map((f, i) => { const t = offsets.map((o) => f + o); return { tripId: `${prefix}-${i}`, serviceIndex: 0, arr: t, dep: t }; });
  return {
    formatVersion: 1,
    generatedAt: '2026-12-03T00:00:00Z',
    stops: [0, 1, 2, 3].map(stop),
    routes: [{ id: 'R', shortName: 'L1', longName: 'Line', mode: 'rail' }],
    services: [{ id: 'WK', weekdays: [true, true, true, true, true, true, true], startDate: 20260101, endDate: 20261231, added: [], removed: [] }],
    patterns: [
      { routeIndex: 0, stops: [0, 1, 2, 3], trips: trips('F', departures(hm(8), 40), [0, 240, 480, 720]) },
      { routeIndex: 0, stops: [3, 2, 1, 0], trips: trips('B', departures(hm(8), 40), [0, 240, 480, 720]) },
    ],
  };
}

describe('planMultiStop with TransitEngine', () => {
  const engine = new TransitEngine(lineNetwork());
  const near = (i: number) => ({ lat: -33.8 - 0.0004, lon: 151 + i * KM_LON, name: `Place ${i}` });

  it('plans a fixed order with real journeys that chain in time', () => {
    const r = planMultiStop(engine, {
      origin: near(0), date: '2026-12-03', departAt: hm(8, 30),
      stops: [{ ...near(3), dwellSec: 900 }, { ...near(1), dwellSec: 300 }],
    });
    expect(r.ok).toBe(true);
    const [a, b] = r.plan!.visits;
    expect(a!.journey.departSec).toBeGreaterThanOrEqual(hm(8, 30));
    expect(b!.journey.departSec).toBeGreaterThanOrEqual(a!.departSec);
    expect(a!.journey.legs.some((l) => l.kind === 'transit')).toBe(true);
    expect(r.plan!.finishSec).toBe(b!.departSec);
  });

  it('leaves the far stop until last when free, matches brute force, and saves time against the given order', () => {
    const request: MultiStopRequest = {
      origin: near(0), date: '2026-12-03', departAt: hm(8, 30),
      stops: [{ ...near(3), dwellSec: 900 }, { ...near(2), dwellSec: 300 }, { ...near(1), dwellSec: 300 }],
      order: 'free',
    };
    const r = planMultiStop(engine, request);
    expect(r.ok).toBe(true);
    expect(r.method).toBe('exact');
    // On this fixture [2, 1, 0] and [1, 2, 0] finish at the same minute (checked by brute force), so only the
    // finish time and the far stop's place are fixed.
    let bestFinish = Infinity;
    for (const perm of permutations([0, 1, 2])) {
      const one = planMultiStop(engine, { ...request, order: 'fixed', stops: perm.map((i) => request.stops[i]!) });
      if (one.ok) bestFinish = Math.min(bestFinish, one.plan!.finishSec);
    }
    expect(r.plan!.finishSec).toBe(bestFinish);
    expect(r.plan!.order[2]).toBe(0);
    expect(r.savedSec!).toBeGreaterThan(0);
    // Every visit leaves no earlier than it arrived plus its dwell.
    for (const v of r.plan!.visits) expect(v.departSec).toBe(v.arriveSec + v.waitSec + v.dwellSec);
  });

  it('works from the engine on a late-night trip that crosses midnight', () => {
    const r = planMultiStop(engine, {
      origin: near(0), date: '2026-12-03', departAt: hm(23, 50),
      stops: [{ ...near(2), dwellSec: 600 }], maxDirectWalkM: 500,
    });
    // The fixture has no service at night, so this must fail cleanly rather than throw.
    expect(r.ok).toBe(false);
    expect(r.problem).toEqual({ kind: 'unreachable', stopIndex: 0 });
  });
});
