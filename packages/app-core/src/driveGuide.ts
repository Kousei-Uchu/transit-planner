/**
 * Live guidance for a drive (M10k, v175): follows position fixes along a planned route, says what drivingGuidance.ts words,
 * and notices leaving the route or arriving. Pure logic: the app supplies the fixes and speaks the text.
 */
import { haversineMeters, type LatLon } from '@transit/engine';
import { SIGNALS, type CompactRoadGraph, type CompactRoute } from './compactRoad';
import type { DriveStep } from './driveSteps';
import { driveStayText, nextDriveAnnouncement, type DriveDirection, type DriveManoeuvre, type DriveSaid } from './drivingGuidance';
import { FORESIGHT_MIN_M, FORESIGHT_SEC, laneHud, parseTurnLanes, type LaneArrow, type LaneHud, type LanePoint } from './laneGuidance';
import { DEFAULT_KMH, driveDirections, parseMaxspeed } from './roadGraph';

/** This far from the route with a good position, for this many fixes in a row, is off it. Proposed, not tried in a car. */
export const DRIVE_OFF_ROUTE_M = 50;
export const DRIVE_OFF_ROUTE_FIXES = 3;
/** Falling back this far along the route means the car is going the wrong way. Proposed. */
export const DRIVE_WRONG_WAY_M = 60;
/** This close to the end of the route counts as arrived. */
export const DRIVE_ARRIVE_M = 30;
/** A position less accurate than this says nothing about turns or leaving the route. */
export const DRIVE_POOR_ACCURACY_M = 50;
/** Lights this close to a manoeuvre belong to its junction: the map often marks them at the stop line. */
const JUNCTION_LIGHTS_M = 30;
/** Riding (v196): paths run closer together than roads, so off route and arrival are tighter. Proposed, not tried on a bike. */
export const CYCLE_OFF_ROUTE_M = 35;
export const CYCLE_ARRIVE_M = 20;
/** Stands in for a speed limit when timing what is said to a rider. */
const CYCLE_KMH = 20;

/** Inside a tunnel a position is often wrong, so only one at least this good can count as having left the route. */
const TUNNEL_ACCURACY_M = 20;

/** The stretches of a route that are underground, as [first, last] indices into its points (v176). A passage through a building is not one. */
export function tunnelRuns(g: CompactRoadGraph, route: CompactRoute): [number, number][] {
  const runs: [number, number][] = [];
  route.edges.forEach((e, i) => {
    const tunnel = g.tagSets[g.wayTags[g.edgeWay[e]! >>> 1]!]!.tunnel;
    if (tunnel === undefined || tunnel === 'no' || tunnel === 'building_passage') return;
    const last = runs[runs.length - 1];
    if (last && last[1] === i) last[1] = i + 1;
    else runs.push([i, i + 1]);
  });
  return runs;
}

/** The lanes marked for the direction driven. On a two-way road a plain `turn:lanes` does not say which way, so is not used. */
function lanesAlong(tags: Readonly<Record<string, string>>, backward: boolean): LaneArrow[][] | undefined {
  const [forwardOk, backwardOk] = driveDirections(tags);
  return parseTurnLanes(tags[backward ? 'turn:lanes:backward' : 'turn:lanes:forward'] ?? (forwardOk && backwardOk ? undefined : tags['turn:lanes']));
}

export interface DriveGuide {
  /** Places where lanes matter, in route order (v185): every turn, and where marked turn lanes end as the route goes straight. */
  lanes: LanePoint[];
  /** Underground stretches as [from, to] metres along the route. */
  tunnels: [number, number][];
  points: LatLon[];
  /** Metres from the start to each point. */
  at: number[];
  manoeuvres: DriveManoeuvre[];
  /** For each manoeuvre, its index in the steps the route was planned with. */
  stepIndex: number[];
  seconds: number;
  offRouteM: number;
  arriveM: number;
  /** Stretches to push the bike, as [from, to] metres along the route. */
  pushing: [number, number][];
}

export interface DriveGuideState {
  alongM: number;
  /** True once a fix has been on the route: before that, being away from it is not "off route". */
  joined: boolean;
  offCount: number;
  /** The furthest the car has been along the route. */
  peakM: number;
  wrongWay: boolean;
  arrived: boolean;
  said: DriveSaid;
  /** The manoeuvre a "stay on this road" was last said for. */
  stayedFor: number;
  /** The lane point whose advice was last spoken. */
  lanesFor: number;
  /** The stretch to push that has been announced. */
  pushFor: number;
  tSec: number | null;
}

export const INITIAL_DRIVE_STATE: DriveGuideState = { alongM: 0, joined: false, offCount: 0, peakM: 0, wrongWay: false, arrived: false, said: {}, stayedFor: -1, lanesFor: -1, pushFor: -1, tSec: null };

export interface DriveFix {
  lat: number;
  lon: number;
  tSec: number;
  accuracyM?: number;
  speedMps?: number;
}

export interface DriveGuideView {
  status: 'joining' | 'on_route' | 'off_route' | 'poor_signal' | 'arrived';
  leftM: number;
  secondsLeft: number;
  /** The step coming up (index into the route's steps) and how far off it is. Absent when off the route or arrived. */
  nextStep?: number;
  nextStepM?: number;
  /** The lanes at the next turn or lane split, left to right, when it is near and the map marks them. */
  lanes?: LaneHud['lanes'];
  laneText?: string;
  /** Something to speak now. */
  speech?: string;
  /** The car was last placed in a tunnel, where positions are unreliable. */
  inTunnel: boolean;
  /** The rider is on a stretch to push the bike. */
  pushing?: boolean;
  /** True when off the route: plan again from here. */
  reroute: boolean;
}

const DIRECTION: Partial<Record<NonNullable<DriveStep['direction']>, DriveDirection>> = {
  left: 'left', right: 'right', 'slight-left': 'slight_left', 'slight-right': 'slight_right', 'sharp-left': 'sharp_left', 'sharp-right': 'sharp_right',
};
const KIND: Partial<Record<DriveStep['kind'], DriveManoeuvre['kind']>> = {
  turn: 'turn', keep: 'turn', exit: 'exit', roundabout: 'roundabout', uturn: 'u_turn', arrive: 'arrive',
};

/** `walking` (first and last point of each stretch to push) marks the guide as a ride. */
export function startDriveGuide(g: CompactRoadGraph, route: CompactRoute, steps: readonly DriveStep[], walking?: readonly (readonly [number, number])[]): DriveGuide {
  const cycling = walking !== undefined;
  const points = route.points;
  const at = [0];
  for (let i = 1; i < points.length; i++) at.push(at[i - 1]! + haversineMeters(points[i - 1]!, points[i]!));
  const tags = (e: number): Readonly<Record<string, string>> => g.tagSets[g.wayTags[g.edgeWay[e]! >>> 1]!]!;

  // Lights along the route, one per junction even when each carriageway or stop line has its own node.
  const lights: number[] = [];
  route.path.forEach((node, i) => {
    if (i > 0 && g.nodeFlags[node]! & SIGNALS && at[i]! - (lights[lights.length - 1] ?? -Infinity) > JUNCTION_LIGHTS_M) lights.push(at[i]!);
  });

  const lanesAt = (i: number): LaneArrow[][] | undefined => {
    const e = route.edges[i]!;
    return lanesAlong(tags(e), (g.edgeWay[e]! & 1) === 1);
  };
  const lanePoints: LanePoint[] = [];
  const turnsAt = new Set<number>();

  const manoeuvres: DriveManoeuvre[] = [];
  const stepIndex: number[] = [];
  let p = 0;
  steps.forEach((step, s) => {
    const kind = KIND[step.kind];
    if (!kind) return; // departing and a road changing its name need no warning
    if (kind === 'arrive') p = points.length - 1;
    else while (p < points.length - 1 && (points[p]!.lat !== step.lat || points[p]!.lon !== step.lon)) p++;
    const alongM = at[p]!;
    const before = route.edges[Math.max(0, p - 1)]!;
    const highway = (tags(before).highway ?? '').replace(/_link$/, '');
    const direction = step.direction && DIRECTION[step.direction];
    const destination = kind === 'exit' ? tags(route.edges[p]!).destination?.split(';').join(', ') : undefined;
    manoeuvres.push({
      kind,
      alongM,
      limitKmh: cycling ? CYCLE_KMH : parseMaxspeed(tags(before).maxspeed) ?? DEFAULT_KMH[highway] ?? 50,
      motorway: highway === 'motorway',
      signals: lights.some((x) => Math.abs(x - alongM) <= JUNCTION_LIGHTS_M),
      earlierSignalsM: lights.filter((x) => x < alongM - JUNCTION_LIGHTS_M),
      ...(direction ? { direction } : {}),
      ...(step.exit !== undefined ? { roundaboutExit: step.exit } : {}),
      ...(step.road ? { street: step.road } : {}),
      ...(destination ? { destination } : {}),
    });
    stepIndex.push(s);

    if (kind === 'arrive') return;
    turnsAt.add(p);
    const go = kind === 'u_turn' ? 'u_turn' : direction;
    if (!go) return; // a roundabout's exit does not say which way it leaves
    if (cycling) return; // lane advice is for cars
    const lanes = p > 0 ? lanesAt(p - 1) : undefined;
    lanePoints.push({ alongM, go, ...(lanes ? { lanes } : {}), ...(kind === 'exit' && highway === 'motorway' ? { motorwayExit: true } : {}) });
  });
  // Turn lanes that end where the route carries straight on: the driver has to keep out of them.
  for (let p = 1; !cycling && p < route.edges.length; p++) {
    if (turnsAt.has(p)) continue;
    const lanes = lanesAt(p - 1);
    if (!lanes || lanes.every((l) => l.includes('through') || l.includes('unmarked'))) continue;
    if (JSON.stringify(lanes) !== JSON.stringify(lanesAt(p))) lanePoints.push({ alongM: at[p]!, go: 'through', lanes });
  }
  lanePoints.sort((a, b) => a.alongM - b.alongM);
  const tunnels = tunnelRuns(g, route).map(([a, b]): [number, number] => [at[a]!, at[b]!]);
  return {
    lanes: lanePoints, points, at, manoeuvres, stepIndex, seconds: route.seconds, tunnels,
    offRouteM: cycling ? CYCLE_OFF_ROUTE_M : DRIVE_OFF_ROUTE_M,
    arriveM: cycling ? CYCLE_ARRIVE_M : DRIVE_ARRIVE_M,
    pushing: (walking ?? []).map(([a, b]): [number, number] => [at[a]!, at[b]!]),
  };
}

/**
 * Where the fix sits on the route. Among the places close to it, the one nearest to where the car last was wins, so a route
 * that doubles back (a U-turn across a median) is not jumped ahead.
 */
function place(guide: DriveGuide, fix: LatLon, lastM: number): { alongM: number; awayM: number } {
  const east = 111_320 * Math.cos((fix.lat * Math.PI) / 180);
  let near: { alongM: number; awayM: number } | undefined;
  let best = { alongM: 0, awayM: Infinity };
  // Going backwards counts double, so a route that returns along the same street is followed onwards.
  const jump = (m: number): number => (m >= lastM ? m - lastM : (lastM - m) * 2);
  for (let i = 0; i + 1 < guide.points.length; i++) {
    const a = guide.points[i]!, b = guide.points[i + 1]!;
    const ax = (a.lon - fix.lon) * east, ay = (a.lat - fix.lat) * 111_320;
    const dx = (b.lon - a.lon) * east, dy = (b.lat - a.lat) * 111_320;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
    const here = { alongM: guide.at[i]! + t * (guide.at[i + 1]! - guide.at[i]!), awayM: Math.hypot(ax + t * dx, ay + t * dy) };
    if (here.awayM < best.awayM) best = here;
    if (here.awayM <= DRIVE_OFF_ROUTE_M / 2 && (!near || jump(here.alongM) < jump(near.alongM))) near = here;
  }
  return near ?? best;
}

export function stepDriveGuide(guide: DriveGuide, state: DriveGuideState, fix: DriveFix): { state: DriveGuideState; view: DriveGuideView } {
  const total = guide.at[guide.at.length - 1] ?? 0;
  const view = (status: DriveGuideView['status'], alongM: number, more: Partial<DriveGuideView> = {}): DriveGuideView => {
    const leftM = Math.max(0, total - alongM);
    return { status, leftM, secondsLeft: total > 0 ? Math.round((guide.seconds * leftM) / total) : 0, reroute: status === 'off_route', inTunnel: guide.tunnels.some(([a, b]) => alongM > a && alongM < b), ...more };
  };
  if (state.arrived) return { state, view: view('arrived', total) };
  if ((fix.accuracyM ?? 0) > DRIVE_POOR_ACCURACY_M) return { state, view: view('poor_signal', state.alongM) };

  const found = place(guide, fix, state.alongM);
  if (found.awayM > guide.offRouteM) {
    const underground = guide.tunnels.some(([a, b]) => state.alongM > a && state.alongM < b);
    if (underground && (fix.accuracyM ?? 0) > TUNNEL_ACCURACY_M) return { state, view: view('poor_signal', state.alongM) };
    if (!state.joined) return { state, view: view('joining', state.alongM) };
    const offCount = state.offCount + 1;
    const next = { ...state, offCount };
    if (offCount < DRIVE_OFF_ROUTE_FIXES) return { state: next, view: view('on_route', state.alongM) };
    return { state: next, view: view('off_route', state.alongM, offCount === DRIVE_OFF_ROUTE_FIXES ? { speech: 'You are off the route.' } : {}) };
  }

  const alongM = found.alongM;
  const seconds = state.tSec === null ? 0 : fix.tSec - state.tSec;
  const speedMps = fix.speedMps ?? (seconds > 0 && state.joined ? Math.max(0, alongM - state.alongM) / seconds : 0);
  const peakM = Math.max(state.peakM, alongM);
  const wrongWay = peakM - alongM > DRIVE_WRONG_WAY_M;
  const base = { ...state, alongM, joined: true, offCount: 0, peakM, wrongWay, tSec: fix.tSec };
  if (wrongWay) return { state: base, view: view('off_route', alongM, state.wrongWay ? {} : { speech: 'You are going the wrong way.' }) };
  if (total - alongM <= guide.arriveM) {
    return { state: { ...base, arrived: true }, view: view('arrived', total, { speech: 'You have arrived.' }) };
  }

  const n = guide.manoeuvres.findIndex((m) => m.alongM >= alongM);
  const upcoming = guide.manoeuvres[n];
  // Only the very next place counts, so a turn with no lane data is never skipped for a later one.
  const l = guide.lanes.findIndex((x) => x.alongM >= alongM);
  const close = l >= 0 && guide.lanes[l]!.alongM - alongM <= Math.max(FORESIGHT_MIN_M, speedMps * FORESIGHT_SEC);
  const hud = close ? laneHud(guide.lanes, l, speedMps) : undefined;
  const push = guide.pushing.findIndex(([a, b]) => alongM >= a && alongM < b);
  const ahead: Partial<DriveGuideView> = {
    ...(push >= 0 ? { pushing: true } : {}),
    ...(upcoming ? { nextStep: guide.stepIndex[n]!, nextStepM: upcoming.alongM - alongM } : {}),
    ...(hud ? { lanes: hud.lanes } : {}),
    ...(hud?.text ? { laneText: hud.text } : {}),
  };
  // Getting off the bike matters more than the next turn, which is said on a later fix.
  if (push >= 0 && state.pushFor !== push) return { state: { ...base, pushFor: push }, view: view('on_route', alongM, { ...ahead, speech: 'Get off and push your bike here.' }) };
  const said = nextDriveAnnouncement(guide.manoeuvres, { alongM, speedMps }, state.said);
  // Arriving is only said on arrival: the 'now' stage would otherwise announce it some way short.
  if (said && upcoming?.kind === 'arrive' && said.stage === 'now') return { state: { ...base, said: said.said }, view: view('on_route', alongM, ahead) };
  if (said) return { state: { ...base, said: said.said }, view: view('on_route', alongM, { ...ahead, speech: said.text }) };
  const stay = upcoming && state.stayedFor !== n ? driveStayText(upcoming, { alongM, speedMps }) : undefined;
  if (stay) return { state: { ...base, stayedFor: n }, view: view('on_route', alongM, { ...ahead, speech: stay }) };
  // Said on a fix with nothing else to say; speech is queued, so it follows the turn warning.
  if (hud?.text && state.lanesFor !== l) return { state: { ...base, lanesFor: l }, view: view('on_route', alongM, { ...ahead, speech: hud.text }) };
  return { state: base, view: view('on_route', alongM, ahead) };
}
