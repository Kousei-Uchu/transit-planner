/**
 * Turn-by-turn steps for a route on the compact road graph (M10k, v171). Reads only the route and the roads around it, so it
 * costs next to nothing beside the search. A step is announced only where the driver has to do or notice something: a bend with
 * no other road to take is never one.
 */
import type { CompactRoadGraph, CompactRoute } from './compactRoad';
import { haversine } from './roadGraph';

export type DriveStepKind = 'depart' | 'turn' | 'keep' | 'continue' | 'exit' | 'roundabout' | 'uturn' | 'arrive';

export interface DriveStep {
  kind: DriveStepKind;
  /** The sentence to show or speak. */
  text: string;
  /** Which way, for the arrow. Absent on departure, arrival and roundabouts. */
  direction?: 'left' | 'right' | 'slight-left' | 'slight-right' | 'sharp-left' | 'sharp-right' | 'straight';
  /** Street name, or route number when unnamed; empty when the road has neither. */
  road: string;
  /** Which roundabout exit to take, counting from 1. */
  exit?: number;
  lat: number;
  lon: number;
  /** Driving distance from here to the next step. */
  metres: number;
}

/** Directions are measured over this much road, so a kink right at a junction does not decide the wording. */
const LOOK_METRES = 25;
/** Under this many degrees counts as carrying straight on. */
const STRAIGHT = 25;

const E7 = 1e7;
const lat = (g: CompactRoadGraph, i: number): number => g.latE7[i]! / E7;
const lon = (g: CompactRoadGraph, i: number): number => g.lonE7[i]! / E7;
const tagsOf = (g: CompactRoadGraph, e: number): Readonly<Record<string, string>> => g.tagSets[g.wayTags[g.edgeWay[e]! >>> 1]!]!;
const roadName = (g: CompactRoadGraph, e: number): string => tagsOf(g, e).name ?? tagsOf(g, e).ref ?? '';
const isRoundabout = (g: CompactRoadGraph, e: number): boolean => tagsOf(g, e).junction === 'roundabout';

type Point = { lat: number; lon: number };
const pointOf = (g: CompactRoadGraph, i: number): Point => ({ lat: lat(g, i), lon: lon(g, i) });

/** Compass bearing in degrees from a to b (flat-earth, which is plenty over a few metres). */
function bearing(a: Point, b: Point): number {
  const east = (b.lon - a.lon) * Math.cos((a.lat * Math.PI) / 180);
  return (Math.atan2(east, b.lat - a.lat) * 180) / Math.PI;
}

/** The change of direction from one bearing to another, from -180 to 180; positive is to the right. */
const turnBetween = (from: number, to: number): number => ((((to - from) % 360) + 540) % 360) - 180;

/** The point `LOOK_METRES` along the route from path position `i`, going forwards (step 1) or backwards (step -1). */
function lookAlong(g: CompactRoadGraph, route: CompactRoute, i: number, step: 1 | -1): Point {
  let at = i, left = LOOK_METRES;
  for (;;) {
    const e = route.edges[step > 0 ? at : at - 1];
    if (e === undefined) return pointOf(g, route.path[at]!);
    const metres = g.edgeMetres[e]!;
    if (metres >= left) {
      // Part way along this piece: a long one must not set the direction by where it ends up.
      const a = pointOf(g, route.path[at]!), b = pointOf(g, route.path[at + step]!);
      const t = left / metres;
      return { lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t };
    }
    left -= metres;
    at += step;
  }
}

function directionOf(angle: number): NonNullable<DriveStep['direction']> {
  const size = Math.abs(angle);
  if (size < STRAIGHT) return 'straight';
  const side = angle < 0 ? 'left' : 'right';
  return size < 55 ? `slight-${side}` : size > 135 ? `sharp-${side}` : side;
}

const ordinal = (n: number): string => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`;

/** " onto George Street", or where the signs point for an unnamed ramp, or nothing. */
function onto(g: CompactRoadGraph, e: number): string {
  const name = roadName(g, e);
  if (name) return ` onto ${name}`;
  const signed = tagsOf(g, e).destination ?? tagsOf(g, e)['destination:ref'];
  return signed ? ` towards ${signed.split(';').join(', ')}` : '';
}

/** The step needed where the route goes from edge `i - 1` to edge `i`, if any. */
function stepAt(g: CompactRoadGraph, route: CompactRoute, i: number): Omit<DriveStep, 'metres'> | undefined {
  const node = route.path[i]!, came = route.path[i - 1]!, next = route.path[i + 1]!;
  const before = route.edges[i - 1]!, after = route.edges[i]!;
  const road = roadName(g, after);
  const here = { road, lat: lat(g, node), lon: lon(g, node) };
  const corner = pointOf(g, node);
  const entered = bearing(lookAlong(g, route, i, -1), corner);
  const angle = turnBetween(entered, bearing(corner, lookAlong(g, route, i, 1)));

  if (next === came) return { ...here, kind: 'uturn', text: `Make a U-turn${onto(g, after)}` };

  // The other roads that could be taken from here (one-way roads coming in are not among them).
  const others: number[] = [];
  for (let e = g.firstEdge[node]!; e < g.firstEdge[node + 1]!; e++) if (e !== after && g.edgeTo[e] !== came) others.push(e);
  // With nowhere else to go it is only worth saying when it is a real corner onto a differently named road.
  const renamed = road !== '' && road !== roadName(g, before);
  if (others.length === 0 && !(renamed && Math.abs(angle) >= 55)) return undefined;

  const direction = directionOf(angle);
  const link = tagsOf(g, after).highway?.endsWith('_link') ?? false;
  if (link && tagsOf(g, before).highway === 'motorway') {
    const side = angle < 0 ? 'left' : 'right';
    return { ...here, kind: 'exit', direction: `slight-${side}`, text: `Take the exit on the ${side}${onto(g, after)}` };
  }

  if (Math.abs(angle) >= 55 || (direction !== 'straight' && renamed)) {
    const words = direction.replace('-', ' ');
    const phrase = direction.startsWith('slight') || direction.startsWith('sharp') ? `${words[0]!.toUpperCase()}${words.slice(1)}` : `Turn ${words}`;
    return { ...here, kind: 'turn', direction, text: `${phrase}${onto(g, after)}` };
  }

  // A fork: another road leaves at nearly the same angle, so say which side to hold.
  const rival = others
    .map((e) => turnBetween(entered, bearing(corner, pointOf(g, g.edgeTo[e]!))))
    .find((a) => Math.abs(a) < 45 && Math.abs(a - angle) < 60);
  const sameRoad = road !== '' && road === roadName(g, before);
  if (rival !== undefined && !sameRoad) {
    const side = angle < rival ? 'left' : 'right';
    return { ...here, kind: 'keep', direction: `slight-${side}`, text: `Keep ${side}${onto(g, after)}` };
  }
  return renamed ? { ...here, kind: 'continue', direction: 'straight', text: `Continue${onto(g, after)}` } : undefined;
}

/** Two turns closer together than this, both the same way, are one turn back the way you came. */
const UTURN_GAP_METRES = 30;
/** A fork this close before the road gets its new name is announced with that name. */
const FORK_NAME_METRES = 80;

const sideOf = (s: DriveStep): 'left' | 'right' | undefined =>
  s.direction === 'left' || s.direction === 'sharp-left' ? 'left' : s.direction === 'right' || s.direction === 'sharp-right' ? 'right' : undefined;

/** Folds pairs of steps a driver would take as one, and says where unnamed forks lead. */
function tidy(steps: DriveStep[]): DriveStep[] {
  const out: DriveStep[] = [];
  for (const step of steps) {
    const last = out[out.length - 1];
    if (last?.kind === 'turn' && step.kind === 'turn' && last.metres <= UTURN_GAP_METRES && sideOf(last) && sideOf(last) === sideOf(step)) {
      // Across a gap in the median: right, a few metres, right again.
      out[out.length - 1] = {
        ...last, kind: 'uturn', direction: step.direction!, road: step.road, metres: last.metres + step.metres,
        text: `Make a U-turn${step.road ? ` onto ${step.road}` : ''}`,
      };
    } else if (last?.kind === 'keep' && step.kind === 'continue' && last.metres <= FORK_NAME_METRES) {
      out[out.length - 1] = {
        ...last, road: step.road, metres: last.metres + step.metres,
        text: `Keep ${last.direction === 'slight-left' ? 'left' : 'right'} onto ${step.road}`,
      };
    } else {
      out.push(step);
    }
  }
  // A fork onto a road with no name or sign says where it is heading, when a named road follows.
  return out.map((s, i) => {
    if (s.kind !== 'keep' || !/^Keep (left|right)$/.test(s.text)) return s;
    const ahead = out.slice(i + 1).find((t) => t.road !== '');
    return ahead ? { ...s, text: `${s.text} towards ${ahead.road}` } : s;
  });
}

/** The steps for a route, from departure to arrival. Empty when the start is the destination. */
export function driveSteps(g: CompactRoadGraph, route: CompactRoute): DriveStep[] {
  const { path, edges } = route;
  if (edges.length === 0) return [];

  const compass = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
  const heading = compass[Math.round(((bearing(pointOf(g, path[0]!), lookAlong(g, route, 0, 1)) + 360) % 360) / 45) % 8]!;
  const first = roadName(g, edges[0]!);
  const steps: DriveStep[] = [
    { kind: 'depart', text: `Head ${heading}${first ? ` on ${first}` : ''}`, road: first, lat: lat(g, path[0]!), lon: lon(g, path[0]!), metres: 0 },
  ];

  for (let i = 0; i < edges.length; i++) {
    if (i > 0 && isRoundabout(g, edges[i]!) && !isRoundabout(g, edges[i - 1]!)) {
      // One step for the whole roundabout: count the ways off that are passed, up to and including the one taken.
      let out = i, exit = 0;
      while (out < edges.length && isRoundabout(g, edges[out]!)) {
        out++;
        const node = path[out]!;
        for (let e = g.firstEdge[node]!; e < g.firstEdge[node + 1]!; e++) {
          if (!isRoundabout(g, e)) { exit++; break; }
        }
      }
      const leaves = out < edges.length;
      steps.push({
        kind: 'roundabout',
        text: leaves ? `At the roundabout, take the ${ordinal(Math.max(1, exit))} exit${onto(g, edges[out]!)}` : 'Enter the roundabout',
        road: leaves ? roadName(g, edges[out]!) : '',
        ...(leaves ? { exit: Math.max(1, exit) } : {}),
        lat: lat(g, path[i]!),
        lon: lon(g, path[i]!),
        metres: 0,
      });
      // The roundabout's own distance counts towards this step; carry on after the way off.
      for (let k = i; k < out; k++) steps[steps.length - 1]!.metres += g.edgeMetres[edges[k]!]!;
      i = out;
      if (!leaves) break;
    } else if (i > 0) {
      const step = stepAt(g, route, i);
      if (step) steps.push({ ...step, metres: 0 });
    }
    steps[steps.length - 1]!.metres += g.edgeMetres[edges[i]!]!;
  }

  const end = path[path.length - 1]!;
  steps.push({ kind: 'arrive', text: 'Arrive at your destination', road: '', lat: lat(g, end), lon: lon(g, end), metres: 0 });
  return tidy(steps);
}
