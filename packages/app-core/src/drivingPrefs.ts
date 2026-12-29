/**
 * Driving preferences (M10e; docs/road-navigation.md section 6). Pure logic: OSM way tags and junction facts in, a cost
 * out. There is no road graph yet, so nothing routes with this. A preference with no data behind it says so.
 */
export type PrefStrength = 'off' | 'avoid' | 'never';

export const DRIVE_PREFERENCES = {
  motorway: 'Motorways',
  toll: 'Toll roads',
  unsealed: 'Unsealed or gravel roads',
  roundabout: 'Roundabouts',
  bigRoundabout: 'Roundabouts with many exits',
  multiLaneRoundabout: 'Multi-lane roundabouts',
  unsignalledRoundabout: 'Roundabouts without lights',
  schoolZone: 'School zones',
  busyUncontrolled: 'Busy intersections without lights',
  complicated: 'Complicated intersections',
} as const;
export type PreferenceId = keyof typeof DRIVE_PREFERENCES;

/** Why a preference cannot work yet. Ids not listed here have OSM data behind them. */
export const NOT_AVAILABLE: Partial<Record<PreferenceId, string>> = {
  schoolZone: 'Not available yet: TfNSW school zone data is not loaded.',
  busyUncontrolled: 'Not available yet: TfNSW traffic counts and light locations are not loaded.',
};

export interface TagRule {
  key: string;
  /** Undefined: any value. */
  value?: string;
  strength: Exclude<PrefStrength, 'off'>;
}

export interface DrivePrefs {
  set: Partial<Record<PreferenceId, PrefStrength>>;
  /** "Many exits" means more than this. */
  maxRoundaboutExits: number;
  /** Street names the driver chose; matched ignoring case. */
  roads: { name: string; strength: Exclude<PrefStrength, 'off'> }[];
  rules: TagRule[];
}

export const NO_DRIVE_PREFS: DrivePrefs = { set: {}, maxRoundaboutExits: 4, roads: [], rules: [] };

/** A junction as the road graph sees it. */
export interface JunctionShape {
  /** One per road meeting here: its compass bearing leaving the junction, and its lanes in both directions. */
  legs: readonly { bearingDeg: number; lanes: number }[];
  signals: boolean;
  /** Lanes that merge or slip lanes at the junction. */
  merges: number;
}

/** A junction scoring this or more counts as complicated. The score and its weights are proposed, not tuned. */
export const COMPLICATED_AT = 5;
export const AVOID_JUNCTION_SEC = 30;

/** Higher is harder: more than three legs, more than two lanes on a leg, sharp angles, merges, no lights at a crossroads. */
export function junctionComplexity(j: JunctionShape): number {
  const bearings = j.legs.map((l) => ((l.bearingDeg % 360) + 360) % 360).sort((a, b) => a - b);
  const sharp = bearings.length > 2 ? bearings.filter((b, i) => (bearings[(i + 1) % bearings.length]! - b + 360) % 360 < 60).length : 0;
  const extraLanes = j.legs.reduce((sum, l) => sum + Math.max(0, l.lanes - 2), 0);
  return Math.max(0, j.legs.length - 3) * 2 + extraLanes * 0.5 + sharp * 1.5 + j.merges + (!j.signals && j.legs.length >= 4 ? 1.5 : 0);
}

export interface RoadPiece {
  tags: Readonly<Record<string, string>>;
  /** Worked out by the road graph when the piece belongs to a roundabout. */
  roundabout?: { exits: number; signals: boolean };
  /** The junction this piece enters. */
  junction?: JunctionShape;
  /** Already scored by the caller (the compact road file stores it); used instead of `junction` when set. */
  complicated?: boolean;
}

const UNSEALED = new Set(['unpaved', 'gravel', 'fine_gravel', 'compacted', 'dirt', 'earth', 'ground', 'sand', 'mud', 'grass']);
/** "Avoid if possible" counts the time on such a road this many times over. Proposed, not tuned. */
export const AVOID_FACTOR = 3;
/** Added once for an avoided roundabout, since it is short and a multiple of its time would be nothing. Proposed. */
export const AVOID_ROUNDABOUT_SEC = 60;

/** Which preferences a piece of road runs against. A missing tag is not held against a road. */
function matches(piece: RoadPiece, maxExits: number): PreferenceId[] {
  const t = piece.tags;
  const out: PreferenceId[] = [];
  if (t.highway === 'motorway' || t.highway === 'motorway_link') out.push('motorway');
  if (t.toll === 'yes') out.push('toll');
  if (t.surface && UNSEALED.has(t.surface)) out.push('unsealed');
  if (t.junction === 'roundabout') {
    out.push('roundabout');
    if (Number(t.lanes) > 1) out.push('multiLaneRoundabout');
    if (piece.roundabout && piece.roundabout.exits > maxExits) out.push('bigRoundabout');
    if (piece.roundabout && !piece.roundabout.signals) out.push('unsignalledRoundabout');
  }
  return out;
}

/** The cost of driving a piece in weighted seconds; Infinity when a "never" rules it out. */
export function driveCost(piece: RoadPiece, seconds: number, prefs: DrivePrefs): number {
  const name = piece.tags.name?.toLowerCase();
  const strengths: PrefStrength[] = [
    ...matches(piece, prefs.maxRoundaboutExits).map((id) => prefs.set[id] ?? 'off'),
    ...prefs.roads.filter((r) => r.name.toLowerCase() === name).map((r) => r.strength),
    ...prefs.rules
      .filter((r) => piece.tags[r.key] !== undefined && (r.value === undefined || piece.tags[r.key] === r.value))
      .map((r) => r.strength),
  ];
  const complicated = piece.complicated ?? (piece.junction !== undefined && junctionComplexity(piece.junction) >= COMPLICATED_AT);
  const hard = complicated ? (prefs.set.complicated ?? 'off') : 'off';
  if (hard === 'never' || strengths.includes('never')) return Infinity;
  const junctionSec = hard === 'avoid' ? AVOID_JUNCTION_SEC : 0;
  if (!strengths.includes('avoid')) return seconds + junctionSec;
  return (piece.tags.junction === 'roundabout' ? seconds + AVOID_ROUNDABOUT_SEC : seconds * AVOID_FACTOR) + junctionSec;
}
