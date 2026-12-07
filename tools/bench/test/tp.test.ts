import { describe, expect, it } from 'vitest';
import { isoToLocalSeconds, parseTripResponse, tripUrl } from '../src/tp';

describe('Trip Planner helpers', () => {
  it('converts UTC timestamps to Sydney local seconds (summer, UTC+11)', () => {
    // 2026-12-03T21:30:00Z is 08:30 on 4 December in Sydney.
    expect(isoToLocalSeconds('2026-12-03T21:30:00Z', '2026-12-04')).toBe(8 * 3600 + 30 * 60);
  });

  it('treats times after local midnight as the same service day', () => {
    // 2026-12-04T13:30:00Z is 00:30 on 5 December, so 24:30 of the 4 December service day.
    expect(isoToLocalSeconds('2026-12-04T13:30:00Z', '2026-12-04')).toBe(24 * 3600 + 30 * 60);
  });

  it('parses journeys, separating walking from vehicles', () => {
    const response = {
      journeys: [
        {
          legs: [
            {
              origin: { departureTimePlanned: '2026-12-03T21:00:00Z' },
              destination: { arrivalTimePlanned: '2026-12-03T21:05:00Z' },
              transportation: { product: { class: 100 } },
            },
            {
              origin: { departureTimePlanned: '2026-12-03T21:10:00Z' },
              destination: { arrivalTimePlanned: '2026-12-03T21:40:00Z' },
              transportation: { disassembledName: 'T2', product: { class: 1 } },
            },
          ],
        },
        { legs: [] },
      ],
    };
    const journeys = parseTripResponse(response, '2026-12-04');
    expect(journeys).toHaveLength(1);
    expect(journeys[0]!.legs.map((l) => l.label)).toEqual(['walk', 'T2']);
    expect(journeys[0]!.departSec).toBe(8 * 3600);
    expect(journeys[0]!.arriveSec).toBe(8 * 3600 + 40 * 60);
  });

  it('returns nothing for an error body', () => {
    expect(parseTripResponse({ error: { message: 'bad' } }, '2026-12-04')).toEqual([]);
  });

  it('builds a trip URL with longitude first', () => {
    const url = tripUrl('https://example.test/v1/tp/', { lat: -33.8, lon: 151.2 }, { lat: -33.9, lon: 151.1 }, '2026-12-04', 8 * 3600 + 5 * 60);
    expect(url).toContain('/v1/tp/trip?');
    expect(url).toContain('itdDate=20261204');
    expect(url).toContain('itdTime=0805');
    expect(decodeURIComponent(url)).toContain('name_origin=151.200000:-33.800000:EPSG:4326');
  });

  it('can send stop ids instead of coordinates', () => {
    const url = decodeURIComponent(
      tripUrl('https://x.test/v1/tp', { lat: 0, lon: 0, stopId: 'complete:2000338' }, { lat: 0, lon: 0, stopId: 'complete:200060' }, '2026-12-04', 3600, true),
    );
    expect(url).toContain('type_origin=stop');
    expect(url).toContain('name_origin=2000338');
    expect(url).toContain('name_destination=200060');
  });
});
