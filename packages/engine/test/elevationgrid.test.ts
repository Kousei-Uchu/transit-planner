import { describe, expect, it } from 'vitest';
import { GridElevation } from '../src';

// 3 x 3 grid, 0.001 degree cells, north-west centre at -33.880, 151.200. Height rises 10 m per row going south and 5 m per column going east.
const spec = {
  northLat: -33.88, westLon: 151.2, cellDeg: 0.001, cols: 3, rows: 3,
  heights: [0, 5, 10, 10, 15, 20, 20, 25, 30],
};

describe('GridElevation', () => {
  it('returns the cell value at a cell centre and interpolates between', () => {
    const g = new GridElevation(spec);
    expect(g.heightM(-33.88, 151.2)).toBeCloseTo(0, 6);
    expect(g.heightM(-33.882, 151.202)).toBeCloseTo(30, 6);
    expect(g.heightM(-33.8805, 151.2005)).toBeCloseTo(7.5, 6);
  });

  it('is undefined outside the grid', () => {
    const g = new GridElevation(spec);
    expect(g.heightM(-33.87, 151.2)).toBeUndefined();
    expect(g.heightM(-33.88, 151.21)).toBeUndefined();
  });

  it('is undefined next to a no-data cell', () => {
    const g = new GridElevation({ ...spec, heights: [0, 5, 10, 10, -9999, 20, 20, 25, 30], noData: -9999 });
    expect(g.heightM(-33.8805, 151.2005)).toBeUndefined();
    expect(g.heightM(-33.8815, 151.2015)).toBeUndefined();
    expect(g.heightM(-33.88, 151.2)).toBeCloseTo(0, 6);
  });

  it('refuses a grid whose size does not match', () => {
    expect(() => new GridElevation({ ...spec, heights: [1, 2, 3] })).toThrow(/Expected 9/);
    expect(() => new GridElevation({ ...spec, cols: 1, rows: 1, heights: [1] })).toThrow(/2 x 2/);
  });
});
