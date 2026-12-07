import { describe, expect, it } from 'vitest';
import { dataRouteHash, parseDataRoute, type DataRoute } from '../src';

describe('data browser routes', () => {
  it('treats an empty, unknown or half-written hash as the overview or the list page', () => {
    expect(parseDataRoute('')).toEqual({ page: 'overview' });
    expect(parseDataRoute('#')).toEqual({ page: 'overview' });
    expect(parseDataRoute('#/nonsense')).toEqual({ page: 'overview' });
    expect(parseDataRoute('#/stop/')).toEqual({ page: 'stops', q: '' });
    expect(parseDataRoute('#/route')).toEqual({ page: 'routes', q: '' });
    expect(parseDataRoute('#/trip')).toEqual({ page: 'overview' });
  });

  it('reads search text and a mode, and ignores a mode it does not know', () => {
    expect(parseDataRoute('#/stops?q=central%20station&mode=rail')).toEqual({ page: 'stops', q: 'central station', mode: 'rail' });
    expect(parseDataRoute('#/routes?mode=ferry')).toEqual({ page: 'routes', q: '', mode: 'ferry' });
    expect(parseDataRoute('#/routes?mode=hovercraft')).toEqual({ page: 'routes', q: '' });
    expect(parseDataRoute('#/alerts?q=trackwork')).toEqual({ page: 'alerts', q: 'trackwork' });
    expect(parseDataRoute('#/vehicles?q=waratah&mode=rail')).toEqual({ page: 'vehicles', q: 'waratah', mode: 'rail' });
    expect(parseDataRoute('#/vehicles')).toEqual({ page: 'vehicles', q: '' });
    expect(parseDataRoute('#/vehicle/')).toEqual({ page: 'vehicles', q: '' });
  });

  it('decodes ids that contain a colon or slash, and keeps only a well-formed date', () => {
    expect(parseDataRoute('#/stop/sydneytrains%3A10101')).toEqual({ page: 'stop', id: 'sydneytrains:10101' });
    expect(parseDataRoute('#/trip/buses%3A1%2F2?date=2026-12-07')).toEqual({ page: 'trip', id: 'buses:1/2', date: '2026-12-07' });
    expect(parseDataRoute('#/trip/x?date=tomorrow')).toEqual({ page: 'trip', id: 'x' });
    expect(parseDataRoute('#/stop/100%')).toEqual({ page: 'stop', id: '100%' });
  });

  it('writes a hash that reads back as the same route', () => {
    const routes: DataRoute[] = [
      { page: 'overview' },
      { page: 'stops', q: '', mode: undefined },
      { page: 'stops', q: 'town hall', mode: 'metro' },
      { page: 'routes', q: 'T1' },
      { page: 'stop', id: 'sydneytrains:10101' },
      { page: 'route', id: 'buses:100 & more' },
      { page: 'trip', id: 'sydneytrains:1234', date: '2026-12-07' },
      { page: 'alerts', q: 'lift' },
      { page: 'vehicles', q: 'set a', mode: 'rail' },
      { page: 'vehicles', q: '' },
      { page: 'vehicle', id: '0273-001-125-006:1000' },
    ];
    for (const route of routes) {
      const back = parseDataRoute(dataRouteHash(route));
      expect(back).toEqual(JSON.parse(JSON.stringify(route)));
    }
    expect(dataRouteHash({ page: 'stops', q: '' })).toBe('#/stops');
    expect(dataRouteHash({ page: 'stop', id: 'a:b' })).toBe('#/stop/a%3Ab');
  });
});
