import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Journey, Place, TransitLeg } from '@transit/engine';
import { alertsForJourney, fetchAlerts } from '@transit/realtime';
import { handleAlerts } from '../src/alerts';
import { createDeps } from '../src/handler';

// The whole path with no network: a protobuf written by Google's bindings, decoded and filtered by the proxy handler,
// fetched and parsed by the app's client, matched against journeys. "Now" is 11:00 in Sydney on 7 December 2026.
const sample = new Uint8Array(readFileSync(new URL('./fixtures/sample-alerts.pb', import.meta.url)));
const place = (id: string): Place => ({ name: id, lat: 0, lon: 0, stopId: `f:${id}` });
const leg = (tripId: string, routeId: string, mode: TransitLeg['mode'], stops: string[]): TransitLeg => ({
  kind: 'transit', routeId: `f:${routeId}`, routeShortName: routeId, mode, tripId: `f:${tripId}`, patternIndex: 0,
  from: place(stops[0] as string), to: place(stops[stops.length - 1] as string), departSec: 39600, arriveSec: 40800, stops: stops.map(place), status: 'scheduled',
});
const journey = (l: TransitLeg): Journey => ({
  legs: [l], departSec: l.departSec, arriveSec: l.arriveSec, durationSec: 1200, transfers: 0, walkSec: 0, walkM: 0, status: 'scheduled',
  arrivalRange: { optimisticSec: l.arriveSec, expectedSec: l.arriveSec, conservativeSec: l.arriveSec },
});

describe('alerts, end to end', () => {
  const deps = createDeps(async () => sample, {}, () => 1796601600_000 + 1000);
  const fetchImpl = (async (url: string) => handleAlerts(new Request(url), deps)) as unknown as typeof fetch;
  const load = () => fetchAlerts('https://proxy.example/api/alerts', { fetchImpl });

  it('finds the trip, route and rail-wide alerts for a train on R1', async () => {
    const { alerts } = await load();
    const out = alertsForJourney(journey(leg('T1', 'R1', 'rail', ['S1', 'S2'])), alerts, '2026-12-07');
    expect(out.matched.map((m) => [m.alert.id, m.reason])).toEqual([['a7', 'trip'], ['a1', 'route'], ['a4', 'mode']]);
    expect(out.matched.find((m) => m.alert.id === 'a1')?.alert).toMatchObject({ header: 'Detour on R1', url: 'https://transport.example/a1' });
  });

  it('finds a no-service alert for a bus that boards at the closed stop', async () => {
    const { alerts } = await load();
    const out = alertsForJourney(journey(leg('B1', 'R2', 'bus', ['S9', 'S10'])), alerts, '2026-12-07');
    expect(out.matched.map((m) => m.alert.id)).toEqual(['a2']);
    expect(out.severity).toBe('bad');
  });

  it('shows nothing for a journey the alerts do not touch, and nothing the proxy filtered out', async () => {
    const { alerts } = await load();
    expect(alertsForJourney(journey(leg('F1', 'F1', 'ferry', ['W1', 'W2'])), alerts, '2026-12-07').matched).toEqual([]);
    // a3 (lift at S2) starts in five days and a5 has expired, so neither reaches the app, even for a rider using S2 on R1
    expect(alerts.map((a) => a.id)).not.toContain('a3');
    expect(alerts.map((a) => a.id)).not.toContain('a5');
  });
});
