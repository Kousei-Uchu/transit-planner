import { describe, expect, it } from 'vitest';
import type { LiveVehicle } from '@transit/realtime';
import { buildVehicleView, busModelText, noteContextFor, wheelchairText } from '../src/vehicleView';
import { noteTargets } from '../src/notes';

const NOW = 1_800_000_000_000;
const fix = (agoSec: number): number => NOW / 1000 - agoSec;
const bus = (over: Partial<LiveVehicle> = {}): LiveVehicle => ({
  vehicleId: '30061_837747_2443_575_1', label: '2443', model: 'Scania~L94~Custom Coaches~TBA', wheelchair: 1, airConditioned: true,
  position: { lat: -33.8, lon: 151.2 }, fixTimeSec: fix(8), occupancy: 'many_seats', ...over,
});

describe('busModelText', () => {
  it('reads make~model~body~variant, drops placeholders and keeps the order', () => {
    expect(busModelText('Scania~L94~Custom Coaches~TBA')).toEqual({ headline: 'Scania L94', detail: 'Custom Coaches' });
    expect(busModelText('Volvo~B8RLE~Volgren~CR228L')).toEqual({ headline: 'Volvo B8RLE', detail: 'Volgren, CR228L' });
  });
  it('returns a string with no tilde whole, and nothing for empty or all-placeholder strings', () => {
    expect(busModelText('Mercedes Citaro')).toEqual({ headline: 'Mercedes Citaro' });
    expect(busModelText(undefined)).toBeUndefined();
    expect(busModelText('  ')).toBeUndefined();
    expect(busModelText('TBA~~tba')).toBeUndefined();
  });
  it('keeps a lone make', () => {
    expect(busModelText('Scania~~~')).toEqual({ headline: 'Scania' });
  });
});

describe('wheelchairText: TfNSW sends a count of wheelchairs, not a yes or no', () => {
  it('writes the count, singular and plural', () => {
    expect(wheelchairText(1)).toBe('Room for 1 wheelchair');
    expect(wheelchairText(2)).toBe('Room for 2 wheelchairs');
  });
  it('says nothing for 0, missing, negative or fractional values', () => {
    for (const v of [0, undefined, -1, 1.5, Number.NaN]) expect(wheelchairText(v)).toBeUndefined();
  });
});

describe('buses', () => {
  const view = buildVehicleView({ mode: 'bus', routeShortName: '333', vehicle: bus(), nowMs: NOW });
  it('shows the model without the feed separators, the body maker, the fleet number and the wheelchair room', () => {
    expect(view.headline).toBe('Scania L94');
    expect(view.modelDetail).toBe('Custom Coaches');
    expect(view.identity).toEqual({ label: 'Fleet number', value: '2443', source: 'feed' });
    expect(view.wheelchairText).toBe('Room for 1 wheelchair');
    expect(view.airConditioning).toBe('Air conditioned');
    expect(view.occupancyText).toBe('Many seats available');
    expect(view.consist).toEqual([]);
    expect(view.setNumberHint).toBeUndefined();
  });
  it('keys vehicle notes on the fleet number, not on the feed id that changes from trip to trip', () => {
    expect(noteContextFor(view, bus(), {}).vehicleId).toBe('2443');
    const targets = noteTargets(noteContextFor(view, bus(), { routeId: 'R1' }));
    expect(targets.find((t) => t.scope === 'vehicle')).toMatchObject({ label: 'Vehicle 2443' });
  });
  it('offers no vehicle note when the bus sends no fleet number, and no identity line', () => {
    const noLabel = buildVehicleView({ mode: 'bus', vehicle: bus({ label: '' }), nowMs: NOW });
    expect(noLabel.identity).toBeUndefined();
    expect(noteContextFor(noLabel, bus({ label: '' }), {}).vehicleId).toBeUndefined();
    expect(noteTargets(noteContextFor(noLabel, bus({ label: '' }), {})).some((t) => t.scope === 'vehicle')).toBe(false);
  });
  it('a bus with no wheelchair count says nothing about wheelchairs', () => {
    expect(buildVehicleView({ mode: 'bus', vehicle: bus({ wheelchair: 0 }), nowMs: NOW }).wheelchairText).toBeUndefined();
    expect(buildVehicleView({ mode: 'bus', vehicle: bus({ wheelchair: undefined }), nowMs: NOW }).wheelchairText).toBeUndefined();
  });
  it('shows an unknown model string with the separators removed, never raw', () => {
    const v = buildVehicleView({ mode: 'bus', vehicle: bus({ model: 'TBA~~~' }), routeShortName: '333', nowMs: NOW });
    expect(v.headline).toBe('333 vehicle');
  });
});

describe('ferries', () => {
  const ferry: LiveVehicle = { vehicleId: 'Lady Herron', model: 'First Fleet', position: { lat: -33.86, lon: 151.21 }, fixTimeSec: fix(3) };
  it('names the vessel from the id and keys notes on it', () => {
    const v = buildVehicleView({ mode: 'ferry', vehicle: ferry, nowMs: NOW });
    expect(v.identity).toEqual({ label: 'Vessel', value: 'Lady Herron', source: 'feed' });
    expect(v.headline).toBe('First Fleet');
    expect(noteContextFor(v, ferry, {}).vehicleId).toBe('Lady Herron');
    expect(v.occupancyText).toBeUndefined();
    expect(v.setNumberHint).toBeUndefined();
  });
});

describe('light rail and other modes', () => {
  it('CBD light rail keeps the car numbers as the set number and gets no extra identity line', () => {
    const v = buildVehicleView({ mode: 'tram', vehicle: { label: 'X02-X22', model: 'CitadisX05', vehicleId: 'x', wheelchair: 2 }, nowMs: NOW });
    expect(v.setNumber?.source).toBe('feed');
    expect(v.identity).toBeUndefined();
    expect(v.wheelchairText).toBe('Room for 2 wheelchairs');
  });
  it('trains keep the old vehicle id for notes', () => {
    const v = buildVehicleView({ mode: 'rail', vehicle: { vehicleId: '6795.9563', model: 'A' }, nowMs: NOW });
    expect(noteContextFor(v, { vehicleId: '6795.9563', model: 'A' }, {}).vehicleId).toBe('6795.9563');
  });
});
