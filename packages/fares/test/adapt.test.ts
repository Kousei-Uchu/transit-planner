import { describe, expect, it } from 'vitest';
import type { Journey, Place, TransitLeg, WalkLeg } from '@transit/engine';
import { isManlyFerry, isStocktonFerry, mergeTrainChanges, airportFeeKind, DUPLICATE_STATION_KEYS, estimateJourneyFare, groupOf, isKnownRailStation, kmRange, normaliseStationName, railDistanceKm, railStationCount, serviceOf } from '../src';

// Points on a north-south line: one degree of latitude is about 111.2 km, so 0.09 degrees is about 10 km.
const at = (name: string, km: number): Place => ({ name, lat: -33.8 + km / 111.195, lon: 151.0 });

function transit(mode: TransitLeg['mode'], short: string, fromKm: number, toKm: number, depart: number, arrive: number, stopsKm?: number[], names?: [string, string]): TransitLeg {
  const stops = (stopsKm ?? [fromKm, toKm]).map((k, i, a) => at(i === 0 ? (names?.[0] ?? 'A') : i === a.length - 1 ? (names?.[1] ?? 'B') : `S${i}`, k));
  return {
    kind: 'transit', routeId: 'r', routeShortName: short, mode, tripId: 't', patternIndex: 0,
    from: stops[0]!, to: stops[stops.length - 1]!, departSec: depart, arriveSec: arrive, stops, status: 'scheduled',
  };
}
const walk = (depart: number, arrive: number): WalkLeg => ({
  kind: 'walk', from: at('x', 0), to: at('y', 0.2), departSec: depart, arriveSec: arrive, distanceM: 200,
  estimate: { distanceM: 200, optimisticSec: 100, expectedSec: 200, conservativeSec: 300, confidence: 0.3 }, status: 'scheduled',
});
const journey = (legs: Journey['legs']): Journey => ({
  legs, departSec: legs[0]!.departSec, arriveSec: legs[legs.length - 1]!.arriveSec, durationSec: 0, transfers: 0, walkSec: 0, walkM: 0,
  arrivalRange: { optimisticSec: 0, expectedSec: 0, conservativeSec: 0 }, status: 'scheduled',
});
const h = (n: number, m = 0) => n * 3600 + m * 60;

describe('adapter', () => {
  it('maps modes to fare groups', () => {
    expect(groupOf('rail')).toBe('rail');
    expect(groupOf('metro')).toBe('rail');
    expect(groupOf('tram')).toBe('lightRail');
    expect(groupOf('bus')).toBe('bus');
    expect(groupOf('ferry')).toBe('ferry');
    expect(groupOf('other')).toBe('unpriced');
  });
  it('treats T-lines and Metro as Sydney service and other rail names as intercity', () => {
    expect(serviceOf(transit('rail', 'T1', 0, 5, 0, 1))).toBe('sydney');
    expect(serviceOf(transit('rail', 'BMT', 0, 5, 0, 1))).toBe('intercity');
    expect(serviceOf(transit('metro', 'M1', 0, 5, 0, 1))).toBe('sydney');
  });
  it('rail distance follows the stops, bus distance is straight line', () => {
    // A path that goes out 6 km and back to 2 km: along the stops it is 10 km, straight line only 2 km.
    const rail = transit('rail', 'T1', 0, 2, 0, 1, [0, 6, 2]);
    expect(kmRange(rail).low).toBeCloseTo(10, 1);
    expect(kmRange(rail).expected).toBeCloseTo(10.3, 1);
    const bus = transit('bus', '100', 0, 2, 0, 1, [0, 6, 2]);
    expect(kmRange(bus).expected).toBeCloseTo(2, 1);
  });
  it('prices a whole planned journey, skipping walks, on a weekday peak', () => {
    // Tue 8 Dec 2026. Walk, T1 train 15 km (band 2, 538 peak), bus 2 km within the hour (330 - 200).
    const j = journey([
      walk(h(7, 50), h(8)),
      transit('rail', 'T1', 0, 15, h(8), h(8, 30), [0, 5, 10, 15]),
      transit('bus', '400', 15, 17, h(8, 45), h(8, 55)),
    ]);
    const r = estimateJourneyFare(j, { date: '2026-12-08', passenger: 'adult' });
    expect(r.estimate).toBe(true);
    // Track factor 1.03 puts 15 km at 15.45 km: still band 2.
    expect(r.expectedCents).toBe(538 + 130);
    expect(r.uncertain).toBe(false);
  });
  it('shows a range when rail distance sits near a band edge', () => {
    // Stops sum to 9.8 km: 1.0x gives band 1, 1.03x (10.09 km) and 1.08x give band 2.
    const j = journey([transit('rail', 'T1', 0, 9.8, h(8), h(8, 20), [0, 4.9, 9.8])]);
    const r = estimateJourneyFare(j, { date: '2026-12-08', passenger: 'adult' });
    expect(r.lowCents).toBe(433);
    expect(r.expectedCents).toBe(538);
    expect(r.uncertain).toBe(true);
  });
  it('adds the airport station access fee for a trip to the Domestic Airport', () => {
    const j = journey([transit('rail', 'T8', 0, 8, h(8), h(8, 20), undefined, ['Central Station, Platform 24', 'Domestic Airport Station, Platform 1'])]);
    const r = estimateJourneyFare(j, { date: '2026-12-08', passenger: 'adult' });
    expect(r.airportFeeCents).toBe(1861);
    // Central to Domestic Airport is 6.63 km over the track (workbook): band 1, peak 4.33.
    expect(r.expectedCents).toBe(433);
  });
  it('walk-only journey costs nothing', () => {
    const r = estimateJourneyFare(journey([walk(h(8), h(8, 5))]), { date: '2026-12-08', passenger: 'adult' });
    expect(r.expectedCents).toBe(0);
  });
});

// Expected distances below were read straight from the workbook sheet "2026 New Rail Track Distance" (independently of the code).
describe('Opal rail distance table', () => {
  it('has the stations and no name clashes', () => {
    expect(railStationCount()).toBe(322);
    expect(DUPLICATE_STATION_KEYS).toEqual([]);
  });
  it('matches timetable-style names to the table', () => {
    expect(normaliseStationName('Central Station, Platform 16')).toBe(normaliseStationName('Central'));
    expect(isKnownRailStation('Parramatta Station, Platform 1')).toBe(true);
    expect(isKnownRailStation('Domestic Airport Station, Platform 1')).toBe(true);
    expect(isKnownRailStation('Mt Druitt Station, Platform 2')).toBe(isKnownRailStation('Mount Druitt'));
    expect(isKnownRailStation('Nowhere Station')).toBe(false);
  });
  it('returns the published distances, in either direction', () => {
    const pairs: [string, string, number][] = [
      ['Central', 'Town Hall', 1.28],
      ['Central', 'Parramatta', 23.04],
      ['Central', 'Domestic Airport', 6.63],
      ['Central', 'Penrith', 54.81],
      ['Central', 'Wollongong', 82.49],
      ['Central', 'Newcastle Interchange', 156.25],
    ];
    for (const [a, b, km] of pairs) {
      expect(railDistanceKm(a, b)).toBe(km);
      expect(railDistanceKm(b, a)).toBe(km);
    }
    expect(railDistanceKm('Central', 'Central')).toBe(0);
    expect(railDistanceKm('Central', 'Nowhere')).toBeUndefined();
  });
  it('uses the table for a train leg, with no range', () => {
    const leg = transit('rail', 'T1', 0, 20, h(8), h(8, 30), undefined, ['Central Station, Platform 16', 'Parramatta Station, Platform 1']);
    const k = kmRange(leg);
    expect(k).toMatchObject({ low: 23.04, expected: 23.04, high: 23.04, source: 'table' });
    const r = estimateJourneyFare(journey([leg]), { date: '2026-12-08', passenger: 'adult' });
    expect(r.expectedCents).toBe(620); // band 3 (20 to 35 km), peak
    expect(r.uncertain).toBe(false);
  });
  it('falls back to an estimate, and says so, when a station is not in the table', () => {
    const leg = transit('rail', 'T1', 0, 5, h(8), h(8, 10), undefined, ['Fake Station', 'Other Fake Station']);
    expect(kmRange(leg).source).toBe('estimate');
    const r = estimateJourneyFare(journey([leg]), { date: '2026-12-08', passenger: 'adult' });
    expect(r.notes.join(' ')).toMatch(/estimated/);
  });
  it('classifies airport trips', () => {
    expect(airportFeeKind('Central', 'Domestic Airport')).toBe('standard');
    expect(airportFeeKind('Mascot Station', 'International Airport Station')).toBe('mascot');
    expect(airportFeeKind('Green Square', 'Domestic Airport')).toBe('greenSquare');
    expect(airportFeeKind('Domestic Airport', 'International Airport')).toBe('airportToAirport');
    expect(airportFeeKind('Central', 'Redfern')).toBeUndefined();
  });
});

// Distances from the workbook: Cabramatta to Strathfield 16.6 km, Strathfield to Hornsby 21.8 km, Cabramatta to Hornsby 38.4 km.
describe('changing trains at the same station is one trip', () => {
  const mk = (short: string, a: string, b: string, depart: number, arrive: number) => transit('rail', short, 0, 10, depart, arrive, undefined, [a, b]);
  it('charges the end-to-end distance (band 4), not the larger leg (band 3)', () => {
    const legs = [
      mk('T3', 'Cabramatta Station, Platform 1', 'Strathfield Station, Platform 7', h(19, 55), h(20, 20)),
      mk('CCN', 'Strathfield Station, Platform 3', 'Hornsby Station, Platform 4', h(20, 33), h(21, 0)),
    ];
    expect(mergeTrainChanges(legs)).toHaveLength(1);
    const r = estimateJourneyFare(journey(legs), { date: '2026-12-07', passenger: 'adult' });
    expect(r.parts).toHaveLength(1);
    expect(r.parts[0]!.band).toBe(3);
    expect(r.expectedCents).toBe(579); // band 4, off-peak (after 19:00)
  });
  it('a change between different stations, or after a long wait, stays two trips', () => {
    const a = mk('T3', 'Cabramatta Station, Platform 1', 'Strathfield Station, Platform 7', h(19, 55), h(20, 20));
    const far = mk('CCN', 'Burwood Station, Platform 3', 'Hornsby Station, Platform 4', h(20, 33), h(21, 0));
    expect(mergeTrainChanges([a, far])).toHaveLength(2);
    const late = mk('CCN', 'Strathfield Station, Platform 3', 'Hornsby Station, Platform 4', h(21, 25), h(21, 50));
    expect(mergeTrainChanges([a, late])).toHaveLength(2);
  });
  it('Metro to train at the same station is one trip too (no tap between them, per transportnsw.info)', () => {
    const m = { ...mk('M1', 'Central Station, Platform 26', 'Chatswood Station, Platform 3', h(16, 31), h(16, 50)), mode: 'metro' as const };
    const t = mk('T1', 'Chatswood Station, Platform 4', 'Wahroonga Station, Platform 2', h(16, 52), h(17, 10));
    const merged = mergeTrainChanges([m, t]);
    expect(merged).toHaveLength(1);
    expect(merged[0]!.from.name).toContain('Central');
    expect(merged[0]!.to.name).toContain('Wahroonga');
    // Different station names (a walk between them) stay two trips.
    const other = mk('T1', 'Epping Station, Platform 4', 'Wahroonga Station, Platform 2', h(16, 52), h(17, 10));
    expect(mergeTrainChanges([m, other])).toHaveLength(2);
  });
  it('keeps the airport fee for the whole trip', () => {
    const legs = [
      mk('T8', 'Revesby Station, Platform 4', 'Central Station, Platform 24', h(11), h(11, 20)),
      mk('T8', 'Central Station, Platform 24', 'Domestic Airport Station, Platform 1', h(11, 25), h(11, 45)),
    ];
    expect(estimateJourneyFare(journey(legs), { date: '2026-12-07', passenger: 'adult' }).airportFeeCents).toBe(1861);
  });
});

describe('ferries: Stockton is priced as a bus, Manly has a 130-minute journey', () => {
  const place = (name: string, lat: number, lon: number): Place => ({ name, lat, lon });
  const ferry = (short: string, a: Place, b: Place, depart: number, arrive: number): TransitLeg => ({
    kind: 'transit', routeId: 'f', routeShortName: short, mode: 'ferry', tripId: 't', patternIndex: 0,
    from: a, to: b, departSec: depart, arriveSec: arrive, stops: [a, b], status: 'scheduled',
  });
  const queens = place('Queens Wharf', -32.9266, 151.7795);
  const stockton = place('Stockton Ferry Wharf', -32.9264, 151.7940); // about 1.4 km east: bus band 1
  const mon = '2026-12-07';

  it('recognises the Stockton and the Manly ferries and no other', () => {
    expect(isStocktonFerry(ferry('', queens, stockton, 0, 1))).toBe(true);
    const cq = place('Circular Quay, Wharf 3', -33.8610, 151.2110);
    const manly = place('Manly Wharf', -33.7998, 151.2835);
    expect(isManlyFerry(ferry('F1', cq, manly, 0, 1))).toBe(true);
    expect(isStocktonFerry(ferry('F1', cq, manly, 0, 1))).toBe(false);
    expect(isManlyFerry(ferry('F2', cq, place('Taronga Zoo Wharf', -33.8433, 151.2411), 0, 1))).toBe(false);
  });
  it('Stockton ferry costs the bus band 1 fare, with a peak and an off-peak price', () => {
    const peak = estimateJourneyFare(journey([ferry('', queens, stockton, h(17), h(17, 12))]), { date: mon, passenger: 'adult' });
    expect(peak.parts[0]!.group).toBe('bus');
    expect(peak.expectedCents).toBe(330);
    const off = estimateJourneyFare(journey([ferry('', queens, stockton, h(12), h(12, 12))]), { date: mon, passenger: 'adult' });
    expect(off.expectedCents).toBe(231);
  });
  it('a bus then the Stockton ferry is one intra-modal bus fare at the higher band, with no $2 transfer discount', () => {
    const bus = transit('bus', '100', 0, 5, h(17), h(17, 20)); // 5 km: band 2, peak 449
    const legs = [bus, ferry('', queens, stockton, h(17, 30), h(17, 42))];
    const r = estimateJourneyFare(journey(legs), { date: mon, passenger: 'adult' });
    expect(r.parts).toHaveLength(1);
    expect(r.expectedCents).toBe(449);
  });
  it('the Manly ferry keeps a journey open for 130 minutes from tap on (the traveller never taps off)', () => {
    const cq = place('Circular Quay, Wharf 3', -33.8610, 151.2110);
    const manly = place('Manly Wharf', -33.7998, 151.2835);
    const f = ferry('F1', cq, manly, h(10), h(10, 30));
    const within = [f, transit('bus', '150', 0, 2, h(12, 9), h(12, 20))]; // 129 min after tap on, 99 min after arriving
    const r1 = estimateJourneyFare(journey(within), { date: mon, passenger: 'adult' });
    expect(r1.journeys).toBe(1);
    expect(r1.expectedCents).toBe(920 + (231 - 200)); // ferry band 2, then off-peak bus band 1 less the $2 change discount
    const after = [f, transit('bus', '150', 0, 2, h(12, 11), h(12, 20))]; // 131 min after tap on
    const r2 = estimateJourneyFare(journey(after), { date: mon, passenger: 'adult' });
    expect(r2.journeys).toBe(2);
    expect(r2.expectedCents).toBe(920 + 231);
  });
  it('other ferries still use 60 minutes from tap off', () => {
    const a = place('Circular Quay, Wharf 5', -33.8610, 151.2110);
    const b = place('Parramatta Wharf', -33.8130, 151.0100);
    const f = ferry('F3', a, b, h(10), h(10, 30));
    const r = estimateJourneyFare(journey([f, transit('bus', '150', 0, 2, h(11, 31), h(11, 40))]), { date: mon, passenger: 'adult' });
    expect(r.journeys).toBe(2);
  });
  it('a Manly return within 130 minutes of tapping on is the same ferry journey, so the second trip adds nothing', () => {
    const cq = place('Circular Quay, Wharf 3', -33.8610, 151.2110);
    const manly = place('Manly Wharf', -33.7998, 151.2835);
    const out = ferry('F1', cq, manly, h(10), h(10, 30));
    const back = ferry('F1', manly, cq, h(11, 50), h(12, 20)); // 110 min after the first tap on
    const r = estimateJourneyFare(journey([out, back]), { date: mon, passenger: 'adult' });
    expect(r.journeys).toBe(1);
    expect(r.expectedCents).toBe(920);
  });
});
