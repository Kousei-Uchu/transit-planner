import { expect, it } from 'vitest';
import { TransitEngine, type Timetable } from '../src/index';

// TfNSW's timetable holds empty runs under a "Non Revenue" route. Nobody can board them.
it('never offers an empty run to a passenger, before or after midnight', () => {
  const stops = [{ id: 'a', name: 'A', lat: -33.88, lon: 151.2 }, { id: 'b', name: 'B', lat: -33.82, lon: 151.0 }];
  const plan = (shortName: string, dep: number, departAt: number) =>
    new TransitEngine({
      stops,
      routes: [{ id: 'r', shortName, longName: '', mode: 'rail' }],
      services: [{ id: 's', weekdays: Array(7).fill(true), startDate: 20260101, endDate: 20281231, added: [], removed: [] }],
      patterns: [{ routeIndex: 0, stops: [0, 1], trips: [{ tripId: 't', serviceIndex: 0, arr: [dep, dep + 1200], dep: [dep, dep + 1200] }] }],
    } as unknown as Timetable).plan({ origin: stops[0]!, destination: stops[1]!, date: '2027-01-02', departAt });
  const boards = (journeys: ReturnType<typeof plan>) => journeys.some((j) => j.legs.some((l) => l.kind === 'transit'));
  // 10:00 by day, and 24:30 (the previous day's run, just after midnight).
  for (const [dep, departAt] of [[36_000, 35_000], [88_200, 1_000]] as const) {
    expect(boards(plan('T1', dep, departAt))).toBe(true);
    expect(boards(plan('Non Revenue', dep, departAt))).toBe(false);
  }
});
