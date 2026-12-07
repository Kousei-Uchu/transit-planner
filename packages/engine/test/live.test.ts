import { describe, expect, it } from 'vitest';
import { perPositionDelays, TransitEngine, type LiveOverlay, type Timetable, type TransitLeg } from '../src/index';

// A line L1 from A to D, trips every 10 minutes from 08:00 (A to D takes 12 minutes). Query points sit exactly on stops.
const hm = (h: number, m: number): number => h * 3600 + m * 60;
const KM = 0.011;
const stop = (id: string, i: number) => ({ id, name: `Stop ${id}`, lat: -33.8, lon: 151 + i * KM });

function timetable(): Timetable {
  const offsets = [0, 240, 480, 720];
  const trips = Array.from({ length: 6 }, (_, i) => {
    const times = offsets.map((o) => hm(8, i * 10) + o);
    return { tripId: `L1-${i}`, serviceIndex: 0, arr: times, dep: times.slice() };
  });
  return {
    formatVersion: 1,
    generatedAt: '2026-12-07T00:00:00Z',
    stops: [stop('A', 0), stop('B', 1), stop('C', 2), stop('D', 3)],
    routes: [{ id: 'R1', shortName: 'L1', longName: 'Line 1', mode: 'rail' }],
    services: [{ id: 'WK', weekdays: [true, true, true, true, true, true, true], startDate: 20260101, endDate: 20261231, added: [], removed: [] }],
    patterns: [{ routeIndex: 0, stops: [0, 1, 2, 3], trips }],
  };
}

const A = { lat: -33.8, lon: 151 };
const D = { lat: -33.8, lon: 151 + 3 * KM };
const DATE = '2026-12-07';

function ride(overlay: LiveOverlay | undefined, departAt = hm(7, 55)): TransitLeg | undefined {
  const engine = new TransitEngine(timetable());
  const journeys = engine.plan({ origin: A, destination: D, date: DATE, departAt, ...(overlay ? { live: overlay } : {}) });
  return journeys.flatMap((j) => j.legs).find((leg): leg is TransitLeg => leg.kind === 'transit');
}

const at = (delays: number[]): LiveOverlay['x']['stops'] =>
  ['A', 'B', 'C', 'D'].map((id, i) => [id, delays[i] as number, delays[i] as number, 0] as const) as unknown as LiveOverlay['x']['stops'];

describe('planning with live data', () => {
  it('is unchanged when the overlay is empty or names unknown trips', () => {
    expect(ride(undefined)?.tripId).toBe('L1-0');
    expect(ride({})?.tripId).toBe('L1-0');
    expect(ride({ nothere: { cancelled: true, stops: [] } })?.tripId).toBe('L1-0');
  });

  it('avoids a cancelled run and takes the next one', () => {
    const leg = ride({ 'L1-0': { cancelled: true, stops: [] } });
    expect(leg?.tripId).toBe('L1-1');
    expect(leg?.departSec).toBe(hm(8, 10)); // timetable times stay on the leg
  });

  it('catches a later run that now leaves before a delayed one', () => {
    // L1-0 is 20 minutes late, so L1-1 (08:10) leaves before it (08:20) even though it is later in the timetable.
    const leg = ride({ 'L1-0': { stops: at([1200, 1200, 1200, 1200]) } });
    expect(leg?.tripId).toBe('L1-1');
  });

  it('still takes a slightly delayed run when it is the best one', () => {
    const leg = ride({ 'L1-0': { stops: at([120, 120, 120, 120]) } }, hm(8, 1));
    expect(leg?.tripId).toBe('L1-0'); // 08:02 departure, ready at 08:01
  });

  it('cannot alight at a skipped stop', () => {
    // D is skipped on L1-0. The engine may still use L1-0 to reach C and walk, but never alights at D from it.
    const skipD: LiveOverlay['x']['stops'] = [['A', 0, 0, 0], ['B', 0, 0, 0], ['C', 0, 0, 0], ['D', null, null, 1]];
    const engine = new TransitEngine(timetable());
    const journeys = engine.plan({ origin: A, destination: D, date: DATE, departAt: hm(7, 55), live: { 'L1-0': { stops: skipD } } });
    const legs = journeys.flatMap((j) => j.legs).filter((leg): leg is TransitLeg => leg.kind === 'transit');
    expect(legs.length).toBeGreaterThan(0);
    expect(legs.filter((leg) => leg.tripId === 'L1-0' && leg.to.stopId === 'D')).toHaveLength(0);
    expect(legs.some((leg) => leg.tripId === 'L1-1' && leg.to.stopId === 'D')).toBe(true);
  });

  it('cannot board at a skipped stop', () => {
    const skipA: LiveOverlay['x']['stops'] = [['A', null, null, 1], ['B', 0, 0, 0], ['C', 0, 0, 0], ['D', 0, 0, 0]];
    expect(ride({ 'L1-0': { stops: skipA } })?.tripId).toBe('L1-1');
  });

  it('does not let a run leave earlier than its timetable', () => {
    // L1-1 is reported 5 minutes early. At 08:07 the traveller cannot catch it: it still leaves at 08:10.
    const leg = ride({ 'L1-1': { stops: at([-300, -300, -300, -300]) } }, hm(8, 7));
    expect(leg?.tripId).toBe('L1-1');
    // ...and the same early run does not make an earlier boarding possible.
    expect(ride({ 'L1-1': { stops: at([-300, -300, -300, -300]) } }, hm(8, 11))?.tripId).toBe('L1-2');
  });

  it('ignores updates for another service date', () => {
    const leg = ride({ 'L1-0': { start: '20261208', cancelled: true, stops: [] } });
    expect(leg?.tripId).toBe('L1-0');
    expect(ride({ 'L1-0': { start: '20261207', cancelled: true, stops: [] } })?.tripId).toBe('L1-1');
  });

  it('matches trips by realtime id when compiled ids carry a feed prefix', () => {
    const table = timetable();
    for (const trip of table.patterns[0]!.trips) trip.tripId = `sydneytrains:${trip.tripId}`;
    const engine = new TransitEngine(table);
    const [journey] = engine.plan({ origin: A, destination: D, date: DATE, departAt: hm(7, 55), live: { 'L1-0': { cancelled: true, stops: [] } } });
    expect((journey!.legs.find((l) => l.kind === 'transit') as TransitLeg).tripId).toBe('sydneytrains:L1-1');
  });

  it('finds nothing rather than an impossible journey when every run is cancelled', () => {
    const live: LiveOverlay = {};
    for (let i = 0; i < 6; i++) live[`L1-${i}`] = { cancelled: true, stops: [] };
    expect(ride(live)).toBeUndefined();
  });
});

describe('perPositionDelays', () => {
  const ids = ['A', 'B', 'C', 'D'];

  it('carries a delay forward until the next report', () => {
    const out = perPositionDelays({ stops: [['A', 0, 60, 0], ['C', 180, 120, 0]] }, ids);
    expect(out.dep).toEqual([60, 60, 120, 120]);
    expect(out.arr).toEqual([0, 60, 180, 120]);
  });

  it('uses the trip delay, then the first known delay, before the first listed stop', () => {
    expect(perPositionDelays({ delay: 30, stops: [['C', null, null, 2]] }, ids).dep).toEqual([30, 30, 30, 30]);
    expect(perPositionDelays({ stops: [['C', 90, 90, 0]] }, ids).dep).toEqual([90, 90, 90, 90]);
    expect(perPositionDelays({ stops: [] }, ids).dep).toEqual([0, 0, 0, 0]);
  });

  it('flags skipped stops and handles a stop that appears twice in a pattern', () => {
    const out = perPositionDelays({ stops: [['A', 0, 0, 0], ['B', 60, 60, 1], ['A', 300, 300, 0]] }, ['A', 'B', 'A']);
    expect(out.skipped).toEqual([false, true, false]);
    expect(out.dep).toEqual([0, 60, 300]);
  });
});
