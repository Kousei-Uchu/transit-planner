import { describe, expect, it } from 'vitest';
import { arrivalMetres, deadReckon, MAX_DEAD_RECKONING_SECONDS, offRouteMetres, startSession, updateSession, type MarineFix } from '../src/marineSession';
import type { BoatProfile } from '../src/marine';

const boat: BoatProfile = { type: 'runabout', lengthM: 6, powerKw: 75, cruiseKnots: 10, fuelLitresPerHour: 10, draughtM: 0.5 };
const KT = 1852 / 3600;
// East 300 m, then north 300 m, in 10 m cells.
const route = [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 30 }];
const fix = (x: number, y: number, extra: Partial<MarineFix> = {}): MarineFix => ({ x, y, accuracyM: 5, cogDeg: 90, sogKnots: 10, timeMs: 1_000_000, ...extra });
const NOW = 1_000_000;

describe('dead reckoning', () => {
  it('uses a fresh fix as it is', () => {
    expect(deadReckon(fix(4, 5), NOW + 3000, 10)).toEqual({ x: 4, y: 5, accuracyM: 5, estimated: false });
  });

  it('projects a stale fix along its course and speed and widens the accuracy', () => {
    const p = deadReckon(fix(0, 0), NOW + 10_000, 10)!;
    expect(p.x).toBeCloseTo((10 * KT * 10) / 10);
    expect(p.y).toBeCloseTo(0);
    expect(p.estimated).toBe(true);
    expect(p.accuracyM).toBeCloseTo(5 + 10 * KT * 10 * 0.1 + 20);
    const north = deadReckon(fix(0, 0, { cogDeg: 0 }), NOW + 10_000, 10)!;
    expect(north.y).toBeCloseTo(5.14, 1);
  });

  it('gives up after a minute, or with no course and speed', () => {
    expect(deadReckon(fix(0, 0), NOW + (MAX_DEAD_RECKONING_SECONDS + 1) * 1000, 10)).toBeUndefined();
    expect(deadReckon(fix(0, 0), NOW + 10_000, 10)!.estimated).toBe(true);
    const { cogDeg, ...noCourse } = fix(0, 0);
    void cogDeg;
    expect(deadReckon(noCourse, NOW + 10_000, 10)).toBeUndefined();
  });
});

describe('progress along the route', () => {
  const s0 = startSession(route, 10);

  it('reports distance, time and the next instruction in marine terms', () => {
    const u = updateSession(s0, fix(10, 0), NOW, boat);
    expect(u.legIndex).toBe(0);
    expect(u.crossTrackM).toBeCloseTo(0);
    expect(u.remainingMetres).toBeCloseTo(500);
    expect(u.etaMinutes).toBeCloseTo(500 / (10 * KT) / 60);
    expect(u.instruction).toBe('In 0.1 nautical miles, turn to port 90 degrees.');
    expect(updateSession(s0, fix(10, 0), NOW, boat, 'metric').instruction).toBe('In 200 m, turn to port 90 degrees.');
    expect(u.offRoute).toBe(false);
    expect(u.arrived).toBe(false);
    expect(u.accuracyNote).toBe('');
  });

  it('gives no instruction until a waypoint is near, and uses the cruising speed when stopped', () => {
    const far = startSession([{ x: 0, y: 0 }, { x: 300, y: 0 }, { x: 300, y: 300 }], 10);
    expect(updateSession(far, fix(10, 0), NOW, boat).instruction).toBeUndefined();
    expect(updateSession(s0, fix(10, 0, { sogKnots: 0 }), NOW, boat).etaMinutes).toBeCloseTo(500 / (10 * KT) / 60);
    expect(updateSession(s0, fix(10, 0, { sogKnots: 5 }), NOW, boat).etaMinutes).toBeCloseTo(500 / (5 * KT) / 60);
  });

  it('moves on to the next leg at a waypoint, and arrives at the end', () => {
    expect(updateSession(s0, fix(29, 0), NOW, boat).legIndex).toBe(1);
    const second = startSession(route, 10);
    const u = updateSession({ ...second, leg: 1 }, fix(30, 29.5), NOW, boat);
    expect(u.arrived).toBe(true);
    expect(u.offRoute).toBe(false);
    expect(u.instruction).toBeUndefined();
  });

  it('says when the boat is off route, allowing for poor accuracy, and never switches the route itself', () => {
    expect(offRouteMetres(5)).toBe(100);
    expect(offRouteMetres(80)).toBe(160);
    expect(arrivalMetres(5)).toBe(30);
    expect(arrivalMetres(80)).toBe(80);
    const off = updateSession(s0, fix(10, 15), NOW, boat);
    expect(off.offRoute).toBe(true);
    expect(off.crossTrackM).toBeCloseTo(150);
    expect(off.session.waypoints).toBe(route);
    expect(updateSession(s0, fix(10, 15, { accuracyM: 80 }), NOW, boat).offRoute).toBe(false);
  });

  it('states poor accuracy, estimated positions and a lost position', () => {
    expect(updateSession(s0, fix(10, 0, { accuracyM: 80 }), NOW, boat).accuracyNote).toBe('Position accuracy is poor, about 80 m. Do not rely on it near hazards.');
    const est = updateSession({ ...s0, lastFix: fix(0, 0) }, undefined, NOW + 10_000, boat);
    expect(est.accuracyNote).toMatch(/^Position is estimated from your last course and speed, accurate to about 3\d m\.$/);
    const lost = updateSession({ ...s0, lastFix: fix(0, 0) }, undefined, NOW + 120_000, boat);
    expect(lost.position).toBeUndefined();
    expect(lost.accuracyNote).toMatch(/^Position lost/);
    expect(updateSession(s0, undefined, NOW, boat).accuracyNote).toMatch(/^Position lost/);
  });
});
