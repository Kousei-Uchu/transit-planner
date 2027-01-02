/**
 * Core types for the journey planning engine.
 *
 * Design notes:
 * - Times are plain integers (seconds since the start of the local service day)
 *   so they are fast to compare and never depend on device timezone.
 * - Every result carries a DataStatus so scheduled data is never presented as live data.
 */

/** Seconds since 00:00 on the service day. May exceed 86400 for after-midnight trips. */
export type Seconds = number;

export interface LatLon {
  lat: number;
  lon: number;
}

/** Where a piece of information came from and how much to trust it. */
export type DataStatus =
  | 'scheduled'
  | 'official_realtime'
  | 'predicted'
  | 'community'
  | 'historical'
  | 'unknown';

export type TransitMode = 'tram' | 'metro' | 'rail' | 'bus' | 'ferry' | 'other';

// ---------------------------------------------------------------------------
// Compiled timetable (output of tools/gtfs-compile, input of the engine)
// ---------------------------------------------------------------------------

export interface TimetableStop {
  /** Globally unique id, prefixed with the feed name by the compiler. */
  id: string;
  name: string;
  lat: number;
  lon: number;
  /** GTFS wheelchair_boarding: 0 unknown, 1 accessible, 2 not accessible. */
  wheelchair?: 0 | 1 | 2;
  /**
   * Id (feed-prefixed, like `id`) of the station this platform or stand belongs to, from GTFS parent_station. Service alerts name
   * stations by this id (for example Central is 200060 while its platforms have their own ids), so alert matching needs it.
   * Absent when the feed gives the stop no parent.
   */
  parent?: string;
}

export interface TimetableRoute {
  id: string;
  shortName: string;
  longName: string;
  mode: TransitMode;
}

/** One vehicle run. `arr` and `dep` are indexed by position in the pattern. */
export interface PatternTrip {
  tripId: string;
  /** Index into Timetable.services. */
  serviceIndex: number;
  arr: Seconds[];
  dep: Seconds[];
}

/**
 * A pattern is a set of trips that visit exactly the same stops in the same order.
 * Trips must be sorted by departure time at the first stop.
 * Assumption: trips in one pattern do not overtake each other.
 */
export interface Pattern {
  routeIndex: number;
  /** Indices into Timetable.stops. */
  stops: number[];
  trips: PatternTrip[];
  /** Positions in `stops` where nobody may get on (GTFS pickup_type 1), and off (drop_off_type 1). Absent when none (v215). */
  noBoard?: number[];
  noAlight?: number[];
}

export interface ServiceCalendar {
  id: string;
  /** Indexed like JS getUTCDay(): 0 = Sunday ... 6 = Saturday. */
  weekdays: boolean[];
  /** Inclusive, as YYYYMMDD integers. */
  startDate: number;
  endDate: number;
  /** Exception dates (YYYYMMDD) on which the service runs regardless of weekday. */
  added: number[];
  /** Exception dates (YYYYMMDD) on which the service does not run. */
  removed: number[];
}

export interface Timetable {
  formatVersion: 1;
  generatedAt: string;
  stops: TimetableStop[];
  routes: TimetableRoute[];
  patterns: Pattern[];
  services: ServiceCalendar[];
}

// ---------------------------------------------------------------------------
// Walking
// ---------------------------------------------------------------------------

/** A walking time as a range, so the UI can avoid false precision. */
export interface WalkEstimate {
  /** Estimated path length (not straight line). */
  distanceM: number;
  optimisticSec: Seconds;
  expectedSec: Seconds;
  conservativeSec: Seconds;
  /** 0 to 1. Low for the baseline model, higher once personalised data exists. */
  confidence: number;
}

// ---------------------------------------------------------------------------
// Query and results
// ---------------------------------------------------------------------------

export interface Place extends LatLon {
  name: string;
  stopId?: string;
  /** Parent station id of `stopId` when the timetable has one (see TimetableStop.parent). */
  parentStopId?: string;
}

export interface WalkLeg {
  kind: 'walk';
  from: Place;
  to: Place;
  departSec: Seconds;
  arriveSec: Seconds;
  distanceM: number;
  estimate: WalkEstimate;
  status: DataStatus;
}

export interface TransitLeg {
  kind: 'transit';
  routeId: string;
  routeShortName: string;
  mode: TransitMode;
  tripId: string;
  /** Index into Timetable.patterns, used to look up the route shape. */
  patternIndex: number;
  /**
   * -1 when this is a run of the previous service day that is still going after midnight. Its times are already
   * shifted onto the query date's clock (a 25:10 stop time shows as 01:10 = 4200 s), and realtime data for it
   * belongs to the day before the query date. Absent for ordinary runs.
   */
  serviceDayOffset?: -1;
  from: Place;
  to: Place;
  departSec: Seconds;
  arriveSec: Seconds;
  /** Every stop visited, boarding and alighting stops included. */
  stops: Place[];
  status: DataStatus;
  /** Present only after live data has been applied (see @transit/realtime). Scheduled fields above never change. */
  live?: LiveLegInfo;
}

/** Real-time view of one transit leg. All times are seconds since the service-day midnight, like the scheduled ones. */
export interface LiveLegInfo {
  departSec: Seconds;
  arriveSec: Seconds;
  /** Positive when late, negative when early. */
  departDelaySec: number;
  arriveDelaySec: number;
  cancelled: boolean;
  boardingSkipped: boolean;
  alightingSkipped: boolean;
  /** True when a delay was carried over from another stop instead of being reported for this one. */
  estimated: boolean;
  /** When the proxy fetched the feed, in ms since the Unix epoch. */
  fetchedAtMs: number;
}

export type ConnectionLevel = 'ok' | 'tight' | 'missed';

/**
 * The part of a live journey that stops it working as planned: the first transit leg that is cancelled, skipped at
 * a stop the journey needs, or boarded too late. `from` and `readyAtSec` say where the traveller would be, and when,
 * just before that leg, so the rest of the journey can be planned again from there.
 */
export interface LiveDisruption {
  kind: 'cancelled' | 'skipped' | 'missed';
  /** Index into Journey.legs of the transit leg that cannot be used. */
  legIndex: number;
  /** Where to plan again from: the end of the previous vehicle leg, or the journey's origin when it is the first. */
  from: Place;
  /** Live time the traveller is at `from`, seconds since the service-day midnight. */
  readyAtSec: Seconds;
}

/** How safe a change is under live times. `legIndex` is the transit leg being left. */
export interface ConnectionCheck {
  legIndex: number;
  /** Live boarding time of the next vehicle minus live arrival (plus any walk between). Negative means missed. */
  slackSec: number;
  level: ConnectionLevel;
}

export interface JourneyLive {
  /** Arrival at the destination under live times. */
  arriveSec: Seconds;
  arriveDelaySec: number;
  /** 'full': every transit leg has live data. 'partial': some do. 'none': none do. */
  coverage: 'full' | 'partial' | 'none';
  anyCancelled: boolean;
  connections: ConnectionCheck[];
  /** Set when the journey cannot be completed as planned. See LiveDisruption. */
  disruption?: LiveDisruption;
  fetchedAtMs: number;
}

export type Leg = WalkLeg | TransitLeg;

export interface TimeRange {
  optimisticSec: Seconds;
  expectedSec: Seconds;
  conservativeSec: Seconds;
}

export interface Journey {
  legs: Leg[];
  departSec: Seconds;
  arriveSec: Seconds;
  durationSec: Seconds;
  /** Number of vehicle changes (0 for a single vehicle or walk-only journey). */
  transfers: number;
  walkSec: Seconds;
  walkM: number;
  /** Arrival range. Currently reflects walking uncertainty only. */
  arrivalRange: TimeRange;
  /** Overall status of the journey. 'scheduled' until real-time data is applied. */
  status: DataStatus;
  /** Present only after live data has been applied. */
  live?: JourneyLive;
}

/** What the realtime feed says about one run of a vehicle. Same shape as the proxy's trip records (@transit/realtime LiveTrip). */
export interface LiveTripUpdate {
  /** Service date the feed says this run belongs to (YYYYMMDD). A different date than the query's means this entry is ignored. */
  start?: string;
  cancelled?: boolean;
  /** Trip-level delay in seconds, used where no stop update applies. */
  delay?: number;
  /** [stopId, arrivalDelaySec | null, departureDelaySec | null, flag] in trip order. Flag 1 means the stop is skipped. */
  stops: [stopId: string, arrivalDelaySec: number | null, departureDelaySec: number | null, flag: 0 | 1 | 2][];
}

/** Live trip updates keyed by realtime trip id (the compiled trip id without its feed prefix). */
export type LiveOverlay = Record<string, LiveTripUpdate>;

export interface JourneyQuery {
  origin: LatLon & { name?: string };
  destination: LatLon & { name?: string };
  /** Local service date as YYYY-MM-DD. */
  date: string;
  /** Seconds since local midnight on `date`. */
  departAt: Seconds;
  /** Maximum number of vehicle changes. Default 4. */
  maxTransfers?: number;
  /** Maximum walk to the first stop and from the last stop, in metres. Default 800. */
  maxAccessWalkM?: number;
  /** Ignore journeys longer than this. Default 4 hours. */
  maxDurationSec?: Seconds;
  /** Offer a walk-only option when the straight-line distance is below this. Default 2000 m. */
  maxDirectWalkM?: number;
  /**
   * Live updates to plan around. Cancelled runs and skipped stops are avoided and delayed runs are caught or missed
   * at their live times. The legs of the result still carry timetable times, as before; pass the result through
   * `applyLive` to attach the live times.
   */
  live?: LiveOverlay;
}
