/**
 * Station name matching for the Opal distance table (v33).
 * The first real run of check-fares (7 December 2026) matched only 62 of 676 rail and metro stops, because TfNSW writes most
 * platform stops as "Allawah Station Platform 1" (no comma) and the cleaner only removed ", Platform 1".
 */
import { describe, expect, it } from 'vitest';
import { airportFeeKind, isKnownRailStation, normaliseStationName } from '../src/rail-distances';

describe('normaliseStationName', () => {
  it('removes a platform suffix with or without a comma', () => {
    expect(normaliseStationName('Allawah Station Platform 1')).toBe('allawah');
    expect(normaliseStationName('Central Station, Platform 16')).toBe('central');
    expect(normaliseStationName('Redfern Station Platform 12')).toBe('redfern');
    expect(normaliseStationName('Chatswood Station, Platform 3')).toBe('chatswood');
  });

  it('leaves a bare station name alone', () => {
    expect(normaliseStationName('Central')).toBe('central');
    expect(normaliseStationName('Bondi Junction Station')).toBe('bondijunction');
  });

  it('still expands Mt and St', () => {
    expect(normaliseStationName('Mt Druitt Station Platform 2')).toBe('mountdruitt');
    expect(normaliseStationName('St Marys Station Platform 1')).toBe('saintmarys');
  });

  it('matches real platform names to the Opal table', () => {
    for (const name of ['Allawah Station Platform 1', 'Central Station Platform 16', 'Penrith Station Platform 1', 'Bondi Junction Station Platform 2']) {
      expect(isKnownRailStation(name), name).toBe(true);
    }
  });

  it('matches the airport stations as the timetable names them (v43)', () => {
    expect(normaliseStationName('Domestic Station Platform 1')).toBe('domesticairport');
    expect(normaliseStationName('International Station Platform 2')).toBe('internationalairport');
    expect(isKnownRailStation('Domestic Station Platform 1')).toBe(true);
    expect(isKnownRailStation('International Station Platform 2')).toBe(true);
    expect(airportFeeKind('Central Station Platform 16', 'Domestic Station Platform 1')).toBe('standard');
    expect(airportFeeKind('Domestic Station Platform 1', 'International Station Platform 1')).toBe('airportToAirport');
    expect(airportFeeKind('Green Square Station Platform 1', 'International Station Platform 1')).toBe('greenSquare');
  });
});
