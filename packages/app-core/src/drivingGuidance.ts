/**
 * Driving instruction wording (M10a; docs/road-navigation.md section 2). Pure logic: manoeuvres along a route go in,
 * words and the moment to say them come out. There is no road graph yet, so nothing feeds this from a real road.
 *
 * The rule behind it: the driver never has to look closely. References are used in this order: lights, simple counts
 * (exits, streets), time, then distance (long stretches only). Lane advice is M10b and M10c, not here.
 */

export type DriveStage = 'early' | 'prepare' | 'now';
export type DriveDirection = 'left' | 'right' | 'slight_left' | 'slight_right' | 'sharp_left' | 'sharp_right';

export interface DriveManoeuvre {
  kind: 'turn' | 'roundabout' | 'exit' | 'u_turn' | 'arrive';
  /** Metres from the start of the route. */
  alongM: number;
  /** For `turn` and `exit`; an exit without one is on the left, as usual in Australia. */
  direction?: DriveDirection;
  /** Posted limit of the road being driven into this manoeuvre, km/h. */
  limitKmh: number;
  motorway?: boolean;
  /** The junction of the manoeuvre has traffic lights. */
  signals?: boolean;
  /** Where the lights of OTHER junctions before this one are, metres along the route. Needed to say "next lights" truthfully. */
  earlierSignalsM?: readonly number[];
  /** Streets on the same side passed before this turn (metres along). Undefined: not known, so no street count is said. */
  earlierStreetsM?: readonly number[];
  /** For `exit`: where the earlier exits are, metres along. Undefined: not known, so no exit count is said. */
  earlierExitsM?: readonly number[];
  /** For `roundabout`: which exit to take, counting from 1. */
  roundaboutExit?: number;
  /** The street turned into; said only at a slow speed. */
  street?: string;
  /** Signed destination (OSM `destination`); said only for motorway exits, where signs are big. */
  destination?: string;
}

/** Seconds before the manoeuvre at which each stage is due. Proposed values, not tried in a car. */
export const DRIVE_LEAD_SEC: Record<DriveStage, number> = { early: 60, prepare: 20, now: 5 };
/** The least distance for each stage, so a crawling or stopped car is still warned in front of the junction. */
export const DRIVE_MIN_M: Record<DriveStage, number> = { early: 150, prepare: 60, now: 20 };
/** A second manoeuvre this soon after the first is said in the same sentence. */
const CHAIN_SEC = 15;
/** Street names are confirmable from a car only up to this limit (km/h). */
const SLOW_KMH = 50;

const VERB: Record<DriveDirection, string> = {
  left: 'turn left',
  right: 'turn right',
  slight_left: 'bear left',
  slight_right: 'bear right',
  sharp_left: 'turn sharp left',
  sharp_right: 'turn sharp right',
};
const ORDINAL = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth'];

const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** "about 30 seconds", "about a minute", "about 3 minutes". */
function aboutTime(seconds: number): string {
  if (seconds < 45) return `about ${Math.max(10, Math.round(seconds / 10) * 10)} seconds`;
  const minutes = Math.max(1, Math.round(seconds / 60));
  return minutes === 1 ? 'about a minute' : `about ${minutes} minutes`;
}

/** What to do, with no "when": "turn left", "take the second exit at the roundabout". */
function action(m: DriveManoeuvre): string {
  switch (m.kind) {
    case 'turn':
      return VERB[m.direction ?? 'left'];
    case 'u_turn':
      return 'make a U-turn';
    case 'exit':
      return `take the exit on the ${(m.direction ?? 'left').endsWith('right') ? 'right' : 'left'}`;
    case 'roundabout': {
      const nth = ORDINAL[m.roundaboutExit ?? 0];
      return nth ? `take the ${nth} exit at the roundabout` : 'go through the roundabout';
    }
    case 'arrive':
      return 'arrive';
  }
}

/** A reference the driver can see or count from where the car is now, or undefined when there is none. */
function seenReference(m: DriveManoeuvre, atM: number): string | undefined {
  const ahead = (list: readonly number[]): number => list.filter((x) => x > atM && x < m.alongM).length;
  if (m.kind === 'turn' && m.signals && m.earlierSignalsM) {
    const before = ahead(m.earlierSignalsM);
    if (before === 0) return `${action(m)} at the next lights`;
    if (before === 1) return `${action(m)} at the second set of lights`;
  }
  if (m.kind === 'exit' && m.earlierExitsM) {
    const before = ahead(m.earlierExitsM);
    if (before === 0) return 'take the next exit';
    if (before === 1) return 'take the exit after next';
  }
  if (m.kind === 'turn' && !m.signals && m.limitKmh <= SLOW_KMH && m.earlierStreetsM && (m.direction === 'left' || m.direction === 'right')) {
    const before = ahead(m.earlierStreetsM);
    if (before <= 2) return `take the ${before === 0 ? 'next' : ORDINAL[before + 1]} street on the ${m.direction}`;
  }
  return undefined;
}

export interface DriveInstructionContext {
  /** Where the car is, metres along the route. */
  alongM: number;
  speedMps: number;
  /** The manoeuvre after this one, to chain when it follows closely. */
  next?: DriveManoeuvre;
}

/** A stopped car has no time to a junction, so timing uses the posted limit's half, at least 5 m/s. */
const timingSpeed = (speedMps: number, limitKmh: number): number => Math.max(speedMps, limitKmh / 3.6 / 2, 5);

export function driveInstruction(m: DriveManoeuvre, stage: DriveStage, context: DriveInstructionContext): string {
  const speed = timingSpeed(context.speedMps, m.limitKmh);
  const seconds = Math.max(0, m.alongM - context.alongM) / speed;
  if (m.kind === 'arrive') {
    return stage === 'now' ? 'You have arrived.' : `You'll arrive in ${aboutTime(seconds)}.`;
  }
  const then =
    context.next && context.next.kind !== 'arrive' && (context.next.alongM - m.alongM) / speed <= CHAIN_SEC ? `, then ${action(context.next)}` : '';
  const slowStreet = m.kind === 'turn' && m.street && !m.motorway && m.limitKmh <= SLOW_KMH ? ` into ${m.street}` : '';
  const towards = m.kind === 'exit' && m.motorway && m.destination ? `, towards ${m.destination}` : '';
  if (stage === 'now') return `${capital(action(m))}${slowStreet} now${towards}${then}.`;
  const seen = seenReference(m, context.alongM);
  if (stage === 'prepare') {
    // A chained pair is said without "get ready", which would make the sentence too long to take in.
    const what = seen ?? `${action(m)} very shortly`;
    return then ? `${capital(what)}${towards}${then}.` : `Get ready to ${what}${towards}.`;
  }
  const what = seen ?? action(m);
  return seen ? `${capital(what)}${towards}${then}.` : `In ${aboutTime(seconds)}, ${what}${towards}${then}.`;
}

/** For a long stretch with nothing to do: distance is the reference. Undefined when the next manoeuvre is close. */
export function driveStayText(next: DriveManoeuvre, context: { alongM: number; speedMps: number }): string | undefined {
  const metres = next.alongM - context.alongM;
  if (metres / timingSpeed(context.speedMps, next.limitKmh) < 180 || metres < 2000) return undefined;
  const km = metres < 10_000 ? Math.round(metres / 1000) : Math.round(metres / 5000) * 5;
  return `Stay on ${next.motorway ? 'the motorway' : 'this road'} for ${km} kilometres.`;
}

/** The latest stage already said for each manoeuvre, by its index. */
export type DriveSaid = Readonly<Record<number, DriveStage>>;
const RANK: Record<DriveStage, number> = { early: 1, prepare: 2, now: 3 };

export interface DriveAnnouncement {
  index: number;
  stage: DriveStage;
  text: string;
  said: DriveSaid;
}

/**
 * What to say at this position, if anything: the next manoeuvre ahead, at the latest stage that is due and not yet
 * said (a stage passed while the app was quiet is skipped, not said late). A manoeuvre already chained into the one
 * before it is not warned about early again.
 */
export function nextDriveAnnouncement(
  manoeuvres: readonly DriveManoeuvre[],
  position: { alongM: number; speedMps: number },
  said: DriveSaid = {},
): DriveAnnouncement | undefined {
  const index = manoeuvres.findIndex((m) => m.alongM >= position.alongM);
  const m = manoeuvres[index];
  if (!m) return undefined;
  const speed = timingSpeed(position.speedMps, m.limitKmh);
  const metres = m.alongM - position.alongM;
  const due = (['now', 'prepare', 'early'] as const).find((s) => metres <= Math.max(DRIVE_MIN_M[s], DRIVE_LEAD_SEC[s] * speed));
  const before = said[index];
  if (!due || (before && RANK[before] >= RANK[due])) return undefined;
  const previous = manoeuvres[index - 1];
  const chained = previous !== undefined && said[index - 1] !== undefined && (m.alongM - previous.alongM) / speed <= CHAIN_SEC;
  if (chained && due !== 'now') return undefined;
  const next = manoeuvres[index + 1];
  const text = driveInstruction(m, due, { ...position, ...(next ? { next } : {}) });
  return { index, stage: due, text, said: { ...said, [index]: due } };
}
