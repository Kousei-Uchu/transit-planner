import { describe, expect, it } from 'vitest';
import { decodePolyline, encodePolyline, simplifyPolyline, sliceShape } from '../src';

const line = [-33.8688, -33.8700, -33.8712, -33.8725, -33.8730].map((lat, i) => ({ lat, lon: 151.2 + i * 0.001 }));

describe('polyline', () => {
  it('round-trips to about a metre', () => {
    const back = decodePolyline(encodePolyline(line));
    expect(back).toHaveLength(line.length);
    back.forEach((p, i) => {
      expect(p.lat).toBeCloseTo(line[i]!.lat, 5);
      expect(p.lon).toBeCloseTo(line[i]!.lon, 5);
    });
  });
  it('simplifies a straight line to its ends and keeps a corner', () => {
    const straight = Array.from({ length: 50 }, (_, i) => ({ lat: -33.8 - i * 0.0001, lon: 151 }));
    expect(simplifyPolyline(straight, 5)).toHaveLength(2);
    const corner = [...straight, ...Array.from({ length: 50 }, (_, i) => ({ lat: -33.8049, lon: 151 + i * 0.0001 }))];
    expect(simplifyPolyline(corner, 5).length).toBeGreaterThanOrEqual(3);
  });
  it('slices between two stops, in direction of travel, joined to the stops', () => {
    const from = { lat: -33.8701, lon: 151.2011 };
    const to = { lat: -33.8726, lon: 151.2031 };
    const part = sliceShape(line, from, to)!;
    expect(part[0]).toEqual(from);
    expect(part[part.length - 1]).toEqual(to);
    expect(part).toHaveLength(5);
    expect(sliceShape(line, to, from)).toBeUndefined();
    expect(sliceShape([], from, to)).toBeUndefined();
  });
});
