/**
 * Cycling costs (M10g; docs/cycling.md). Pure logic: one directed piece of OSM way in, riding (or walking the bike)
 * time and a weighted cost out. There is no road graph yet, so nothing routes with this. All numbers are proposed.
 */
export interface CyclePiece {
  tags: Readonly<Record<string, string>>;
  metres: number;
  /** Rise over run in the direction of travel. */
  gradient?: number;
  /** Travelling against the way's drawn direction. */
  backward?: boolean;
}

export interface CycleProfile {
  /** `safer` prefers separated paths and quiet streets; `faster` costs time only. */
  style: 'safer' | 'faster';
  flatKmh: number;
  /** Under 16, or supervising someone who is: footpaths may be ridden in NSW. */
  mayUseFootpaths: boolean;
}

export const DEFAULT_CYCLE_PROFILE: CycleProfile = { style: 'safer', flatKmh: 15, mayUseFootpaths: false };
export const PUSH_MPS = 1.2;

export interface CycleLeg {
  seconds: number;
  cost: number;
  /** The rider has to get off and push. */
  walking: boolean;
}

const UNSEALED = new Set(['unpaved', 'gravel', 'fine_gravel', 'compacted', 'dirt', 'earth', 'ground', 'sand', 'mud', 'grass']);
const ROAD_WEIGHT: Record<string, number> = {
  residential: 1.2, living_street: 1.2, service: 1.2, unclassified: 1.4,
  tertiary: 1.6, secondary: 2.2, primary: 3, trunk: 3,
};

/** How unpleasant the piece is to ride, 1 being a separated path. Undefined: it may not be ridden. */
function rideWeight(piece: CyclePiece, profile: CycleProfile): number | undefined {
  const t = piece.tags;
  const highway = (t.highway ?? '').replace(/_link$/, '');
  const invited = t.bicycle === 'yes' || t.bicycle === 'designated';
  if (highway === 'steps') return undefined;
  const oneway = t.oneway === 'yes' || t.junction === 'roundabout';
  if (piece.backward && oneway && t['oneway:bicycle'] !== 'no') return undefined;
  if (highway === 'cycleway') return t.foot === 'designated' || t.foot === 'yes' ? 1.1 : 1;
  if (highway === 'footway' || highway === 'pedestrian') return invited || profile.mayUseFootpaths ? 1.1 : undefined;
  if (highway === 'path' || highway === 'track') return 1.1;
  // Australia drives on the left, so the lane for the drawn direction is on the left, and the other on the right.
  const lane = t.cycleway ?? t['cycleway:both'] ?? t[piece.backward ? 'cycleway:right' : 'cycleway:left'];
  if (lane === 'track') return 1;
  const road = ROAD_WEIGHT[highway];
  if (road === undefined) return highway === 'motorway' && invited ? 3 : undefined;
  return lane === 'lane' ? Math.min(road, 1.2) : road;
}

/** Undefined when the piece cannot be used at all, riding or pushing. */
export function cycleLeg(piece: CyclePiece, profile: CycleProfile = DEFAULT_CYCLE_PROFILE): CycleLeg | undefined {
  const t = piece.tags;
  if (t.access === 'private' || t.access === 'no') return undefined;
  const weight = t.bicycle === 'no' || t.bicycle === 'dismount' ? undefined : rideWeight(piece, profile);
  if (weight === undefined) {
    // Push along anywhere a person may walk, but never on a motorway or trunk road.
    if (t.foot === 'no' || /^(motorway|trunk)/.test(t.highway ?? '')) return undefined;
    const seconds = piece.metres / PUSH_MPS;
    return { seconds, cost: seconds * (profile.style === 'safer' ? 1.5 : 1), walking: true };
  }
  const g = piece.gradient ?? 0;
  const slope = g > 0 ? 1 / (1 + 10 * g) : Math.min(1.4, 1 - 4 * g);
  const surface = t.surface && UNSEALED.has(t.surface) ? 0.75 : 1;
  const mps = Math.max(PUSH_MPS, (profile.flatKmh / 3.6) * slope * surface);
  const seconds = piece.metres / mps;
  return { seconds, cost: seconds * (profile.style === 'safer' ? weight : 1), walking: false };
}
