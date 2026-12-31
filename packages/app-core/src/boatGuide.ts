/**
 * Live boat guidance (v198): follows a route from `planBoat` with the session logic in `marineSession.ts`.
 * The planned line is dense, so it is first reduced to its turning points, held in metres east and north of the start.
 * It never changes route by itself: an off-route boat is told so and the screen offers a new plan.
 * Every figure is proposed and untried on the water. It does not check for hazards, traffic, tide or depth.
 */
import { crossTrackMetres, formatDistance, marineLegs, type BoatProfile, type Cell } from './marine';
import { startSession, updateSession, type MarineSession } from './marineSession';

export interface LatLonPoint { lat: number; lon: number }

export interface BoatGuide {
  origin: LatLonPoint;
  session: MarineSession;
  /** What has been spoken, so nothing is repeated on every fix. */
  said: { leg: number; offRoute: boolean; arrived: boolean; lost: boolean };
}

export interface BoatFix {
  lat: number;
  lon: number;
  accuracyM: number;
  speedMps?: number;
  courseDeg?: number;
}

export interface BoatGuideView {
  status: 'on_route' | 'off_route' | 'arrived' | 'lost';
  speech?: string;
  instruction?: string;
  accuracyNote: string;
  headingDeg?: number;
  offByM?: number;
  remainingM?: number;
  etaMinutes?: number;
}

/** How far the simplified line may sit from the planned one. Small, so it does not cut a corner into the shallows. */
export const BOAT_SIMPLIFY_M = 15;

const M_PER_DEG = 111_320;
const toMetres = (o: LatLonPoint, p: LatLonPoint): Cell => ({
  x: (p.lon - o.lon) * M_PER_DEG * Math.cos((o.lat * Math.PI) / 180),
  y: (p.lat - o.lat) * M_PER_DEG,
});

/** Douglas-Peucker: keeps only the points that are needed to stay within `tolerance` of the line. */
function turningPoints(line: readonly Cell[], tolerance: number): Cell[] {
  if (line.length <= 2) return [...line];
  const first = line[0]!, last = line[line.length - 1]!;
  let far = 0, at = 0;
  for (let i = 1; i < line.length - 1; i++) {
    const d = crossTrackMetres(line[i]!, first, last, 1);
    if (d > far) { far = d; at = i; }
  }
  if (far <= tolerance) return [first, last];
  return [...turningPoints(line.slice(0, at + 1), tolerance).slice(0, -1), ...turningPoints(line.slice(at), tolerance)];
}

export function startBoatGuide(path: readonly LatLonPoint[]): BoatGuide {
  if (path.length < 2) throw new Error('A route needs at least two points');
  const origin = path[0]!;
  const waypoints = turningPoints(path.map((p) => toMetres(origin, p)), BOAT_SIMPLIFY_M);
  return { origin, session: startSession(waypoints, 1), said: { leg: -1, offRoute: false, arrived: false, lost: false } };
}

/** A boat that cut a corner wide of the waypoint moves on to the next leg once that leg is clearly the nearer one. */
function skipPassedLegs(session: MarineSession, at: Cell): MarineSession {
  const w = session.waypoints;
  let leg = session.leg;
  while (leg < w.length - 2) {
    const a = w[leg]!, b = w[leg + 1]!;
    const past = (at.x - a.x) * (b.x - a.x) + (at.y - a.y) * (b.y - a.y) >= (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
    if (!past || crossTrackMetres(at, b, w[leg + 2]!, 1) >= crossTrackMetres(at, a, b, 1)) break;
    leg++;
  }
  return leg === session.leg ? session : { ...session, leg };
}

/** `fix` undefined: no new position, so the last one is projected forward, and then reported lost. */
export function stepBoatGuide(guide: BoatGuide, fix: BoatFix | undefined, nowMs: number, cruiseKnots: number): { guide: BoatGuide; view: BoatGuideView } {
  const boat: BoatProfile = { type: 'runabout', lengthM: 1, powerKw: 1, cruiseKnots, fuelLitresPerHour: 1, draughtM: 0.5 };
  const at = fix ? toMetres(guide.origin, fix) : undefined;
  const marine = fix && at ? {
    ...at, accuracyM: fix.accuracyM, timeMs: nowMs,
    ...(fix.courseDeg !== undefined ? { cogDeg: fix.courseDeg } : {}),
    ...(fix.speedMps !== undefined ? { sogKnots: fix.speedMps * (3600 / 1852) } : {}),
  } : undefined;
  const held = at ? skipPassedLegs(guide.session, at) : guide.session;
  const u = updateSession(held, marine, nowMs, boat);
  const said = { ...guide.said };
  const speech: string[] = [];

  if (!u.position) {
    if (!said.lost) speech.push('Position lost.');
    said.lost = true;
    return { guide: { ...guide, session: u.session, said }, view: { status: 'lost', accuracyNote: u.accuracyNote, ...(speech.length ? { speech: speech.join(' ') } : {}) } };
  }
  said.lost = false;

  const w = u.session.waypoints;
  const headingDeg = marineLegs([w[u.legIndex]!, w[u.legIndex + 1]!], 1)[0]!.bearingDeg;
  if (u.arrived) {
    if (!said.arrived) speech.push('You have arrived.');
    said.arrived = true;
  } else if (u.offRoute) {
    if (!said.offRoute) speech.push('You are off the planned route. Check the water around you.');
    said.offRoute = true;
  } else {
    said.offRoute = false;
    // One announcement per waypoint, when it first comes near.
    if (u.instruction && said.leg !== u.legIndex) {
      speech.push(u.instruction);
      said.leg = u.legIndex;
    }
  }

  return {
    guide: { ...guide, session: u.session, said },
    view: {
      status: u.arrived ? 'arrived' : u.offRoute ? 'off_route' : 'on_route',
      accuracyNote: u.accuracyNote,
      headingDeg,
      offByM: u.crossTrackM!,
      remainingM: u.remainingMetres!,
      etaMinutes: u.etaMinutes!,
      ...(u.instruction && !u.offRoute && !u.arrived ? { instruction: u.instruction } : {}),
      ...(speech.length ? { speech: speech.join(' ') } : {}),
    },
  };
}

export const boatDistanceText = (metres: number): string => (metres < 1000 ? `${Math.round(metres)} m` : formatDistance(metres, 'nautical'));
