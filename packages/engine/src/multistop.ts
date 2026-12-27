import { addDays } from './calendar';
import { haversineMeters } from './geo';
import type { Journey, JourneyQuery, LatLon, Leg, Seconds } from './types';

/**
 * Multi-stop planning (M8, docs/multi-stop.md): visit several places, in a given or a best order, by chaining
 * ordinary journey searches. The time you leave one stop depends on when you arrived at it, so each hop is a
 * separate time-dependent search starting from the previous arrival.
 *
 * Why chaining is enough: waiting is always allowed, so arriving earlier at a stop never makes any later part of
 * the trip finish later. Taking the earliest-arriving journey on every hop is therefore the best for a fixed order,
 * and for a free order it is enough to keep the earliest "ready" time for each (set of stops visited, last stop).
 *
 * All times are seconds on one clock: seconds since local midnight of `date`. They may pass 86,400 for a trip that
 * runs past midnight; each hop is then searched on the right calendar day and its times shifted back onto this clock.
 */

/** Anything with a `plan` method like `TransitEngine`. A wrapper that adds live data can be passed instead. */
export interface JourneyPlanner {
  plan(query: JourneyQuery): Journey[];
}

export interface StopRequest {
  name?: string;
  lat: number;
  lon: number;
  /** Time to spend there before moving on, in seconds. Default 0. */
  dwellSec?: Seconds;
  /** The place is not open or the person is not ready before this time: arriving earlier means waiting. */
  notBeforeSec?: Seconds;
  /** Must be reached by this time, or the plan using that order is not allowed. */
  arriveBySec?: Seconds;
  /** In a free order, keep this stop first or last. At most one stop of each. Ignored for a fixed order. */
  pin?: 'first' | 'last';
}

export type MultiStopEnd = 'last' | 'origin' | (LatLon & { name?: string });

export interface MultiStopRequest {
  origin: LatLon & { name?: string };
  /** Local date as YYYY-MM-DD for second 0 of the clock. */
  date: string;
  /** Seconds since local midnight on `date`. */
  departAt: Seconds;
  stops: StopRequest[];
  /**
   * `fixed`: visit in the order given (default; it never surprises anyone). `free`: find the order that finishes
   * earliest, and also report the given order so the saving can be shown.
   */
  order?: 'fixed' | 'free';
  /** Where it ends. `last` (default): at the last stop. `origin`: back where it started. Or a place. */
  end?: MultiStopEnd;
  /** Passed to every search. */
  maxTransfers?: number;
  maxAccessWalkM?: number;
  maxDurationSec?: Seconds;
  maxDirectWalkM?: number;
  live?: JourneyQuery['live'];
  /** Free order: use the exact method up to this many stops (default 6, at most 9). Above it, the heuristic. */
  exactUpTo?: number;
  /** Most journey searches one request may run (default 2000). The best order found so far is returned. */
  maxSearches?: number;
}

export interface MultiStopVisit {
  /** Index into the request's `stops`. */
  stopIndex: number;
  stop: StopRequest;
  /** The hop that reaches this stop, on the request's clock. No legs when the stop is where the person already is. */
  journey: Journey;
  /** The calendar date the hop was searched on (realtime data for it belongs to this date). */
  searchDate: string;
  arriveSec: Seconds;
  /** Waiting for `notBeforeSec`. */
  waitSec: Seconds;
  dwellSec: Seconds;
  /** arriveSec + waitSec + dwellSec. */
  departSec: Seconds;
}

export interface MultiStopPlan {
  /** Visiting order, as indexes into the request's `stops`. */
  order: number[];
  visits: MultiStopVisit[];
  /** The hop to the end place, when the trip does not end at the last stop. */
  endJourney?: Journey;
  startSec: Seconds;
  /** When it is all over: leaving the last stop, or arriving at the end place. */
  finishSec: Seconds;
  durationSec: Seconds;
}

export type MultiStopProblem =
  | { kind: 'no-stops' }
  | { kind: 'too-many-stops'; max: number }
  | { kind: 'bad-pins' }
  | { kind: 'unreachable'; stopIndex: number }
  | { kind: 'end-unreachable' }
  | { kind: 'deadline'; stopIndex: number; arriveBySec: Seconds; arriveSec: Seconds }
  | { kind: 'no-order-works' }
  | { kind: 'budget' };

export interface MultiStopResult {
  ok: boolean;
  method: 'fixed' | 'exact' | 'heuristic';
  plan?: MultiStopPlan;
  problem?: MultiStopProblem;
  /** Free order only: the given order, when it works and keeps the pins, so the saving can be shown. */
  given?: MultiStopPlan;
  /** given.finishSec - plan.finishSec, when `given` is present. */
  savedSec?: Seconds;
  /** Journey searches actually run (repeats are cached and not counted). */
  searches: number;
  budgetExhausted: boolean;
}

export const MAX_STOPS = 25;
const EXACT_DEFAULT = 6;
const EXACT_MAX = 9;
const SEARCH_BUDGET_DEFAULT = 2000;
/** Closer than this, a stop counts as where the person already is, and no search is run. */
const SAME_PLACE_M = 25;
const DAY = 86_400;

/** A copy of `journey` with every time moved by `deltaSec`. Returns the same object when the shift is 0. */
export function shiftJourney(journey: Journey, deltaSec: Seconds): Journey {
  if (deltaSec === 0) return journey;
  const legs: Leg[] = journey.legs.map((leg) => {
    const moved = { ...leg, departSec: leg.departSec + deltaSec, arriveSec: leg.arriveSec + deltaSec };
    if (moved.kind === 'transit' && moved.live) {
      moved.live = { ...moved.live, departSec: moved.live.departSec + deltaSec, arriveSec: moved.live.arriveSec + deltaSec };
    }
    return moved;
  });
  const r = journey.arrivalRange;
  const out: Journey = {
    ...journey,
    legs,
    departSec: journey.departSec + deltaSec,
    arriveSec: journey.arriveSec + deltaSec,
    arrivalRange: { optimisticSec: r.optimisticSec + deltaSec, expectedSec: r.expectedSec + deltaSec, conservativeSec: r.conservativeSec + deltaSec },
  };
  if (journey.live) {
    out.live = { ...journey.live, arriveSec: journey.live.arriveSec + deltaSec };
    if (journey.live.disruption) {
      out.live.disruption = { ...journey.live.disruption, readyAtSec: journey.live.disruption.readyAtSec + deltaSec };
    }
  }
  return out;
}

class BudgetSpent extends Error {}

interface Hop { journey: Journey; searchDate: string }
type Chain = { plan: MultiStopPlan } | { problem: MultiStopProblem };

export function planMultiStop(planner: JourneyPlanner, request: MultiStopRequest): MultiStopResult {
  const stops = request.stops;
  const n = stops.length;
  const free = request.order === 'free';
  const fail = (problem: MultiStopProblem, method: MultiStopResult['method'] = free ? 'exact' : 'fixed'): MultiStopResult =>
    ({ ok: false, method, problem, searches: 0, budgetExhausted: false });

  if (n === 0) return fail({ kind: 'no-stops' });
  if (n > MAX_STOPS) return fail({ kind: 'too-many-stops', max: MAX_STOPS });
  let firstPin = -1;
  let lastPin = -1;
  if (free) {
    for (let i = 0; i < n; i++) {
      const pin = stops[i]!.pin;
      if (pin === 'first') { if (firstPin >= 0) return fail({ kind: 'bad-pins' }); firstPin = i; }
      if (pin === 'last') { if (lastPin >= 0) return fail({ kind: 'bad-pins' }); lastPin = i; }
    }
  }

  const maxSearches = request.maxSearches ?? SEARCH_BUDGET_DEFAULT;
  let searches = 0;
  let budgetExhausted = false;
  const cache = new Map<string, Hop | null>();
  const endPlace = request.end === undefined || request.end === 'last' ? undefined : request.end === 'origin' ? request.origin : request.end;
  // Places by key: -1 the origin, 0..n-1 the stops, n the end place.
  const place = (k: number): LatLon & { name?: string } => (k < 0 ? request.origin : k < n ? stops[k]! : endPlace!);

  /** Earliest-arriving hop from place `a` to place `b`, leaving no earlier than `t` (request clock). */
  const hop = (a: number, b: number, t: Seconds): Hop | null => {
    const key = `${a}>${b}@${t}`;
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    const from = place(a);
    const to = place(b);
    let result: Hop | null;
    const day = Math.floor(t / DAY);
    const searchDate = day === 0 ? request.date : addDays(request.date, day);
    if (haversineMeters(from, to) < SAME_PLACE_M) {
      result = {
        searchDate,
        journey: {
          legs: [], departSec: t, arriveSec: t, durationSec: 0, transfers: 0, walkSec: 0, walkM: 0,
          arrivalRange: { optimisticSec: t, expectedSec: t, conservativeSec: t }, status: 'scheduled',
        },
      };
    } else {
      if (searches >= maxSearches) { budgetExhausted = true; throw new BudgetSpent(); }
      searches++;
      const query: JourneyQuery = {
        origin: { lat: from.lat, lon: from.lon, ...(from.name !== undefined ? { name: from.name } : {}) },
        destination: { lat: to.lat, lon: to.lon, ...(to.name !== undefined ? { name: to.name } : {}) },
        date: searchDate,
        departAt: t - day * DAY,
      };
      if (request.maxTransfers !== undefined) query.maxTransfers = request.maxTransfers;
      if (request.maxAccessWalkM !== undefined) query.maxAccessWalkM = request.maxAccessWalkM;
      if (request.maxDurationSec !== undefined) query.maxDurationSec = request.maxDurationSec;
      if (request.maxDirectWalkM !== undefined) query.maxDirectWalkM = request.maxDirectWalkM;
      if (request.live !== undefined) query.live = request.live;
      let best: Journey | undefined;
      for (const j of planner.plan(query)) {
        if (!best || j.arriveSec < best.arriveSec || (j.arriveSec === best.arriveSec && j.transfers < best.transfers)) best = j;
      }
      result = best ? { journey: shiftJourney(best, day * DAY), searchDate } : null;
    }
    cache.set(key, result);
    return result;
  };

  /** Reaching stop `s` from place `a`, ready at `t`: the visit, or why it fails. */
  const visit = (a: number, s: number, t: Seconds): MultiStopVisit | MultiStopProblem => {
    const h = hop(a, s, t);
    if (!h) return { kind: 'unreachable', stopIndex: s };
    const stop = stops[s]!;
    const arriveSec = h.journey.arriveSec;
    if (stop.arriveBySec !== undefined && arriveSec > stop.arriveBySec) {
      return { kind: 'deadline', stopIndex: s, arriveBySec: stop.arriveBySec, arriveSec };
    }
    const waitSec = Math.max(0, (stop.notBeforeSec ?? -Infinity) - arriveSec);
    const dwellSec = stop.dwellSec ?? 0;
    return { stopIndex: s, stop, journey: h.journey, searchDate: h.searchDate, arriveSec, waitSec, dwellSec, departSec: arriveSec + waitSec + dwellSec };
  };
  const isVisit = (v: MultiStopVisit | MultiStopProblem): v is MultiStopVisit => 'journey' in v;

  /** Closes a plan: adds the hop to the end place when there is one. */
  const finish = (order: number[], visits: MultiStopVisit[], ready: Seconds, last: number): Chain => {
    let endJourney: Journey | undefined;
    let finishSec = ready;
    if (endPlace) {
      const h = hop(last, n, ready);
      if (!h) return { problem: { kind: 'end-unreachable' } };
      endJourney = h.journey;
      finishSec = h.journey.arriveSec;
    }
    const plan: MultiStopPlan = { order, visits, startSec: request.departAt, finishSec, durationSec: finishSec - request.departAt };
    if (endJourney) plan.endJourney = endJourney;
    return { plan };
  };

  /** Plans one order, hop after hop. */
  const chain = (order: number[]): Chain => {
    let at = -1;
    let t = request.departAt;
    const visits: MultiStopVisit[] = [];
    for (const s of order) {
      const v = visit(at, s, t);
      if (!isVisit(v)) return { problem: v };
      visits.push(v);
      at = s;
      t = v.departSec;
    }
    return finish(order, visits, t, at);
  };

  const identity = [...Array(n).keys()];
  const result = (method: MultiStopResult['method'], c: Chain | undefined, given?: MultiStopPlan): MultiStopResult => {
    const out: MultiStopResult = { ok: false, method, searches, budgetExhausted };
    if (c && 'plan' in c) {
      out.ok = true;
      out.plan = c.plan;
      if (given) { out.given = given; out.savedSec = given.finishSec - c.plan.finishSec; }
    } else {
      out.problem = c ? c.problem : budgetExhausted ? { kind: 'budget' } : { kind: 'no-order-works' };
    }
    return out;
  };

  if (!free) {
    try { return result('fixed', chain(identity)); } catch (e) { if (e instanceof BudgetSpent) return result('fixed', undefined); throw e; }
  }

  const allowed = (order: number[]): boolean =>
    (firstPin < 0 || order[0] === firstPin) && (lastPin < 0 || order[order.length - 1] === lastPin);

  const exactUpTo = Math.min(request.exactUpTo ?? EXACT_DEFAULT, EXACT_MAX);
  const method = n <= exactUpTo ? 'exact' : 'heuristic';

  let given: MultiStopPlan | undefined;
  let best: MultiStopPlan | undefined;
  /** Best complete plan found so far, so a search that runs out of budget can still return it. */
  let bestSoFar: MultiStopPlan | undefined;
  try {
    if (allowed(identity)) {
      const g = chain(identity);
      if ('plan' in g) given = best = g.plan;
    }
    best = method === 'exact' ? exact(best) : heuristic(best);
  } catch (e) {
    if (!(e instanceof BudgetSpent)) throw e;
    best = bestSoFar ?? best;
  }
  return result(method, best ? { plan: best } : undefined, given);

  // ------------------------------------------------------------------ free order: exact

  /**
   * Dynamic programming over (set of stops visited, last stop), keeping the earliest ready time for each. Exact
   * because arriving earlier never hurts (see the top of the file). States that are already no earlier than the
   * best finish known are dropped: ready times only grow along a trip.
   */
  function exact(bound: MultiStopPlan | undefined): MultiStopPlan | undefined {
    bestSoFar = bound;
    const size = 1 << n;
    const ready = new Float64Array(size * n).fill(Infinity);
    const from = new Int32Array(size * n).fill(-1);
    const visitAt: (MultiStopVisit | undefined)[] = new Array(size * n);
    const limit = (): number => bestSoFar?.finishSec ?? Infinity;
    const popcount = (m: number): number => { let c = 0; for (; m; m &= m - 1) c++; return c; };
    const canPlace = (j: number, filled: number): boolean =>
      (j !== firstPin || filled === 0) && (firstPin < 0 || filled > 0 || j === firstPin) && (j !== lastPin || filled === n - 1);

    for (let j = 0; j < n; j++) {
      if (!canPlace(j, 0)) continue;
      const v = visit(-1, j, request.departAt);
      if (!isVisit(v) || v.departSec >= limit()) continue;
      const k = (1 << j) * n + j;
      ready[k] = v.departSec; visitAt[k] = v;
    }
    for (let mask = 1; mask < size; mask++) {
      const filled = popcount(mask);
      for (let last = 0; last < n; last++) {
        const k = mask * n + last;
        const t = ready[k]!;
        if (t === Infinity || t >= limit()) continue;
        if (filled === n) {
          const visits: MultiStopVisit[] = [];
          for (let m = mask, l = last; l >= 0;) { const kk = m * n + l; visits.unshift(visitAt[kk]!); const p = from[kk]!; m &= ~(1 << l); l = p; }
          const c = finish(visits.map((v) => v.stopIndex), visits, t, last);
          if ('plan' in c && c.plan.finishSec < limit()) bestSoFar = c.plan;
          continue;
        }
        for (let j = 0; j < n; j++) {
          if (mask & (1 << j) || !canPlace(j, filled)) continue;
          const v = visit(last, j, t);
          if (!isVisit(v) || v.departSec >= limit()) continue;
          const kk = (mask | (1 << j)) * n + j;
          if (v.departSec < ready[kk]!) { ready[kk] = v.departSec; from[kk] = last; visitAt[kk] = v; }
        }
      }
    }
    return bestSoFar;
  }

  // ------------------------------------------------------------------ free order: heuristic

  /** Greedy start orders, then swaps and moves while any finishes earlier. Never worse than `start`. */
  function heuristic(start: MultiStopPlan | undefined): MultiStopPlan | undefined {
    bestSoFar = start;
    const evaluate = (order: number[]): Chain => {
      const c = chain(order);
      if ('plan' in c && (!bestSoFar || c.plan.finishSec < bestSoFar.finishSec)) bestSoFar = c.plan;
      return c;
    };

    // Greedy: from where you are, go next to the stop you could leave soonest, keeping the pins.
    const greedy: number[] = [];
    {
      const left = new Set(identity);
      let at = -1;
      let t = request.departAt;
      if (firstPin >= 0) {
        const v = visit(at, firstPin, t);
        if (isVisit(v)) { greedy.push(firstPin); left.delete(firstPin); at = firstPin; t = v.departSec; }
      }
      while (left.size > 0) {
        let pick: MultiStopVisit | undefined;
        for (const j of left) {
          if (j === lastPin && left.size > 1) continue;
          const v = visit(at, j, t);
          if (isVisit(v) && (!pick || v.departSec < pick.departSec)) pick = v;
        }
        if (!pick) break;
        greedy.push(pick.stopIndex); left.delete(pick.stopIndex); at = pick.stopIndex; t = pick.departSec;
      }
      if (greedy.length === n) evaluate(greedy);
    }
    let current = bestSoFar;
    if (!current) return undefined;

    // Local improvement: try swapping two stops, or moving one, and keep what finishes earlier.
    let improved = true;
    while (improved) {
      improved = false;
      const base = current.order;
      const candidates: number[][] = [];
      for (let a = 0; a < n; a++) {
        for (let b = a + 1; b < n; b++) { const c = [...base]; [c[a], c[b]] = [c[b]!, c[a]!]; candidates.push(c); }
        for (let b = 0; b < n; b++) {
          if (b === a) continue;
          const c = [...base]; const [m] = c.splice(a, 1); c.splice(b, 0, m!); candidates.push(c);
        }
      }
      for (const c of candidates) {
        if (!allowed(c)) continue;
        const r = evaluate(c);
        if ('plan' in r && r.plan.finishSec < current.finishSec) { current = r.plan; improved = true; break; }
      }
    }
    return current;
  }
}
