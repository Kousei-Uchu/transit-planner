import { describe, expect, it } from 'vitest';
import type { Timetable } from '@transit/engine';
import type { LiveVehicle } from '@transit/realtime';
import { bearingText, fleetClassName, buildDataIndex, findTrip, fixAgeText, searchVehicles, speedText, summariseVehicles, vehicleRow, vehicleRows } from '../src';

const H = 3600;
const tt: Timetable = {
  formatVersion: 1, generatedAt: '2026-12-07T00:00:00Z',
  stops: [
    { id: 'sydneytrains:P1', name: 'Alpha Station, Platform 1', lat: -33.9, lon: 151.1, parent: 'sydneytrains:ALPHA' },
    { id: 'sydneytrains:B', name: 'Beta Station', lat: -33.91, lon: 151.12 },
    { id: 'sydneytrains:C', name: 'Gamma Station', lat: -33.92, lon: 151.14 },
    { id: 'buses:D', name: 'Alpha Rd near Beta St', lat: -33.9, lon: 151.1 },
  ],
  routes: [
    { id: 'sydneytrains:T1', shortName: 'T1', longName: 'North Shore Line', mode: 'rail' },
    { id: 'sydneytrains:T10', shortName: 'T10', longName: 'Other Line', mode: 'rail' },
    { id: 'buses:100', shortName: '100', longName: 'Alpha to Beta', mode: 'bus' },
  ],
  patterns: [
    { routeIndex: 0, stops: [0, 1, 2], trips: [{ tripId: 'sydneytrains:RUN1', serviceIndex: 0, arr: [8 * H, 8 * H + 600, 8 * H + 1200], dep: [8 * H, 8 * H + 660, 8 * H + 1200] }] },
    { routeIndex: 1, stops: [0, 2], trips: [{ tripId: 'sydneytrains:RUN10', serviceIndex: 0, arr: [9 * H, 9 * H + 900], dep: [9 * H, 9 * H + 900] }] },
    { routeIndex: 2, stops: [3, 1], trips: [{ tripId: 'buses:B1', serviceIndex: 0, arr: [8 * H, 8 * H + 900], dep: [8 * H, 8 * H + 900] }] },
  ],
  services: [{ id: 'daily', weekdays: [true, true, true, true, true, true, true], startDate: 20260101, endDate: 20261231, added: [], removed: [] }],
};
const index = buildDataIndex(tt);
const NOW = 1_800_000_000_000;
const sec = NOW / 1000;

const vehicles: Record<string, LiveVehicle> = {
  RUN10: { vehicleId: 'opaque-2', model: 'A', feed: 'sydneytrains', position: { lat: -33.9, lon: 151.1 }, fixTimeSec: sec - 30, occupancy: 'few_seats', consist: [{ order: 1 }, { order: 2 }] },
  RUN1: { vehicleId: 'opaque-1', label: '8:00 Alpha to Gamma', model: 'A', feed: 'sydneytrains', position: { lat: -33.91, lon: 151.12, bearing: 95, speedMps: 20 }, fixTimeSec: sec - 3000, currentStopId: 'B', occupancy: 'many_seats' },
  B1: { label: '1047', model: 'Custom Bus', feed: 'buses', position: { lat: -33.9, lon: 151.1 }, fixTimeSec: sec - 5 },
  UNKNOWN9: { vehicleId: 'x9', label: 'Mystery', feed: 'nswtrains' },
};

describe('vehicleRow', () => {
  it('joins a vehicle with its route, destination, current stop and fix age', () => {
    const row = vehicleRow(index, 'RUN1', vehicles.RUN1 as LiveVehicle, NOW);
    expect(row).toMatchObject({ matched: true, mode: 'rail', routeShort: 'T1', routeLong: 'North Shore Line', headsign: 'Gamma Station', stopName: 'Beta Station', hasPosition: true, ageSec: 3000, stale: true, name: '8:00 Alpha to Gamma' });
  });

  it('keeps a vehicle whose trip is not in the timetable, taking its mode from the feed', () => {
    const row = vehicleRow(index, 'UNKNOWN9', vehicles.UNKNOWN9 as LiveVehicle, NOW);
    expect(row).toMatchObject({ matched: false, mode: 'rail', routeShort: '', headsign: '', hasPosition: false, ageSec: undefined, stale: false, name: 'Mystery' });
    expect(row.route).toBeUndefined();
  });

  it('names a vehicle by label, then vehicle id, then trip id', () => {
    expect(vehicleRow(index, 'T', { vehicleId: 'v' }, NOW).name).toBe('v');
    expect(vehicleRow(index, 'T', {}, NOW).name).toBe('T');
  });

  it('does not call a vehicle with no timestamp stale', () => {
    expect(vehicleRow(index, 'B1', { label: 'x' }, NOW).stale).toBe(false);
  });
});

describe('vehicleRows and searchVehicles', () => {
  const rows = vehicleRows(index, vehicles, NOW);

  it('orders by mode, then route in natural order (T1 before T10), with runs the timetable does not know last', () => {
    expect(rows.map((r) => r.tripId)).toEqual(['RUN1', 'RUN10', 'UNKNOWN9', 'B1']);
  });

  it('finds vehicles by every word across label, ids, model, route, destination and stop', () => {
    expect(searchVehicles(rows, { q: 'gamma' }).map((r) => r.tripId)).toEqual(['RUN1', 'RUN10']);
    expect(searchVehicles(rows, { q: 'gamma north' }).map((r) => r.tripId)).toEqual(['RUN1']);
    expect(searchVehicles(rows, { q: 't10' }).map((r) => r.tripId)).toEqual(['RUN10']);
    expect(searchVehicles(rows, { q: 'beta station' }).map((r) => r.tripId)).toEqual(['RUN1', 'B1']); // the bus ends there; the train is at it
    expect(searchVehicles(rows, { q: '1047' }).map((r) => r.tripId)).toEqual(['B1']);
    expect(searchVehicles(rows, { q: 'opaque nothing' })).toEqual([]);
  });

  it('filters by mode, hides stale fixes on request, and honours a limit', () => {
    expect(searchVehicles(rows, { mode: 'bus' }).map((r) => r.tripId)).toEqual(['B1']);
    expect(searchVehicles(rows, { mode: 'rail', hideStale: true }).map((r) => r.tripId)).toEqual(['RUN10', 'UNKNOWN9']);
    expect(searchVehicles(rows, { limit: 2 })).toHaveLength(2);
    expect(searchVehicles(rows)).toHaveLength(4);
  });
});

describe('summariseVehicles', () => {
  it('counts by mode, model and occupancy, and what has a position, a consist or a timetable match', () => {
    const s = summariseVehicles(vehicleRows(index, vehicles, NOW));
    expect(s).toMatchObject({ total: 4, withPosition: 3, stale: 1, withConsist: 1, matched: 3 });
    expect(s.byMode).toEqual([{ mode: 'rail', count: 3 }, { mode: 'bus', count: 1 }]);
    expect(s.byModel).toEqual([{ model: 'A', count: 2 }, { model: 'Custom Bus', count: 1 }]);
    expect(s.byOccupancy.map((o) => [o.level, o.count])).toEqual([['many_seats', 1], ['few_seats', 1], ['none', 2]]);
    expect(s.byOccupancy[2]?.text).toBe('Not reported');
  });

  it('splits who reports occupancy by feed', () => {
    const rows = vehicleRows(index, {
      a: { feed: 'sydneytrains', occupancy: 'many_seats', fixTimeSec: NOW / 1000 },
      b: { feed: 'sydneytrains' },
      c: { feed: 'ferries-sydney' },
      d: { feed: 'ferries-sydney', fixTimeSec: 1 },
    }, NOW);
    const s = summariseVehicles(rows);
    expect(s.occupancyByFeed).toEqual([
      { feed: 'sydneytrains', reporting: 1, notReporting: 1, stale: 0 },
      { feed: 'ferries-sydney', reporting: 0, notReporting: 2, stale: 1 },
    ]);
  });

  it('is empty and safe with no vehicles', () => {
    expect(summariseVehicles([])).toMatchObject({ total: 0, byMode: [], byModel: [], byOccupancy: [] });
  });
});

describe('trip ids that contain a colon', () => {
  const withMetro = buildDataIndex({
    ...tt,
    routes: [...tt.routes, { id: 'metro:M1', shortName: 'M1', longName: 'Metro North West', mode: 'metro' }],
    patterns: [...tt.patterns, { routeIndex: 3, stops: [0, 1], trips: [{ tripId: 'metro:0273-001-125-006:1000', serviceIndex: 0, arr: [8 * H, 8 * H + 600], dep: [8 * H, 8 * H + 600] }] }],
  });
  it('finds the run by the realtime id as the feed sends it, and by the prefixed id', () => {
    expect(findTrip(withMetro, '0273-001-125-006:1000')).toBeDefined();
    expect(findTrip(withMetro, 'metro:0273-001-125-006:1000')).toEqual(findTrip(withMetro, '0273-001-125-006:1000'));
    expect(findTrip(withMetro, '1000')).toBeUndefined();
  });
  it('joins such a vehicle to its route', () => {
    expect(vehicleRow(withMetro, '0273-001-125-006:1000', { vehicleId: '12', feed: 'metro' }, NOW)).toMatchObject({ matched: true, mode: 'metro', routeShort: 'M1' });
  });
});

describe('fleet class', () => {
  it('names the class from a set letter on a train, and is empty when nothing is known', () => {
    expect(fleetClassName('rail', 'A')).toBe('Waratah (A set)');
    expect(fleetClassName('rail', undefined)).toBe('');
    expect(fleetClassName('bus', 'Custom Bus')).toBe('');
  });
  it('lets a search find a vehicle by its class name', () => {
    const rows = vehicleRows(index, vehicles, NOW);
    expect(rows.find((r) => r.tripId === 'RUN1')?.className).toBe('Waratah (A set)');
    expect(searchVehicles(rows, { q: 'waratah' }).map((r) => r.tripId)).toEqual(['RUN1', 'RUN10']);
  });
});

describe('text helpers', () => {
  it('words the age of a fix', () => {
    expect([undefined, 5, 45, 200, 7200, 20000].map(fixAgeText)).toEqual(['', 'just now', '45 s ago', '3 min ago', '2 h ago', '6 h ago']);
  });
  it('gives speed in km/h and a bearing as a compass point', () => {
    expect(speedText(20)).toBe('72 km/h');
    expect(speedText(undefined)).toBe('');
    expect([0, 95, 181, 359, -90, undefined].map(bearingText)).toEqual(['N', 'E', 'S', 'N', 'W', '']);
  });
});
