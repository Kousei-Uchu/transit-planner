import { describe, expect, it } from 'vitest';
import { applyCrossingPrefs, standardSettings } from '../src/crossings';

describe('crossing preferences', () => {
  it('changes only what the traveller changed', () => {
    const out = applyCrossingPrefs(standardSettings(), { situations: { zebra: { enabled: false }, rail: { wording: '' } } });
    expect(out.enabled).toBe(true);
    expect(out.situations.zebra.enabled).toBe(false);
    expect(out.situations.rail).toMatchObject({ enabled: true, wording: '' });
    expect(out.situations.signals).toEqual(standardSettings().situations.signals);
  });
  it('takes delivery choices and keeps the lead time within limits', () => {
    const out = applyCrossingPrefs(standardSettings(), { leadSec: 99, situations: { zebra: { delivery: ['chime', 'loud' as never] }, rail: { delivery: [] } } });
    expect(out.leadSec).toBe(20);
    expect(out.situations.zebra.delivery).toEqual(['chime']);
    expect(out.situations.rail.delivery).toEqual([]);
    expect(applyCrossingPrefs(standardSettings(), {}).leadSec).toBe(6);
  });
  it('takes strength, the quiet gap and the distance after, within limits', () => {
    const out = applyCrossingPrefs(standardSettings(), { quietGapSec: -4, afterM: 500, situations: { signals: { strength: 'firm' }, zebra: { strength: 'loud' as never } } });
    expect(out).toMatchObject({ quietGapSec: 0, afterM: 50 });
    expect(out.situations.signals.strength).toBe('firm');
    expect(out.situations.zebra.strength).toBe('firm');
  });
  it('has a master switch and ignores wrong types', () => {
    expect(applyCrossingPrefs(standardSettings(), { enabled: false }).enabled).toBe(false);
    const bad = { situations: { zebra: { enabled: 'no', wording: 3 } } } as never;
    expect(applyCrossingPrefs(standardSettings(), bad).situations.zebra).toEqual(standardSettings().situations.zebra);
  });
});
