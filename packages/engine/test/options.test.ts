import { describe, expect, it } from 'vitest';
import { drawnWalk, planOptions } from '../src/options';
import type { Journey, JourneyQuery } from '../src/types';

const place = { name: 'x', lat: -33.9, lon: 151.2 };
function ride(trip: string, dep: number, arr: number, transfers = 0, walkSec = 0): Journey {
  const leg = { kind: 'transit' as const, routeId: 'r', routeShortName: 'T1', mode: 'train' as const, tripId: trip, patternIndex: 0, from: place, to: place, departSec: dep, arriveSec: arr, stops: [], status: 'scheduled' as const };
  return { legs: [leg], departSec: dep, arriveSec: arr, durationSec: arr - dep, transfers, walkSec, walkM: 0, arrivalRange: { optimisticSec: arr, expectedSec: arr, conservativeSec: arr }, status: 'scheduled' } as unknown as Journey;
}
const query = { origin: place, destination: place, date: '2026-12-14', departAt: 1000 } as unknown as JourneyQuery;
/** An engine that, like the real one, returns the earliest arrival among the rides that can still be caught. */
const engine = (rides: Journey[]) => ({
  plan: (q: JourneyQuery) => rides.filter((r) => r.departSec >= q.departAt).sort((a, b) => a.arriveSec - b.arriveSec).slice(0, 1),
});

describe('planOptions', () => {
  it('lists the later departures, not only the first', () => {
    const rides = [0, 1, 2, 3, 4, 5, 6].map((i) => ride(`t${i}`, 1100 + i * 600, 2000 + i * 600));
    expect(planOptions(engine(rides), query).map((j) => j.departSec)).toEqual([1100, 1700, 2300, 2900, 3500]);
  });

  it('drops a journey that a later one beats in every way', () => {
    const slow = ride('slow', 1100, 4000), fast = ride('fast', 1300, 2500);
    const plan = { plan: (q: JourneyQuery) => (q.departAt <= 1000 ? [slow] : q.departAt <= 1300 ? [fast] : []) };
    expect(planOptions(plan, query)).toEqual([fast]);
  });

  it('stops after the horizon and after one search when there is no vehicle', () => {
    let calls = 0;
    expect(planOptions({ plan: () => { calls++; return []; } }, query)).toEqual([]);
    expect(calls).toBe(1);
    const far = [ride('a', 1100, 2000), ride('b', 1000 + 3 * 3600, 1000 + 4 * 3600)];
    expect(planOptions(engine(far), query, { horizonSec: 60 })).toHaveLength(1);
  });
});

describe('drawnWalk', () => {
  const router = { speedMps: 1.3, walk: (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => ({ distanceM: 300, path: [a, { lat: a.lat, lon: b.lon }, b] }) };
  it('routes a real walk and leaves a platform change as a straight line', () => {
    const from = { lat: -33.9, lon: 151.2 }, to = { lat: -33.901, lon: 151.202 };
    expect(drawnWalk(router, from, to)).toHaveLength(3);
    expect(drawnWalk(router, { ...from, parentStopId: 'S' }, { ...to, parentStopId: 'S' })).toBeUndefined();
  });
});
