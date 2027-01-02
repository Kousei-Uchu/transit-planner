import { activeServiceFlags, addDays } from './calendar';
import { haversineMeters, StopIndex } from './geo';
import { buildShadowPatterns, buildTripLocator, NEVER } from './live';
import type {
  Journey,
  JourneyQuery,
  LatLon,
  Leg,
  Pattern,
  PatternTrip,
  Place,
  Seconds,
  Timetable,
  TransitLeg,
  WalkEstimate,
  WalkLeg,
} from './types';
import {
  BaselineWalkEstimator,
  TUNED_TRANSFER_WALK_OPTIONS,
  TUNED_WALK_OPTIONS,
  type WalkEstimator,
} from './walking';

/**
 * RAPTOR (Round-bAsed Public Transit Optimized Router).
 *
 * Round k finds the earliest arrival at every stop using at most k vehicles.
 * Each round that improves the arrival at the destination becomes one result,
 * so the output is a set of options trading journey time against transfers.
 *
 * Past midnight: GTFS gives a run that crosses midnight times above 24:00:00 on the day it started. A search for
 * date D therefore also needs the runs of day D-1 that are still going. The constructor builds, for each pattern,
 * a "previous-day" twin holding only those runs (the same trip objects, no copies). The twin is searched like any
 * pattern, with its times read 86400 s earlier and its service flags taken from D-1. Twins have indices from
 * `timetable.patterns.length` upward; result legs report the real pattern index and `serviceDayOffset: -1`.
 *
 * Known limits (see the architecture plan, section 4):
 * - Runs of the next service day are not included, so a search late in the evening does not see tomorrow's
 *   first services (only the part of today's services that run past midnight).
 * - Trips in one pattern are assumed not to overtake each other.
 * - Transfers use straight-line walking estimates, not real footpaths.
 */

const INF = 0x7fffffff;
const DAY_SEC = 86400;

// How a stop's label in a given round was reached.
const FROM_PREVIOUS_ROUND = 0;
const FROM_ACCESS_WALK = 1;
const FROM_TRIP = 2;
const FROM_TRANSFER_WALK = 3;
/** A stop this close to the destination is the destination. */
const AT_DESTINATION_M = 15;

export interface EngineOptions {
  /** Defaults to BaselineWalkEstimator with TUNED_WALK_OPTIONS. Swap in the personalised model later. */
  walkEstimator?: WalkEstimator;
  /**
   * Estimator for walks between stops when changing vehicle (platform to platform, stand to platform).
   * Defaults to the same estimator as other walks. Kept separate because short interchange walks
   * have different timing from walks to and from the origin or destination.
   */
  transferWalkEstimator?: WalkEstimator;
  /**
   * A better but slower estimator (footpaths) for changes between stops (v220). Too costly for every pair of stops,
   * so only the changes in the journeys found are checked with it, and the search is run again when one differs.
   * Platforms of one station keep the formula.
   */
  transferCheckEstimator?: WalkEstimator;
  /** Longest walk allowed between two stops when changing vehicle. Default 400 m. */
  maxTransferWalkM?: number;
  /**
   * Minimum time to change vehicle, on top of walking. Default 60 s. Tuned together with the walking model
   * against the TfNSW Trip Planner: once walks include a fixed extra, a longer buffer double counts.
   */
  minTransferSec?: Seconds;
  /**
   * Minimum time to change vehicle without walking (same stop, no footpath). Defaults to minTransferSec.
   * TfNSW appears to reject 1 to 2 minute same-stop changes that we would allow.
   */
  sameStopTransferSec?: Seconds;
  /**
   * Spare time to keep between finishing the walk from the origin and the first vehicle leaving.
   * Default 0 s: with the tuned walking model a flat extra buffer made arrivals too late (TfNSW boards with
   * no slack when the walk is short). Available for experiments and for a safer user-facing setting.
   */
  accessBufferSec?: Seconds;
  /**
   * Include runs of the previous service day that are still going after midnight (stop times above 24:00:00).
   * Default true. Turn off to reproduce the older behaviour, or to save the small twin index.
   */
  previousDayTrips?: boolean;
}

/** Per-round search state, stored in flat typed arrays for speed. */
interface SearchState {
  /** tau[k][stop] = earliest arrival using at most k vehicles. */
  tau: Int32Array[];
  /** Best arrival over all rounds so far. Used for pruning. */
  best: Int32Array;
  how: Uint8Array[];
  /** Stop we came from (boarding stop for trips, origin stop for transfer walks). */
  fromStop: Int32Array[];
  pattern: Int32Array[];
  /** Trip index for trips. Walk duration in seconds for walks. */
  tripOrSec: Int32Array[];
  boardPos: Int32Array[];
  alightPos: Int32Array[];
  /**
   * Patterns with live updates, replacing the timetable's for this search. Trips keep their indices.
   * In these patterns trips may overtake each other, so boarding picks the earliest departure, not the lowest index.
   */
  shadow?: Map<number, Pattern>;
}

interface NearbyStop {
  index: number;
  estimate: WalkEstimate;
}

export class TransitEngine {
  private readonly walk: WalkEstimator;
  private readonly transferWalk: WalkEstimator;
  private readonly transferCheck: WalkEstimator | undefined;
  /** Checked changes between stops, by `from * stopCount + to`. */
  private readonly checked = new Map<number, WalkEstimate>();
  private stopById: Map<string, number> | undefined;
  private readonly minTransferSec: Seconds;
  private readonly accessBufferSec: Seconds;
  private readonly sameStopTransferSec: Seconds;
  private readonly stopIndex: StopIndex;
  /** For each stop, a flat list of [patternIndex, positionInPattern, ...]. */
  private readonly stopPatterns: number[][];
  /** For each stop, the nearby stops reachable on foot and the walk time to each. */
  private readonly footTo: number[][];
  private readonly footSec: number[][];
  /** Built on the first search that carries live data. */
  private locator?: Map<string, number | number[]>;
  /** Number of real patterns. Pattern indices at or above this are previous-day twins. */
  private readonly realCount: number;
  /** Previous-day twins: only the runs that cross midnight, sharing trip objects with the real pattern. */
  private readonly twins: Pattern[] = [];
  /** For twin i, the index of the real pattern it was taken from. */
  private readonly twinSource: number[] = [];
  /** Built on the first live search, like `locator`, but over the twins. */
  private twinLocator?: Map<string, number | number[]>;
  /** How many runs are held in the previous-day twins (0 when the option is off). Reported by bench-real. */
  readonly overnightTripCount: number;

  constructor(
    readonly timetable: Timetable,
    options: EngineOptions = {},
  ) {
    this.walk = options.walkEstimator ?? new BaselineWalkEstimator(TUNED_WALK_OPTIONS);
    this.transferCheck = options.transferCheckEstimator;
    this.transferWalk =
      options.transferWalkEstimator ??
      (options.walkEstimator ? this.walk : new BaselineWalkEstimator(TUNED_TRANSFER_WALK_OPTIONS));
    this.minTransferSec = options.minTransferSec ?? 60;
    this.accessBufferSec = options.accessBufferSec ?? 0;
    this.sameStopTransferSec = options.sameStopTransferSec ?? options.minTransferSec ?? 60;
    const maxTransferWalkM = options.maxTransferWalkM ?? 400;

    const { stops, patterns } = timetable;
    this.stopIndex = new StopIndex(stops);

    this.realCount = patterns.length;
    // Empty runs are in TfNSW's timetable but carry nobody, so no journey may board one (v214).
    const carries = (pattern: Pattern): boolean => {
      const route = timetable.routes[pattern.routeIndex];
      return !/non[ -]?revenue/i.test(`${route?.shortName ?? ''} ${route?.longName ?? ''}`);
    };
    let overnight = 0;
    if (options.previousDayTrips ?? true) {
      patterns.forEach((pattern, patternIndex) => {
        if (!carries(pattern)) return;
        // A run crosses midnight when it reaches its last stop at or after 24:00:00. Trips stay in their
        // original order, so the non-overtaking assumption still holds for the subset.
        const crossing = pattern.trips.filter((trip) => (trip.arr[trip.arr.length - 1] as number) >= DAY_SEC);
        if (crossing.length === 0) return;
        this.twins.push({ ...pattern, trips: crossing });
        this.twinSource.push(patternIndex);
        overnight += crossing.length;
      });
    }
    this.overnightTripCount = overnight;

    this.stopPatterns = stops.map(() => [] as number[]);
    patterns.forEach((pattern, patternIndex) => {
      if (!carries(pattern)) return;
      pattern.stops.forEach((stopIndex, position) => {
        this.stopPatterns[stopIndex].push(patternIndex, position);
      });
    });
    this.twins.forEach((twin, i) => {
      twin.stops.forEach((stopIndex, position) => {
        this.stopPatterns[stopIndex].push(this.realCount + i, position);
      });
    });

    this.footTo = stops.map(() => [] as number[]);
    this.footSec = stops.map(() => [] as number[]);
    stops.forEach((stop, from) => {
      for (const near of this.stopIndex.within(stop, maxTransferWalkM)) {
        if (near.index === from) continue;
        this.footTo[from].push(near.index);
        this.footSec[from].push(this.transferWalk.estimate(stop, stops[near.index]).expectedSec);
      }
    });
  }

  /** Finds journey options, sorted by arrival time then number of transfers. */
  plan(query: JourneyQuery): Journey[] {
    let journeys = this.search(query);
    // At most three more searches; a change first seen in the last one keeps the formula.
    for (let pass = 0; pass < 3 && this.checkTransfers(journeys); pass++) journeys = this.search(query);
    return journeys;
  }

  /** Checks each new change between stops in these journeys. True when one differs, so the search should run again. */
  private checkTransfers(journeys: Journey[]): boolean {
    if (!this.transferCheck) return false;
    const { stops } = this.timetable;
    this.stopById ??= new Map(stops.map((stop, index) => [stop.id, index]));
    let changed = false;
    for (const { legs } of journeys) {
      for (let i = 1; i < legs.length - 1; i++) {
        const leg = legs[i];
        if (leg.kind !== 'walk') continue;
        const from: number | undefined = this.stopById.get(leg.from.stopId ?? '');
        const to: number | undefined = this.stopById.get(leg.to.stopId ?? '');
        if (from === undefined || to === undefined || this.checked.has(from * stops.length + to)) continue;
        const a = stops[from], b = stops[to];
        // Footpath maps often send a platform change out through the street, so these are left alone.
        if (a.parent && a.parent === b.parent && /platform/i.test(a.name) && /platform/i.test(b.name)) continue;
        const at = this.footTo[from].indexOf(to);
        if (at < 0) continue;
        const estimate = this.transferCheck.estimate(a, b);
        this.checked.set(from * stops.length + to, estimate);
        this.footSec[from][at] = estimate.expectedSec;
        if (estimate.expectedSec !== leg.estimate.expectedSec || estimate.distanceM !== leg.distanceM) changed = true;
      }
    }
    return changed;
  }

  private search(query: JourneyQuery): Journey[] {
    const maxTransfers = query.maxTransfers ?? 4;
    const maxAccessWalkM = query.maxAccessWalkM ?? 1200;
    const maxDurationSec = query.maxDurationSec ?? 4 * 3600;
    const maxDirectWalkM = query.maxDirectWalkM ?? 2000;
    const rounds = maxTransfers + 1;
    const stopCount = this.timetable.stops.length;

    const flags = activeServiceFlags(this.timetable.services, query.date);
    // Service flags for the day before, used only by the previous-day twins.
    const previousDate = addDays(query.date, -1);
    const previousFlags = this.twins.length > 0 ? activeServiceFlags(this.timetable.services, previousDate) : flags;
    const origin: Place = { name: query.origin.name ?? 'Origin', lat: query.origin.lat, lon: query.origin.lon };
    const destination: Place = {
      name: query.destination.name ?? 'Destination',
      lat: query.destination.lat,
      lon: query.destination.lon,
    };

    const access = this.nearbyStops(origin, maxAccessWalkM);
    const egress = this.nearbyStops(destination, maxAccessWalkM);
    const journeys: Journey[] = [];

    // Walk-only option for short distances.
    if (haversineMeters(origin, destination) <= maxDirectWalkM) {
      const estimate = this.walk.estimate(origin, destination);
      const leg = this.makeWalkLeg(origin, destination, query.departAt, estimate);
      journeys.push(this.summarise([leg]));
    }

    if (access.length === 0 || egress.length === 0) return this.sortJourneys(journeys);

    const state = this.allocate(rounds, stopCount);
    if (query.live && Object.keys(query.live).length > 0) {
      this.locator ??= buildTripLocator(this.timetable.patterns);
      state.shadow = buildShadowPatterns(query.live, query.date, this.timetable.patterns, this.timetable.stops, this.locator);
      if (this.twins.length > 0) {
        // Live updates for yesterday's runs must name yesterday as their start date, or they are ignored.
        this.twinLocator ??= buildTripLocator(this.twins);
        const twinShadow = buildShadowPatterns(query.live, previousDate, this.twins, this.timetable.stops, this.twinLocator, true);
        if (twinShadow) {
          state.shadow ??= new Map<number, Pattern>();
          for (const [twinIndex, copy] of twinShadow) state.shadow.set(this.realCount + twinIndex, copy);
        }
      }
    }

    // Round 0: walk from the origin to nearby stops.
    let marked: number[] = [];
    for (const { index, estimate } of access) {
      const arrival = query.departAt + estimate.expectedSec;
      if (arrival < state.tau[0][index]) {
        state.tau[0][index] = arrival;
        state.best[index] = arrival;
        state.how[0][index] = FROM_ACCESS_WALK;
        state.tripOrSec[0][index] = estimate.expectedSec;
        marked.push(index);
      }
    }

    let bestTotalArrival = INF;

    for (let k = 1; k <= rounds; k++) {
      state.tau[k].set(state.tau[k - 1]);
      const limit = Math.min(query.departAt + maxDurationSec, bestTotalArrival);

      // Collect each pattern once, starting from its earliest marked stop.
      const queue = new Map<number, number>();
      for (const stop of marked) {
        const list = this.stopPatterns[stop];
        for (let j = 0; j < list.length; j += 2) {
          const known = queue.get(list[j]);
          if (known === undefined || list[j + 1] < known) queue.set(list[j], list[j + 1]);
        }
      }

      const improved: number[] = [];
      const improvedFlag = new Uint8Array(stopCount);
      for (const [patternIndex, startPos] of queue) {
        const dayFlags = patternIndex >= this.realCount ? previousFlags : flags;
        this.scanPattern(k, patternIndex, startPos, state, dayFlags, limit, improved, improvedFlag);
      }

      // Transfer walks, only from stops reached by a vehicle this round (no walk chains).
      const sources = improved.slice();
      const sourceArrival = sources.map((stop) => state.tau[k][stop]);
      sources.forEach((from, i) => {
        const targets = this.footTo[from];
        const seconds = this.footSec[from];
        for (let j = 0; j < targets.length; j++) {
          const to = targets[j];
          const arrival = sourceArrival[i] + seconds[j];
          if (arrival < state.tau[k][to] && arrival < state.best[to] && arrival < limit) {
            state.tau[k][to] = arrival;
            state.best[to] = arrival;
            state.how[k][to] = FROM_TRANSFER_WALK;
            state.fromStop[k][to] = from;
            state.tripOrSec[k][to] = seconds[j];
            if (!improvedFlag[to]) {
              improvedFlag[to] = 1;
              improved.push(to);
            }
          }
        }
      });

      // Does this round give a better arrival at the destination?
      let roundBest = INF;
      let roundEgress: NearbyStop | undefined;
      let roundRound = k;
      for (const candidate of egress) {
        const arrival = state.tau[k][candidate.index];
        // Skip unreached stops and stops reached only by the access walk (no vehicle ridden).
        if (arrival === INF || arrival === state.tau[0][candidate.index]) continue;
        const last = this.lastWalk(state, k, candidate, destination);
        const total = last.arrival + last.egress.estimate.expectedSec;
        if (total < roundBest) {
          roundBest = total;
          roundEgress = last.egress;
          roundRound = last.round;
        }
      }
      if (roundEgress && roundBest < bestTotalArrival && roundBest <= query.departAt + maxDurationSec) {
        bestTotalArrival = roundBest;
        journeys.push(this.buildJourney(state, roundRound, roundEgress, origin, destination));
      }

      marked = improved;
      if (marked.length === 0) break;
    }

    return this.sortJourneys(journeys);
  }

  // -------------------------------------------------------------------------
  // Search internals
  // -------------------------------------------------------------------------

  private allocate(rounds: number, stopCount: number): SearchState {
    const make = <T extends Int32Array | Uint8Array>(ctor: new (n: number) => T, fill?: number): T[] =>
      Array.from({ length: rounds + 1 }, () => {
        const array = new ctor(stopCount);
        if (fill !== undefined) array.fill(fill);
        return array;
      });
    return {
      tau: make(Int32Array, INF),
      best: new Int32Array(stopCount).fill(INF),
      how: make(Uint8Array),
      fromStop: make(Int32Array),
      pattern: make(Int32Array),
      tripOrSec: make(Int32Array),
      boardPos: make(Int32Array),
      alightPos: make(Int32Array),
    };
  }

  /** Rides every trip of a pattern from `startPos`, updating arrival labels in round k. */
  private scanPattern(
    k: number,
    patternIndex: number,
    startPos: number,
    state: SearchState,
    flags: Uint8Array,
    limit: number,
    improved: number[],
    improvedFlag: Uint8Array,
  ): void {
    const live = state.shadow?.get(patternIndex);
    const pattern = live ?? this.patternAt(patternIndex);
    // Twins hold runs of the previous service day, so their stored times are read one day earlier.
    const shift = patternIndex >= this.realCount ? -DAY_SEC : 0;
    const stops = pattern.stops;
    const previous = state.tau[k - 1];
    const current = state.tau[k];
    let tripIndex = -1;
    let boardPos = -1;

    for (let i = startPos; i < stops.length; i++) {
      const stop = stops[i];

      // Riding: can we improve the arrival at this stop? (A skipped stop holds NEVER, which stays far above
      // `limit` even after the shift, so it is never taken.)
      if (tripIndex >= 0 && !pattern.noAlight?.includes(i)) {
        const arrival = pattern.trips[tripIndex].arr[i] + shift;
        if (arrival < current[stop] && arrival < state.best[stop] && arrival < limit) {
          current[stop] = arrival;
          state.best[stop] = arrival;
          state.how[k][stop] = FROM_TRIP;
          state.fromStop[k][stop] = stops[boardPos];
          state.pattern[k][stop] = patternIndex;
          state.tripOrSec[k][stop] = tripIndex;
          state.boardPos[k][stop] = boardPos;
          state.alightPos[k][stop] = i;
          if (!improvedFlag[stop]) {
            improvedFlag[stop] = 1;
            improved.push(stop);
          }
        }
      }

      // Boarding: can we catch an earlier trip here using last round's arrival?
      const arrivedBy = previous[stop];
      if (arrivedBy === INF || pattern.noBoard?.includes(i)) continue;
      // Arriving on foot from the origin keeps the access buffer. Arriving by vehicle keeps the transfer buffer.
      const fromAccessWalk = arrivedBy === state.tau[0][stop];
      let buffer = 0;
      if (fromAccessWalk) buffer = this.accessBufferSec;
      else if (k >= 2) buffer = this.arrivalKind(state, k - 1, stop) === FROM_TRIP ? this.sameStopTransferSec : this.minTransferSec;
      // Work in the pattern's stored time base, so the search below needs no per-trip shift.
      const ready = arrivedBy + buffer - shift;
      if (tripIndex >= 0 && ready >= pattern.trips[tripIndex].dep[i]) continue;
      if (live) {
        const found = this.findLiveTrip(pattern, i, ready, flags);
        if (found >= 0 && (tripIndex < 0 || pattern.trips[found].dep[i] < pattern.trips[tripIndex].dep[i])) {
          tripIndex = found;
          boardPos = i;
        }
        continue;
      }
      const upper = tripIndex >= 0 ? tripIndex : pattern.trips.length;
      const found = this.findTrip(pattern, i, ready, flags, upper);
      if (found >= 0 && (tripIndex < 0 || found < tripIndex)) {
        tripIndex = found;
        boardPos = i;
      }
    }
  }

  /** A real pattern, or a previous-day twin when `index` is at or above the real pattern count. */
  private patternAt(index: number): Pattern {
    return index < this.realCount ? this.timetable.patterns[index] : this.twins[index - this.realCount];
  }

  /** How the best arrival known at `stop` after `round` was reached: by vehicle, by transfer walk or from the origin. */
  private arrivalKind(state: SearchState, round: number, stop: number): number {
    for (let r = round; r >= 0; r--) {
      if (state.how[r][stop] !== 0) return state.how[r][stop];
    }
    return 0;
  }

  /**
   * Earliest active trip (index below `upper`) departing position `pos` at or after `ready`.
   * Binary search relies on the non-overtaking assumption.
   */
  private findTrip(pattern: Pattern, pos: number, ready: Seconds, flags: Uint8Array, upper: number): number {
    const trips = pattern.trips;
    let lo = 0;
    let hi = upper;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (trips[mid].dep[pos] >= ready) hi = mid;
      else lo = mid + 1;
    }
    for (let t = lo; t < upper; t++) {
      // Runs of different services need not be in departure order at this stop (trackwork and special
      // services), so an active run after an inactive one can already have left. Check it again.
      if (flags[trips[t].serviceIndex] && trips[t].dep[pos] >= ready) return t;
    }
    return -1;
  }

  /**
   * Active trip with the earliest departure at `pos` at or after `ready`, by scanning every trip. Used only for
   * patterns with live data, where delays can put trips out of order and a skipped stop cannot be boarded.
   */
  private findLiveTrip(pattern: Pattern, pos: number, ready: Seconds, flags: Uint8Array): number {
    const trips = pattern.trips;
    let best = -1;
    let bestDep = INF;
    for (let t = 0; t < trips.length; t++) {
      const trip = trips[t];
      if (!flags[trip.serviceIndex]) continue;
      const dep = trip.dep[pos];
      if (dep >= NEVER || dep < ready || dep >= bestDep) continue;
      best = t;
      bestDep = dep;
    }
    return best;
  }

  /**
   * A change-between-stops walk that ends at the destination is really the last walk (v219), so it is timed and measured
   * with the access estimator (the footpaths, on the iPhone), from the stop where the vehicle was left.
   */
  private lastWalk(state: SearchState, round: number, candidate: NearbyStop, destination: LatLon): { egress: NearbyStop; arrival: Seconds; round: number } {
    const as = { egress: candidate, arrival: state.tau[round][candidate.index], round };
    if (haversineMeters(this.timetable.stops[candidate.index], destination) >= AT_DESTINATION_M) return as;
    let r = round;
    while (r > 0 && state.how[r][candidate.index] === FROM_PREVIOUS_ROUND) r -= 1;
    if (state.how[r][candidate.index] !== FROM_TRANSFER_WALK) return as;
    const from = state.fromStop[r][candidate.index];
    if (state.how[r][from] !== FROM_TRIP) return as;
    const estimate = this.walk.estimate(this.timetable.stops[from], destination);
    return { egress: { index: from, estimate }, arrival: state.tau[r][from], round: r };
  }

  private nearbyStops(center: LatLon, radiusM: number): NearbyStop[] {
    return this.stopIndex.within(center, radiusM).map(({ index }) => ({
      index,
      estimate: this.walk.estimate(center, this.timetable.stops[index]),
    }));
  }

  // -------------------------------------------------------------------------
  // Building results
  // -------------------------------------------------------------------------

  private stopPlace(index: number): Place {
    const stop = this.timetable.stops[index];
    return { name: stop.name, lat: stop.lat, lon: stop.lon, stopId: stop.id, ...(stop.parent ? { parentStopId: stop.parent } : {}) };
  }

  private makeWalkLeg(from: Place, to: Place, departSec: Seconds, estimate: WalkEstimate): WalkLeg {
    return {
      kind: 'walk',
      from,
      to,
      departSec,
      arriveSec: departSec + estimate.expectedSec,
      distanceM: estimate.distanceM,
      estimate,
      status: 'predicted',
    };
  }

  /** Walks back through the stored labels from the destination to the origin. */
  private buildJourney(
    state: SearchState,
    lastRound: number,
    egress: NearbyStop,
    origin: Place,
    destination: Place,
  ): Journey {
    const reversed: Leg[] = [];
    let round = lastRound;
    let stop = egress.index;

    // Egress walk (timed later in the forward pass).
    reversed.push(
      this.makeWalkLeg(this.stopPlace(stop), destination, 0, egress.estimate),
    );

    for (;;) {
      const how = state.how[round][stop];
      if (how === FROM_PREVIOUS_ROUND) {
        round -= 1;
        if (round < 0) throw new Error('Journey reconstruction failed: label chain broken');
        continue;
      }
      if (how === FROM_ACCESS_WALK) {
        const estimate = this.walk.estimate(origin, this.timetable.stops[stop]);
        reversed.push(this.makeWalkLeg(origin, this.stopPlace(stop), 0, estimate));
        break;
      }
      if (how === FROM_TRANSFER_WALK) {
        const from = state.fromStop[round][stop];
        const estimate = this.checked.get(from * this.timetable.stops.length + stop)
          ?? this.transferWalk.estimate(this.timetable.stops[from], this.timetable.stops[stop]);
        reversed.push(this.makeWalkLeg(this.stopPlace(from), this.stopPlace(stop), 0, estimate));
        stop = from;
        continue;
      }
      // FROM_TRIP
      const searchedIndex = state.pattern[round][stop];
      const isTwin = searchedIndex >= this.realCount;
      const shift = isTwin ? -DAY_SEC : 0;
      // The legs name the real pattern (so route shapes still match); twins only exist inside the search.
      const patternIndex = isTwin ? (this.twinSource[searchedIndex - this.realCount] as number) : searchedIndex;
      const pattern = this.timetable.patterns[patternIndex];
      // Times come from the pattern the search used: with live data that is a copy with delayed times, but
      // result legs carry timetable times, so read the real trip (same index in the twin and the real pattern's subset).
      const trip = isTwin
        ? (this.twins[searchedIndex - this.realCount].trips[state.tripOrSec[round][stop]] as PatternTrip)
        : pattern.trips[state.tripOrSec[round][stop]];
      const boardPos = state.boardPos[round][stop];
      const alightPos = state.alightPos[round][stop];
      const route = this.timetable.routes[pattern.routeIndex];
      const legStops: Place[] = [];
      for (let i = boardPos; i <= alightPos; i++) legStops.push(this.stopPlace(pattern.stops[i]));
      const leg: TransitLeg = {
        kind: 'transit',
        routeId: route.id,
        routeShortName: route.shortName,
        mode: route.mode,
        tripId: trip.tripId,
        patternIndex,
        ...(isTwin ? { serviceDayOffset: -1 as const } : {}),
        from: legStops[0],
        to: legStops[legStops.length - 1],
        departSec: trip.dep[boardPos] + shift,
        arriveSec: trip.arr[alightPos] + shift,
        stops: legStops,
        status: 'scheduled',
      };
      reversed.push(leg);
      stop = pattern.stops[boardPos];
      round -= 1;
    }

    const legs = reversed.reverse();
    this.assignWalkTimes(legs);
    // A walk of under a metre (query point exactly on a stop) is noise, so drop it. Keep a
    // walk-only journey intact, because it would otherwise have no legs at all.
    const hasTransit = legs.some((leg) => leg.kind === 'transit');
    const shown = hasTransit ? legs.filter((leg) => leg.kind !== 'walk' || leg.distanceM >= 1) : legs;
    return this.summarise(shown);
  }

  /**
   * Walk legs were built untimed. Transit legs fix the timeline, so:
   * - the access walk is shifted to finish just as the first vehicle departs (no needless early start),
   * - every later walk starts when the previous leg ends.
   */
  private assignWalkTimes(legs: Leg[]): void {
    const firstTransit = legs.findIndex((leg) => leg.kind === 'transit');
    for (let i = 0; i < legs.length; i++) {
      const leg = legs[i];
      if (leg.kind !== 'walk') continue;
      if (i < firstTransit) {
        const next = legs[firstTransit];
        leg.departSec = next.departSec - this.accessBufferSec - leg.estimate.expectedSec;
      } else {
        leg.departSec = legs[i - 1].arriveSec;
      }
      leg.arriveSec = leg.departSec + leg.estimate.expectedSec;
    }
  }

  private summarise(legs: Leg[]): Journey {
    const departSec = legs[0].departSec;
    const arriveSec = legs[legs.length - 1].arriveSec;
    let walkSec = 0;
    let walkM = 0;
    let optimisticSlack = 0;
    let conservativeSlack = 0;
    let vehicles = 0;

    for (const leg of legs) {
      if (leg.kind === 'transit') {
        vehicles += 1;
        continue;
      }
      walkSec += leg.estimate.expectedSec;
      walkM += leg.distanceM;
      optimisticSlack += leg.estimate.expectedSec - leg.estimate.optimisticSec;
      conservativeSlack += leg.estimate.conservativeSec - leg.estimate.expectedSec;
    }

    return {
      legs,
      departSec,
      arriveSec,
      durationSec: arriveSec - departSec,
      transfers: Math.max(0, vehicles - 1),
      walkSec,
      walkM,
      arrivalRange: {
        optimisticSec: arriveSec - optimisticSlack,
        expectedSec: arriveSec,
        conservativeSec: arriveSec + conservativeSlack,
      },
      status: vehicles > 0 ? 'scheduled' : 'predicted',
    };
  }

  private sortJourneys(journeys: Journey[]): Journey[] {
    // Walking the whole way beats any vehicle journey that arrives no earlier, so drop those.
    const walkOnly = journeys.find((journey) => journey.legs.every((leg) => leg.kind === 'walk'));
    const kept = walkOnly
      ? journeys.filter((journey) => journey === walkOnly || journey.arriveSec < walkOnly.arriveSec)
      : journeys;
    return kept.sort((a, b) => a.arriveSec - b.arriveSec || a.transfers - b.transfers);
  }
}
