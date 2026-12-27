import { describe, expect, it } from 'vitest';
import { hullSpeedKnots, planSail, planSailOnGrid, sailOrMotor, sailPlanClear, sailSpeedKnots, type SailProfile } from '../src/sailing';
import type { BoatProfile, WaterGrid } from '../src/marine';

const yacht: SailProfile = { lwlM: 9, draughtM: 1.5 };
const hull = hullSpeedKnots(9);
const KT = 1852 / 3600;

describe('boat speed under sail', () => {
  it('works out hull speed from the waterline length', () => {
    expect(hull).toBeCloseTo(7.28, 1);
  });

  it('cannot sail into the wind, sails at the polar elsewhere, and is the same on either tack', () => {
    expect(sailSpeedKnots(yacht, 30, 15)).toBe(0);
    expect(sailSpeedKnots(yacht, 44, 15)).toBe(0);
    expect(sailSpeedKnots(yacht, 45, 15)).toBeCloseTo(hull * 0.55);
    expect(sailSpeedKnots(yacht, 90, 15)).toBeCloseTo(hull * 0.8);
    expect(sailSpeedKnots(yacht, 270, 15)).toBeCloseTo(sailSpeedKnots(yacht, 90, 15));
    expect(sailSpeedKnots(yacht, 300, 15)).toBeCloseTo(sailSpeedKnots(yacht, 60, 15));
  });

  it('scales with the wind up to a reference, then stops growing', () => {
    expect(sailSpeedKnots(yacht, 90, 7.5)).toBeCloseTo(sailSpeedKnots(yacht, 90, 15) / 2);
    expect(sailSpeedKnots(yacht, 90, 30)).toBeCloseTo(sailSpeedKnots(yacht, 90, 15));
    expect(sailSpeedKnots(yacht, 90, 0)).toBe(0);
  });

  it('moves the no-go angle with the boat', () => {
    const stiff = { ...yacht, closeHauledDeg: 55 };
    expect(sailSpeedKnots(stiff, 50, 15)).toBe(0);
    expect(sailSpeedKnots(stiff, 55, 15)).toBeCloseTo(hull * 0.55);
  });
});

describe('planning to a mark', () => {
  it('tacks when the mark is dead upwind, with equal legs at the close-hauled angles', () => {
    const p = planSail(0, 1000, 0, 15, yacht)!;
    expect(p.turns).toBe(1);
    expect(p.legs.map((l) => Math.round(l.headingDeg)).sort((a, b) => a - b)).toEqual([45, 315]);
    expect(p.metres).toBeCloseTo(1000 * Math.SQRT2, 0);
    expect(p.seconds).toBeCloseTo((1000 * Math.SQRT2) / (hull * 0.55 * KT) + 10, 0);
  });

  it('goes direct on a reach', () => {
    const p = planSail(90, 1000, 0, 15, yacht)!;
    expect(p.turns).toBe(0);
    expect(p.legs).toHaveLength(1);
    expect(p.legs[0]!.knots).toBeCloseTo(hull * 0.8);
    expect(p.seconds).toBeCloseTo(1000 / (hull * 0.8 * KT));
  });

  it('counts the time lost in a tack, and prefers the direct course when turns cost too much downwind', () => {
    const cheap = planSail(30, 1000, 0, 15, { ...yacht, turnPenaltySec: 0 })!;
    const dear = planSail(30, 1000, 0, 15, { ...yacht, turnPenaltySec: 600 })!;
    expect(cheap.turns).toBe(1);
    expect(dear.seconds - cheap.seconds).toBeCloseTo(600);
    const gybe = planSail(180, 1000, 0, 15, yacht)!;
    expect(gybe.turns).toBe(1);
    expect(gybe.legs.map((l) => Math.round(l.headingDeg)).sort((a, b) => a - b)).toEqual([150, 210]);
    expect(planSail(180, 1000, 0, 15, { ...yacht, turnPenaltySec: 600 })!.turns).toBe(0);
  });

  it('has no plan without wind', () => {
    expect(planSail(0, 1000, 0, 0, yacht)).toBeUndefined();
  });

  it('chooses motor when the wind is too light to be faster', () => {
    const light = planSail(90, 5000, 0, 3, { ...yacht, motorKnots: 5 })!;
    expect(sailOrMotor(light, 5000, { ...yacht, motorKnots: 5 }).choice).toBe('motor');
    const fresh = planSail(90, 5000, 0, 15, { ...yacht, motorKnots: 5 })!;
    expect(sailOrMotor(fresh, 5000, { ...yacht, motorKnots: 5 }).choice).toBe('sail');
    expect(sailOrMotor(undefined, 5000, { ...yacht, motorKnots: 5 }).choice).toBe('motor');
  });
});

describe('keeping the plan in clear water', () => {
  const boat: BoatProfile = { type: 'cabin_cruiser', lengthM: 10, powerKw: 20, cruiseKnots: 6, fuelLitresPerHour: 3, draughtM: 1.5 };
  const grid = (land: (x: number, y: number) => boolean): WaterGrid => {
    const width = 80, height = 80, l = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) l[y * width + x] = land(x, y) ? 1 : 0;
    return { width, height, cellM: 10, land: l };
  };
  it('accepts open water and rejects a plan that tacks into land', () => {
    const plan = planSail(0, 400, 0, 15, yacht)!;
    expect(sailPlanClear(grid(() => false), { x: 40, y: 10 }, plan, boat, { marginM: 0 })).toBe(true);
    expect(sailPlanClear(grid((x, y) => ((x >= 15 && x <= 25) || (x >= 55 && x <= 65)) && y >= 25 && y <= 35), { x: 40, y: 10 }, plan, boat, { marginM: 0 })).toBe(false);
    expect(sailPlanClear(grid(() => false), { x: 40, y: 70 }, plan, boat, { marginM: 0 })).toBe(false);
  });
});

describe('sailing on the grid', () => {
  const boat: BoatProfile = { type: 'cabin_cruiser', lengthM: 10, powerKw: 20, cruiseKnots: 6, fuelLitresPerHour: 3, draughtM: 1.5 };
  const water = (land: (x: number, y: number) => boolean): WaterGrid => {
    const width = 80, height = 80, l = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) l[y * width + x] = land(x, y) ? 1 : 0;
    return { width, height, cellM: 10, land: l };
  };
  const go = (g: WaterGrid, a: { x: number; y: number }, b: { x: number; y: number }, wind = 0, knots = 15, profile: SailProfile = yacht) =>
    planSailOnGrid(g, a, b, boat, profile, wind, knots, { marginM: 0 });

  it('beats upwind in tacks, close to the best two-leg time', () => {
    const r = go(water(() => false), { x: 40, y: 10 }, { x: 40, y: 50 })!;
    const best = planSail(0, 400, 0, 15, yacht)!;
    expect(r.turns).toBeGreaterThanOrEqual(1);
    expect(r.seconds).toBeGreaterThanOrEqual(best.seconds * 0.99);
    expect(r.seconds).toBeLessThanOrEqual(best.seconds * 1.25);
    expect(r.legs.reduce((sum, l) => sum + l.metres, 0)).toBeCloseTo(r.metres);
  });

  it('sails straight on a reach', () => {
    const r = go(water(() => false), { x: 10, y: 40 }, { x: 50, y: 40 })!;
    expect(r.turns).toBe(0);
    expect(r.legs).toHaveLength(1);
    expect(r.seconds).toBeCloseTo(planSail(90, 400, 0, 15, yacht)!.seconds, 0);
  });

  it('tacks round an island and never touches land', () => {
    const g = water((x, y) => x >= 15 && x <= 65 && y >= 25 && y <= 32);
    const r = go(g, { x: 40, y: 10 }, { x: 40, y: 50 })!;
    expect(r.path.every((c) => !(c.x >= 15 && c.x <= 65 && c.y >= 25 && c.y <= 32))).toBe(true);
    expect(r.seconds).toBeGreaterThan(go(water(() => false), { x: 40, y: 10 }, { x: 40, y: 50 })!.seconds);
  });

  it('turns less when each turn costs more', () => {
    const cheap = go(water(() => false), { x: 40, y: 10 }, { x: 40, y: 70 }, 0, 15, { ...yacht, turnPenaltySec: 0 })!;
    const dear = go(water(() => false), { x: 40, y: 10 }, { x: 40, y: 70 }, 0, 15, { ...yacht, turnPenaltySec: 300 })!;
    expect(dear.turns).toBeLessThanOrEqual(cheap.turns);
    expect(dear.turns).toBeGreaterThanOrEqual(1);
    expect(dear.seconds).toBeGreaterThan(cheap.seconds);
  });

  it('has no route without wind, from land, or through a wall', () => {
    const open = water(() => false);
    expect(go(open, { x: 40, y: 10 }, { x: 40, y: 50 }, 0, 0)).toBeUndefined();
    expect(go(water((x) => x === 10), { x: 10, y: 10 }, { x: 40, y: 50 })).toBeUndefined();
    expect(go(water((x) => x === 40), { x: 10, y: 40 }, { x: 70, y: 40 })).toBeUndefined();
  });
});
