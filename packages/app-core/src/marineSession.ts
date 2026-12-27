/**
 * Live boating, first slice (M11; docs/marine-navigation.md section 3.4): turns a stream of position fixes into progress along
 * a planned route. Pure logic, no phone calls. Position is in cell units like the planner, with the accuracy in metres. It
 * states its accuracy, never hides it, and never switches route by itself: an off-route boat is told so and offered a new
 * plan. Every figure is proposed and untried. Not built: reading the phone's location, a screen, speech.
 */
import { crossTrackMetres, marineLegs, KNOTS_TO_MPS, turnPhrase, formatDistance, type BoatProfile, type Cell, type Point } from './marine';

export interface MarineFix {
  x: number;
  y: number;
  /** Metres, as the phone reports it. */
  accuracyM: number;
  /** Course over ground in degrees and speed over ground in knots, when known. */
  cogDeg?: number;
  sogKnots?: number;
  timeMs: number;
}

export interface MarineSession {
  waypoints: readonly Cell[];
  cellM: number;
  /** Index of the leg being sailed: from waypoints[leg] to waypoints[leg + 1]. */
  leg: number;
  lastFix?: MarineFix;
}

export const startSession = (waypoints: readonly Cell[], cellM: number): MarineSession => ({ waypoints, cellM, leg: 0 });

/** After this long without a fix the position is lost and no longer guessed. Proposed 60 seconds. */
export const MAX_DEAD_RECKONING_SECONDS = 60;
/** A fix older than this at the time of use is projected forward. Proposed 5 seconds. */
export const STALE_FIX_SECONDS = 5;

export interface MarinePosition extends Point {
  accuracyM: number;
  estimated: boolean;
}

/** Projects the last fix forward along its course and speed. Accuracy widens by a tenth of the distance run, plus 2 m a second (proposed). Undefined when the fix is too old, or has no course and speed. */
export function deadReckon(fix: MarineFix, nowMs: number, cellM: number): MarinePosition | undefined {
  const seconds = (nowMs - fix.timeMs) / 1000;
  if (seconds <= STALE_FIX_SECONDS) return { x: fix.x, y: fix.y, accuracyM: fix.accuracyM, estimated: false };
  if (seconds > MAX_DEAD_RECKONING_SECONDS || fix.cogDeg === undefined || fix.sogKnots === undefined) return undefined;
  const metres = fix.sogKnots * KNOTS_TO_MPS * seconds, rad = (fix.cogDeg * Math.PI) / 180;
  return { x: fix.x + (Math.sin(rad) * metres) / cellM, y: fix.y + (Math.cos(rad) * metres) / cellM, accuracyM: fix.accuracyM + metres * 0.1 + 2 * seconds, estimated: true };
}

export interface SessionUpdate {
  session: MarineSession;
  position?: MarinePosition;
  /** Sentence about how far the position can be trusted; empty when it is good. */
  accuracyNote: string;
  legIndex: number;
  crossTrackM?: number;
  offRoute: boolean;
  arrived: boolean;
  remainingMetres?: number;
  etaMinutes?: number;
  /** The next thing to do, when a waypoint is near. */
  instruction?: string;
}

/** A boat is off route beyond this many metres from the leg: at least 100 m and twice the accuracy. Proposed. */
export const offRouteMetres = (accuracyM: number): number => Math.max(100, 2 * accuracyM);
/** A waypoint counts as reached within this many metres: at least 30 m, or the accuracy. Proposed. */
export const arrivalMetres = (accuracyM: number): number => Math.max(30, accuracyM);

export function updateSession(session: MarineSession, fix: MarineFix | undefined, nowMs: number, boat: BoatProfile, units: 'nautical' | 'metric' = 'nautical'): SessionUpdate {
  const last = fix ?? session.lastFix;
  const base: SessionUpdate = { session: fix ? { ...session, lastFix: fix } : session, accuracyNote: '', legIndex: session.leg, offRoute: false, arrived: false };
  const position = last ? deadReckon(last, nowMs, session.cellM) : undefined;
  if (!position) return { ...base, accuracyNote: 'Position lost. Do not rely on the route; check your position another way.' };
  const wps = session.waypoints, cellM = session.cellM;
  const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y) * cellM;
  const arrive = arrivalMetres(position.accuracyM);
  let leg = session.leg;
  while (leg < wps.length - 2 && dist(position, wps[leg + 1]!) <= arrive) leg++;
  const arrived = dist(position, wps[wps.length - 1]!) <= arrive;
  const a = wps[leg]!, b = wps[leg + 1]!;
  const xtk = crossTrackMetres(position, a, b, cellM);
  const toNext = dist(position, b);
  let remaining = toNext;
  for (let i = leg + 1; i < wps.length - 1; i++) remaining += dist(wps[i]!, wps[i + 1]!);
  const speedMps = (last!.sogKnots ?? 0) >= 1 ? last!.sogKnots! * KNOTS_TO_MPS : boat.cruiseKnots * KNOTS_TO_MPS;
  const notes: string[] = [];
  if (position.estimated) notes.push(`Position is estimated from your last course and speed, accurate to about ${Math.round(position.accuracyM)} m.`);
  else if (position.accuracyM > 50) notes.push(`Position accuracy is poor, about ${Math.round(position.accuracyM)} m. Do not rely on it near hazards.`);
  let instruction: string | undefined;
  if (!arrived && leg < wps.length - 2 && toNext <= Math.max(300, speedMps * 60)) {
    const legs = marineLegs(wps.slice(leg, leg + 3), cellM);
    instruction = `In ${formatDistance(toNext, units)}, ${turnPhrase(legs[0]!.bearingDeg, legs[1]!.bearingDeg).toLowerCase()}.`;
  }
  return {
    session: { ...base.session, leg }, position, accuracyNote: notes.join(' '), legIndex: leg, crossTrackM: xtk,
    offRoute: !arrived && xtk > offRouteMetres(position.accuracyM), arrived, remainingMetres: remaining, etaMinutes: remaining / speedMps / 60,
    ...(instruction ? { instruction } : {}),
  };
}
