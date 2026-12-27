import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decodeTripUpdatesLite } from '@transit/realtime';
import { decodeTripUpdates } from '../src/decode';

// The dependency-free decoder the iPhone app uses must give exactly what the proxy's protobufjs decoder gives on the same file.
const sample = new Uint8Array(readFileSync(new URL('./fixtures/sample-trip-updates.pb', import.meta.url)));

describe('decodeTripUpdatesLite', () => {
  const reference = decodeTripUpdates(sample);
  const lite = decodeTripUpdatesLite(sample);

  it('gives the same trips as the protobufjs decoder, including negative delays, flags and cancellations', () => {
    expect(Object.keys(lite.trips).sort()).toEqual([...reference.trips.keys()].sort());
    for (const [id, trip] of reference.trips) expect(lite.trips[id], id).toEqual(trip);
    expect(lite.feedTimeMs).toBe(reference.feedTimeMs);
    expect(lite.entities).toBe(reference.stats.entities);
  });

  it('keeps only the wanted trips', () => {
    const only = decodeTripUpdatesLite(sample, new Set(['T1', 'nope']));
    expect(Object.keys(only.trips)).toEqual(['T1']);
    expect(only.kept).toBe(1);
    expect(only.trips.T1).toEqual(reference.trips.get('T1'));
  });

  it('refuses a cut-off feed instead of returning half of it', () => {
    expect(() => decodeTripUpdatesLite(sample.slice(0, sample.length - 5))).toThrow(/Truncated|Bad/);
  });

  it('reads an empty feed', () => {
    expect(decodeTripUpdatesLite(new Uint8Array([])).kept).toBe(0);
  });
});
