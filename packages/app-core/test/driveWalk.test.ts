import { describe, expect, it } from 'vitest';
import { nearbyCarParks, parseParkingFeature } from '../src/driveWalk';

const feature = (tags: object, coordinates: unknown = [151.2, -33.87]) =>
  JSON.stringify({ type: 'Feature', properties: { amenity: 'parking', ...tags }, geometry: { type: 'Point', coordinates } });

describe('drive then walk: car parks', () => {
  it('reads a public car park and takes an area at its middle', () => {
    const area = [[[[151.2, -33.87], [151.202, -33.87], [151.202, -33.872], [151.2, -33.87]]]];
    expect(parseParkingFeature(feature({ name: 'Town', fee: 'yes', capacity: '40' }, area))).toEqual({ name: 'Town', fee: true, spaces: 40, lat: -33.871, lon: 151.201 });
    expect(parseParkingFeature(feature({}))).toEqual({ lat: -33.87, lon: 151.2 });
  });
  it('leaves out private, kerbside and unreadable ones', () => {
    expect(parseParkingFeature(feature({ access: 'private' }))).toBeUndefined();
    expect(parseParkingFeature(feature({ parking: 'street_side' }))).toBeUndefined();
    expect(parseParkingFeature('not json')).toBeUndefined();
  });
  it('keeps the nearest few, not two side by side', () => {
    const to = { lat: -33.87, lon: 151.2 };
    const at = (north: number) => ({ lat: to.lat + north / 111_320, lon: to.lon });
    expect(nearbyCarParks([at(900), at(100), at(130), at(2000), at(300)], to)).toEqual([at(100), at(300), at(900)]);
  });
});
