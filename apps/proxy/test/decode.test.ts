import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decodeTripUpdates } from '../src/decode';

// Written with Google's official gtfs-realtime-bindings, so this checks our schema's field numbers against the real one.
const sample = new Uint8Array(readFileSync(new URL('./fixtures/sample-trip-updates.pb', import.meta.url)));

describe('decodeTripUpdates', () => {
  const decoded = decodeTripUpdates(sample);

  it('reads the header time', () => {
    expect(decoded.feedTimeMs).toBe(1796601600 * 1000);
  });

  it('keeps per-stop delays, flags, start date and trip delay', () => {
    expect(decoded.trips.get('T1')).toEqual({
      start: '20261207',
      delay: 30,
      stops: [
        ['S1', 60, 90, 0],
        ['S2', 120, null, 0],
        ['S3', null, null, 1],
        ['S4', null, null, 2],
        ['S5', null, null, 0], // absolute time only: no delay can be derived
        ['S6', -45, null, 0],
      ],
    });
  });

  it('marks cancelled trips', () => {
    expect(decoded.trips.get('T2')).toMatchObject({ cancelled: true, start: '20261207', stops: [] });
  });

  it('skips deleted entities and entities without a trip update', () => {
    expect(decoded.trips.has('T3')).toBe(false);
    expect(decoded.trips.has('T4')).toBe(false);
  });

  it('counts what it saw', () => {
    expect(decoded.stats).toEqual({ entities: 5, trips: 3, cancelled: 1, timeOnlyUpdates: 1, duplicates: 0 });
  });

  it('rejects garbage', () => {
    expect(() => decodeTripUpdates(new Uint8Array([1, 2, 3, 4, 5]))).toThrow();
  });
});
