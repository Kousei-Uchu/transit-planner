import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TransitEngine, type Timetable, type TransitLeg } from '@transit/engine';
import { applyLive, fetchLive, journeyLiveNote } from '@transit/realtime';
import { createDeps, handleDelays } from '../src/handler';

/**
 * Engine -> app request -> proxy (real protobuf decode) -> delays applied to the engine's own journey.
 * Checks the contract that matters: compiled ids carry a feed prefix, realtime ids do not, and they still meet.
 */
const sample = new Uint8Array(readFileSync(new URL('./fixtures/sample-trip-updates.pb', import.meta.url)));

const stops = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6'].map((id, i) => ({ id: `metro:${id}`, name: `Stop ${id}`, lat: -33.8 - i * 0.01, lon: 151.2 }));
const timetable: Timetable = {
  formatVersion: 1,
  generatedAt: 'test',
  stops,
  routes: [{ id: 'metro:M1', shortName: 'M1', longName: 'Metro', mode: 'metro' }],
  services: [{ id: 'metro:weekday', weekdays: [true, true, true, true, true, true, true], startDate: 20260101, endDate: 20271231, added: [], removed: [] }],
  patterns: [
    {
      routeIndex: 0,
      stops: [0, 1, 2, 3, 4, 5],
      trips: [{ tripId: 'metro:T1', serviceIndex: 0, arr: [36000, 36120, 36240, 36360, 36480, 36600], dep: [36000, 36120, 36240, 36360, 36480, 36600] }],
    },
  ],
};

describe('end to end', () => {
  const engine = new TransitEngine(timetable);
  const journeys = engine.plan({ origin: { lat: stops[0]!.lat, lon: stops[0]!.lon }, destination: { lat: stops[5]!.lat, lon: stops[5]!.lon }, date: '2026-12-07', departAt: 35800 });

  it('the engine finds the trip', () => {
    const leg = journeys[0]?.legs.find((l): l is TransitLeg => l.kind === 'transit');
    expect(leg?.tripId).toBe('metro:T1');
    expect(leg?.stops[0]?.stopId).toBe('metro:S1');
  });

  it('delays from a real protobuf feed land on the engine journey', async () => {
    const deps = createDeps(async () => sample, {}, () => 1_800_000_000_000);
    const fetchImpl = (async (url: string) => handleDelays(new Request(url), deps)) as unknown as typeof fetch;
    const response = await fetchLive('https://proxy.example/api/delays', journeys, '2026-12-07', { fetchImpl });
    expect(response?.trips.T1).toBeDefined();

    const live = applyLive(journeys[0]!, response!, '2026-12-07');
    const leg = live.legs.find((l): l is TransitLeg => l.kind === 'transit')!;
    // Fixture: S1 departs 90 s late; S6 arrives 45 s early.
    expect(leg.live).toMatchObject({ departDelaySec: 90, arriveDelaySec: -45, estimated: false, cancelled: false });
    expect(leg.live?.departSec).toBe(36090);
    expect(live.live?.coverage).toBe('full');
    expect(journeyLiveNote(live)).toMatch(/on time|min/);
  });
});
