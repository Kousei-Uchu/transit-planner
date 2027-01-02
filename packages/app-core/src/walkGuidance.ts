import type { Journey, WalkLeg, WalkRouter } from '@transit/engine';
import { attachStreets, bearingDeg, buildManoeuvres, distancePhrase, instructionFor, keepGoingText, nextAnnouncement, type AnnounceState, type Manoeuvre, type Stage } from './guidance';
import {
  INITIAL_CROSSING_STATE, decideCrossingPrompt, standardSettings, type CrossingPrompt, type CrossingSettings, type CrossingSituation, type CrossingState,
} from './crossings';
import { pointAlongPath, progressAlongPath } from './pathProgress';
import {
  crossingFeatures, crossingSituations, implicitCrossingSituations, junctionFeatures, landmarkFeatures, noFootpathSituations,
  sharedPathSituations, streetSpans,
} from './walkFeatures';

/**
 * The walking guidance session (v88): one routed walk and a stream of position fixes in, what the screen shows and what to
 * say out. Pure: no clock, no GPS, no audio, so a walk can be replayed from a list of fixes. It joins the pieces built in
 * v50 to v87 (progress along the path, manoeuvre wording, announcement timing, crossing prompts). See `docs/walking-guidance.md` 1, 2 and 6.
 */

/** A walk from `WalkRouter.walk`, with everything the session needs. */
export type RoutedWalk = NonNullable<ReturnType<WalkRouter['walk']>>;

export interface GuideOptions {
  /** Crossing prompt settings. Default `standardSettings()`. */
  settings?: CrossingSettings;
  /** Walking speed in m/s for timing the cues. Default 1.25. */
  speedMps?: number;
}

export interface WalkGuide {
  path: RoutedWalk['path'];
  manoeuvres: Manoeuvre[];
  situations: CrossingSituation[];
  settings: CrossingSettings;
  speedMps: number;
}

/** Builds the guide for one routed walk: manoeuvres (with landmarks, junctions and street names) and crossing situations. */
export function startWalkGuide(walk: RoutedWalk, options: GuideOptions = {}): WalkGuide {
  const speedMps = options.speedMps ?? 1.25;
  const features = [...junctionFeatures(walk.junctions), ...crossingFeatures(walk.crossings), ...landmarkFeatures(walk.landmarks)];
  const manoeuvres = attachStreets(buildManoeuvres(walk.path, features, { speedMps }), streetSpans(walk.streets));
  const situations = [
    ...crossingSituations(walk.crossings),
    ...implicitCrossingSituations(walk.implicitCrossings),
    ...sharedPathSituations(walk.sharedPaths),
    ...noFootpathSituations(walk.noFootpath),
  ];
  return { path: walk.path, manoeuvres, situations, settings: options.settings ?? standardSettings(), speedMps };
}

export interface GuideFix {
  lat: number;
  lon: number;
  /** Position accuracy in metres; unknown counts as poor. */
  accuracyM?: number;
  /** Seconds on any steady clock (used for the quiet gap between prompts and for stale fixes). */
  tSec: number;
}

export interface GuideState {
  announced: AnnounceState;
  crossing: CrossingState;
  /** Fixes in a row that were off the path with a good position. */
  offCount: number;
  /** Clock time of the first fix of the current stretch off the path, or null when on it (v89). */
  offSinceSec: number | null;
  /** The clock time of the previous fix, to notice a long silence. */
  lastTSec: number | null;
  arrived: boolean;
  /** Metres along the path at the last fix (v216). */
  alongM: number;
}

export const INITIAL_GUIDE_STATE: GuideState = { announced: {}, crossing: INITIAL_CROSSING_STATE, offCount: 0, offSinceSec: null, lastTSec: null, arrived: false, alongM: 0 };

export type GuideStatus = 'on_route' | 'off_route' | 'poor_signal' | 'arrived';

export interface GuideView {
  status: GuideStatus;
  /** Metres of path left, total path metres, and 0 to 1 done. */
  leftM: number;
  totalM: number;
  fraction: number;
  /** The next thing to do, in words for the screen, and how far away it is; null when arrived. */
  next: { text: string; distanceM: number; stage: Stage } | null;
  /** Reassurance on a long straight ("Keep going. Nothing to do for the next 5 minutes."), or null. */
  keepGoing: string | null;
  /** One line explaining a status that needs it, or null. */
  note: string | null;
  /** The crossing or situation prompt due now (also holds chime and haptic), or null. */
  prompt: CrossingPrompt | null;
  /** The one thing to say aloud now: a crossing prompt wins over a turn cue. Null means silence. */
  speech: string | null;
  /** True while a crossing prompt is open, so other audio stays ducked. */
  duck: boolean;
  /** True when off the walk long enough that a new walk from here should be offered (v89). The traveller chooses; nothing switches by itself. */
  offerReroute: boolean;
}

/** Past this position error nothing about turns is said, because "now" could be a street early or late. */
export const TURN_CUES_MAX_ACCURACY_M = 60;
/** More than this off the path with a good position, for `OFF_ROUTE_FIXES` fixes in a row, is off route. */
export const OFF_ROUTE_M = 50;
export const OFF_ROUTE_FIXES = 2;
/** This far off with a good position is off route on the first fix (v218): someone standing still may send no second one. */
export const FAR_OFF_M = 250;
/** Within this (or the position error, up to 40 m) of the end and near the path counts as arrived. */
export const ARRIVE_M = 15;
/** Progress is looked for up to this far past the last fix before the rest of the path is considered. */
export const AHEAD_WINDOW_M = 80;
/** The part of the path just ahead wins unless somewhere further on is this much closer to the position. */
export const AHEAD_SLACK_M = 30;
/** No fix for this long and the position is called stale. */
export const STALE_AFTER_SEC = 30;
/** Off the walk this many seconds (and `OFF_ROUTE_FIXES` fixes) before a new walk is offered, so a wobble or a short detour does not. */
export const REROUTE_AFTER_SEC = 10;

/**
 * One position fix. Returns the new state and what to show and say. Rules (spec 6):
 * - Progress is the nearest point on the path, preferring the stretch just ahead of the last fix, so a walk that loops back
 *   past its start is not taken as finished. A fix that is far off the path with a good accuracy for two fixes in a row is
 *   off route: the screen says so and no turn cue is given (the caller offers to plan again). A poor position (over
 *   `TURN_CUES_MAX_ACCURACY_M`) never says "off route" and gives no turn cues, but crossing prompts still fire, early.
 * - Each turn stage and each crossing prompt is said once.
 * - Arrival is said once, and the session stays arrived.
 */
export function stepWalkGuide(guide: WalkGuide, state: GuideState, fix: GuideFix): { state: GuideState; view: GuideView } {
  const here = { lat: fix.lat, lon: fix.lon };
  const anywhere = progressAlongPath(guide.path, here);
  const ahead = progressAlongPath(guide.path, here, state.alongM + AHEAD_WINDOW_M);
  // The window cuts the path short, so only its position along and across is used; the totals come from the whole path.
  const prog = ahead.crossTrackM <= anywhere.crossTrackM + AHEAD_SLACK_M
    ? { ...anywhere, alongM: ahead.alongM, crossTrackM: ahead.crossTrackM, leftM: Math.max(0, anywhere.totalM - ahead.alongM), fraction: anywhere.totalM > 0 ? ahead.alongM / anywhere.totalM : 0 }
    : anywhere;
  const acc = fix.accuracyM;
  const poor = acc === undefined || acc > TURN_CUES_MAX_ACCURACY_M;
  const stale = state.lastTSec !== null && fix.tSec - state.lastTSec > STALE_AFTER_SEC;
  const base = { leftM: prog.leftM, totalM: prog.totalM, fraction: prog.fraction };

  const arriveWithin = Math.max(ARRIVE_M, Math.min(40, acc ?? 0));
  if (state.arrived || (prog.leftM <= arriveWithin && prog.crossTrackM <= Math.max(OFF_ROUTE_M, acc ?? 0))) {
    const arrive = guide.manoeuvres[guide.manoeuvres.length - 1];
    const say = state.arrived || !arrive ? null : instructionFor(arrive, 'now').spoken;
    return {
      state: { ...state, arrived: true, lastTSec: fix.tSec, alongM: prog.alongM },
      view: { ...base, status: 'arrived', next: null, keepGoing: null, note: null, prompt: null, speech: say, duck: false, offerReroute: false },
    };
  }

  const offNow = !poor && prog.crossTrackM > OFF_ROUTE_M;
  const farOff = offNow && prog.crossTrackM > FAR_OFF_M;
  const offCount = offNow ? (farOff ? Math.max(OFF_ROUTE_FIXES, state.offCount + 1) : state.offCount + 1) : 0;
  const off = offCount >= OFF_ROUTE_FIXES;
  // A poor fix neither starts nor ends the off-path time; a good one on the path ends it.
  const offSinceSec = offNow ? (state.offSinceSec ?? fix.tSec) : poor ? state.offSinceSec : null;
  const offerReroute = off && offSinceSec !== null && fix.tSec - offSinceSec >= REROUTE_AFTER_SEC;

  // Crossing prompts: also with a poor position (they fire early), but not when well off the path (the walk is not being followed).
  let crossing = state.crossing;
  let prompt: CrossingPrompt | null = null;
  let duck = false;
  if (!off) {
    const d = decideCrossingPrompt(guide.situations, { alongM: prog.alongM, accuracyM: acc, speedMps: guide.speedMps, stale }, guide.settings, state.crossing, fix.tSec);
    crossing = d.state; prompt = d.prompt; duck = d.zone;
  }

  let announced = state.announced;
  let cue: string | null = null;
  let next: GuideView['next'] = null;
  let keepGoing: string | null = null;
  if (!off && !poor) {
    const a = nextAnnouncement(guide.manoeuvres, prog.alongM, state.announced, { speedMps: guide.speedMps });
    announced = a.state;
    cue = a.announcement ? a.announcement.instruction.spoken : null;
  }
  if (!off) {
    const idx = guide.manoeuvres.findIndex((m) => m.kind !== 'start' && m.alongM - prog.alongM > -8);
    const m = idx >= 0 ? guide.manoeuvres[idx]! : undefined;
    if (m) {
      const toGo = Math.max(0, m.alongM - prog.alongM);
      const stage: Stage = toGo <= 12 ? 'now' : toGo <= Math.max(20, 15 * guide.speedMps) ? 'prepare' : 'early';
      // The arrival phrase for the early stage says "just ahead", which is wrong 300 m out: give the distance instead.
      const text = m.kind === 'arrive' && stage === 'early'
        ? `Your destination is ${distancePhrase(toGo)} ahead.`
        : instructionFor(m, stage, { metresToGo: toGo, speedMps: guide.speedMps, next: guide.manoeuvres[idx + 1] }).text;
      next = { text, distanceM: toGo, stage };
      keepGoing = keepGoingText(toGo / guide.speedMps, toGo);
    }
  }

  const status: GuideStatus = off ? 'off_route' : poor ? 'poor_signal' : 'on_route';
  const note = off ? 'You seem to be away from the walk.'
    : poor ? 'Position is not accurate enough for turn directions. Crossing warnings still work.'
    : stale ? 'Position is old. Waiting for a new one.' : null;
  const speech = prompt?.speech ?? cue;

  return {
    state: { announced, crossing, offCount, offSinceSec, lastTSec: fix.tSec, arrived: false, alongM: prog.alongM },
    view: { ...base, status, next, keepGoing, note, prompt, speech, duck, offerReroute },
  };
}

/**
 * A new walk from the traveller's position to the end of the walk being guided (v89), for the "find a way back" button. Null when
 * no footpath route exists from there (too far from a path, or not connected). The caller starts a fresh guide and state from it.
 */
export function rerouteWalk(router: WalkRouter, guide: WalkGuide, from: { lat: number; lon: number }): RoutedWalk | null {
  const end = guide.path[guide.path.length - 1];
  return end ? router.walk(from, { lat: end.lat, lon: end.lon }) ?? null : null;
}

/** Walks shorter than this are a few steps and get no directions. */
export const MIN_GUIDED_WALK_M = 60;

/** The walking legs of a journey worth guiding, with their index in `journey.legs` (v90). */
export function guidableWalks(journey: Pick<Journey, 'legs'>, minM = MIN_GUIDED_WALK_M): { index: number; leg: WalkLeg }[] {
  return journey.legs.flatMap((leg, index) => (leg.kind === 'walk' && leg.distanceM >= minM ? [{ index, leg }] : []));
}

/**
 * The next walk to offer after the one at `afterLegIndex` is done (v90): the first guidable walking leg later in the journey,
 * which is usually past a vehicle ride. Null when it was the last. The caller offers it; it does not start by itself, because
 * the traveller is not at its start yet.
 */
export function nextGuidableWalk(journey: Pick<Journey, 'legs'>, afterLegIndex: number, minM = MIN_GUIDED_WALK_M): { index: number; leg: WalkLeg } | null {
  return guidableWalks(journey, minM).find((w) => w.index > afterLegIndex) ?? null;
}

/**
 * A made-up position for testing from a desk (v91): the point `alongM` metres along the path, moved `offsetM` metres sideways
 * (positive to the left of the way of travel, negative to the right), with the given accuracy and time. With an offset of 0 it
 * is on the path. Null for an empty path. Only for the test controls; a real position never goes through this.
 */
export function testFix(path: readonly { lat: number; lon: number }[], alongM: number, offsetM: number, accuracyM: number, tSec: number): GuideFix | null {
  const p = pointAlongPath(path, alongM);
  if (!p) return null;
  if (offsetM === 0) return { ...p, accuracyM, tSec };
  // The way of travel at that point: the segment holding it (a point just past the end uses the last segment).
  const ahead = pointAlongPath(path, alongM + 3);
  const behind = pointAlongPath(path, Math.max(0, alongM - 3));
  const heading = ahead && behind ? bearingDeg(behind, ahead) : 0;
  const side = ((heading - 90 + 360) % 360) * (Math.PI / 180); // left of travel
  const d = offsetM;
  const lat = p.lat + (d * Math.cos(side)) / 111_320;
  const lon = p.lon + (d * Math.sin(side)) / (111_320 * Math.cos((p.lat * Math.PI) / 180));
  return { lat, lon, accuracyM, tSec };
}
