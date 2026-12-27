import { describe, expect, it } from 'vitest';
import type { TransitLeg } from '@transit/engine';
import { legGroup, mergeTrainChanges } from '../src/adapt';

const leg = (routeId: string, departSec: number): TransitLeg =>
  ({ kind: 'transit', routeId, routeShortName: '', mode: 'rail', departSec, arriveSec: departSec + 600,
    from: { name: 'Central', lat: -33.88, lon: 151.2 }, to: { name: 'Central', lat: -33.88, lon: 151.2 }, stops: [] }) as unknown as TransitLeg;

describe('regional fares', () => {
  it('does not price NSW TrainLink regional or regional bus legs as Opal', () => {
    expect(legGroup(leg('nswtrains:1', 0))).toBe('unpriced');
    expect(legGroup(leg('regionbuses:1', 0))).toBe('unpriced');
    expect(legGroup(leg('sydneytrains:1', 0))).toBe('rail');
  });
  it('does not merge a regional train into a suburban one', () => {
    expect(mergeTrainChanges([leg('sydneytrains:1', 0), leg('nswtrains:1', 900)])).toHaveLength(2);
  });
});
