/**
 * Crossing prompts: when to tell a walker to listen (docs/walking-guidance.md, section 3).
 *
 * Pure logic. The native layer (audio ducking, speech, haptics) sits on top and only does what `decideCrossingPrompt`
 * returns. Safety rules that no setting changes: the prompt never says a crossing is safe, a poor or stale position
 * makes it fire early rather than late, and missing data means silence rather than a guess.
 */

export type SituationKind =
  | 'uncontrolled' // OSM crossing=uncontrolled or unmarked
  | 'zebra' // zebra or marked, no signals
  | 'signals' // traffic signals
  | 'implicit' // the route crosses a road with no crossing node
  | 'slip' // slip or turn lane (a *_link road)
  | 'rail' // level crossing, or tram or light rail at street level
  | 'busway' // busway or bus lane crossing
  | 'no_footpath' // walking on a road with no footpath
  | 'shared_path' // shared with bikes or scooters
  | 'driveway'; // driveway or car park entrance across the path

export interface CrossingSituation {
  /** Stable id (for example the graph node or way id) so each one fires once. */
  id: string;
  kind: SituationKind;
  /** Metres along the walk where it starts. */
  alongM: number;
  /** Metres it lasts (crossing width, or the length of a no-footpath stretch). Default 10. */
  lengthM?: number;
  /** Road name, if known, for the {road} placeholder. */
  road?: string;
  /** Bridge, tunnel or subway: there is no road to cross, so it never prompts. */
  gradeSeparated?: boolean;
}

export type Strength = 'firm' | 'gentle';
export type Delivery = 'speech' | 'chime' | 'haptic';

export interface SituationSetting {
  enabled: boolean;
  strength: Strength;
  /** Any of speech, chime, haptic. Empty means nothing at all. */
  delivery: Delivery[];
  /** What is said. Empty means it says nothing (a chime or haptic can still fire). Placeholders: {road}, {distance}. */
  wording: string;
}

export interface CrossingSettings {
  /** Master switch (owner: "allow it to be disabled as a whole"). Off means nothing ducks, speaks, chimes or taps. */
  enabled: boolean;
  situations: Record<SituationKind, SituationSetting>;
  /** Start this many seconds before the crossing at the current speed. Default 6. */
  leadSec: number;
  /** ...but never closer than this many metres. Default 15. */
  minLeadM: number;
  /** Stay active this many metres after the far side. Default 10. */
  afterM: number;
  /** Minimum seconds between prompts. Default 8. */
  quietGapSec: number;
  /** Situations within this many metres of the first one due are said together. Default 20. */
  combineRadiusM: number;
  /** Position accuracy worse than this (metres) makes the prompt fire earlier. Default 30. */
  poorAccuracyM: number;
  /** How far to lower other audio while a prompt plays and during the crossing, 0 (silent) to 1 (no change). Default 0.3. */
  duckLevel: number;
  /** Haptics on the phone (and watch). */
  haptics: boolean;
}

const FIRM = 'Crossing ahead. Listen for traffic.';
const GENTLE = 'Crossing ahead.';
const RAIL = 'Rail crossing ahead. Listen for trains.';

function s(enabled: boolean, strength: Strength, delivery: Delivery[], wording: string): SituationSetting {
  return { enabled, strength, delivery, wording };
}

/** Defaults from the spec table (3.5). Signalised crossings are on and gentle (owner, 8 December). */
export function standardSettings(): CrossingSettings {
  const all: Delivery[] = ['speech', 'haptic'];
  return {
    enabled: true,
    situations: {
      uncontrolled: s(true, 'firm', all, FIRM),
      zebra: s(true, 'firm', all, FIRM),
      signals: s(true, 'gentle', all, GENTLE),
      implicit: s(true, 'firm', all, FIRM),
      slip: s(true, 'firm', all, FIRM),
      rail: s(true, 'firm', all, RAIL),
      busway: s(true, 'firm', all, FIRM),
      no_footpath: s(true, 'firm', all, 'No footpath ahead. Listen for traffic behind you.'),
      shared_path: s(true, 'gentle', ['chime', 'haptic'], ''),
      driveway: s(false, 'gentle', ['haptic'], ''),
    },
    leadSec: 6,
    minLeadM: 15,
    afterM: 10,
    quietGapSec: 8,
    combineRadiusM: 20,
    poorAccuracyM: 30,
    duckLevel: 0.3,
    haptics: true,
  };
}

export type CrossingPreset = 'standard' | 'quiet' | 'cautious';

/** Standard (the defaults), Quiet (haptic only), Cautious (everything on, speaks, longer lead time). */
export function presetSettings(preset: CrossingPreset): CrossingSettings {
  const base = standardSettings();
  if (preset === 'standard') return base;
  const kinds = Object.keys(base.situations) as SituationKind[];
  if (preset === 'quiet') {
    for (const k of kinds) base.situations[k] = { ...base.situations[k], delivery: ['haptic'] };
    return base;
  }
  for (const k of kinds) {
    const cur = base.situations[k];
    base.situations[k] = {
      ...cur,
      enabled: true,
      strength: 'firm',
      delivery: ['speech', 'haptic'],
      wording: cur.wording || (k === 'driveway' ? 'Driveway ahead. Listen for cars.' : k === 'shared_path' ? 'Shared path. Listen for bikes behind you.' : FIRM),
    };
  }
  base.leadSec = 10;
  base.afterM = 15;
  return base;
}

export interface CrossingFix {
  /** Metres walked along the path (from `progressAlongPath`). */
  alongM: number;
  /** Position accuracy in metres; unknown counts as poor. */
  accuracyM?: number;
  /** Walking speed in m/s; default 1.25. */
  speedMps?: number;
  /** True if the position is old (no recent fix). Treated like poor accuracy. */
  stale?: boolean;
}

export interface CrossingState {
  /** Ids already prompted. */
  fired: readonly string[];
  /** Time of the last prompt in seconds (any clock), or null. */
  lastPromptSec: number | null;
}

export const INITIAL_CROSSING_STATE: CrossingState = { fired: [], lastPromptSec: null };

export interface CrossingPrompt {
  ids: string[];
  kinds: SituationKind[];
  /** The strongest of the combined situations. */
  strength: Strength;
  /** What to say. Null means say nothing. Never claims a crossing is safe. */
  speech: string | null;
  chime: boolean;
  haptic: boolean;
  /** Lower other audio to this level from now until `zone` goes false. */
  duckLevel: number;
}

export interface CrossingDecision {
  /** A prompt to deliver now, or null. */
  prompt: CrossingPrompt | null;
  /** True from the first prompt until `afterM` past the far side: keep other audio ducked while it is. */
  zone: boolean;
  state: CrossingState;
}

const WORDING_NEVER = /\b(safe|safely|clear)\b/i;

/** True if the text could tell a walker that crossing is safe. Used to refuse such wording from settings. */
export function claimsSafety(text: string): boolean {
  return WORDING_NEVER.test(text);
}

function fillWording(template: string, road: string | undefined, distanceM: number): string {
  return template
    .replace(/\{road\}/g, road ?? 'the road')
    .replace(/\{distance\}/g, `${Math.max(10, Math.round(distanceM / 10) * 10)} metres`)
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Decides whether to prompt now.
 *
 * A situation is due when the walker is within the lead distance before it (and has not passed its far side plus
 * `afterM`). Lead is the larger of `minLeadM` and `leadSec` at the current speed, plus at least the position error (and at least `poorAccuracyM`) when
 * accuracy is poor or the fix is stale. Each situation prompts once. A quiet gap holds a prompt back, but one
 * still due is delivered the moment the gap ends if the walker has not passed it. Situations near the first due
 * one are said together as one prompt (strongest strength, the wording of the first strongest one).
 * Disabled situations, grade-separated ones and an off master switch never prompt.
 */
export function decideCrossingPrompt(
  situations: readonly CrossingSituation[],
  fix: CrossingFix,
  settings: CrossingSettings,
  state: CrossingState,
  nowSec: number,
): CrossingDecision {
  if (!settings.enabled) return { prompt: null, zone: false, state };

  const speed = fix.speedMps && fix.speedMps > 0 ? fix.speedMps : 1.25;
  const poor = fix.stale === true || fix.accuracyM === undefined || fix.accuracyM > settings.poorAccuracyM;
  const lead = Math.max(settings.minLeadM, settings.leadSec * speed) + (poor ? Math.max(fix.accuracyM ?? 0, settings.poorAccuracyM) : 0);

  const live = situations
    .filter((c) => !c.gradeSeparated && settings.situations[c.kind]?.enabled)
    .sort((a, b) => a.alongM - b.alongM);

  const end = (c: CrossingSituation): number => c.alongM + (c.lengthM ?? 10);
  const firedSet = new Set(state.fired);

  // The zone: from the first prompt of a situation until afterM beyond its far side.
  const inZone = live.some((c) => firedSet.has(c.id) && fix.alongM <= end(c) + settings.afterM && fix.alongM >= c.alongM - lead);

  const due = live.filter((c) => !firedSet.has(c.id) && fix.alongM >= c.alongM - lead && fix.alongM <= end(c) + settings.afterM);
  if (due.length === 0) return { prompt: null, zone: inZone, state };

  if (state.lastPromptSec !== null && nowSec - state.lastPromptSec < settings.quietGapSec) {
    return { prompt: null, zone: inZone, state };
  }

  const first = due[0]!;
  // Neighbours are said together even if their own lead has not started, as long as they are still ahead or underfoot.
  const group = live.filter(
    (c) => !firedSet.has(c.id) && Math.abs(c.alongM - first.alongM) <= settings.combineRadiusM && fix.alongM <= end(c) + settings.afterM,
  );
  const strongest = group.find((c) => settings.situations[c.kind].strength === 'firm') ?? group[0]!;
  const cfg = settings.situations[strongest.kind];
  const strength: Strength = group.some((c) => settings.situations[c.kind].strength === 'firm') ? 'firm' : 'gentle';

  const deliveries = new Set<Delivery>();
  for (const c of group) for (const d of settings.situations[c.kind].delivery) deliveries.add(d);

  const raw = cfg.wording.trim();
  // Wording that would tell a walker a crossing is safe is dropped: the app never says that.
  const speech = deliveries.has('speech') && raw.length > 0 && !claimsSafety(raw)
    ? fillWording(raw, strongest.road, Math.max(0, first.alongM - fix.alongM))
    : null;

  const prompt: CrossingPrompt = {
    ids: group.map((c) => c.id),
    kinds: group.map((c) => c.kind),
    strength,
    speech,
    chime: deliveries.has('chime'),
    haptic: deliveries.has('haptic') && settings.haptics,
    duckLevel: settings.duckLevel,
  };
  const next: CrossingState = { fired: [...state.fired, ...prompt.ids], lastPromptSec: nowSec };
  return { prompt, zone: true, state: next };
}

export const DELIVERIES: readonly Delivery[] = ['speech', 'chime', 'haptic'];
export const MIN_LEAD_SEC = 3;
export const MAX_LEAD_SEC = 20;
export const MAX_QUIET_GAP_SEC = 30;
export const MAX_AFTER_M = 50;

/** What the traveller has changed, kept on the device (v126, spec 3.6). Anything not listed follows the preset. */
export interface CrossingPrefs {
  /** Master switch. Missing means on. */
  enabled?: boolean;
  situations?: Partial<Record<SituationKind, { enabled?: boolean; wording?: string; delivery?: Delivery[]; strength?: Strength }>>;
  /** Least seconds between two warnings, and metres past a crossing that it stays active (v128). */
  quietGapSec?: number;
  afterM?: number;
  /** How early the warning starts, in seconds at walking speed (v127). */
  leadSec?: number;
}

export const SITUATION_LABELS: Record<SituationKind, string> = {
  uncontrolled: 'Unmarked crossings', zebra: 'Zebra and marked crossings', signals: 'Crossings with lights',
  implicit: 'Roads with no marked crossing', slip: 'Slip and turn lanes', rail: 'Rail and tram crossings', busway: 'Busways',
  no_footpath: 'Roads with no footpath', shared_path: 'Shared paths', driveway: 'Driveways and car parks',
};

/** Lays the traveller's changes over a preset. Empty wording means nothing is said. Unknown or wrongly typed entries are ignored. */
export function applyCrossingPrefs(base: CrossingSettings, prefs: CrossingPrefs | undefined): CrossingSettings {
  const situations = { ...base.situations };
  for (const kind of Object.keys(situations) as SituationKind[]) {
    const change = prefs?.situations?.[kind];
    if (!change) continue;
    situations[kind] = {
      ...situations[kind],
      ...(typeof change.enabled === 'boolean' ? { enabled: change.enabled } : {}),
      ...(typeof change.wording === 'string' ? { wording: change.wording } : {}),
      ...(change.strength === 'firm' || change.strength === 'gentle' ? { strength: change.strength } : {}),
      ...(Array.isArray(change.delivery) ? { delivery: DELIVERIES.filter((d) => change.delivery!.includes(d)) } : {}),
    };
  }
  const within = (value: unknown, min: number, max: number, fallback: number): number =>
    typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
  const leadSec = within(prefs?.leadSec, MIN_LEAD_SEC, MAX_LEAD_SEC, base.leadSec);
  const quietGapSec = within(prefs?.quietGapSec, 0, MAX_QUIET_GAP_SEC, base.quietGapSec);
  const afterM = within(prefs?.afterM, 0, MAX_AFTER_M, base.afterM);
  return { ...base, enabled: base.enabled && prefs?.enabled !== false, situations, leadSec, quietGapSec, afterM };
}
