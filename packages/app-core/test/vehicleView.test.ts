import { describe, expect, it } from 'vitest';
import type { LiveVehicle } from '@transit/realtime';
import { ageText, buildVehicleView, carIdsFromVehicleId, isSymmetric, noteContextFor, orderedCars } from '../src/vehicleView';

const NOW = 1_800_000_000_000;
const fix = (agoSec: number): number => NOW / 1000 - agoSec;
const cars = (n: number, extra: (i: number) => object = () => ({})) => Array.from({ length: n }, (_, i) => ({ order: i + 1, position: i + 1, ...extra(i) }));
const train = (over: Partial<LiveVehicle> = {}): LiveVehicle => ({ vehicleId: '6795.9563', label: '14:24 A to B', model: 'A', position: { lat: -33.8, lon: 151.2 }, fixTimeSec: fix(12), occupancy: 'few_seats', consist: cars(8), ...over });

describe('buildVehicleView: position', () => {
  it('says how old the fix is and draws a fresh one', () => {
    const v = buildVehicleView({ mode: 'bus', vehicle: { position: { lat: 0, lon: 0 }, fixTimeSec: fix(12) }, nowMs: NOW });
    expect(v.position).toEqual({ text: 'Position 12 s ago.', ageSec: 12, drawable: true });
  });
  it('adds the signal caveat for trains only', () => {
    expect(buildVehicleView({ mode: 'rail', vehicle: train(), nowMs: NOW }).position.text).toMatch(/signal/);
    expect(buildVehicleView({ mode: 'metro', vehicle: train(), nowMs: NOW }).position.text).not.toMatch(/signal/);
  });
  it('does not draw a stale fix, or one with no time, or no position', () => {
    expect(buildVehicleView({ mode: 'rail', vehicle: train({ fixTimeSec: fix(601) }), nowMs: NOW }).position).toMatchObject({ drawable: false, ageSec: 601 });
    expect(buildVehicleView({ mode: 'rail', vehicle: train({ fixTimeSec: fix(600) }), nowMs: NOW }).position.drawable).toBe(true);
    expect(buildVehicleView({ mode: 'rail', vehicle: train({ fixTimeSec: undefined }), nowMs: NOW }).position).toMatchObject({ drawable: false, text: expect.stringMatching(/unknown/) });
    expect(buildVehicleView({ mode: 'rail', vehicle: train({ position: undefined }), nowMs: NOW }).position.drawable).toBe(false);
  });
  it('says so when the feed has no vehicle', () => {
    const v = buildVehicleView({ mode: 'rail', vehicle: undefined, nowMs: NOW });
    expect(v).toMatchObject({ present: false, headline: 'Vehicle not assigned yet', consist: [] });
    expect(v.position.drawable).toBe(false);
  });
  it('writes ages in words', () => {
    expect([ageText(5), ageText(90), ageText(7200)]).toEqual(['5 s ago', '2 min ago', '2 h ago']);
  });
});

describe('buildVehicleView: class, set and occupancy', () => {
  it('maps a Sydney Trains set type letter to its class, and says nothing for an unknown letter', () => {
    expect(buildVehicleView({ mode: 'rail', vehicle: train({ model: 'A' }), nowMs: NOW })).toMatchObject({ headline: 'Waratah (A set)', fleet: { found: true } });
    const unknown = buildVehicleView({ mode: 'rail', vehicle: train({ model: 'Z' }), nowMs: NOW });
    expect(unknown.fleet).toEqual({ found: false, message: 'no fleet details for this set type' });
    expect(unknown.headline).toBe('Z');
  });
  it('shows whole-vehicle occupancy in words, and nothing when the feed said nothing', () => {
    expect(buildVehicleView({ mode: 'rail', vehicle: train(), nowMs: NOW }).occupancyText).toBe('Few seats available');
    expect(buildVehicleView({ mode: 'rail', vehicle: train({ occupancy: undefined }), nowMs: NOW }).occupancyText).toBeUndefined();
  });
  it('takes the set number from the feed on Metro and CBD light rail, not on Sydney Trains', () => {
    expect(buildVehicleView({ mode: 'metro', vehicle: { vehicleId: 'rs012' }, nowMs: NOW }).setNumber).toEqual({ value: 'RS 012', source: 'feed' });
    expect(buildVehicleView({ mode: 'tram', vehicle: { label: 'X02' }, nowMs: NOW }).setNumber).toEqual({ value: 'X 02', source: 'feed' });
    const t = buildVehicleView({ mode: 'rail', vehicle: train(), nowMs: NOW });
    expect(t.setNumber).toBeUndefined();
    expect(t.setNumberHint).toMatch(/Type it/);
  });
  it('a typed set number wins and is marked as typed', () => {
    expect(buildVehicleView({ mode: 'rail', vehicle: train(), nowMs: NOW, typedSetNumber: ' a12 ' }).setNumber).toEqual({ value: 'A 12', source: 'typed by you' });
    expect(buildVehicleView({ mode: 'metro', vehicle: { vehicleId: 'RS012' }, nowMs: NOW, typedSetNumber: 'RS013' }).setNumber).toEqual({ value: 'RS 013', source: 'typed by you' });
    expect(buildVehicleView({ mode: 'rail', vehicle: undefined, nowMs: NOW, typedSetNumber: 'T45' }).setNumber?.value).toBe('T 45');
  });
});

describe('buildVehicleView: consist', () => {
  it('lists cars in the feed order with per-car occupancy and no front', () => {
    const v = buildVehicleView({ mode: 'rail', vehicle: train({ consist: cars(8, (i) => (i === 5 ? { occupancy: 'empty' } : {})) }), nowMs: NOW });
    expect(v.consist).toHaveLength(8);
    expect(v.consist[5]).toMatchObject({ label: 'Car 6', occupancy: 'empty', occupancyText: 'Empty' });
    expect(v.consist[0]!.occupancyText).toBeUndefined();
    expect(v.layoutNote).toMatch(/not confirmed/);
  });
  it('gives Waratah A cars their types because its eight-car order reads the same from both ends', () => {
    const v = buildVehicleView({ mode: 'rail', vehicle: train(), nowMs: NOW });
    expect(isSymmetric(['a', 'b', 'a'])).toBe(true);
    expect(v.consist[0]).toMatchObject({ typeSource: 'set type' });
    expect(v.consist[0]!.typeName).toMatch(/driving/i);
  });
  it('does not guess car types when the count differs from the formation, or the class has no formation', () => {
    expect(buildVehicleView({ mode: 'rail', vehicle: train({ consist: cars(4) }), nowMs: NOW }).consist.every((c) => c.typeName === undefined)).toBe(true);
    expect(buildVehicleView({ mode: 'rail', vehicle: train({ model: 'T' }), nowMs: NOW }).consist.every((c) => c.typeName === undefined)).toBe(true);
    expect(isSymmetric(['a', 'b'])).toBe(false);
    expect(isSymmetric([])).toBe(false);
  });
  it('shows facilities only when sent, naming the feed as the source, and never a "no"', () => {
    const v = buildVehicleView({
      mode: 'metro', vehicle: { model: 'Alstom Metropolis', consist: [
        { order: 1, position: 0, name: 'DTC1', quiet: false, toilet: 'none', luggage: false },
        { order: 2, position: 0, name: 'MPC1', quiet: true, toilet: 'accessible', luggage: true },
      ] }, nowMs: NOW,
    });
    expect(v.consist[0]).toMatchObject({ label: 'DTC1', typeName: 'DTC1', typeSource: 'feed', facilities: [] });
    expect(v.consist[1]!.facilities).toEqual([
      { text: 'Quiet carriage', source: 'feed' }, { text: 'Accessible toilet', source: 'feed' }, { text: 'Luggage rack', source: 'feed' },
    ]);
  });
  it('labels Metro cars by name when position is 0 for every car', () => {
    const v = buildVehicleView({ mode: 'metro', vehicle: { consist: [{ order: 1, position: 0 }, { order: 2, position: 0 }] }, nowMs: NOW });
    expect(v.consist.map((c) => c.label)).toEqual(['Car 1', 'Car 2']);
  });
});

describe('noteContextFor', () => {
  it('gives notes the class, the set, the route, the stops and the car count', () => {
    const vehicle = train();
    const view = buildVehicleView({ mode: 'rail', vehicle, nowMs: NOW, typedSetNumber: 'A12' });
    expect(noteContextFor(view, vehicle, { routeId: 'T1', stopIds: ['200060', '207210'] })).toEqual({
      vehicleId: '6795.9563', setNumber: 'A 12', classId: 'waratah-a', routeId: 'T1', stopIds: ['200060', '207210'], carCount: 8,
    });
  });
  it('falls back to the feed model string when the class is unknown, and omits what is missing', () => {
    const vehicle: LiveVehicle = { model: 'Mystery' };
    const view = buildVehicleView({ mode: 'bus', vehicle, nowMs: NOW });
    expect(noteContextFor(view, vehicle, {})).toEqual({ model: 'Mystery' });
  });
});

describe('car order', () => {
  it('sorts cars by position_in_consist when the feed lists them out of order', () => {
    const shuffled = [3, 1, 4, 2, 8, 6, 5, 7].map((p) => ({ order: p, position: p, ...(p === 6 ? { occupancy: 'empty' as const } : {}) }));
    const v = buildVehicleView({ mode: 'rail', vehicle: train({ consist: shuffled.map((c, i) => ({ ...c, order: i + 1 })) }), nowMs: NOW });
    expect(v.consist.map((c) => c.label)).toEqual(['Car 1', 'Car 2', 'Car 3', 'Car 4', 'Car 5', 'Car 6', 'Car 7', 'Car 8']);
    expect(v.consist[5]).toMatchObject({ label: 'Car 6', occupancy: 'empty' });
  });
  it('keeps the list order when positions are all zero, missing or repeated', () => {
    const zero = [{ order: 1, position: 0, name: 'DTC1' }, { order: 2, position: 0, name: 'MPC1' }];
    expect(orderedCars(zero).map((c) => c.name)).toEqual(['DTC1', 'MPC1']);
    expect(orderedCars([{ order: 1, position: 2 }, { order: 2, position: 2 }]).map((c) => c.order)).toEqual([1, 2]);
    expect(orderedCars([{ order: 1, position: 2 }, { order: 2 }]).map((c) => c.order)).toEqual([1, 2]);
    expect(orderedCars([])).toEqual([]);
  });
});

describe('car ids in a Sydney Trains vehicle id', () => {
  it('splits a dotted id and checks the count against the car list', () => {
    expect(carIdsFromVehicleId('1734.9713.3616.7286')).toEqual(['1734', '9713', '3616', '7286']);
    expect(carIdsFromVehicleId('WOLL-440-435')).toBeUndefined();
    expect(carIdsFromVehicleId('RS012')).toBeUndefined();
    expect(carIdsFromVehicleId(undefined)).toBeUndefined();
    const consist = [1, 2, 3, 4].map((order) => ({ order, position: order }));
    const view = buildVehicleView({ mode: 'rail', vehicle: { vehicleId: '1.2.3.4', consist }, nowMs: 0 });
    expect(view.carIds).toEqual({ ids: ['1', '2', '3', '4'], matchesConsist: true });
    expect(buildVehicleView({ mode: 'metro', vehicle: { vehicleId: '1.2.3.4' }, nowMs: 0 }).carIds).toBeUndefined();
  });
});

