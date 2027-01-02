import { describe, expect, it } from 'vitest';
import { planRoadTiles } from '../src/roadTiles';

describe('planRoadTiles', () => {
  const sydney = { lat: -33.87, lon: 151.21 };
  it('takes every road near the ends and through roads between', () => {
    const r = planRoadTiles(sydney, { lat: -32.93, lon: 151.78 });
    expect(r.found).toBe(true);
    if (!r.found) return;
    const through = r.tiles.filter((t) => t.key.endsWith('through'));
    expect(through.length).toBeGreaterThan(0);
    expect(through[0]!.query).toContain('motorway');
    expect(r.tiles.find((t) => t.key === '-339_1512_all')?.query).toContain('(-33.9,151.2,-33.8,151.3)');
  });
  it('refuses a very long trip', () => {
    expect(planRoadTiles(sydney, { lat: -37.81, lon: 144.96 })).toEqual({ found: false, reason: 'too-far' });
  });
});
