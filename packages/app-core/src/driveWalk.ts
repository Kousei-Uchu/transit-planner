/**
 * Drive then walk (M10f; docs/road-navigation.md section 7, v200): car parks from OpenStreetMap, the nearest few to a
 * destination, and the order of the combined trips. Prices and booking links are not covered. The map says little about
 * who may use a car park, so only those it marks as closed to the public are left out.
 */
export interface OsmCarPark {
  name?: string;
  lat: number;
  lon: number;
  /** Only when the map says so; absent means not recorded. */
  fee?: boolean;
  spaces?: number;
  /** A TfNSW Park&Ride car park, added by the caller. */
  station?: boolean;
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' ? (v as Obj) : {});
const CLOSED = new Set(['private', 'no', 'permit', 'customers', 'delivery', 'military', 'agricultural', 'forestry']);
/** Kerbside and lane parking is not a car park to head for. */
const KERB = new Set(['street_side', 'lane', 'on_street', 'layby']);

/** One line of `osmium export -f geojsonseq` for amenity=parking; undefined when it is not a public car park. */
export function parseParkingFeature(line: string): OsmCarPark | undefined {
  let feature: Obj;
  try {
    feature = obj(JSON.parse(line.replace(/^\x1e/, '')));
  } catch {
    return undefined;
  }
  const tags = obj(feature.properties), geometry = obj(feature.geometry);
  if (tags.amenity !== 'parking') return undefined;
  if (CLOSED.has(String(tags.access)) || KERB.has(String(tags.parking))) return undefined;
  // A point is [lon, lat]; an area is taken at the middle of the box round it.
  const points: [number, number][] = [];
  const walk = (v: unknown): void => {
    if (!Array.isArray(v)) return;
    if (typeof v[0] === 'number' && typeof v[1] === 'number') points.push([v[0], v[1]]);
    else v.forEach(walk);
  };
  walk(geometry.coordinates);
  if (points.length === 0) return undefined;
  const mid = (values: number[]): number => Math.round(((Math.min(...values) + Math.max(...values)) / 2) * 1e6) / 1e6;
  const name = typeof tags.name === 'string' ? tags.name.trim() : '';
  const spaces = Number(tags.capacity);
  return {
    lat: mid(points.map((p) => p[1])),
    lon: mid(points.map((p) => p[0])),
    ...(name ? { name } : {}),
    ...(tags.fee === 'yes' ? { fee: true } : tags.fee === 'no' ? { fee: false } : {}),
    ...(Number.isInteger(spaces) && spaces > 0 ? { spaces } : {}),
  };
}

const metres = (a: { lat: number; lon: number }, b: { lat: number; lon: number }): number =>
  Math.hypot((b.lat - a.lat) * 111_320, (b.lon - a.lon) * 111_320 * Math.cos((a.lat * Math.PI) / 180));

/** Proposed: look this far from the destination, try this many, and treat car parks closer than this as one. */
export const PARK_WALK = { maxM: 1200, limit: 4, apartM: 100, parkSec: 180 } as const;

/** The car parks worth routing to, nearest the destination first. Station car parks go first when they are as near. */
export function nearbyCarParks(parks: readonly OsmCarPark[], to: { lat: number; lon: number }): OsmCarPark[] {
  const near = parks
    .map((p) => ({ p, d: metres(to, p) }))
    .filter((x) => x.d <= PARK_WALK.maxM)
    .sort((a, b) => a.d - b.d || Number(b.p.station ?? false) - Number(a.p.station ?? false));
  const chosen: OsmCarPark[] = [];
  for (const { p } of near) {
    if (chosen.length >= PARK_WALK.limit) break;
    if (chosen.every((c) => metres(c, p) >= PARK_WALK.apartM)) chosen.push(p);
  }
  return chosen;
}
