import { describe, expect, it } from 'vitest';
import { cycleLeg, DEFAULT_CYCLE_PROFILE as safer, type CyclePiece } from '../src/cycling';

const piece = (tags: Record<string, string>, more: Partial<CyclePiece> = {}): CyclePiece => ({ tags, metres: 150, ...more });
const cost = (tags: Record<string, string>) => cycleLeg(piece(tags))!.cost;

describe('cycling costs', () => {
  it('prefers a separated path, then a quiet street or lane, over a main road', () => {
    expect(cost({ highway: 'cycleway' })).toBe(36);
    expect(cost({ highway: 'residential' })).toBeGreaterThan(36);
    expect(cost({ highway: 'primary' })).toBeGreaterThan(cost({ highway: 'primary', 'cycleway:left': 'lane' }));
    expect(cycleLeg(piece({ highway: 'primary' }), { ...safer, style: 'faster' })!.cost).toBe(36);
  });

  it('pushes the bike where it may not be ridden', () => {
    expect(cycleLeg(piece({ highway: 'footway' }))).toMatchObject({ walking: true, seconds: 125 });
    expect(cycleLeg(piece({ highway: 'footway' }), { ...safer, mayUseFootpaths: true })!.walking).toBe(false);
    expect(cycleLeg(piece({ highway: 'steps' }))!.walking).toBe(true);
    expect(cycleLeg(piece({ highway: 'motorway' }))).toBeUndefined();
  });

  it('respects one-way streets and uses the lane on the right when going backward', () => {
    expect(cycleLeg(piece({ highway: 'residential', oneway: 'yes' }, { backward: true }))!.walking).toBe(true);
    const contra = piece({ highway: 'primary', oneway: 'yes', 'oneway:bicycle': 'no', 'cycleway:right': 'lane' }, { backward: true });
    expect(cycleLeg(contra)!.cost).toBeCloseTo(36 * 1.2);
  });

  it('is slower uphill and on gravel, and only a little faster downhill', () => {
    const at = (gradient: number) => cycleLeg(piece({ highway: 'cycleway' }, { gradient }))!.seconds;
    expect(at(0.1)).toBeCloseTo(72);
    expect(at(-0.3)).toBeCloseTo(36 / 1.4);
    expect(cycleLeg(piece({ highway: 'cycleway', surface: 'gravel' }))!.seconds).toBeCloseTo(48);
  });
});
