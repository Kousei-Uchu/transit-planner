import { describe, expect, it } from 'vitest';
import type { Journey, TransitLeg } from '@transit/engine';
import type { VehiclesResponse } from '@transit/realtime';
import { journeyVehicles, vehicleLegs, vehicleMarkers } from '../src';

const NOW = 1_800_000_000_000;
const place = (name: string, stopId: string) => ({ name, lat: -33.87, lon: 151.2, stopId });
const leg = (over: Partial<TransitLeg> = {}): TransitLeg => ({
  kind: 'transit', routeId: 'sydneytrains:T1', routeShortName: 'T1', mode: 'rail', tripId: 'sydneytrains:51AF.959.152.4.A.4.92907221', patternIndex: 0,
  from: place('Central', 'sydneytrains:200060'), to: place('Redfern', 'sydneytrains:201510'), departSec: 100, arriveSec: 400,
  stops: [place('Central', 'sydneytrains:200060'), place('Redfern', 'sydneytrains:201510')], status: 'scheduled', ...over,
} as TransitLeg);
const journey = (legs: Journey['legs']): Journey => ({ legs, departSec: 100, arriveSec: 400, durationSec: 300, transfers: 0 } as unknown as Journey);
const response = (vehicles: VehiclesResponse['vehicles']): VehiclesResponse => ({ v: 1, fetchedAtMs: NOW, feeds: [], vehicles });
const walk = { kind: 'walk' } as unknown as Journey['legs'][number];

describe('journeyVehicles', () => {
  it('only transit legs of a real mode can have a vehicle', () => {
    const j = journey([walk, leg(), leg({ mode: 'other' })]);
    expect(vehicleLegs(j).map((l) => l.legIndex)).toEqual([1]);
    expect(vehicleLegs(null)).toEqual([]);
  });

  it('matches a vehicle by trip id with the feed prefix removed', () => {
    const j = journey([leg()]);
    const r = response({ '51AF.959.152.4.A.4.92907221': { model: 'A', vehicleId: '6795.9563', position: { lat: -33.9, lon: 151.2 }, fixTimeSec: NOW / 1000 - 20 } });
    const [lv] = journeyVehicles(j, r, NOW);
    expect(lv!.tripKey).toBe('51AF.959.152.4.A.4.92907221');
    expect(lv!.view.present).toBe(true);
    expect(lv!.view.position.drawable).toBe(true);
    expect(lv!.context).toMatchObject({ vehicleId: '6795.9563', classId: 'waratah-a', routeId: 'T1', stopIds: ['200060', '201510'] });
  });

  it('says the vehicle is not assigned when the response has none, and still offers route and stop notes', () => {
    const [lv] = journeyVehicles(journey([leg()]), response({}), NOW);
    expect(lv!.view.present).toBe(false);
    expect(lv!.view.headline).toMatch(/not assigned/i);
    expect(lv!.context).toEqual({ routeId: 'T1', stopIds: ['200060', '201510'] });
    expect(journeyVehicles(journey([leg()]), null, NOW)[0]!.view.present).toBe(false);
  });

  it('applies a typed set number to the trip it was typed for only', () => {
    const j = journey([leg(), leg({ tripId: 'sydneytrains:OTHER', routeShortName: 'T2' })]);
    const out = journeyVehicles(j, response({}), NOW, { '51AF.959.152.4.A.4.92907221': 't45' });
    expect(out[0]!.view.setNumber).toEqual({ value: 'T 45', source: 'typed by you' });
    expect(out[0]!.context.setNumber).toBe('T 45');
    expect(out[1]!.view.setNumber).toBeUndefined();
  });

  it('draws only fresh positions', () => {
    const r = response({
      FRESH: { position: { lat: -33.9, lon: 151.1, bearing: 90 }, fixTimeSec: NOW / 1000 - 30 },
      STALE: { position: { lat: -33.8, lon: 151.0 }, fixTimeSec: NOW / 1000 - 4 * 3600 },
      NOTIME: { position: { lat: -33.7, lon: 151.0 } },
    });
    const j = journey([leg({ tripId: 'x:FRESH' }), leg({ tripId: 'x:STALE' }), leg({ tripId: 'x:NOTIME' })]);
    const markers = vehicleMarkers(journeyVehicles(j, r, NOW));
    expect(markers).toHaveLength(1);
    expect(markers[0]).toMatchObject({ legIndex: 0, lat: -33.9, lon: 151.1, bearing: 90 });
  });
});
