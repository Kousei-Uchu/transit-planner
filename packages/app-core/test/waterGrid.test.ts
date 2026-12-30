import { describe, expect, it } from 'vitest';
import { buildWaterFile, decodeWaterFile, encodeWaterFile, planBoat, type LatLon, type WaterSource } from '../src/waterGrid';

const m = 1 / 111_320;
const at = (x: number, y: number): LatLon => ({ lat: y * m, lon: x * m });
const square = (x0: number, y0: number, x1: number, y1: number) => [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)];
const box = { south: 0, west: 0, north: 2000 * m, east: 2000 * m };
const boat = { cruiseKnots: 20, draughtM: 0.5 };
// Sea all round one island: the coastline runs anticlockwise, so the water is on its right.
const island = [...square(800, 400, 1200, 1600), at(800, 400)];
const make = (extra: Partial<WaterSource> = {}) =>
  decodeWaterFile(encodeWaterFile(buildWaterFile({ coastlines: [island], water: [], shallow: [], zones: [], ...extra }, box)));
const plan = (f: ReturnType<typeof make>) => planBoat(f, at(300, 1000), at(1700, 1000), boat);

describe('water file', () => {
  it('goes round an island', () => {
    const out = plan(make());
    expect(out.found && out.metres).toBeGreaterThan(1800);
    expect(out.found && out.warnings.join(' ')).toMatch(/Depth everywhere else is unknown/);
    expect(planBoat(make(), at(1000, 1000), at(1700, 1000), boat)).toEqual({ found: false, reason: 'no-water-near-start' });
  });

  it('keeps out of shallow water, so takes the other way round', () => {
    const out = plan(make({ shallow: [[square(700, 1500, 1300, 2000)]] }));
    expect(out.found && Math.max(...out.path.map((p) => p.lat / m))).toBeLessThan(1500);
  });

  it('takes a posted speed limit into the time', () => {
    const free = plan(make()), zoned = plan(make({ zones: [{ knots: 4, rings: [square(0, 0, 2000, 2000)] }] }));
    expect(free.found && zoned.found && zoned.minutes / free.minutes).toBeGreaterThan(4);
  });

  it('keeps the legs few inside a speed zone', () => {
    const out = plan(make({ zones: [{ knots: 4, rings: [square(0, 0, 2000, 2000)] }] }));
    expect(out.found && out.legs.length).toBeLessThan(8);
  });

  it('does not dam a river where the coastline crosses its mouth', () => {
    // Land north of y=1000 except a river running north from the sea; the coast runs west to east, water to the south.
    const coast = [at(-100, 1000), at(2100, 1000)];
    const f = make({ coastlines: [coast], water: [[square(900, 1000, 1100, 1900)]] });
    expect(planBoat(f, at(1000, 300), at(1000, 1700), boat).found).toBe(true);
    expect(planBoat(f, at(300, 300), at(300, 1700), boat)).toEqual({ found: false, reason: 'no-water-near-end' });
  });
});
