import { describe, expect, it } from 'vitest';
import { geocode, geocodeUrl, parseGeocodeRows, withoutStopRepeats } from '../src/geocode';

const row = (over: object = {}) => ({ lat: '-33.8688', lon: '151.2093', name: 'Hyde Park', display_name: 'Hyde Park, Sydney, City of Sydney, New South Wales, Australia', ...over });

describe('geocode', () => {
  it('builds a bounded Sydney search with the text encoded', () => {
    const url = geocodeUrl('  1 Martin Place & more ');
    expect(url).toContain('bounded=1');
    expect(url).toContain('countrycodes=au');
    expect(url.endsWith('q=1%20Martin%20Place%20%26%20more')).toBe(true);
  });
  it('names a place by its name and the two parts after it, and an address by its first three parts', () => {
    expect(parseGeocodeRows([row()])[0]).toMatchObject({ name: 'Hyde Park, Sydney, City of Sydney', lat: -33.8688, lon: 151.2093, modes: [], stopCount: 0 });
    expect(parseGeocodeRows([row({ name: '', display_name: '1, Martin Place, Sydney, NSW' })])[0]!.name).toBe('1, Martin Place, Sydney');
  });
  it('drops rows with no usable position or name, and repeats of the same place', () => {
    const rows = [row({ lat: 'x' }), row({ lon: undefined }), row({ lat: '99' }), row({ name: '', display_name: '' }), row(), row({ lat: '-33.86881' })];
    expect(parseGeocodeRows(rows)).toHaveLength(1);
    expect(parseGeocodeRows('nope')).toEqual([]);
    expect(parseGeocodeRows(null)).toEqual([]);
  });
  it('leaves out results that only repeat a stop already listed', () => {
    const stop = { name: 'Town Hall Station', lat: 0, lon: 0, modes: [], stopCount: 1 };
    const hits = parseGeocodeRows([row({ name: 'Town Hall Station', display_name: 'Town Hall Station, Sydney, NSW' }), row()]);
    expect(withoutStopRepeats(hits, [stop]).map((h) => h.name)).toEqual(['Hyde Park, Sydney, City of Sydney']);
  });
  it('uses the fetch it is given and reports a failed search', async () => {
    const calls: string[] = [];
    const ok = (async (url: string) => { calls.push(url); return { ok: true, json: async () => [row()] }; }) as unknown as typeof fetch;
    expect(await geocode('hyde', undefined, ok)).toHaveLength(1);
    expect(calls[0]).toContain('q=hyde');
    const bad = (async () => ({ ok: false, status: 429, json: async () => [] })) as unknown as typeof fetch;
    await expect(geocode('hyde', undefined, bad)).rejects.toThrow('HTTP 429');
  });
});
