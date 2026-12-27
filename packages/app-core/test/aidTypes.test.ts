import { describe, expect, it } from 'vitest';
import { aidType } from '../src/aidTypes';

describe('aidType (read from the icon pack; not confirmed by TfNSW)', () => {
  it('reads the two codes the old TfNSW API named: 301 lit starboard beacon and 311 lit port beacon', () => {
    expect(aidType(301)).toMatchObject({ family: 'lit beacon', role: 'starboard', lit: true });
    expect(aidType(311)).toMatchObject({ family: 'lit beacon', role: 'port', lit: true });
  });
  it('reads plain beacons, buoys and lit buoys by colour', () => {
    expect(aidType(101)).toMatchObject({ family: 'beacon', role: 'starboard', lit: false });
    expect(aidType(111)).toMatchObject({ family: 'beacon', role: 'port' });
    expect(aidType(401)).toMatchObject({ family: 'buoy', role: 'starboard' });
    expect(aidType(411)).toMatchObject({ family: 'buoy', role: 'port' });
    expect(aidType(501)).toMatchObject({ family: 'lit buoy', role: 'starboard', lit: true });
    expect(aidType(511)).toMatchObject({ family: 'lit buoy', role: 'port', lit: true });
  });
  it('reads cardinal marks and special marks', () => {
    expect(aidType(121).role).toBe('north');
    expect(aidType(124).role).toBe('west');
    expect(aidType(421).role).toBe('north');
    expect(aidType(442).role).toBe('south');
    expect(aidType(453).role).toBe('east');
    expect(aidType(446).role).toBe('special');
    expect(aidType(325).role).toBe('isolated danger');
  });
  it('marks the most common code, 473, as a yellow special buoy for aquaculture', () => {
    expect(aidType(473)).toMatchObject({ family: 'buoy', role: 'special', aquaculture: true });
  });
  it('reads regulatory speed signs in knots, matching the speed zone limits', () => {
    expect(aidType(720).speedKnots).toBe(4);
    expect(aidType(721).speedKnots).toBe(8);
    expect(aidType(734).speedKnots).toBe(15);
    expect(aidType(712).speedKnots).toBeUndefined();
  });
  it('never throws on a code it does not know', () => {
    expect(aidType(999).family).toBe('other');
    expect(aidType(0).role).toBe('unknown');
  });
});
