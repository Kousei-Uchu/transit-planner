import { describe, expect, it } from 'vitest';
import { TransitEngine, type Journey, type JourneyQuery, type LiveTripUpdate, type Timetable, type TransitLeg } from '@transit/engine';
import { applyLive, mergeLive, replanDisrupted, replanQueryFor } from '../src';
import type { LiveResponse } from '../src';

// L1 runs A, B, C (08:00, 08:10, ... 4 minutes between stops). L2 runs C, E, F (08:12, 08:22, ...). Change at C.
const hm = (h: number, m: number): number => h * 3600 + m * 60;
const KM_LON = 0.011;
const KM_LAT = 0.009;
const stop = (id: string, dLat: number, dLon: number) => ({ id, name: `Stop ${id}`, lat: -33.8 + dLat, lon: 151 + dLon });
const trips = (prefix: string, firsts: number[], offsets: number[]) =>
  firsts.map((f, i) => ({ tripId: `${prefix}-${i}`, serviceIndex: 0, arr: offsets.map((o) => f + o), dep: offsets.map((o) => f + o) }));

function timetable(): Timetable {
  return {
    formatVersion: 1,
    generatedAt: '2026-12-07T00:00:00Z',
    stops: [stop('A', 0, 0), stop('B', 0, KM_LON), stop('C', 0, 2 * KM_LON), stop('E', KM_LAT, 2 * KM_LON), stop('F', 2 * KM_LAT, 2 * KM_LON)],
    routes: [
      { id: 'R1', shortName: 'L1', longName: 'Line 1', mode: 'rail' },
      { id: 'R2', shortName: 'L2', longName: 'Line 2', mode: 'rail' },
    ],
    services: [{ id: 'WK', weekdays: [true, true, true, true, true, true, true], startDate: 20260101, endDate: 20261231, added: [], removed: [] }],
    patterns: [
      { routeIndex: 0, stops: [0, 1, 2], trips: trips('L1', [hm(8, 0), hm(8, 10), hm(8, 20)], [0, 240, 480]) },
      { routeIndex: 1, stops: [2, 3, 4], trips: trips('L2', [hm(8, 12), hm(8, 22), hm(8, 32)], [0, 240, 480]) },
    ],
  };
}

const A = { lat: -33.8, lon: 151 };
const F = { lat: -33.8 + 2 * KM_LAT, lon: 151 + 2 * KM_LON };
const DATE = '2026-12-07';
const response = (tripsById: Record<string, LiveTripUpdate>, fetchedAtMs = 1000): LiveResponse => ({ v: 1, fetchedAtMs, feeds: [], trips: tripsById });
const lateAt = (stopIds: string[], delay: number): LiveTripUpdate => ({ stops: stopIds.map((id) => [id, delay, delay, 0] as const) as unknown as LiveTripUpdate['stops'] });

function planned(engine: TransitEngine): Journey {
  const [journey] = engine.plan({ origin: A, destination: F, date: DATE, departAt: hm(7, 58) });
  return journey as Journey;
}

describe('disruption detection', () => {
  const engine = new TransitEngine(timetable());

  it('reports nothing when the journey works', () => {
    const out = applyLive(planned(engine), response({ 'L1-0': lateAt(['A', 'B', 'C'], 0) }), DATE);
    expect(out.live?.disruption).toBeUndefined();
    expect(replanQueryFor(out, DATE)).toBeUndefined();
  });

  it('flags a missed connection and says where the traveller will be', () => {
    // L1-0 is 6 minutes late, reaching C at 08:14 after L2-0 left at 08:12.
    const out = applyLive(planned(engine), response({ 'L1-0': lateAt(['A', 'B', 'C'], 360) }), DATE);
    expect(out.live?.disruption).toMatchObject({ kind: 'missed', legIndex: 1, readyAtSec: hm(8, 14) });
    expect(out.live?.disruption?.from.stopId).toBe('C');
  });

  it('flags a cancelled first leg and plans from the origin', () => {
    const out = applyLive(planned(engine), response({ 'L1-0': { cancelled: true, stops: [] } }), DATE);
    expect(out.live?.disruption).toMatchObject({ kind: 'cancelled', legIndex: 0 });
    expect(out.live?.disruption?.readyAtSec).toBe(out.legs[0]!.departSec);
  });

  it('flags a cancelled second leg and plans from the change stop', () => {
    const out = applyLive(planned(engine), response({ 'L2-0': { cancelled: true, stops: [] } }), DATE);
    expect(out.live?.disruption).toMatchObject({ kind: 'cancelled', legIndex: 1, readyAtSec: hm(8, 8) });
    expect(out.live?.disruption?.from.stopId).toBe('C');
  });

  it('builds a query to the original destination', () => {
    const out = applyLive(planned(engine), response({ 'L2-0': { cancelled: true, stops: [] } }), DATE);
    const built = replanQueryFor(out, DATE)!;
    expect(built.query).toMatchObject({ date: DATE, departAt: hm(8, 8) });
    expect(built.query.destination.lat).toBeCloseTo(F.lat, 6);
  });
});

describe('replanDisrupted', () => {
  const engine = new TransitEngine(timetable());
  const ids = (j: Journey): string[] => j.legs.filter((l): l is TransitLeg => l.kind === 'transit').map((l) => l.tripId);

  it('finds the next connection after a missed one, with live times applied', async () => {
    const live = response({ 'L1-0': lateAt(['A', 'B', 'C'], 360) });
    const disrupted = applyLive(planned(engine), live, DATE);
    const queries: JourneyQuery[] = [];
    const result = await replanDisrupted({
      journey: disrupted,
      serviceDate: DATE,
      response: live,
      plan: (q) => { queries.push(q); return engine.plan(q); },
      fetchLive: async () => null,
    });
    expect(result?.disruption.kind).toBe('missed');
    expect(result?.journeys.length).toBeGreaterThan(0);
    expect(ids(result!.journeys[0]!)).toEqual(['L2-1']); // from C at 08:14, next L2 is 08:22
    expect(queries[0]!.departAt).toBe(hm(8, 14));
  });

  it('plans around a cancelled run', async () => {
    const live = response({ 'L2-0': { cancelled: true, stops: [] } });
    const disrupted = applyLive(planned(engine), live, DATE);
    const result = await replanDisrupted({ journey: disrupted, serviceDate: DATE, response: live, plan: (q) => engine.plan(q), fetchLive: async () => null });
    expect(ids(result!.journeys[0]!)).toEqual(['L2-1']);
    expect(result!.journeys[0]!.live?.disruption).toBeUndefined();
  });

  it('fetches live data for the alternatives and plans again when that changes the answer', async () => {
    // L2-1 turns out to be cancelled too. Only a fetch on the alternative can tell.
    const live = response({ 'L2-0': { cancelled: true, stops: [] } });
    const disrupted = applyLive(planned(engine), live, DATE);
    const asked: string[][] = [];
    const result = await replanDisrupted({
      journey: disrupted,
      serviceDate: DATE,
      response: live,
      plan: (q) => engine.plan(q),
      fetchLive: async (journeys) => {
        asked.push(journeys.flatMap(ids));
        return asked.length === 1 ? response({ 'L2-1': { cancelled: true, stops: [] } }, 2000) : null;
      },
    });
    // Pass 1 finds L2-1 and asks about it; pass 2 plans around its cancellation, finds L2-2 and asks about that, so the final list has live data.
    expect(asked).toEqual([['L2-1'], ['L2-2']]);
    expect(result!.passes).toBe(2);
    expect(ids(result!.journeys[0]!)).toEqual(['L2-2']);
    expect(result!.response?.trips['L2-0']?.cancelled).toBe(true); // earlier knowledge kept
    expect(result!.response?.fetchedAtMs).toBe(2000);
  });

  it('keeps timetable alternatives when the live fetch fails', async () => {
    const live = response({ 'L2-0': { cancelled: true, stops: [] } });
    const disrupted = applyLive(planned(engine), live, DATE);
    const result = await replanDisrupted({
      journey: disrupted, serviceDate: DATE, response: live, plan: (q) => engine.plan(q),
      fetchLive: async () => { throw new Error('offline'); },
    });
    expect(ids(result!.journeys[0]!)).toEqual(['L2-1']);
  });

  it('returns undefined for a journey with nothing wrong', async () => {
    const fine = applyLive(planned(engine), response({}), DATE);
    expect(await replanDisrupted({ journey: fine, serviceDate: DATE, response: null, plan: (q) => engine.plan(q), fetchLive: async () => null })).toBeUndefined();
  });
});

describe('mergeLive', () => {
  it('prefers newer trip data and keeps the rest', () => {
    const a = response({ x: { cancelled: true, stops: [] }, y: { delay: 10, stops: [] } }, 1000);
    const b = response({ x: { delay: 5, stops: [] } }, 2000);
    const merged = mergeLive(a, b)!;
    expect(merged.trips.x).toEqual({ delay: 5, stops: [] });
    expect(merged.trips.y).toEqual({ delay: 10, stops: [] });
    expect(merged.fetchedAtMs).toBe(2000);
    expect(mergeLive(null, b)).toBe(b);
    expect(mergeLive(a, null)).toBe(a);
  });
});
