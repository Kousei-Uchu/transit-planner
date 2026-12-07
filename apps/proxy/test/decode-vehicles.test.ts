import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decodeVehiclePositions } from '../src/decode-vehicles';
import { surveyVehicleFeed } from '../src/vehicle-survey';

// Written with the real TfNSW proto build (fixtures/make-vehicles-1007-fixture.py), so this checks our schema's field numbers,
// including the 1007 extensions, against TfNSW's own definition.
const sample = new Uint8Array(readFileSync(new URL('./fixtures/sample-vehicles-1007.pb', import.meta.url)));
const T0 = 1796601600;

describe('decodeVehiclePositions', () => {
  const decoded = decodeVehiclePositions(sample);
  const byTrip = (id: string) => decoded.vehicles.get(id);

  it('reads the header time and counts', () => {
    expect(decoded.feedTimeMs).toBe(T0 * 1000);
    expect(decoded.stats).toEqual({ entities: 8, vehicles: 6, noTripId: 1, duplicates: 0 }); // the deleted and trip-update entities are not vehicles
    expect([...decoded.vehicles.keys()]).toEqual(['139K.959.152.12.A.8.92903875', '0273-001-125-006:1000', 'D1.TEST', '2287482', 'NonTimetabled.S896']);
  });

  it('reads a Sydney Trains vehicle: set letter, per-car position and occupancy, no names or flags', () => {
    const v = byTrip('139K.959.152.12.A.8.92903875');
    expect(v).toMatchObject({ vehicleId: '1484.8388.8413.8054', label: '12:54 Central Station to Rhodes Station ', model: 'A', airConditioned: true, wheelchair: 1, fixTimeSec: T0 - 20, currentStopId: '2000001', occupancy: 'many_seats' });
    expect(v?.position).toEqual({ lat: -33.87, lon: 151.2, bearing: 90, speedMps: 12.5, trackDirection: 'down' });
    expect(v?.consist).toHaveLength(8);
    expect(v?.consist?.[0]).toEqual({ order: 1, position: 1, occupancy: 'many_seats' });
    expect(v?.consist?.[5]).toEqual({ order: 6, position: 6, occupancy: 'standing_room' });
    expect(v?.consist?.some((c) => 'quiet' in c || 'toilet' in c || 'luggage' in c || 'name' in c)).toBe(false);
  });

  it('reads Metro: car type names, position 0, and flags that were explicitly sent as false or none', () => {
    const v = byTrip('0273-001-125-006:1000');
    expect(v?.model).toBe('Alstom Metropolis');
    expect(v?.consist?.map((c) => c.name)).toEqual(['DTC1', 'MPC1', 'MC1', 'MC2', 'MPC2', 'DTC2']);
    expect(v?.consist?.[2]).toEqual({ order: 3, position: 0, name: 'MC1', occupancy: 'many_seats', quiet: false, toilet: 'none', luggage: false });
    expect(v?.position?.trackDirection).toBeUndefined();
  });

  it('reads per-car flags when they are set', () => {
    const car = byTrip('D1.TEST')?.consist?.[0];
    expect(car).toEqual({ order: 1, position: 2, name: 'B', quiet: true, toilet: 'accessible', luggage: true });
  });

  it('reads a bus with a model string and no consist', () => {
    const v = byTrip('2287482');
    expect(v?.model).toBe('Custom Denning~ELEMENT2P1~Custom Bus~ELE');
    expect(v?.wheelchair).toBe(0);
    expect(v?.consist).toBeUndefined();
    expect(v?.occupancy).toBeUndefined();
  });

  it('treats a timestamp of 0 as no fix time', () => {
    expect(byTrip('NonTimetabled.S896')?.fixTimeSec).toBeUndefined();
    expect(byTrip('NonTimetabled.S896')?.label).toBeUndefined();
  });

  it('rejects garbage', () => {
    expect(() => decodeVehiclePositions(new Uint8Array([1, 2, 3, 4, 5]))).toThrow();
  });
});

describe('check-vehicles survey against the real-proto fixture', () => {
  // The survey was built on inferred field numbers; this is the check that its reading of the real proto agrees.
  const s = surveyVehicleFeed(sample);
  it('sees the consists, descriptor fields and track direction at the numbers the proto gives', () => {
    expect(s.withConsist).toBe(3);
    expect(s.carriageFields.map((f) => f.num)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(s.tfnswDescriptor.map((f) => f.num)).toEqual([1, 2, 3]);
    expect(s.trackDirection).toEqual({ '1': 1 });
    expect(s.zeroTimestamp).toBe(1);
    expect(s.otherFields).toEqual({});
  });
});
