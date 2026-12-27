import { haversineMeters } from './geo';
import type { Journey, JourneyQuery, Leg } from './types';

export interface OptionsSettings {
  /** How many journeys to show. */
  max?: number;
  /** Most searches run, the first included. */
  maxSearches?: number;
  /** Stop looking once the next search would start this long after the asked time. */
  horizonSec?: number;
  /** Stop looking once this much time has been spent (a phone without a JIT is much slower than a computer). */
  budgetMs?: number;
}

/** A change to less walking than this is not worth keeping an otherwise worse journey for. */
const WALK_SLACK_SEC = 120;

const walkOnly = (j: Journey): boolean => j.legs.every((leg) => leg.kind === 'walk');

/** Which vehicles, boarded and left where. Two journeys with the same key are the same choice. */
const rideKey = (j: Journey): string =>
  j.legs.flatMap((l: Leg) => (l.kind === 'transit' ? [`${l.tripId}:${l.serviceDayOffset ?? 0}:${l.departSec}:${l.arriveSec}`] : [])).join('|');

/** `a` leaves no earlier, arrives no later, has no more changes and no noticeably more walking than `b`. */
const dominates = (a: Journey, b: Journey): boolean =>
  a.departSec >= b.departSec && a.arriveSec <= b.arriveSec && a.transfers <= b.transfers && a.walkSec <= b.walkSec + WALK_SLACK_SEC;

/**
 * Several journeys to choose from. One search gives only the best arrival for one leaving time (plus any with more changes that
 * arrives earlier), which is often a single journey. So the search is run again just after each first departure, for the ones
 * that leave later, and anything worse in every way is dropped. Sorted by arrival, then changes.
 */
export function planOptions(engine: { plan(query: JourneyQuery): Journey[] }, query: JourneyQuery, settings: OptionsSettings = {}): Journey[] {
  const max = settings.max ?? 5;
  const maxSearches = settings.maxSearches ?? 8;
  const horizon = query.departAt + (settings.horizonSec ?? 2 * 3600);
  const budgetMs = settings.budgetMs ?? 2500;
  const started = Date.now();

  const first = engine.plan(query);
  const walk = first.find(walkOnly);
  const walkSec = walk ? walk.arriveSec - walk.departSec : Infinity;
  let kept: Journey[] = [];
  const add = (j: Journey): void => {
    // A vehicle that is no quicker than walking the whole way, whenever one leaves, is not a choice.
    if (walkOnly(j) || j.arriveSec - j.departSec >= walkSec) return;
    if (kept.some((k) => rideKey(k) === rideKey(j) || dominates(k, j))) return;
    kept = [...kept.filter((k) => !dominates(j, k)), j];
  };

  let batch = first;
  let departAt = query.departAt;
  for (let searches = 1; ; searches++) {
    batch.forEach(add);
    const rides = batch.filter((j) => !walkOnly(j));
    if (kept.length >= max || searches >= maxSearches || rides.length === 0 || Date.now() - started >= budgetMs) break;
    // A minute after the earliest "leave by" in this batch, so that vehicle can no longer be caught.
    departAt = Math.max(departAt + 60, Math.min(...rides.map((j) => j.departSec)) + 60);
    if (departAt > horizon) break;
    batch = engine.plan({ ...query, departAt });
  }

  const all = walk ? [walk, ...kept] : kept;
  return all.sort((a, b) => a.arriveSec - b.arriveSec || a.transfers - b.transfers).slice(0, max);
}

/** Straight-line distance below which a walk is drawn as it is. */
export const MIN_ROUTED_WALK_M = 25;

/**
 * The footpath to draw for a walk, or undefined to keep a straight line: a very short walk, a change between two platforms of one
 * station, no route, or a route longer than 3 x the straight line + 400 m (the engine's own rule for a bad route).
 */
export function drawnWalk(
  router: { speedMps: number; walk(from: { lat: number; lon: number }, to: { lat: number; lon: number }, maxSeconds?: number): { distanceM: number; path: { lat: number; lon: number }[] } | undefined },
  from: { lat: number; lon: number; parentStopId?: string },
  to: { lat: number; lon: number; parentStopId?: string },
): { lat: number; lon: number }[] | undefined {
  const straight = haversineMeters(from, to);
  if (straight < MIN_ROUTED_WALK_M || (from.parentStopId && from.parentStopId === to.parentStopId)) return undefined;
  const limitM = straight * 3 + 400;
  const found = router.walk({ lat: from.lat, lon: from.lon }, { lat: to.lat, lon: to.lon }, (limitM / router.speedMps) * 1.6 + 120);
  return found && found.distanceM <= limitM ? found.path : undefined;
}
