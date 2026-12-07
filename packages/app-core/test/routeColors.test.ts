import { describe, expect, it } from 'vitest';
import { routeChip, routeColor, textOn } from '../src/routeColors';

describe('routeColor (Transport Network Colour Chart)', () => {
  it('colours Sydney Trains, Metro, ferries and light rail by line', () => {
    expect(routeColor({ mode: 'rail', shortName: 'T1', id: 'sydneytrains:T1' })).toBe('#F99D1C');
    expect(routeColor({ mode: 'rail', shortName: 'T9' })).toBe('#D11F2F');
    expect(routeColor({ mode: 'metro', shortName: 'M1' })).toBe('#168388');
    expect(routeColor({ mode: 'ferry', shortName: 'F1' })).toBe('#00774B');
    expect(routeColor({ mode: 'ferry', shortName: 'F10' })).toBe('#5AB031');
    expect(routeColor({ mode: 'ferry', shortName: 'STKN' })).toBe('#5AB031');
    expect(routeColor({ mode: 'tram', shortName: 'L4' })).toBe('#BB2043');
    expect(routeColor({ mode: 'tram', shortName: 'NLR' })).toBe('#EE343F');
  });

  it('does not let a short name from one mode colour another mode', () => {
    expect(routeColor({ mode: 'bus', shortName: 'T1' })).toBe(routeColor({ mode: 'bus' }));
    expect(routeColor({ mode: 'tram', shortName: 'T1' })).toBe(routeColor({ mode: 'tram' }));
  });

  it('colours intercity lines by code or by name, and regional trains and coaches', () => {
    expect(routeColor({ mode: 'rail', shortName: 'HUN' })).toBe('#833134');
    expect(routeColor({ mode: 'rail', shortName: '', longName: 'South Coast Line' })).toBe('#005AA3');
    expect(routeColor({ mode: 'rail', shortName: 'SHL' })).toBe('#00954C');
    expect(routeColor({ mode: 'rail', shortName: 'XPT', id: 'nswtrains:XPT' })).toBe('#F6891F');
    expect(routeColor({ mode: 'bus', shortName: '', id: 'nswtrains:123' })).toBe('#732A82');
  });

  it('falls back to the mode colour where the chart has no entry', () => {
    expect(routeColor({ mode: 'bus', shortName: '333', id: 'buses:333' })).toBe('#1d4ed8');
    expect(routeColor({ mode: 'rail', shortName: 'ZZZ', id: 'sydneytrains:ZZZ' })).toBe('#c2410c');
  });

  it('picks readable text: dark on the light colours, white on the dark ones', () => {
    expect(textOn('#BFD730')).toBe('#111827');
    expect(textOn('#F99D1C')).toBe('#111827');
    expect(textOn('#144734')).toBe('#ffffff');
    expect(textOn('#833134')).toBe('#ffffff');
    expect(routeChip({ mode: 'ferry', shortName: 'F4' })).toEqual({ background: '#BFD730', color: '#111827' });
  });
});
