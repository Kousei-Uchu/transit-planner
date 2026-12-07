import data from '../opal-tables/rail-track-distance.json';

/**
 * Train and Metro track distance between stations, from Transport for NSW's "Opal Distance Tables" workbook
 * (sheet "2026 New Rail Track Distance", June 2026 edition). Built by tools/fares-data/build-rail-distances.py.
 * Stations are matched by name, because the compiled timetable keeps stop names but not Transport for NSW station numbers.
 */
interface RailData {
  source: string;
  sheet: string;
  names: string[];
  tsn: number[];
  /** rows[i][j] is the distance in km between station i and station j, for j < i. */
  rows: number[][];
}
const rail = data as RailData;

/** "Central Station, Platform 16", "Allawah Station Platform 1" (no comma, as TfNSW writes most platform stops) and "Central" all reduce to the station name. */
export function normaliseStationName(name: string): string {
  const key = name
    .toLowerCase()
    .replace(/[,\s]+platform.*$/, '')
    .replace(/\s+(railway\s+)?station$/, '')
    .replace(/&/g, ' and ')
    .replace(/\bmt\b/g, 'mount')
    .replace(/\bst\b/g, 'saint')
    .replace(/[^a-z0-9]+/g, '');
  return TIMETABLE_ALIASES[key] ?? key;
}

/**
 * Names the timetable uses that differ from the Opal table: TfNSW stops are "Domestic Station Platform 1" and
 * "International Station Platform 1", the Opal table says "Domestic Airport" and "International Airport" (v43; found in the
 * 7 December 2026 check-fares run, where these were among the 6 unmatched). Without this the airport access fee was never applied.
 */
const TIMETABLE_ALIASES: Record<string, string> = {
  domestic: 'domesticairport',
  international: 'internationalairport',
};

const index = new Map<string, number>();
export const DUPLICATE_STATION_KEYS: string[] = [];
rail.names.forEach((n, i) => {
  const key = normaliseStationName(n);
  if (index.has(key)) DUPLICATE_STATION_KEYS.push(key);
  else index.set(key, i);
});

export const RAIL_DISTANCE_SOURCE = `${rail.source}, sheet "${rail.sheet}"`;
export const railStationCount = (): number => rail.names.length;
export const isKnownRailStation = (name: string): boolean => index.has(normaliseStationName(name));

/** Track distance in km between two stations given by name, or undefined if either is not in the Opal table. */
export function railDistanceKm(fromName: string, toName: string): number | undefined {
  const a = index.get(normaliseStationName(fromName));
  const b = index.get(normaliseStationName(toName));
  if (a === undefined || b === undefined) return undefined;
  if (a === b) return 0;
  return a > b ? rail.rows[a]![b] : rail.rows[b]![a];
}

export type AirportFeeKind = 'standard' | 'greenSquare' | 'mascot' | 'airportToAirport';

const AIRPORT_STATIONS = new Set(['domesticairport', 'internationalairport']);

/**
 * Which airport station access fee applies to a rail trip, or undefined when neither end is the Domestic or
 * International Airport station. Green Square and Mascot have reduced fees; a trip between the two airport stations has its own.
 */
export function airportFeeKind(fromName: string, toName: string): AirportFeeKind | undefined {
  const a = normaliseStationName(fromName);
  const b = normaliseStationName(toName);
  const aAir = AIRPORT_STATIONS.has(a);
  const bAir = AIRPORT_STATIONS.has(b);
  if (!aAir && !bAir) return undefined;
  if (aAir && bAir) return 'airportToAirport';
  const other = aAir ? b : a;
  if (other === 'greensquare') return 'greenSquare';
  if (other === 'mascot') return 'mascot';
  return 'standard';
}
