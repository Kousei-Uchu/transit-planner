import { describe, expect, it } from 'vitest';
import { haversineMeters, type LatLon } from '@transit/engine';
import { pointAlongPath, progressAlongPath } from '../src/pathProgress';

const P = (lat: number, lon: number): LatLon => ({ lat, lon });

// About 111 m per 0.001 degrees of latitude; 92 m per 0.001 of longitude at this latitude.
const A = P(-33.880, 151.200);
const B = P(-33.881, 151.200); // about 111 m south of A
const C = P(-33.881, 151.201); // about 92 m east of B
const L = [A, B, C];
const total = haversineMeters(A, B) + haversineMeters(B, C);

describe('progressAlongPath', () => {
  it('reports zero at the start and the full length at the end', () => {
    const s = progressAlongPath(L, A);
    expect(s.alongM).toBeCloseTo(0, 3);
    expect(s.fraction).toBeCloseTo(0, 5);
    expect(s.totalM).toBeCloseTo(total, 3);
    const e = progressAlongPath(L, C);
    expect(e.alongM).toBeCloseTo(total, 1);
    expect(e.leftM).toBeCloseTo(0, 1);
    expect(e.fraction).toBeCloseTo(1, 3);
  });

  it('measures progress along the first segment and cross-track to the side', () => {
    const mid = P(-33.8805, 151.2001); // halfway down the first segment, about 9 m east of it
    const r = progressAlongPath(L, mid);
    expect(r.segmentIndex).toBe(0);
    expect(r.alongM).toBeCloseTo(haversineMeters(A, B) / 2, 0);
    expect(r.crossTrackM).toBeGreaterThan(7);
    expect(r.crossTrackM).toBeLessThan(11);
    expect(r.leftM + r.alongM).toBeCloseTo(total, 3);
  });

  it('continues around a corner onto the second segment', () => {
    const r = progressAlongPath(L, P(-33.881, 151.2005));
    expect(r.segmentIndex).toBe(1);
    expect(r.alongM).toBeCloseTo(haversineMeters(A, B) + haversineMeters(B, C) / 2, 0);
    expect(r.crossTrackM).toBeLessThan(1);
  });

  it('clamps a fix before the start and past the end', () => {
    const before = progressAlongPath(L, P(-33.8790, 151.200)); // 111 m north of the start
    expect(before.alongM).toBeCloseTo(0, 3);
    expect(before.crossTrackM).toBeGreaterThan(100);
    const after = progressAlongPath(L, P(-33.881, 151.203)); // well past the end
    expect(after.fraction).toBeCloseTo(1, 3);
    expect(after.leftM).toBeCloseTo(0, 1);
  });

  it('ignores repeated points', () => {
    const r = progressAlongPath([A, A, B, B, C, C], P(-33.8805, 151.200));
    expect(r.totalM).toBeCloseTo(total, 3);
    expect(r.alongM).toBeCloseTo(haversineMeters(A, B) / 2, 0);
  });

  it('takes the earlier segment when a path doubles back over itself', () => {
    const out = [A, B, A]; // down and back up the same line
    const r = progressAlongPath(out, P(-33.8805, 151.200));
    expect(r.segmentIndex).toBe(0);
    expect(r.alongM).toBeCloseTo(haversineMeters(A, B) / 2, 0);
  });

  it('handles paths with no length', () => {
    const one = progressAlongPath([A], P(-33.881, 151.200));
    expect(one.totalM).toBe(0);
    expect(one.fraction).toBe(0);
    expect(one.crossTrackM).toBeCloseTo(haversineMeters(A, P(-33.881, 151.200)), 3);
    const none = progressAlongPath([], A);
    expect(none.crossTrackM).toBe(Infinity);
    expect(none.leftM).toBe(0);
    const same = progressAlongPath([A, A], B);
    expect(same.totalM).toBe(0);
  });

  it('agrees with haversine on a long straight diagonal', () => {
    const a = P(-33.880, 151.200);
    const b = P(-33.890, 151.215);
    const mid = P(-33.885, 151.2075);
    const r = progressAlongPath([a, b], mid);
    expect(r.fraction).toBeGreaterThan(0.499);
    expect(r.fraction).toBeLessThan(0.501);
    expect(r.crossTrackM).toBeLessThan(0.5);
  });
});

describe('pointAlongPath (v88)', () => {
  const path = [{ lat: -33.9, lon: 151.2 }, { lat: -33.9, lon: 151.201 }, { lat: -33.899, lon: 151.201 }];
  it('is the inverse of progressAlongPath, clamps to the ends, and is null for no path', () => {
    const p = pointAlongPath(path, 120)!;
    expect(progressAlongPath(path, p).alongM).toBeCloseTo(120, 0);
    expect(pointAlongPath(path, -5)).toEqual(path[0]);
    expect(pointAlongPath(path, 1e6)).toEqual(path[2]);
    expect(pointAlongPath([], 3)).toBeNull();
  });
});
