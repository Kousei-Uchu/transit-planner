import { describe, expect, it } from 'vitest';
import { decodePolyline, driveEta, hazardsOnRoute, parseHazards } from '../src/trafficHazards';

const feature = (id: number, lon: number, lat: number, properties: object) => ({ type: 'Feature', id, geometry: { type: 'Point', coordinates: [lon, lat] }, properties });
const file = {
  features: [
    feature(1, 151.0, -33.8, {
      headline: '', displayName: 'CRASH 2 cars', mainCategory: 'CRASH', speedLimit: -1, expectedDelay: 10, ended: false,
      roads: [{ mainStreet: 'Parramatta Road', suburb: 'Granville', impactedLanes: [{ affectedDirection: 'Eastbound', extent: 'Closed' }] }],
    }),
    feature(2, 151.0, -33.8, { ended: true }),
    feature(3, 151.5, -33.8, { ended: false }),
    feature(4, 151.0, -33.8, { ended: false, start: 2000, end: 3000 }),
  ],
};
const route: [number, number][] = [[-33.8, 150.99], [-33.8, 151.01]];

describe('traffic hazards', () => {
  it('reads a feature, longitude first', () => {
    expect(parseHazards(file)[0]).toMatchObject({ at: [-33.8, 151], title: 'CRASH 2 cars, Parramatta Road, Granville', closed: true, delayMin: 10 });
    expect(parseHazards(file)[0]!.speedLimitKmh).toBeUndefined();
    expect(parseHazards('nonsense')).toEqual([]);
  });

  it('decodes a polyline (the example in Google’s description of the format)', () => {
    expect(decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@')).toEqual([[38.5, -120.2], [40.7, -120.95], [43.252, -126.453]]);
  });

  it('keeps only hazards on the route and in force', () => {
    expect(hazardsOnRoute(parseHazards(file), route, 1000).map((h) => h.id)).toEqual([1]);
    expect(hazardsOnRoute(parseHazards(file), route, 2500).map((h) => h.id)).toEqual([1, 4]);
  });

  it('adds reported delays and says what the time rests on', () => {
    const on = hazardsOnRoute(parseHazards(file), route, 1000);
    expect(driveEta(600, on)).toEqual({ seconds: 1200, basis: 'Based on posted speeds and reported delays. A road on this route is reported closed.' });
    expect(driveEta(600, undefined).basis).toContain('not available');
    expect(driveEta(600, []).seconds).toBe(600);
  });
});

describe('works with set hours, and long routes', () => {
  it('adds no delay or closure for works that may not be on now', () => {
    const [works] = parseHazards({ features: [feature(9, 151.0, -33.8, { ended: false, expectedDelay: 30, periods: [{}], roads: [{ impactedLanes: [{ extent: 'Closed' }] }] })] });
    expect(driveEta(600, [works!])).toEqual({ seconds: 600, basis: 'Based on posted speeds. Hazards reported, with no delay figure.' });
  });

  it('finds a hazard beside a segment far longer than a grid square, and across a square edge', () => {
    const at = (lat: number, lon: number) => parseHazards({ features: [feature(1, lon, lat, { ended: false })] });
    expect(hazardsOnRoute(at(-33.8, 150.55), [[-33.8, 150.5], [-33.8, 150.9]], 0)).toHaveLength(1);
    expect(hazardsOnRoute(at(-33.8001, 151.0), [[-33.7998, 150.99], [-33.7998, 151.01]], 0)).toHaveLength(1);
    expect(hazardsOnRoute(at(-33.802, 151.0), [[-33.8, 150.99], [-33.8, 151.01]], 0)).toHaveLength(0);
  });
});
