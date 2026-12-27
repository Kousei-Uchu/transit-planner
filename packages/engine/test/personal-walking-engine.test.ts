import { describe, expect, it } from 'vitest';
import {
  TransitEngine, addObservation, calibrationSummary, emptyCalibration, personalisedWalking, type Timetable,
} from '../src/index';

const t = (h: number, m: number) => h * 3600 + m * 60;

// Two stops about 8 km apart on one line. The traveller starts about 300 m from the first stop and ends about 300 m from the second,
// so both the access and the egress walk matter.
const stops = [
  { id: 'A', name: 'A', lat: -33.8, lon: 151.0 },
  { id: 'B', name: 'B', lat: -33.8, lon: 151.0865 },
];
const tt = {
  stops,
  routes: [{ id: 'R', shortName: 'T1', mode: 'rail' }],
  patterns: [{
    routeIndex: 0,
    stops: [0, 1],
    trips: Array.from({ length: 12 }, (_, i) => ({ tripId: `r${i}`, serviceIndex: 0, arr: [t(8, 0) + i * 600, t(8, 5) + i * 600], dep: [t(8, 0) + i * 600, t(8, 5) + i * 600] })),
  }],
  services: [{ id: 'ON', weekdays: Array(7).fill(true), startDate: 20260101, endDate: 20261231, added: [], removed: [] }],
} as any as Timetable;
const query = { origin: { lat: -33.8, lon: 150.9968 }, destination: { lat: -33.8, lon: 151.0897 }, date: '2026-12-08', departAt: t(7, 30) } as any;

function slowLog(ratio: number) {
  let s = emptyCalibration();
  for (let i = 0; i < 40; i++) s = addObservation(s, { straightM: 700, plannedSec: 600, actualSec: 600 * ratio }).state;
  return calibrationSummary(s);
}
const walkSec = (j: any): number => j.legs.filter((l: any) => l.kind === 'walk').reduce((a: number, l: any) => a + (l.arriveSec - l.departSec), 0);

describe('the engine with personalised walking', () => {
  it('with nothing learned, plans exactly as the engine does by default', () => {
    const p = personalisedWalking();
    const plain = new TransitEngine(tt).plan(query);
    const wired = new TransitEngine(tt, { walkEstimator: p.walk, transferWalkEstimator: p.transferWalk }).plan(query);
    expect(plain.length).toBeGreaterThan(0);
    expect(wired).toEqual(plain);
  });

  it('with a slow pace learned, the walks in the plan take longer and the arrival is later', () => {
    const p = personalisedWalking({ summary: slowLog(1.4) });
    // The options differ in kind (a walk-only journey can win for a quick walker and lose for a slow one), so compare the ones that use the train.
    const withTrain = (js: any[]): any => js.find((j) => j.legs.some((l: any) => l.kind === 'transit'));
    const plain = withTrain(new TransitEngine(tt).plan(query));
    const slow = withTrain(new TransitEngine(tt, { walkEstimator: p.walk, transferWalkEstimator: p.transferWalk }).plan(query));
    expect(plain).toBeDefined();
    expect(slow).toBeDefined();
    expect(walkSec(slow)).toBeGreaterThan(walkSec(plain) * 1.2);
    expect(slow.arriveSec).toBeGreaterThanOrEqual(plain.arriveSec);
  });
});
