import { describe, expect, it } from 'vitest';
import { encodePolyline } from '../src/polyline';

describe('encodePolyline', () => {
  it("matches the example in Google's format description", () => {
    const points = [{ lat: 38.5, lon: -120.2 }, { lat: 40.7, lon: -120.95 }, { lat: 43.252, lon: -126.453 }];
    expect(encodePolyline(points)).toBe('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
  });
});
