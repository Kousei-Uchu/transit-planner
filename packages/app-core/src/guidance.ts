import { haversineMeters, type LatLon } from '@transit/engine';

/**
 * Human-style walking instructions (docs/walking-guidance.md, section 2).
 *
 * Pure logic, no phone needed: a routed path plus the things known along it go in, manoeuvres and the words for
 * them come out. The wording lives in one table (`GUIDANCE_WORDING`) so it can be edited without touching logic.
 */

// ---------------------------------------------------------------- input

/** Something known along the walk, at a distance from its start. Filled from the walking graph later (spec section 5). */
export interface PathFeature {
  /** Metres along the path. */
  alongM: number;
  kind:
    | 'signals' // signalised crossing or traffic lights
    | 'zebra' // zebra or marked crossing
    | 'crossing' // other crossing
    | 'station_exit' // a station entrance or exit; `name` is the exit name
    | 'station_entrance' // a mapped station entrance on or beside the walk (v82); `name` is its own name, if mapped
    | 'landmark' // a big building, park edge or named venue; `name` is required
    | 'junction'; // a side street meeting the path; `side` says which side(s)
  name?: string;
  side?: 'left' | 'right' | 'both';
}

export type TurnKind = 'sharp_left' | 'left' | 'slight_left' | 'slight_right' | 'right' | 'sharp_right' | 'u_turn';

export type Reference =
  | { kind: 'landmark'; feature: PathFeature }
  | { kind: 'count'; n: number; side: 'left' | 'right' }
  | { kind: 'time'; seconds: number }
  | { kind: 'distance'; metres: number };

export interface Manoeuvre {
  kind: 'start' | 'turn' | 'arrive';
  /** Absent for start and arrive. */
  turn?: TurnKind;
  /** Signed change of heading in degrees; positive is a right turn. 0 for start and arrive. */
  bearingChange: number;
  /** Compass heading in degrees (0 north) after the manoeuvre. For arrive, the heading in. */
  headingDeg: number;
  /** Metres along the path. */
  alongM: number;
  position: LatLon;
  /** Metres from the previous manoeuvre (0 for start). */
  fromPreviousM: number;
  reference: Reference;
  /** The name of the slow street this turn leads onto, set by `attachStreets`. Only the "now" stage says it; never the only cue. */
  onto?: string;
}

export interface ManoeuvreOptions {
  /** Walking speed, used to turn metres into time. Default 1.25 m/s. */
  speedMps?: number;
  /** Smallest total heading change that counts as a turn. Default 30 degrees. */
  minTurnDeg?: number;
  /** Vertices closer than this to the next are merged (GPS-like wiggle). Default 3 m. */
  minSegmentM?: number;
  /** Turning vertices this close together (metres) are one manoeuvre (a curve or a kerb jog). Default 15 m. */
  clusterM?: number;
  /** A landmark within this many metres of the turn is used as its reference. Default 25 m. */
  landmarkM?: number;
}

const MEMBER_DEG = 4;
const MAX_SPAN_M = 40;
const DEFAULTS = { speedMps: 1.25, minTurnDeg: 30, minSegmentM: 3, clusterM: 15, landmarkM: 25 };

// ---------------------------------------------------------------- geometry

/** Initial compass bearing from a to b in degrees, 0 to 360. */
export function bearingDeg(a: LatLon, b: LatLon): number {
  const f1 = (a.lat * Math.PI) / 180;
  const f2 = (b.lat * Math.PI) / 180;
  const dl = ((b.lon - a.lon) * Math.PI) / 180;
  const y = Math.sin(dl) * Math.cos(f2);
  const x = Math.cos(f1) * Math.sin(f2) - Math.sin(f1) * Math.cos(f2) * Math.cos(dl);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/** Signed difference between two headings, -180 to 180 (positive: turn right, clockwise). */
function headingDelta(from: number, to: number): number {
  let d = (to - from) % 360;
  if (d > 180) d -= 360;
  if (d <= -180) d += 360;
  return d;
}

export function turnKindFor(deltaDeg: number): TurnKind {
  const a = Math.abs(deltaDeg);
  const right = deltaDeg > 0;
  if (a >= 165) return 'u_turn';
  if (a >= 120) return right ? 'sharp_right' : 'sharp_left';
  if (a >= 60) return right ? 'right' : 'left';
  return right ? 'slight_right' : 'slight_left';
}

const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
export function compassName(headingDeg: number): string {
  return COMPASS[Math.round((((headingDeg % 360) + 360) % 360) / 45) % 8]!;
}

// ---------------------------------------------------------------- building manoeuvres

/**
 * Finds the turns in a walking path and picks the best reference for each from the ladder in the spec:
 * a landmark, then a count of side streets, then time, then distance.
 *
 * `features` may be empty (then every reference is time or distance). A path with no length gives only a start
 * and an arrive. A turn needs a total heading change of `minTurnDeg`; a gentle curve made of many small steps
 * is one manoeuvre if its steps add up, and nothing if each step is under 4 degrees. A path with fewer than
 * two distinct points (after merging vertices under `minSegmentM`) gives an empty list.
 */
export function buildManoeuvres(
  path: readonly LatLon[],
  features: readonly PathFeature[] = [],
  options: ManoeuvreOptions = {},
): Manoeuvre[] {
  const o = { ...DEFAULTS, ...options };
  // Drop repeated points and merge vertices closer than minSegmentM to the previous kept one.
  const pts: LatLon[] = [];
  for (const p of path) {
    const last = pts[pts.length - 1];
    if (!last || haversineMeters(last, p) >= o.minSegmentM) pts.push(p);
  }
  // Keep the true end: a last vertex that was merged away replaces the one kept just before it.
  const end = path[path.length - 1];
  if (pts.length >= 2 && end && pts[pts.length - 1] !== end) pts[pts.length - 1] = end;
  if (pts.length < 2) return [];

  const cum: number[] = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1]! + haversineMeters(pts[i - 1]!, pts[i]!));
  const totalM = cum[cum.length - 1]!;
  const seg: number[] = []; // heading of segment i (pts[i] to pts[i+1])
  for (let i = 0; i + 1 < pts.length; i++) seg.push(bearingDeg(pts[i]!, pts[i + 1]!));

  // Turn at each interior vertex.
  const turnAt: number[] = new Array(pts.length).fill(0);
  for (let i = 1; i + 1 < pts.length; i++) turnAt[i] = headingDelta(seg[i - 1]!, seg[i]!);

  // Cluster consecutive vertices that turn the same way by a few degrees or more and sit close together. A cluster
  // spans at most MAX_SPAN_M, so a long winding path is not read as one big turn.
  interface Cluster { first: number; last: number; sum: number; peak: number }
  const clusters: Cluster[] = [];
  let cur: Cluster | null = null;
  for (let i = 1; i + 1 < pts.length; i++) {
    const t = turnAt[i]!;
    if (Math.abs(t) < MEMBER_DEG) {
      if (cur && cum[i]! - cum[cur.last]! > o.clusterM) { clusters.push(cur); cur = null; }
      continue;
    }
    if (cur && Math.sign(t) === Math.sign(cur.sum) && cum[i]! - cum[cur.last]! <= o.clusterM && cum[i]! - cum[cur.first]! <= MAX_SPAN_M) {
      cur.last = i;
      cur.sum += t;
      if (Math.abs(t) > Math.abs(turnAt[cur.peak]!)) cur.peak = i;
    } else {
      if (cur) clusters.push(cur);
      cur = { first: i, last: i, sum: t, peak: i };
    }
  }
  if (cur) clusters.push(cur);

  const turns = clusters.filter((c) => Math.abs(c.sum) >= o.minTurnDeg);

  const out: Manoeuvre[] = [];
  const startHeading = seg[0]!;
  out.push({
    kind: 'start', bearingChange: 0, headingDeg: startHeading, alongM: 0, position: pts[0]!, fromPreviousM: 0,
    reference: { kind: 'distance', metres: 0 }, // replaced below
  });
  for (const c of turns) {
    const v = c.peak;
    const alongM = cum[v]!;
    out.push({
      kind: 'turn',
      turn: turnKindFor(c.sum),
      bearingChange: c.sum,
      headingDeg: seg[Math.min(c.last, seg.length - 1)]!,
      alongM,
      position: pts[v]!,
      fromPreviousM: 0,
      reference: { kind: 'distance', metres: 0 },
    });
  }
  out.push({
    kind: 'arrive', bearingChange: 0, headingDeg: seg[seg.length - 1]!, alongM: totalM, position: pts[pts.length - 1]!,
    fromPreviousM: 0, reference: { kind: 'distance', metres: 0 },
  });

  for (let i = 1; i < out.length; i++) out[i]!.fromPreviousM = out[i]!.alongM - out[i - 1]!.alongM;
  for (let i = 1; i < out.length; i++) {
    const m = out[i]!;
    if (m.kind === 'turn') m.reference = pickReference(m, out[i - 1]!, features, o);
    else m.reference = { kind: 'distance', metres: m.fromPreviousM };
  }
  return out;
}

// ---------------------------------------------------------------- street names

/** A stretch of the walk on one way, from the walking graph (`walkFeatures.streetSpans`). Names are only used where `slow`. */
export interface StreetSpan {
  name?: string;
  /** Metres along the path where the stretch starts and ends. */
  fromM: number;
  toM: number;
  /** A street slow enough to read a sign on (residential, living street, pedestrian street). */
  slow: boolean;
}

export interface AttachStreetOptions {
  /** A street counts as the one turned into when it starts within this many metres of the turn. Default 20. */
  reachM?: number;
  /** ...and the walk stays on it for at least this many metres past the turn. Default 15. */
  minLengthM?: number;
}

const ABBREVIATIONS: Record<string, string> = {
  St: 'Street', Rd: 'Road', Ave: 'Avenue', Av: 'Avenue', Pde: 'Parade', Cres: 'Crescent', Dr: 'Drive', Ln: 'Lane', Pl: 'Place',
  Hwy: 'Highway', Cl: 'Close', Ct: 'Court', Tce: 'Terrace', Blvd: 'Boulevard', Bvd: 'Boulevard', Cct: 'Circuit', Esp: 'Esplanade',
};

/**
 * A street name for speech: the last word is spelt out when it is a standard abbreviation ("George St" to "George Street").
 * Only the last word: a leading "St" is usually Saint ("St Marys Rd"), so it is left alone.
 */
export function spokenStreetName(name: string): string {
  const words = name.split(' ');
  if (words.length < 2) return name;
  const full = ABBREVIATIONS[words[words.length - 1]!.replace(/\.$/, '')];
  if (full) words[words.length - 1] = full;
  return words.join(' ');
}

/**
 * Adds `onto` to each turn that leads onto a named slow street (spec 2.1: names only where easy to confirm, never the
 * only cue). Needs a name, a slow street, a stretch that starts within `reachM` of the turn and carries on for `minLengthM`,
 * and a name different from the street just left. Fast or unnamed streets, and turns with no such stretch, are unchanged.
 * Returns new objects; the input is not touched.
 */
export function attachStreets(manoeuvres: readonly Manoeuvre[], streets: readonly StreetSpan[], options: AttachStreetOptions = {}): Manoeuvre[] {
  const reach = options.reachM ?? 20, minLen = options.minLengthM ?? 15;
  return manoeuvres.map((m) => {
    if (m.kind !== 'turn' || m.turn === 'u_turn') return m;
    let best = -1;
    streets.forEach((s, i) => {
      if (!s.name || !s.slow) return;
      if (Math.abs(s.fromM - m.alongM) > reach || s.toM - Math.max(s.fromM, m.alongM) < minLen) return;
      if (best < 0 || Math.abs(s.fromM - m.alongM) < Math.abs(streets[best]!.fromM - m.alongM)) best = i;
    });
    if (best < 0) return m;
    const chosen = streets[best]!;
    if (best > 0 && streets[best - 1]!.name === chosen.name) return m;
    return { ...m, onto: chosen.name! };
  });
}

const LANDMARK_KINDS: ReadonlySet<PathFeature['kind']> = new Set(['signals', 'zebra', 'crossing', 'station_exit', 'station_entrance', 'landmark']);

/** The reference ladder (spec 2.1): landmark, then a count of simple things, then time, then distance. */
function pickReference(m: Manoeuvre, prev: Manoeuvre, features: readonly PathFeature[], o: typeof DEFAULTS): Reference {
  // 1. A landmark that is visible without looking for it, closest to the turn.
  let best: PathFeature | undefined;
  let bestD = Infinity;
  for (const f of features) {
    if (!LANDMARK_KINDS.has(f.kind)) continue;
    if (f.kind === 'landmark' && !f.name) continue; // a landmark nobody can name is no help
    const d = Math.abs(f.alongM - m.alongM);
    if (d <= o.landmarkM && d < bestD) { best = f; bestD = d; }
  }
  if (best) return { kind: 'landmark', feature: best };

  // 2. A count of side streets on the side of the turn, from the previous manoeuvre to the turn (the turn's own street counts).
  const side: 'left' | 'right' | null =
    m.turn && m.turn.endsWith('left') ? 'left' : m.turn && m.turn.endsWith('right') ? 'right' : null;
  if (side) {
    const lo = prev.alongM + 5; // do not count the street we are standing at
    const hi = m.alongM + 5; // the turn's own street sits at the turn
    const n = features.filter((f) => f.kind === 'junction' && f.alongM > lo && f.alongM <= hi && (f.side === side || f.side === 'both')).length;
    const ownStreet = features.some((f) => f.kind === 'junction' && Math.abs(f.alongM - m.alongM) <= 5 && (f.side === side || f.side === 'both'));
    if (ownStreet && n >= 1 && n <= 3) return { kind: 'count', n, side };
  }

  // 3 and 4. Time, or distance when short and obvious.
  const metres = m.fromPreviousM;
  if (metres <= 80) return { kind: 'distance', metres };
  return { kind: 'time', seconds: metres / o.speedMps };
}

// ---------------------------------------------------------------- wording

/**
 * Every phrase the walker hears, in one table. Placeholders: {dir} turn phrase, {at} landmark phrase, {time},
 * {dist}, {ordinal}, {side}, {heading}, {then}. Edit here without touching logic.
 */
export const GUIDANCE_WORDING = {
  dir: {
    sharp_left: 'sharp left', left: 'left', slight_left: 'slightly left',
    slight_right: 'slightly right', right: 'right', sharp_right: 'sharp right', u_turn: 'around',
  } as Record<TurnKind, string>,
  landmark: {
    signals: 'the lights',
    zebra: 'the zebra crossing',
    crossing: 'the crossing',
    station_exit: 'the {name} exit',
    // A station entrance (v82). Which one is used depends on the mapped name: none, one that already says "entrance" or
    // "exit", one that ends in "Station", or any other (usually the street it opens onto).
    station_entrance: 'the {name} station entrance',
    station_entrance_unnamed: 'the station entrance',
    station_entrance_says_entrance: 'the {name}',
    station_entrance_of_station: 'the {name} entrance',
    landmark: '{name}',
  } as Record<string, string>,
  ordinal: ['', 'next', 'second', 'third'] as string[],
  start: 'Head {heading}.',
  arrive: 'You have arrived.',
  arriveNear: 'Your destination is just ahead.',
  early: {
    landmark: 'In about {time}, turn {dir} at {at}.',
    count: 'In about {time}, take the {ordinal} street on the {side}.',
    time: 'In about {time}, turn {dir}.',
    distance: 'In {dist}, turn {dir}.',
  },
  prepare: {
    landmark: 'Get ready to turn {dir} at {at}.',
    count: 'Get ready. The {ordinal} street on the {side} is the turn.',
    time: 'Get ready to turn {dir}.',
    distance: 'Get ready to turn {dir}.',
  },
  now: 'Turn {dir} now.',
  nowOnto: 'Turn {dir} onto {street} now.',
  nowUturn: 'Turn around now.',
  then: ', then {dir} at the next corner',
  keepGoing: 'Keep going. Nothing to do for the next {time}.',
  keepGoingLong: 'Keep going for about {dist}, about {time}.',
};

export type Stage = 'early' | 'prepare' | 'now';

export interface InstructionContext {
  /** Seconds until the manoeuvre at the current walking speed (used for "in about a minute"). */
  secondsToGo?: number;
  /** Metres until the manoeuvre (used for the distance reference). */
  metresToGo?: number;
  /** The manoeuvre after this one, for "then right at the next corner" when it is within about 15 seconds. */
  next?: Manoeuvre;
  /** Walking speed, default 1.25 m/s. */
  speedMps?: number;
}

export interface Instruction {
  /** For the screen. */
  text: string;
  /** For speech synthesis and VoiceOver: no abbreviations. */
  spoken: string;
}

const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];

/** "a few seconds", "half a minute", "a minute", "two minutes", "12 minutes". */
export function timePhrase(seconds: number): string {
  const s = Math.max(0, seconds);
  if (s < 25) return 'a few seconds';
  if (s < 45) return 'half a minute';
  if (s < 90) return 'a minute';
  const min = Math.round(s / 60);
  return `${min <= 10 ? WORDS[min] : String(min)} minutes`;
}

/** Distance for the screen: "50 m", "300 m", "1.2 km". Rounded to what a walker can judge. */
export function distancePhrase(metres: number, forSpeech = false): string {
  const unit = forSpeech ? ' metres' : ' m';
  const m = Math.max(0, metres);
  if (m >= 1000) {
    const km = Math.round(m / 100) / 10;
    return `${km}${forSpeech ? ' kilometres' : ' km'}`;
  }
  const step = m < 100 ? 10 : m < 500 ? 50 : 100;
  return `${Math.max(step, Math.round(m / step) * step)}${unit}`;
}

function fill(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? '');
}

function landmarkPhrase(f: PathFeature, wording: typeof GUIDANCE_WORDING): string {
  let key: string = f.kind;
  if (f.kind === 'station_entrance') {
    const name = (f.name ?? '').trim();
    key = !name ? 'station_entrance_unnamed'
      : /\b(entrance|exit)\b/i.test(name) ? 'station_entrance_says_entrance'
      : /\bstation$/i.test(name) ? 'station_entrance_of_station'
      : 'station_entrance';
  }
  const t = wording.landmark[key] ?? '{name}';
  return fill(t, { name: f.name ?? '' }).trim();
}

function capital(s: string): string {
  return s.length ? s[0]!.toUpperCase() + s.slice(1) : s;
}

/**
 * The words for one manoeuvre at one stage. Start and arrive have fixed phrases (the stage is ignored).
 * A second manoeuvre within about 15 seconds is appended once ("Turn left now, then right at the next corner.").
 */
export function instructionFor(
  m: Manoeuvre,
  stage: Stage,
  ctx: InstructionContext = {},
  wording: typeof GUIDANCE_WORDING = GUIDANCE_WORDING,
): Instruction {
  if (m.kind === 'start') {
    const t = fill(wording.start, { heading: compassName(m.headingDeg) });
    return { text: t, spoken: t };
  }
  if (m.kind === 'arrive') {
    const t = stage === 'now' ? wording.arrive : wording.arriveNear;
    return { text: t, spoken: t };
  }

  const speed = ctx.speedMps ?? DEFAULTS.speedMps;
  const dir = wording.dir[m.turn ?? 'right'];
  const build = (speech: boolean): string => {
    let s: string;
    if (stage === 'now') {
      s = m.turn === 'u_turn' ? wording.nowUturn
        : m.onto ? fill(wording.nowOnto, { dir, street: speech ? spokenStreetName(m.onto) : m.onto })
        : fill(wording.now, { dir });
    } else {
      const ref = m.reference;
      const secs = ctx.secondsToGo ?? (ctx.metresToGo !== undefined ? ctx.metresToGo / speed : m.fromPreviousM / speed);
      const metres = ctx.metresToGo ?? m.fromPreviousM;
      const tpl = stage === 'early' ? wording.early : wording.prepare;
      const vars: Record<string, string> = { dir, time: timePhrase(secs), dist: distancePhrase(metres, speech) };
      if (ref.kind === 'landmark') { vars.at = landmarkPhrase(ref.feature, wording); s = fill(tpl.landmark, vars); }
      else if (ref.kind === 'count') { vars.ordinal = wording.ordinal[ref.n] ?? String(ref.n); vars.side = ref.side; s = fill(tpl.count, vars); }
      else if (ref.kind === 'time') s = fill(tpl.time, vars);
      else s = fill(tpl.distance, vars);
    }
    // Never two manoeuvres in one sentence unless the second follows within about 15 seconds.
    const n = ctx.next;
    if (n && n.kind === 'turn' && n.fromPreviousM / speed <= 15) {
      s = s.replace(/\.$/, '') + fill(wording.then, { dir: wording.dir[n.turn ?? 'right'] }) + '.';
    }
    return capital(s.replace('about a few seconds', 'a few seconds'));
  };
  return { text: build(false), spoken: build(true) };
}

/**
 * Reassurance on a straight stretch, so silence is not mistaken for a fault (spec 2.2). Returns null when the
 * next manoeuvre is under two minutes away. Long straights also give the distance.
 */
export function keepGoingText(
  secondsToNext: number,
  metresToNext?: number,
  forSpeech = false,
  wording: typeof GUIDANCE_WORDING = GUIDANCE_WORDING,
): string | null {
  if (secondsToNext < 120) return null;
  if (metresToNext !== undefined && metresToNext >= 600) {
    return fill(wording.keepGoingLong, { dist: distancePhrase(metresToNext, forSpeech), time: timePhrase(secondsToNext) });
  }
  return fill(wording.keepGoing, { time: timePhrase(secondsToNext) });
}

// ---------------------------------------------------------------- when to speak

export interface AnnounceOptions {
  /** Walking speed, default 1.25 m/s. */
  speedMps?: number;
  /** Early heads-up this many seconds ahead (default 120); skipped when the previous manoeuvre was closer than this. */
  earlySec?: number;
  /** Prepare cue seconds ahead (default 15), never under `minPrepareM`. */
  prepareSec?: number;
  minPrepareM?: number;
  /** "Now" cue seconds ahead (default 4), never under `minNowM`. */
  nowSec?: number;
  minNowM?: number;
}

/** What has already been said: per manoeuvre index, the latest stage announced. */
export type AnnounceState = Readonly<Record<number, Stage>>;
const RANK: Record<Stage, number> = { early: 1, prepare: 2, now: 3 };

export interface Announcement {
  index: number;
  stage: Stage;
  instruction: Instruction;
}

/**
 * Decides whether to say something now. Give it the manoeuvres, the metres walked along the path (from
 * `progressAlongPath`) and what has already been said; it returns the one announcement due (or null) and the
 * new state. Each stage of each manoeuvre is said at most once, a later stage replaces an earlier one that was
 * skipped, and the early stage is dropped when the walker has less than `earlySec` between two manoeuvres.
 */
export function nextAnnouncement(
  manoeuvres: readonly Manoeuvre[],
  alongM: number,
  state: AnnounceState = {},
  options: AnnounceOptions = {},
  wording: typeof GUIDANCE_WORDING = GUIDANCE_WORDING,
): { announcement: Announcement | null; state: AnnounceState } {
  const speed = options.speedMps ?? DEFAULTS.speedMps;
  const earlySec = options.earlySec ?? 120;
  const prepareM = Math.max(options.minPrepareM ?? 20, (options.prepareSec ?? 15) * speed);
  const nowM = Math.max(options.minNowM ?? 8, (options.nowSec ?? 4) * speed);

  // The first manoeuvre ahead of the walker that has something left to say.
  for (let i = 0; i < manoeuvres.length; i++) {
    const m = manoeuvres[i]!;
    if (m.kind === 'start') continue;
    const toGoM = m.alongM - alongM;
    if (toGoM < -nowM) continue; // passed
    const said = state[i] ? RANK[state[i]!] : 0;

    let stage: Stage | null = null;
    if (m.kind === 'arrive') {
      if (toGoM <= nowM) stage = 'now';
      else if (toGoM <= prepareM) stage = 'prepare';
    } else if (toGoM <= nowM) stage = 'now';
    else if (toGoM <= prepareM) stage = 'prepare';
    else if (toGoM <= earlySec * speed && m.fromPreviousM > earlySec * speed) stage = 'early';

    if (stage && RANK[stage] > said) {
      const next = manoeuvres[i + 1];
      const instruction = instructionFor(m, stage, { metresToGo: Math.max(0, toGoM), speedMps: speed, next }, wording);
      return { announcement: { index: i, stage, instruction }, state: { ...state, [i]: stage } };
    }
    // Something ahead is still waiting for its stage, so nothing later should be announced first.
    if (toGoM > nowM) break;
  }
  return { announcement: null, state };
}
