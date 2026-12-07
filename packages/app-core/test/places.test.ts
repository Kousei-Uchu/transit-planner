import { describe, expect, it } from 'vitest';
import { buildGroups, groupName, searchGroups } from '../src/places';
import { modeBit } from '../src/modes';

describe('places', () => {
  it('strips platform and stand suffixes', () => {
    expect(groupName('Central Station, Platform 16')).toBe('Central Station');
    expect(groupName('Central Station, Eddy Av, Stand A')).toBe('Central Station');
    expect(groupName('George St near King St')).toBe('George St near King St');
  });
  it('groups nearby stops and ranks stations above bus stops', () => {
    const stops = [
      { name: 'Central Station, Platform 1', lat: -33.883, lon: 151.206 },
      { name: 'Central Station, Platform 2', lat: -33.8831, lon: 151.2061 },
      { name: 'Central Chambers, Stand A', lat: -33.87, lon: 151.2 },
    ];
    const groups = buildGroups(stops, [modeBit('rail'), modeBit('rail'), modeBit('bus')]);
    expect(groups).toHaveLength(2);
    const hits = searchGroups(groups, 'cent');
    expect(hits[0]?.name).toBe('Central Station');
    expect(hits[0]?.stopCount).toBe(2);
    expect(searchGroups(groups, 'zzz')).toEqual([]);
  });
});
