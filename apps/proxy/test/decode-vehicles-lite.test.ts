import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decodeVehiclesLite, MAX_CONSIST_CARS } from '@transit/realtime';
import { decodeVehiclePositions } from '../src/decode-vehicles';

// The dependency-free decoder the iPhone app uses must give exactly what the proxy's protobufjs decoder gives on the same file,
// including TfNSW's 1007 extensions (consist cars, set type, track direction).
const sample = new Uint8Array(readFileSync(new URL('./fixtures/sample-vehicles-1007.pb', import.meta.url)));

describe('decodeVehiclesLite', () => {
  const reference = decodeVehiclePositions(sample);
  const lite = decodeVehiclesLite(sample);

  it('gives the same vehicles as the protobufjs decoder, field for field', () => {
    expect(Object.keys(lite.vehicles).sort()).toEqual([...reference.vehicles.keys()].sort());
    for (const [id, vehicle] of reference.vehicles) expect(lite.vehicles[id], id).toEqual(vehicle);
    expect(lite.feedTimeMs).toBe(reference.feedTimeMs);
    expect(lite.entities).toBe(reference.stats.entities);
    expect(lite.kept).toBe(reference.vehicles.size);
  });

  it('keeps only the wanted trips', () => {
    const only = decodeVehiclesLite(sample, new Set(['2287482', 'nope']));
    expect(Object.keys(only.vehicles)).toEqual(['2287482']);
    expect(only.kept).toBe(1);
    expect(only.vehicles['2287482']).toEqual(reference.vehicles.get('2287482'));
  });

  it('refuses a cut-off feed instead of returning half of it', () => {
    expect(() => decodeVehiclesLite(sample.slice(0, sample.length - 5))).toThrow(/Truncated|Bad/);
  });

  it('reads an empty feed', () => {
    const empty = decodeVehiclesLite(new Uint8Array([]));
    expect(empty.kept).toBe(0);
    expect(empty.vehicles).toEqual({});
  });

  it('caps a consist at the proxy\'s limit', () => {
    expect(MAX_CONSIST_CARS).toBe(20);
    for (const v of Object.values(lite.vehicles)) expect(v.consist?.length ?? 0).toBeLessThanOrEqual(MAX_CONSIST_CARS);
  });
});
