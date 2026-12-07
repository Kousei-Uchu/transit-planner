import { expect, it } from 'vitest';
import { BaselineWalkEstimator, TransitEngine, type Timetable } from '../src/index';

const t = (h: number, m: number) => h * 3600 + m * 60;

// Runs of different services can be out of departure order at a later stop (a trackwork or special
// service whose first-stop time sorts it among the regular runs). The binary search then lands on an
// inactive run, and the scan after it must not return an active run that has already left.
it('never boards a run that departs before the traveller can reach the stop', () => {
  const stops = [
    { id: 'X', name: 'X', lat: -33.8, lon: 151.0 },
    { id: 'A', name: 'A', lat: -33.8, lon: 151.01 },
    { id: 'B', name: 'B', lat: -33.8, lon: 151.02 },
  ];
  const run = (id: string, serviceIndex: number, x: number, a: number, b: number) => ({ tripId: id, serviceIndex, arr: [x, a, b], dep: [x, a, b] });
  const tt = {
    stops,
    routes: [{ id: 'R', shortName: 'T2', mode: 'rail' }],
    patterns: [{
      routeIndex: 0,
      stops: [0, 1, 2],
      trips: [
        run('early', 0, t(10, 25), t(10, 30), t(10, 40)),
        run('other-day-type', 1, t(10, 35), t(11, 0), t(11, 10)), // inactive today, leaves A late
        run('leaves-too-soon', 0, t(10, 45), t(10, 50), t(11, 0)), // active, but leaves A at 10:50
      ],
    }],
    services: [
      { id: 'ON', weekdays: Array(7).fill(true), startDate: 20260101, endDate: 20261231, added: [], removed: [] },
      { id: 'OFF', weekdays: Array(7).fill(false), startDate: 20260101, endDate: 20261231, added: [], removed: [] },
    ],
  } as any as Timetable;
  const engine = new TransitEngine(tt, { accessBufferSec: 0, walkEstimator: new BaselineWalkEstimator({ speedMps: 1.04, fixedSec: 100 }) });
  const departAt = t(10, 55);
  // Origin about 100 m from A, so the walk takes about 4 minutes: the 10:50 run is long gone.
  const journeys = engine.plan({ origin: { lat: -33.8009, lon: 151.01 }, destination: { lat: -33.8, lon: 151.02 }, date: '2026-12-08', departAt } as any);
  for (const j of journeys) {
    expect(j.departSec).toBeGreaterThanOrEqual(departAt);
    for (const leg of j.legs) expect(leg.departSec).toBeGreaterThanOrEqual(departAt);
    expect(j.legs.some((l: any) => l.tripId === 'leaves-too-soon')).toBe(false);
  }
});
