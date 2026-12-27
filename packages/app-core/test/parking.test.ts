import { describe, expect, it } from 'vitest';
import { parkingOptions, parseCarPark } from '../src/parking';

const reply = (id: string, lat: string, taken: string | undefined) => ({
  facility_id: id, facility_name: `Park&Ride ${id}`, spots: '100', MessageDate: '2026-12-14T08:00:00',
  occupancy: taken === undefined ? {} : { total: taken },
  location: { suburb: 'Somewhere', latitude: lat, longitude: '151.0' },
});

describe('parking', () => {
  it('reads numbers sent as text and works out the free spaces', () => {
    expect(parseCarPark(reply('1', '-33.8', '40'))).toMatchObject({ lat: -33.8, spaces: 100, free: 60 });
    expect(parseCarPark(reply('1', '-33.8', '120'))!.free).toBe(0);
    expect(parseCarPark(reply('1', '-33.8', undefined))!.free).toBeUndefined();
    expect(parseCarPark({ facility_id: '2' })).toBeUndefined();
  });

  it('lists the car parks in reach, nearest first, full ones included', () => {
    const parks = [reply('far', '-33.9', '0'), reply('b', '-33.805', '100'), reply('a', '-33.801', undefined)].map((r) => parseCarPark(r)!);
    const out = parkingOptions(parks, { lat: -33.8, lon: 151 });
    expect(out.map((p) => [p.id, p.status])).toEqual([['a', 'Spaces not known'], ['b', 'Full']]);
    expect(out[0]!.walkMin).toBe(2);
  });
});
