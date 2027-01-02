import {
  TransitEngine, WalkRouter, drawnWalk, planOptions, addObservation, calibrationSummary, decodeTimetable, deserializeWalkGraph, emptyCalibration, parseCalibration, personalisedWalking, planMultiStop,
  BaselineWalkEstimator, FeaturedWalkEstimator, TUNED_WALK_OPTIONS, type WalkEstimator,
  type CalibrationState, type CalibrationSummary, type TransitMode, type Journey, type JourneyQuery, type MultiStopRequest, type MultiStopResult, type Timetable, decodePolyline, sliceShape, utf8Decode,
} from '@transit/engine';
import {
  ALERTS_FEED, alertsForJourney, applyLive, decodeAlertsLite, decodeTripUpdatesLite, decodeVehiclesLite, disruptionNote, effectLabel, feedsForModes,
  effectSeverity, stripFeedPrefix, journeyAlertNote, journeyLiveNote, journeyLiveSeverity, legLiveNote, liveRequestFor, vehicleFeedsForModes,
  type AlertEffect, type AlertReason, type LiveAlert, type LiveResponse, type LiveTrip, type LiveVehicle,
} from '@transit/realtime';
import { cleanParty, describeParty, estimateJourneyFare, estimatePartyFare, formatFare, parseParty, type FareEstimate, type PartyFare, type PassengerType } from '@transit/fares';
import { decodeRoadGraph, nearestCompactNode, routeCompact, type CompactRoadGraph, type CompactRoute } from '@transit/app-core/src/compactRoad';
import { driveSteps, type DriveStep } from '@transit/app-core/src/driveSteps';
import { NO_DRIVE_PREFS, type DrivePrefs } from '@transit/app-core/src/drivingPrefs';
import { licenceDisclaimer, licenceReminders, NSW_LICENCES, NSW_RULES_CHECKED_ON, type LicenceId } from '@transit/app-core/src/licence';
import { INITIAL_DRIVE_STATE, startDriveGuide, stepDriveGuide, tunnelRuns, type DriveGuide, type DriveGuideState, type DriveGuideView } from '@transit/app-core/src/driveGuide';
import { driveEta, hazardsOnRoute, parseHazards } from '@transit/app-core/src/trafficHazards';
import { closedEdges, type Closure } from '@transit/app-core/src/roadBlocks';
import { startBoatGuide, stepBoatGuide, type BoatGuide, type BoatGuideView } from '@transit/app-core/src/boatGuide';
import { parkingOptions, parseCarPark, type CarPark } from '@transit/app-core/src/parking';
import { nearestCycleNode, routeCycle } from '@transit/app-core/src/cycleRoute';
import { DEFAULT_CYCLE_PROFILE } from '@transit/app-core/src/cycling';
import { planSailTrip, type SailTrip } from '@transit/app-core/src/sailRoute';
import { planRoadTiles, type RoadTilePlan } from '@transit/app-core/src/roadTiles';
import { overpassToOsm, type OverpassElement } from '@transit/app-core/src/overpass';
import { buildCompactRoadGraph } from '@transit/app-core/src/compactRoad';
import { nearbyCarParks, PARK_WALK, type OsmCarPark } from '@transit/app-core/src/driveWalk';
import { compareOpalToCar, comparisonHeadline, type CostComparison } from '@transit/app-core/src/tripCost';
import { decodeWaterFile, planBoat, type BoatPlan, type WaterFile } from '@transit/app-core/src/waterGrid';
import { FUEL_TYPES, fuelRequestBody, readFuelReply, type FuelType } from '@transit/app-core/src/fuelCheck';
import { NO_TOLL_REPLY, readDriveToll, tollCompareText, tollMatchBody, type DriveToll } from '@transit/app-core/src/driveToll';
import { DEFAULT_TOLL_FACTOR, DEFAULT_TURN_COSTS, type RoadOptions } from '@transit/app-core/src/roadGraph';
import { buildGroups, searchGroups, type PlaceGroup, type PlaceHit } from '@transit/app-core/src/places';
import { modeBit } from '@transit/app-core/src/modes';
import { describeNav, trackJourney, type NavState, type ReplanReason } from '@transit/app-core/src/navigation';
import { formatClock, serviceClockSec } from '@transit/app-core/src/time';
import { progressAlongPath } from '@transit/app-core/src/pathProgress';
import { buildMultiStopRequest, describeProblem, viewPlan, type TripDraft } from '@transit/app-core/src/multiStop';
import {
  addSavedTrip, describeSavedTrip, findSameRoute, parseSavedTrips, removeSavedTrip, renameSavedTrip, replanQuery,
  type ReplanWhen, type SavedPlace, type SavedTrip, type SavedTripsState,
} from '@transit/app-core/src/savedTrips';
import { journeyVehicles, vehicleMarkers, type LegVehicle, type VehicleMarker } from '@transit/app-core/src/journeyVehicles';
import {
  NOTES_SCHEMA, createNote, editNote, exportNotes, importNotes, matchNotes, noteTargets,
  type Note, type NoteScope, type NoteTarget,
  searchNotes,
} from '@transit/app-core/src/notes';
import {
  alertTargets, alertsForRoute, alertsForStop, delayText, liveAtStop, liveSummary, tripsRunningNow, buildDataIndex, departures as dataDepartures, nearestStops, overview as dataOverview, patternTripsOnDate, routePatternSummaries, routeRow, searchRoutes, searchStops,
  serviceSummary, stopDetail, tripStopTimes, type DataIndex,
} from '@transit/app-core/src/dataBrowser';
import { fixAgeText, searchVehicles, vehicleRows } from '@transit/app-core/src/vehicleBrowser';
import { VEHICLE_FEEDS } from '@transit/realtime';
import { describePace, feedJourneyWatches, startJourneyWatches } from '@transit/app-core/src/walkLearning';
import type { WalkWatch } from '@transit/app-core/src/walkRecorder';
import { SITUATION_LABELS, applyCrossingPrefs, presetSettings, type CrossingPrefs, type CrossingPreset, type SituationKind } from '@transit/app-core/src/crossings';
import { INITIAL_GUIDE_STATE, guidableWalks, nextGuidableWalk, rerouteWalk, testFix, startWalkGuide, stepWalkGuide, type GuideState, type RoutedWalk, type WalkGuide } from '@transit/app-core/src/walkGuidance';

/**
 * The engine interface for the SwiftUI app (docs/ios-native-swiftui.md section 5.1). Swift loads one script,
 * hands it the timetable bytes once, then makes every call as `call(method, jsonArgs)` and gets a JSON string back.
 * Plain data in and out, so the same calls can later be answered by a Swift port and checked against each other.
 *
 * Every reply is `{"ok":true,"result":...}` or `{"ok":false,"error":{"code":...,"message":...}}`. Nothing throws
 * across the bridge.
 */
export const BRIDGE_INTERFACE_VERSION = 1;
const ROAD_ONLY: ReadonlySet<string> = new Set(['routeDrive', 'driveThenWalk', 'compareDrive', 'routeCycle', 'tollRequest', 'tollRead', 'parkingRead', 'roadTiles']);

export type BridgeErrorCode = 'not-loaded' | 'bad-json' | 'bad-args' | 'unknown-method' | 'engine-error';
export type BridgeReply<T> = { ok: true; result: T } | { ok: false; error: { code: BridgeErrorCode; message: string } };

export interface BridgeInfo {
  interfaceVersion: number;
  loaded: boolean;
  generatedAt?: string;
  stops?: number;
  patterns?: number;
  /** Decode plus engine build plus place index, in ms, measured inside the script. */
  loadMs?: number;
  /** True once `loadWalkGraph` has succeeded. */
  walkGraph?: boolean;
  /** True once `loadRoadGraph` has succeeded. */
  roadGraph?: boolean;
}

/** How far from the place asked for a drive may start or end. Proposed. */
export const DRIVE_SNAP_METRES = 500;

/** One drive, or why there is none. `path` follows the roads from the first road point to the last. */
export type BridgeDrive =
  | { found: true; path: { lat: number; lon: number }[]; metres: number; seconds: number; tolledMetres: number; steps: DriveStep[]; tunnels: [number, number][]; ms: number; /** The closures left no way through, so this route ignores them (v198). */ closuresIgnored?: boolean; /** The road file marks the parks learners may not drive in (v198). */ parksKnown: boolean }
  | { found: false; reason: 'no-road-near-start' | 'no-road-near-end' | 'no-route' };

/** One ride, or why there is none. `walking` marks stretches of `path` where the bike is pushed. */
export type BridgeCycle =
  | { found: true; path: { lat: number; lon: number }[]; metres: number; seconds: number; walkingMetres: number; walking: [number, number][]; unpaved: [number, number][]; unpavedMetres: number; unknownSurfaceMetres: number; climbM?: number; descentM?: number; steepestPercent?: number; profile?: [number, number][]; steps: DriveStep[]; ms: number }
  | { found: false; reason: 'no-road-near-start' | 'no-road-near-end' | 'no-route' };

export interface Bridge {
  /** Decodes `timetable.bin` and builds the engine. Replaces any timetable loaded before. Replies with `info`. */
  loadTimetable(bytes: Uint8Array): string;
  /**
   * `info` {}, `searchPlaces` {query, limit?}, `parseParty` {text} ("two adults and a senior" to counts; v117), `plan` JourneyQuery (plus optional `party` {adult?, child?, concession?, gold?} for a total over several people, `passenger`, `spentTodayCents`,
   * `spentThisWeekCents` for the fare estimates), `planMultiStop` MultiStopRequest, and for live delays on the latest plan:
   * `liveNeeds` {} (feeds to download, and the alerts feed), `liveSummaries` {}, `liveClear` {} (forgets updates and alerts),
   * and for following a journey of the latest plan: `track` {index, lat, lon, accuracyM?, nowMs | timeSec}.
   */
  call(method: string, argsJson: string): string;
  /**
   * Decodes one downloaded GTFS-realtime trip-update feed (TfNSW's protobuf, as the bytes came) and keeps the updates for the trips
   * in the latest plan. Call it once per feed from `liveNeeds`, then `liveSummaries`. `fetchedAtMs` is when the bytes were
   * downloaded (ms since the Unix epoch). Replies with how many entities were read and how many trips were kept.
   */
  loadLiveFeed(bytes: Uint8Array, fetchedAtMs: number): string;
  /**
   * Decodes one downloaded GTFS-realtime vehicle-position feed (`vehicleNeeds().feeds`, TfNSW's protobuf as the bytes came, with the
   * 1007 extensions) and keeps the vehicles for the trips in the latest plan (v108, M5a on the iPhone). Call it once per feed, then
   * `vehicleLegs`. Replies with how many entities were read and vehicles kept. A new plan or `liveClear` forgets the vehicles.
   */
  loadVehicleFeed(bytes: Uint8Array, fetchedAtMs: number): string;
  /** Like `loadVehicleFeed` but keeps every vehicle, for the browse screen (v125). Call `vehiclesBrowseStart` first. */
  loadBrowseVehicleFeed(bytes: Uint8Array): string;
  /** Keeps the delays in a downloaded trip-updates feed for the trips on the stop board last opened with `dataStop` (v134). `dataStop` lists the feeds to download in `live.feeds`, and the next `dataStop` shows the delays. Service alerts go through `loadAlertsFeed`. */
  loadBrowseLiveFeed(bytes: Uint8Array, fetchedAtMs: number): string;
  /**
   * Decodes the downloaded service alerts feed (`liveNeeds().alerts`, TfNSW's protobuf as the bytes came) and keeps every
   * alert in it, replacing the alerts loaded before. Alerts are about the network, not the plan, so a new plan keeps them;
   * `liveSummaries` matches them to the journeys. Needs no plan. Replies with how many entities were read and alerts kept.
   */
  loadAlertsFeed(bytes: Uint8Array, fetchedAtMs: number): string;
  /**
   * Decodes `walkgraph.bin` (the on-device walking graph) and keeps a router for walking guidance (v93). Needs no timetable.
   * Replaces any graph loaded before and ends any walk being guided. Replies with the file size in bytes.
   * Walking guidance calls, once a graph is loaded (they also need the timetable loaded, like every `call`):
   * `walkGuidable` {index} lists the walking legs of journey `index` of the latest plan that are long enough to guide;
   * `walkPath` {from, to} gives the footpath to draw for one walk (empty when there is none);
   * `ridePath` {patternIndex, from, to} gives the route shape between boarding and alighting once `loadShapes` has run (empty when there is none; v137);
   * `walkGuideStart` {from, to, preset?, speedMps?} routes a walk and starts the guide (replacing any before);
   * `walkGuideStep` {lat, lon, accuracyM?, tSec | nowMs} gives the `GuideView` for one position fix (docs/walking-guidance.md 6);
   * `walkGuideReroute` {lat, lon} starts a new walk from the position to the end of the walk being guided;
   * `walkGuideNext` {index, afterLegIndex} gives the next walking leg worth guiding after that leg (or null), to offer, not to start by itself;
   * `walkGuideTestStep` {fraction 0 to 1, offsetM?, accuracyM?, tSec} steps with a made-up position along the walk and sideways of it (desk testing only);
   * `walkGuideStop` {} ends it.
   * Personal walking pace (M7, v97; docs/walking-prediction.md section 10). Swift keeps the log in a file and the switch in its settings; the engine does the maths:
   * `paceLoad` {state?} checks a saved log (anything unusable gives an empty one), uses it for later plans, and replies with `PaceView`;
   * `paceView` {}; `paceReset` {} forgets the log and replies with the empty `PaceView`;
   * `paceWatchStart` {index, learn} times the walking legs of journey `index` of the latest plan (does nothing when `learn` is false);
   * `paceWatchFeed` {lat, lon, accuracyM?, tSec | nowMs} gives one REAL position fix to the watches and replies with what was learned, and the new log to save when it changed
   * (never feed a pretend position); `paceWatchStop` {}.
   * Saved trips (M15, v99; docs/saved-trips.md). The saved list is plain data that Swift keeps in a file and passes back in; the engine does every rule:
   * `savedTripsView` {value?} checks a stored list (damaged trips are dropped) and replies with `state` (to save) and one `rows` entry per trip, ready to show;
   * `savedTripAdd` {state, id, name?, index, origin, destination, plannedDate, plannedDepartAt, passenger?, nowMs?} saves journey `index` of the latest plan;
   * `savedTripRename` {state, id, name}; `savedTripRemove` {state, id}; all reply like `savedTripsView`;
   * `savedTripReplan` {trip, when: {kind: now | same-time | at, date?, departAt?}, nowMs?} gives the `plan` query for the trip;
   * `savedTripMatch` {trip} gives the index of the journey of the latest plan on the trip's own routes, or null.
   * Vehicles and notes (M5a, v108; docs/vehicle-features.md). Same rules as the web app's panel: `vehicleNeeds` {} (vehicle feeds to download for the
   * latest plan, and its trip ids), then `loadVehicleFeed` per feed, then `vehicleLegs` {index, nowMs, typed?, state?} gives one entry per vehicle leg of
   * journey `index`: what the feed says (`view`), where a note could attach (`targets`) and the notes already kept for it (`notes`), plus map `markers`.
   * Notes are plain data that Swift keeps in a file and passes back as `state`: `notesView` {value?} checks a stored list (damaged notes are dropped);
   * `noteAdd` {state, id, nowIso, scope, key, text, tags?, rating?, seenOn?, route?}, `noteEdit` {state, id, nowIso, text?, tags?, rating? (null clears)},
   * `noteRemove` {state, id}, `notesImport` {state, json} merge an exported file (never deletes), `notesExport` {state, nowIso} gives `{json}`.
   * Timetable data browser (M1, v133; same functions as the web page /data.html, timetable only, times as text): `dataOverview` {}; `dataStops` {q?, mode?, lat?, lon?, limit?} (lat and lon together give the nearest stops);
   * `dataRoutes` {q?, mode?, limit?}; `dataStop` {stop, date, fromSec, limit?} gives the stop, its routes, next departures (each with `liveText` and `liveKind` once `loadBrowseLiveFeed` has run), the service alerts for it and `live` (feeds to download, v134); `dataRoute` {route, date} gives its patterns;
   * `dataAlerts` {q?, effect?, limit?} lists the alerts held (`loadAlertsFeed`), each with the routes, stops and runs it names and its active periods in epoch seconds; `dataRoute` also takes `nowSec` to list the scheduled runs on the road now, with `live` like `dataStop`; `dataPatternTrips` {pattern, date, limit?}; `dataTrip` {pattern, trip} gives the stop times. Numbers (`stop`, `route`, `pattern`, `trip`) are the ones the earlier calls return.
   * Several stops form logic (v95), so the iPhone says what the web says: `multiStopBuild` (the form, as `TripDraft` in `packages/app-core/src/multiStop.ts`) gives `{ok:true,request}` or `{ok:false,errors}`; `multiStopView` {result, request} gives `{view, problem}` with the rows' words (no journeys).
   */
  loadWalkGraph(bytes: Uint8Array): string;
  /**
   * Reads `roadgraph.bin` (`npm run build-roadgraph`; v168) for driving, replacing any loaded before. The bytes are used in place, so
   * they must not change afterwards. Replies with the file size. Then, with the timetable loaded as for every `call`:
   * `driveGuideStart` {mode?: 'drive' | 'cycle'} guides the last drive or ride planned; `driveGuideStep` {lat, lon, accuracyM?, speedMps?, tSec | nowMs} gives a
   * `DriveGuideView` for one fix; `driveGuideStop` {} ends it. To reroute, call `routeDrive` from the position, then start again.
   * `routeDrive` {from, to, licence?, avoid? {toll?, motorway?, unsealed?: 'avoid' | 'never'}, trafficFactor?, heading?, alternative?} replies with a `BridgeDrive`.
   * Times include the rough traffic factor. There are no turn-by-turn steps yet.
   */
  loadRoadGraph(bytes: Uint8Array): string;
  /** `cyclegraph.bin` (v188). `routeCycle` {from, to, style?: 'safer' | 'faster'} then replies with a `BridgeCycle`. */
  loadCycleGraph(bytes: Uint8Array): string;
  /**
   * Keeps the route shapes (`timetable.shapes.json`, as bytes) so `dataPatternTrips` and `dataTrip` can return the real path as `line`.
   * The file must come from the same build as the timetable: a shape that does not pass near its pattern's end stops is not used.
   */
  loadShapes(bytes: Uint8Array): string;
  /** `watergrid.bin` (v189). `routeBoat` {from, to, cruiseKnots, draughtM, fuelLitresPerHour?} then replies with a `BoatPlan` plus `made`. */
  /**
   * v199: `routeSail` {from, to, windFromDeg, windKnots, lwlM, draughtM, motorKnots?} replies with a `SailTrip`; `compareDrive` sets an Opal fare against driving.
   * v198: `boatGuideStart` {path} guides a route from `routeBoat`; `boatGuideStep` {nowMs, cruiseKnots, lat?, lon?, accuracyM?,
   * speedMps?, courseDeg?} gives a `BoatGuideView` (no lat and lon: the last position is projected forward); `boatGuideStop` {} ends it.
   */
  loadWaterGrid(bytes: Uint8Array): string;
  /** `carparks.json` (v200). `driveThenWalk` {from, to, licence?, avoid?, stations?} then lists car parks near `to`, quickest trip first. */
  loadCarParks(bytes: Uint8Array): string;
  /** `{"tiles": [Overpass replies]}` for the pieces `roadTiles` {from, to} asked for (v213). Replaces the road graph. */
  loadRoadTiles(bytes: Uint8Array): string;
}

/** One service alert on a stop or route page of the data browser, ready to show (v134). */
export interface BrowseAlert {
  id: string;
  effect: AlertEffect;
  label: string;
  severity: 'info' | 'warn' | 'bad';
  header: string;
  description?: string;
  url?: string;
}

/** One service alert that touches a journey, ready to show. Text is plain text, never HTML. */
export interface BridgeAlert {
  id: string;
  effect: AlertEffect;
  /** The effect in words, for example "No service" or "Delays". */
  label: string;
  severity: 'info' | 'warn' | 'bad';
  /** How it was matched: the exact run, the route, a stop on the journey, or a whole mode. */
  reason: AlertReason;
  header: string;
  description?: string;
  /** Only http or https. */
  url?: string;
  /** Indexes into the journey's `legs` of the transit legs it touches. */
  legIndexes: number[];
}

/** What to show for one leg of a journey once live data is applied. Times are seconds since midnight of the query date. */
export interface BridgeLiveLeg {
  /** Index in the journey's `legs`. Only transit legs with live data are listed. */
  index: number;
  note?: string;
  departSec: number;
  arriveSec: number;
  cancelled: boolean;
}

/** Live view of one journey, in the same order as the last plan's journeys. The planned journey itself is never changed. */
export interface BridgeLiveSummary {
  /** "none" when no live data matched. */
  severity: 'none' | 'info' | 'warn' | 'bad';
  note?: string;
  /** What went wrong, in a sentence, when a service is cancelled, skips a needed stop or would be missed. */
  disruption?: string;
  arriveSec: number;
  arriveDelaySec: number;
  coverage: 'none' | 'partial' | 'full';
  legs: BridgeLiveLeg[];
  /** Service alerts that touch this journey while it runs, most serious first; empty when none, or no alerts were loaded. */
  alerts: BridgeAlert[];
  alertSeverity: 'none' | 'info' | 'warn' | 'bad';
  /** One short line for the journey list, such as "2 service alerts (1 with no service)". */
  alertNote?: string;
}

/**
 * Where the traveller is in a journey of the latest plan, from one position fix (v73, docs/navigation.md). The engine applies
 * the live updates it holds first, so a late train moves every later step. Times are seconds since midnight of the plan date.
 */
export interface BridgeTrack {
  /** "before", "walking", "waiting", "onboard", "arrived" or "off-route". */
  stage: NavState['stage']['kind'] | 'not-now';
  /** One plain sentence for the banner, such as "Board the T1 at Central at 08:42." */
  text: string;
  /** The leg the stage is about, when there is one. */
  legIndex?: number;
  etaSec: number;
  /** The clock used, so a test mode can show it. */
  clockSec: number;
  /**
   * True when the clock is more than 3 hours before the journey or 2 hours after it (the web app's window). Then `stage` is
   * "not-now" and `text` says when it runs, instead of guessing from a position on another day.
   */
  notNow?: boolean;
  risk?: { level: 'ok' | 'tight' | 'missed'; slackSec: number; legIndex: number; text: string };
  /** Set when the journey can no longer be followed as planned: plan again from `from` at `readyAtSec`. */
  replan?: { reason: ReplanReason; text: string; from: { lat: number; lon: number; name?: string }; readyAtSec: number };
}

/** The web app's words (apps/web/src/components/NavigationPanel.tsx), so both apps say the same thing. */
const BEFORE_WINDOW_SEC = 3 * 3600;
const AFTER_WINDOW_SEC = 2 * 3600;
const RISK_TEXT = { ok: 'Connection ok', tight: 'Connection is tight', missed: 'Connection will be missed' } as const;
const REPLAN_TEXT: Record<ReplanReason, string> = {
  cancelled: 'A service on this journey is cancelled.',
  disrupted: 'This journey is disrupted.',
  'missed-vehicle': 'The vehicle has left.',
  'will-miss-connection': 'You are unlikely to make the next connection.',
  'off-route': 'You seem to be away from the route.',
};

/** The learned pace as the screen shows it. `state` is the log to save; Swift never reads inside it. */
export interface BridgePace {
  n: number;
  /** 1 with no walks; more than 1 is slower than the standard estimate. */
  factor: number;
  /** One plain sentence, the same words as the web app (`describePace`). */
  text: string;
  state: CalibrationState;
}

/** One saved trip as a row, with its one-line description. The whole trip is kept so Swift can send it back. */
export interface BridgeNotes { state: { schema: number; notes: Note[] }; notes: Note[] }
export interface BridgeVehicleLeg {
  legIndex: number;
  tripKey: string;
  mode: LegVehicle['leg']['mode'];
  routeShortName: string;
  routeId: string;
  view: LegVehicle['view'];
  /** Every place a note could attach for this vehicle, most specific first. */
  targets: NoteTarget[];
  /** The notes kept for this vehicle, most specific first. */
  notes: Note[];
}
export interface BridgeVehicles {
  /** False until a vehicle feed was loaded for this plan: every vehicle then reads "not assigned yet", so the screen says live vehicle data is not set up. */
  vehiclesLoaded: boolean;
  fetchedAtMs: number;
  serviceDate: string;
  legs: BridgeVehicleLeg[];
  markers: VehicleMarker[];
}
export interface BridgeSavedRow { id: string; name: string; line: string; plannedDate: string; origin: string; destination: string; trip: SavedTrip }
export interface BridgeSaved { state: SavedTripsState; rows: BridgeSavedRow[] }

class BadArgs extends Error {}

const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const PASSENGERS: readonly string[] = ['adult', 'child', 'concession', 'gold'];

/** A fare estimate with its display text ("$5.38" or "$4.33 to $5.38") so the phone does not format money itself. */
export interface DriveWalkOption extends OsmCarPark {
  driveSec: number; driveM: number; tolledM: number; walkSec: number; walkM: number; parkSec: number; totalSec: number;
  walkEstimated: boolean;
  drivePath: { lat: number; lon: number }[];
  walkPath: { lat: number; lon: number }[];
}
export interface DriveWalk { found: boolean; reason?: 'no-car-park' | 'no-route'; options: DriveWalkOption[] }

export type BridgeFare = FareEstimate & { display: string; /** Present when the plan asked for a `party`: the total for everyone (v117). */ party?: PartyFare & { label: string } };

function optionalCents(value: unknown, what: string): number | undefined {
  if (value === undefined) return undefined;
  need(typeof value === 'number' && Number.isFinite(value) && value >= 0, `plan: ${what} must be a number of cents, 0 or more`);
  return Math.round(value);
}

function need(cond: unknown, message: string): asserts cond {
  if (!cond) throw new BadArgs(message);
}
const isPoint = (p: unknown): p is { lat: number; lon: number } =>
  typeof p === 'object' && p !== null && Number.isFinite((p as { lat: unknown }).lat) && Number.isFinite((p as { lon: unknown }).lon);

function checkTrip(a: Record<string, unknown>, what: string): void {
  need(isPoint(a.origin), `${what}: origin needs numeric lat and lon`);
  need(typeof a.date === 'string' && DATE.test(a.date), `${what}: date must be YYYY-MM-DD`);
  need(Number.isFinite(a.departAt), `${what}: departAt must be seconds since midnight`);
}

export function createBridge(): Bridge {
  let engine: TransitEngine | undefined;
  let timetable: Timetable | undefined;
  let groups: PlaceGroup[] = [];
  let loadMs: number | undefined;
  /** The latest plan and the live updates collected for its trips. A new plan clears the updates. */
  let current: { journeys: Journey[]; date: string } | undefined;
  let liveTrips: Record<string, LiveTrip> = {};
  let liveFetchedAtMs = 0;
  /** Every alert from the latest alerts feed. Kept across plans, because alerts are about the network. */
  let alerts: LiveAlert[] = [];
  let alertsFetchedAtMs = 0;
  /** Vehicles from the vehicle-position feeds for the trips of the latest plan (v108). A new plan clears them. */
  let vehicleStore: Record<string, LiveVehicle> = {};
  let vehiclesFetchedAtMs = 0;
  let vehiclesLoaded = false;
  /** Every vehicle of the feeds fetched for the browse screen (v125), kept apart from the plan's own vehicles. */
  let browseStore: Record<string, LiveVehicle> = {};
  let dataIndex: DataIndex | undefined;
  /** Live trip updates for the data browser's stop board (v134): the trips on the board now, and what the feeds said about them. Apart from the plan's own updates. */
  let browseWanted = new Set<string>();
  let browseLive: Record<string, LiveTrip> = {};
  let browseLiveFetchedAtMs = 0;
  const dataAlertRows = (list: LiveAlert[]): BrowseAlert[] => list.map((a) => ({
    id: a.id, effect: a.effect, label: effectLabel(a.effect), severity: effectSeverity(a.effect), header: a.header,
    ...(a.description ? { description: a.description } : {}), ...(a.url ? { url: a.url } : {}),
  }));
  /** The data browser's indexes, built on first use and again when a new timetable is loaded. */
  const browseIndex = (): DataIndex => {
    need(timetable !== undefined, 'data browser: load the timetable first');
    if (dataIndex?.tt !== timetable) dataIndex = buildDataIndex(timetable);
    return dataIndex;
  };
  const dataMode = (value: unknown, who: string): TransitMode | undefined => {
    if (value === undefined || value === null || value === '') return undefined;
    need(typeof value === 'string' && ['tram', 'metro', 'rail', 'bus', 'ferry', 'other'].includes(value), `${who}: mode must be rail, metro, tram, bus, ferry or other`);
    return value as TransitMode;
  };
  const dataLimit = (value: unknown, fallback = 50): number => (Number.isInteger(value) && (value as number) > 0 ? Math.min(value as number, 200) : fallback);
  /** Route shapes by pattern number, as encoded polylines. Empty until `loadShapes`; cleared by a new timetable. */
  let shapes: Record<string, string> = {};
  /** The path to draw for a pattern, or [] (no shape, or one that does not fit the pattern's end stops within 1 km). */
  const patternLine = (tt: Timetable, pattern: number): { lat: number; lon: number }[] => {
    const text = shapes[String(pattern)];
    if (!text) return [];
    const line = decodePolyline(text);
    const stops = tt.patterns[pattern]!.stops;
    const near = (stop: number): boolean => {
      const p = tt.stops[stop]!;
      const kx = 111_320 * Math.cos((p.lat * Math.PI) / 180);
      return line.some((a, i) => {
        const b = line[i + 1];
        if (!b) return false;
        const ax = (a.lon - p.lon) * kx, ay = (a.lat - p.lat) * 111_320;
        const dx = (b.lon - a.lon) * kx, dy = (b.lat - a.lat) * 111_320;
        const len2 = dx * dx + dy * dy;
        const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
        return Math.hypot(ax + t * dx, ay + t * dy) <= 1000;
      });
    };
    return near(stops[0]!) && near(stops[stops.length - 1]!) ? line : [];
  };
  /** The walking router, and the walk being guided with its state (v93). Plain state, so Swift keeps nothing of its own. */
  let walkRouter: WalkRouter | undefined;
  let roadGraph: CompactRoadGraph | undefined;
  let cycleGraph: CompactRoadGraph | undefined;
  let waterFile: WaterFile | undefined;
  let carParks: OsmCarPark[] = [];
  let boatGuide: BoatGuide | undefined;
  /** The last drive planned, and the one being guided (v175). */
  let lastDrive: { graph: CompactRoadGraph; route: CompactRoute; steps: DriveStep[] } | undefined;
  let lastRide: { graph: CompactRoadGraph; route: CompactRoute; steps: DriveStep[]; walking: [number, number][] } | undefined;
  let driveGuide: { guide: DriveGuide; state: DriveGuideState } | undefined;
  let walkGuide: { guide: WalkGuide; state: GuideState; preset: CrossingPreset; speedMps?: number; prefs?: CrossingPrefs } | undefined;
  /** The personal walking log (M7, v97) and the walks being timed on the journey being followed. Swift saves the log. */
  let pace: CalibrationState = emptyCalibration();
  let paceSummary: CalibrationSummary = calibrationSummary(pace);
  let walkWatches: { watches: WalkWatch[]; learn: boolean } | undefined;

  const fail = (code: BridgeErrorCode, message: string): string => JSON.stringify({ ok: false, error: { code, message } });
  const reply = <T>(fn: () => T): string => {
    try {
      return JSON.stringify({ ok: true, result: fn() });
    } catch (e) {
      return fail(e instanceof BadArgs ? 'bad-args' : 'engine-error', e instanceof Error ? e.message : String(e));
    }
  };

  /**
   * Walks to the first stop and from the last (v217): the tuned formula, corrected by the real footpath once the walking
   * graph is loaded, so the journey and the walking guidance measure the same path. Looked up at each call, so loading the
   * graph does not rebuild the engine. The corrections' constants are unfitted guesses (docs/walking-graph.md).
   */
  let footpathWalk: FeaturedWalkEstimator | undefined;
  const formulaWalk = new BaselineWalkEstimator(TUNED_WALK_OPTIONS);
  const accessWalk: WalkEstimator = { estimate: (from, to) => (footpathWalk ?? formulaWalk).estimate(from, to) };

  /** Builds the engine with the personal pace when there is one. Changes between stops are searched with the formula, then those in the journeys found are checked on footpaths. */
  const buildEngine = (): TransitEngine | undefined => {
    if (!timetable) return undefined;
    const { walk, transferWalk } = personalisedWalking({ summary: paceSummary, access: accessWalk });
    engine = new TransitEngine(timetable, { walkEstimator: walk, transferWalkEstimator: transferWalk, ...(accessWalk ? { transferCheckEstimator: walk } : {}) });
    return engine;
  };
  const paceView = (): BridgePace => ({ n: paceSummary.n, factor: paceSummary.factor, text: describePace(paceSummary), state: pace });
  /** Uses a new log. The engine is rebuilt only when the number of walks changed, and plans already shown are not re-planned. */
  const setPace = (next: CalibrationState): void => {
    const changed = next.logRatios.length !== pace.logRatios.length || next.logRatios.some((v, i) => v !== pace.logRatios[i]);
    pace = next;
    paceSummary = calibrationSummary(pace);
    if (changed) buildEngine();
  };

  const savedView = (state: SavedTripsState): BridgeSaved => ({
    state,
    rows: state.trips.map((trip): BridgeSavedRow => ({
      id: trip.id, name: trip.name, line: describeSavedTrip(trip, formatClock), plannedDate: trip.plannedDate, origin: trip.origin.name, destination: trip.destination.name, trip,
    })),
  });
  /** The stored notes, checked: anything that is not a valid note is dropped. A missing or unreadable list is an empty one. */
  const notesFrom = (v: unknown): Note[] => (typeof v === 'object' && v !== null ? importNotes(JSON.stringify(v), []).notes : []);
  const notesOut = (notes: Note[]): BridgeNotes => ({ state: { schema: NOTES_SCHEMA, notes }, notes });
  const savedState = (v: unknown, what: string): SavedTripsState => {
    need(typeof v === 'object' && v !== null, `${what}: state must be the saved list`);
    return parseSavedTrips(v);
  };

  const info = (): BridgeInfo => ({
    interfaceVersion: BRIDGE_INTERFACE_VERSION,
    loaded: !!engine,
    ...(timetable ? { generatedAt: timetable.generatedAt, stops: timetable.stops.length, patterns: timetable.patterns.length } : {}),
    ...(loadMs !== undefined ? { loadMs } : {}),
    ...(walkRouter ? { walkGraph: true } : {}),
    ...(roadGraph ? { roadGraph: true } : {}),
  });

  /** Metres of the guided path, from the guide's own progress maths (the same total the views report). */
  const stepTotal = (g: WalkGuide): number => progressAlongPath(g.path, g.path[0]!).totalM;

  const beginGuide = (walk: RoutedWalk, preset: CrossingPreset, speedMps?: number, prefs?: CrossingPrefs) => {
    const guide = startWalkGuide(walk, { settings: applyCrossingPrefs(presetSettings(preset), prefs), ...(speedMps !== undefined ? { speedMps } : {}) });
    walkGuide = { guide, state: INITIAL_GUIDE_STATE, preset, ...(prefs ? { prefs } : {}), ...(speedMps !== undefined ? { speedMps } : {}) };
    return { path: guide.path, totalM: walk.distanceM, steps: guide.manoeuvres.length };
  };

  const methods: Record<string, (args: Record<string, unknown>, e: TransitEngine) => unknown> = {
    searchPlaces: (a): PlaceHit[] => {
      need(typeof a.query === 'string', 'searchPlaces: query must be text');
      const limit = a.limit === undefined ? 8 : Number(a.limit);
      need(Number.isInteger(limit) && limit > 0 && limit <= 50, 'searchPlaces: limit must be 1 to 50');
      return searchGroups(groups, a.query, limit);
    },
    parseParty: (a): ReturnType<typeof parseParty> => {
      need(typeof a.text === 'string' && a.text.length <= 300, 'parseParty: text must be text of at most 300 characters');
      return parseParty(a.text);
    },
    plan: (a, e): { journeys: Journey[]; fares: BridgeFare[]; ms: number } => {
      checkTrip(a, 'plan');
      need(isPoint(a.destination), 'plan: destination needs numeric lat and lon');
      need(a.passenger === undefined || (typeof a.passenger === 'string' && PASSENGERS.includes(a.passenger)), `plan: passenger must be one of ${PASSENGERS.join(', ')}`);
      const passenger = (a.passenger ?? 'adult') as PassengerType;
      need(a.party === undefined || cleanParty(a.party) !== null, 'plan: party must be whole numbers (0 to 20) of adult, child, concession and gold, with 1 to 20 people in all');
      const party = a.party === undefined ? null : cleanParty(a.party);
      const spentTodayCents = optionalCents(a.spentTodayCents, 'spentTodayCents');
      const spentThisWeekCents = optionalCents(a.spentThisWeekCents, 'spentThisWeekCents');
      const t = now();
      const journeys = planOptions(e, a as unknown as JourneyQuery);
      current = { journeys, date: a.date as string };
      liveTrips = {};
      vehicleStore = {};
      vehiclesFetchedAtMs = 0;
      vehiclesLoaded = false;
      liveFetchedAtMs = 0;
      // One estimate per journey, in the same order, from the scheduled times (as the web app does). `ms` covers the search only.
      const ms = Math.round(now() - t);
      const fares = journeys.map((j): BridgeFare => {
        const est = estimateJourneyFare(j, { date: a.date as string, passenger, ...(spentTodayCents !== undefined ? { spentTodayCents } : {}), ...(spentThisWeekCents !== undefined ? { spentThisWeekCents } : {}) });
        const base = { ...est, display: formatFare(est) };
        // Everyone's fare is priced from the scheduled times, one estimate per type present. Daily and weekly caps are not applied per person.
        return party ? { ...base, party: { ...estimatePartyFare(j, { date: a.date as string }, party), label: describeParty(party) } } : base;
      });
      return { journeys, fares, ms };
    },
    liveNeeds: (): { feeds: { id: string; path: string }[]; tripIds: string[]; alerts?: { id: string; path: string }; alertsFetchedAtMs: number } => {
      // Which feeds to download for the latest plan, and which trips to keep from them. Nothing about places leaves the phone.
      // The alerts feed is listed only when the plan has a vehicle in it, since walking is never matched to an alert.
      if (!current) return { feeds: [], tripIds: [], alertsFetchedAtMs };
      const request = liveRequestFor(current.journeys);
      return {
        feeds: feedsForModes(request.modes).map((f) => ({ id: f.id, path: f.path })),
        tripIds: request.tripIds,
        ...(request.tripIds.length > 0 ? { alerts: { id: ALERTS_FEED.id, path: ALERTS_FEED.path } } : {}),
        alertsFetchedAtMs,
      };
    },
    liveClear: (): Record<string, never> => {
      liveTrips = {};
      liveFetchedAtMs = 0;
      vehicleStore = {};
      vehiclesFetchedAtMs = 0;
      vehiclesLoaded = false;
      alerts = [];
      alertsFetchedAtMs = 0;
      return {};
    },
    liveSummaries: (): { summaries: BridgeLiveSummary[]; fetchedAtMs: number; alertsFetchedAtMs: number } => {
      if (!current) return { summaries: [], fetchedAtMs: 0, alertsFetchedAtMs };
      const response: LiveResponse = { v: 1, fetchedAtMs: liveFetchedAtMs, feeds: [], trips: liveTrips };
      const summaries = current.journeys.map((journey): BridgeLiveSummary => {
        const live = applyLive(journey, response, current!.date);
        const legs: BridgeLiveLeg[] = [];
        live.legs.forEach((leg, index) => {
          if (leg.kind !== 'transit' || !leg.live) return;
          const note = legLiveNote(leg);
          legs.push({ index, ...(note ? { note } : {}), departSec: leg.live.departSec, arriveSec: leg.live.arriveSec, cancelled: leg.live.cancelled });
        });
        const note = journeyLiveNote(live);
        const disruption = disruptionNote(live);
        // Matched against live times where there are some, as the web app does.
        const matched = alertsForJourney(live, alerts, current!.date);
        const alertNote = journeyAlertNote(matched);
        return {
          severity: journeyLiveSeverity(live),
          ...(note ? { note } : {}),
          ...(disruption ? { disruption } : {}),
          arriveSec: live.live?.arriveSec ?? live.arriveSec,
          arriveDelaySec: live.live?.arriveDelaySec ?? 0,
          coverage: live.live?.coverage ?? 'none',
          legs,
          alerts: matched.matched.map((m): BridgeAlert => ({
            id: m.alert.id,
            effect: m.alert.effect,
            label: effectLabel(m.alert.effect),
            severity: m.severity,
            reason: m.reason,
            header: m.alert.header,
            ...(m.alert.description ? { description: m.alert.description } : {}),
            ...(m.alert.url ? { url: m.alert.url } : {}),
            legIndexes: m.legIndexes,
          })),
          alertSeverity: matched.severity,
          ...(alertNote ? { alertNote } : {}),
        };
      });
      return { summaries, fetchedAtMs: liveFetchedAtMs, alertsFetchedAtMs };
    },
    track: (a): BridgeTrack => {
      need(current !== undefined, 'track: plan a journey first');
      need(Number.isInteger(a.index) && (a.index as number) >= 0 && (a.index as number) < current.journeys.length, 'track: index must be a journey of the latest plan');
      need(Number.isFinite(a.lat) && Number.isFinite(a.lon), 'track: lat and lon must be numbers');
      need(a.accuracyM === undefined || (Number.isFinite(a.accuracyM) && (a.accuracyM as number) >= 0), 'track: accuracyM must be 0 or more');
      let clockSec: number | undefined;
      if (a.timeSec !== undefined) {
        need(Number.isFinite(a.timeSec), 'track: timeSec must be seconds since midnight of the plan date');
        clockSec = a.timeSec as number;
      } else {
        need(Number.isFinite(a.nowMs), 'track: give nowMs (ms since 1970) or timeSec');
        // Sydney time through Intl. Unverified that JavaScriptCore inside an app has Intl time zones; if not, this fails as a bad reply.
        clockSec = serviceClockSec(current.date, new Date(a.nowMs as number));
        need(clockSec !== undefined, 'track: could not work out the Sydney clock');
      }
      const response: LiveResponse = { v: 1, fetchedAtMs: liveFetchedAtMs, feeds: [], trips: liveTrips };
      const journey = applyLive(current.journeys[a.index as number]!, response, current.date);
      const etaSec = journey.live?.arriveSec ?? journey.arriveSec;
      if (clockSec < journey.departSec - BEFORE_WINDOW_SEC || clockSec > etaSec + AFTER_WINDOW_SEC) {
        return { stage: 'not-now', text: `This journey is not happening now (it runs ${formatClock(journey.departSec)} to ${formatClock(etaSec)}). Use the test controls to try it.`, etaSec, clockSec, notNow: true };
      }
      const state = trackJourney(journey, { lat: a.lat as number, lon: a.lon as number, timeSec: clockSec, ...(a.accuracyM !== undefined ? { accuracyM: a.accuracyM as number } : {}) });
      const stage = state.stage;
      return {
        stage: stage.kind,
        text: describeNav(state, journey),
        ...('legIndex' in stage ? { legIndex: stage.legIndex } : {}),
        etaSec: state.etaSec,
        clockSec,
        ...(state.risk ? { risk: { ...state.risk, text: RISK_TEXT[state.risk.level] } } : {}),
        ...(state.replan ? { replan: { reason: state.replan.reason, text: REPLAN_TEXT[state.replan.reason], from: state.replan.from, readyAtSec: state.replan.readyAtSec } } : {}),
      };
    },
    multiStopBuild: (a) => {
      need(typeof a.date === 'string' && Array.isArray(a.stops) && (a.end === 'last' || a.end === 'origin'), 'multiStopBuild: send the form: origin, date, leaveAt, stops, end, bestOrder');
      return buildMultiStopRequest(a as unknown as TripDraft);
    },
    multiStopView: (a) => {
      need(typeof a.result === 'object' && a.result !== null && typeof a.request === 'object' && a.request !== null, 'multiStopView: send result and request');
      const result = a.result as MultiStopResult, request = a.request as MultiStopRequest;
      const view = viewPlan(result, request);
      if (!view) return { view: null, problem: result.problem ? describeProblem(result.problem, request.stops) : 'No plan was found.' };
      // The journeys stay with the caller, who already has them in `result`.
      return { view: { ...view, rows: view.rows.map(({ journey: _journey, ...row }) => row) }, problem: null };
    },
    walkGuidable: (a) => {
      need(current !== undefined, 'walkGuidable: plan a journey first');
      need(Number.isInteger(a.index) && (a.index as number) >= 0 && (a.index as number) < current.journeys.length, 'walkGuidable: index must be a journey of the latest plan');
      return { walks: guidableWalks(current.journeys[a.index as number]!).map(({ index, leg }) => ({ legIndex: index, distanceM: leg.distanceM, from: leg.from, to: leg.to })) };
    },
    ridePath: (a) => {
      // The part of the route's shape one ride covers, as the web map draws it. Empty: the map joins the leg's stops.
      const tt = browseIndex().tt;
      need(Number.isInteger(a.patternIndex) && (a.patternIndex as number) >= 0 && (a.patternIndex as number) < tt.patterns.length, 'ridePath: patternIndex must be that of a ride in a plan');
      need(isPoint(a.from) && isPoint(a.to), 'ridePath: from and to need numeric lat and lon');
      const from = a.from as { lat: number; lon: number }, to = a.to as { lat: number; lon: number };
      const cut = sliceShape(patternLine(tt, a.patternIndex as number), from, to) ?? [];
      return { path: cut.map((p) => ({ lat: p.lat, lon: p.lon })) };
    },
    routeBoat: (a): BoatPlan & { made: string } => {
      need(waterFile !== undefined, 'routeBoat: call loadWaterGrid first');
      need(isPoint(a.from) && isPoint(a.to), 'routeBoat: from and to need numeric lat and lon');
      const positive = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v > 0;
      need(positive(a.cruiseKnots) && positive(a.draughtM), 'routeBoat: cruiseKnots and draughtM must be more than 0');
      need(a.fuelLitresPerHour === undefined || positive(a.fuelLitresPerHour), 'routeBoat: fuelLitresPerHour must be more than 0');
      const plan = planBoat(waterFile!, a.from as { lat: number; lon: number }, a.to as { lat: number; lon: number }, {
        cruiseKnots: a.cruiseKnots as number, draughtM: a.draughtM as number,
        ...(a.fuelLitresPerHour !== undefined ? { fuelLitresPerHour: a.fuelLitresPerHour as number } : {}),
      });
      return { ...plan, made: waterFile!.made };
    },
    routeSail: (a): SailTrip & { made: string; motorMinutes?: number } => {
      need(waterFile !== undefined, 'routeSail: call loadWaterGrid first');
      need(isPoint(a.from) && isPoint(a.to), 'routeSail: from and to need numeric lat and lon');
      const positive = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v > 0;
      need(Number.isFinite(a.windFromDeg) && Number.isFinite(a.windKnots) && (a.windKnots as number) >= 0, 'routeSail: needs windFromDeg and windKnots');
      need(positive(a.lwlM) && positive(a.draughtM), 'routeSail: lwlM and draughtM must be more than 0');
      need(a.motorKnots === undefined || positive(a.motorKnots), 'routeSail: motorKnots must be more than 0');
      const from = a.from as { lat: number; lon: number }, to = a.to as { lat: number; lon: number };
      const trip = planSailTrip(waterFile!, from, to, { windFromDeg: a.windFromDeg as number, windKnots: a.windKnots as number, lwlM: a.lwlM as number, draughtM: a.draughtM as number });
      // Motoring the same trip, by the motor planner, so the two times can be set side by side.
      const motor = a.motorKnots === undefined ? undefined : planBoat(waterFile!, from, to, { cruiseKnots: a.motorKnots as number, draughtM: a.draughtM as number });
      return { ...trip, made: waterFile!.made, ...(motor?.found ? { motorMinutes: motor.minutes } : {}) };
    },
    roadTiles: (a): RoadTilePlan => {
      need(isPoint(a.from) && isPoint(a.to), 'roadTiles: from and to need numeric lat and lon');
      return planRoadTiles(a.from as { lat: number; lon: number }, a.to as { lat: number; lon: number });
    },
    driveThenWalk: (a, e): DriveWalk => {
      need(roadGraph !== undefined, 'driveThenWalk: call loadRoadGraph first');
      need(isPoint(a.from) && isPoint(a.to), 'driveThenWalk: from and to need numeric lat and lon');
      need(a.stations === undefined || (Array.isArray(a.stations) && a.stations.every(isPoint)), 'driveThenWalk: stations must be a list of points');
      const to = a.to as { lat: number; lon: number };
      const stations = ((a.stations ?? []) as OsmCarPark[]).map((s) => ({ ...s, station: true }));
      const near = nearbyCarParks([...stations, ...carParks], to);
      if (near.length === 0) return { found: false, reason: 'no-car-park', options: [] };
      const options = near.flatMap((park): DriveWalkOption[] => {
        const drive = methods.routeDrive!({ from: a.from, to: { lat: park.lat, lon: park.lon }, alternative: true, ...(a.licence !== undefined ? { licence: a.licence } : {}), ...(a.avoid !== undefined ? { avoid: a.avoid } : {}), ...(a.avoidAreas !== undefined ? { avoidAreas: a.avoidAreas } : {}), ...(a.preferStreets !== undefined ? { preferStreets: a.preferStreets } : {}) }, e) as BridgeDrive;
        if (!drive.found) return [];
        // A footpath route when the walking map has one, else 1.3 times the straight line, marked as an estimate.
        const straight = Math.hypot((to.lat - park.lat) * 111_320, (to.lon - park.lon) * 111_320 * Math.cos((to.lat * Math.PI) / 180));
        const routed = walkRouter?.walk({ lat: park.lat, lon: park.lon }, to, 3600);
        const walkM = routed ? routed.distanceM : straight * 1.3;
        const walkSec = walkM / (walkRouter?.speedMps ?? 1.3);
        return [{ ...park, driveSec: drive.seconds, driveM: drive.metres, tolledM: drive.tolledMetres, walkSec, walkM, parkSec: PARK_WALK.parkSec, totalSec: drive.seconds + PARK_WALK.parkSec + walkSec, walkEstimated: !routed, drivePath: drive.path, walkPath: routed ? routed.path : [{ lat: park.lat, lon: park.lon }, to] }];
      }).sort((x, y) => x.totalSec - y.totalSec);
      return options.length ? { found: true, options } : { found: false, reason: 'no-route', options };
    },
    compareDrive: (a): CostComparison & { headline: string } => {
      const amount = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
      need(amount(a.opalCents) && amount(a.km), 'compareDrive: needs opalCents and km');
      need(amount(a.litresPer100km) && amount(a.fuelCentsPerLitre), 'compareDrive: needs litresPer100km and fuelCentsPerLitre');
      need([a.tollsCents, a.parkingCents].every((v) => v === undefined || amount(v)), 'compareDrive: tollsCents and parkingCents must be 0 or more');
      const c = compareOpalToCar(a.opalCents as number,
        { km: a.km as number, ...(a.tollsCents !== undefined ? { tollsCents: a.tollsCents as number } : {}), ...(a.parkingCents !== undefined ? { parkingCents: a.parkingCents as number } : {}) },
        { litresPer100km: a.litresPer100km as number, fuelCentsPerLitre: a.fuelCentsPerLitre as number });
      return { ...c, headline: comparisonHeadline(c) };
    },
    routeCycle: (a): BridgeCycle => {
      need(cycleGraph !== undefined, 'routeCycle: call loadCycleGraph first');
      need(isPoint(a.from) && isPoint(a.to), 'routeCycle: from and to need numeric lat and lon');
      need(a.style === undefined || a.style === 'safer' || a.style === 'faster', 'routeCycle: style is "safer" or "faster"');
      need(a.avoidUnpaved === undefined || typeof a.avoidUnpaved === 'boolean', 'routeCycle: avoidUnpaved is true or false');
      const profile = { ...DEFAULT_CYCLE_PROFILE, ...(a.avoidUnpaved === true ? { avoidUnpaved: true } : {}), ...(a.style !== undefined ? { style: a.style as 'safer' | 'faster' } : {}) };
      const from = a.from as { lat: number; lon: number }, to = a.to as { lat: number; lon: number };
      const t = now();
      const start = nearestCycleNode(cycleGraph!, from.lat, from.lon, DRIVE_SNAP_METRES, profile);
      if (start === undefined) return { found: false, reason: 'no-road-near-start' };
      const end = nearestCycleNode(cycleGraph!, to.lat, to.lon, DRIVE_SNAP_METRES, profile);
      if (end === undefined) return { found: false, reason: 'no-road-near-end' };
      const r = routeCycle(cycleGraph!, start, end, profile);
      if (!r) return { found: false, reason: 'no-route' };
      const steps = driveSteps(cycleGraph!, r);
      lastRide = { graph: cycleGraph!, route: r, steps, walking: r.walking };
      return { found: true, path: r.points, metres: r.metres, seconds: r.seconds, walkingMetres: r.walkingMetres, walking: r.walking, unpaved: r.unpaved, unpavedMetres: r.unpavedMetres, unknownSurfaceMetres: r.unknownSurfaceMetres, ...(r.profile ? { climbM: r.climbM!, descentM: r.descentM!, steepestPercent: r.steepestPercent!, profile: r.profile } : {}), steps, ms: Math.round(now() - t) };
    },
    routeDrive: (a): BridgeDrive => {
      need(roadGraph !== undefined, 'routeDrive: call loadRoadGraph first');
      need(isPoint(a.from) && isPoint(a.to), 'routeDrive: from and to need numeric lat and lon');
      need(a.licence === undefined || (typeof a.licence === 'string' && Object.prototype.hasOwnProperty.call(NSW_LICENCES, a.licence)), `routeDrive: licence must be one of ${Object.keys(NSW_LICENCES).join(', ')}`);
      need(a.trafficFactor === undefined || (Number.isFinite(a.trafficFactor) && (a.trafficFactor as number) > 0), 'routeDrive: trafficFactor must be more than 0');
      need(a.heading === undefined || (Number.isFinite(a.heading) && (a.heading as number) >= 0 && (a.heading as number) <= 360), 'routeDrive: heading must be 0 to 360');
      need(a.avoid === undefined || (typeof a.avoid === 'object' && a.avoid !== null), 'routeDrive: avoid must be an object');
      const set: DrivePrefs['set'] = {};
      for (const [id, strength] of Object.entries((a.avoid ?? {}) as Record<string, unknown>)) {
        need(id === 'toll' || id === 'motorway' || id === 'unsealed', 'routeDrive: avoid takes toll, motorway and unsealed');
        need(strength === 'avoid' || strength === 'never', 'routeDrive: each avoid choice is "avoid" or "never"');
        set[id as 'toll' | 'motorway' | 'unsealed'] = strength as 'avoid' | 'never';
      }
      // Areas to avoid and streets to prefer, chosen by the driver (v203).
      const areas = a.avoidAreas ?? [], prefer = a.preferStreets ?? [];
      need(Array.isArray(areas) && areas.every((x) => isPoint(x) && Number((x as unknown as Record<string, unknown>).radiusMetres) > 0 && ['avoid', 'never'].includes(String((x as unknown as Record<string, unknown>).strength))), 'routeDrive: each area needs lat, lon, radiusMetres and strength');
      need(Array.isArray(prefer) && prefer.every((n) => typeof n === 'string'), 'routeDrive: preferStreets must be a list of names');
      const options: RoadOptions = {
        ...((areas as unknown[]).length ? { avoidAreas: areas as NonNullable<RoadOptions['avoidAreas']> } : {}),
        ...((prefer as unknown[]).length ? { preferStreets: prefer as string[] } : {}),
        drive: { ...NO_DRIVE_PREFS, set },
        turnCosts: DEFAULT_TURN_COSTS,
        tollFactor: DEFAULT_TOLL_FACTOR,
        ...(a.heading !== undefined ? { heading: a.heading as number } : {}),
        ...(a.licence !== undefined ? { licence: a.licence as LicenceId } : {}),
        ...(a.trafficFactor !== undefined ? { trafficFactor: a.trafficFactor as number } : {}),
      };
      const from = a.from as { lat: number; lon: number }, to = a.to as { lat: number; lon: number };
      const t = now();
      need(a.closures === undefined || (Array.isArray(a.closures) && a.closures.every((c) => Array.isArray(c) && c.every(isPoint))), 'routeDrive: closures must be lists of points');
      const closures = ((a.closures ?? []) as { lat: number; lon: number }[][])
        .filter((c) => c.length > 0)
        .map((c): Closure => c.map((p): [number, number] => [p.lat, p.lon]));
      const plan = (o: RoadOptions) => {
        const start = nearestCompactNode(roadGraph!, from.lat, from.lon, DRIVE_SNAP_METRES, o);
        if (start === undefined) return 'no-road-near-start' as const;
        const end = nearestCompactNode(roadGraph!, to.lat, to.lon, DRIVE_SNAP_METRES, o);
        if (end === undefined) return 'no-road-near-end' as const;
        return routeCompact(roadGraph!, start, end, o) ?? ('no-route' as const);
      };
      let r = plan(closures.length ? { ...options, closedEdges: closedEdges(roadGraph!, closures) } : options);
      // If the closures leave no way through, give the ordinary route and say so, not nothing.
      let closuresIgnored = false;
      if (typeof r === 'string' && closures.length) {
        r = plan(options);
        closuresIgnored = true;
      }
      if (typeof r === 'string') return { found: false, reason: r };
      const steps = driveSteps(roadGraph!, r);
      // A route planned only for comparison must not replace the one guidance follows.
      if (a.alternative !== true) lastDrive = { graph: roadGraph!, route: r, steps };
      return { found: true, path: r.points, metres: r.metres, seconds: r.seconds, tolledMetres: r.tolledMetres, steps, tunnels: tunnelRuns(roadGraph!, r), ms: Math.round(now() - t), ...(closuresIgnored ? { closuresIgnored } : {}), parksKnown: roadGraph!.tagSets.some((tags) => tags.learner_ban === 'yes') };
    },
    tollRequest: (a) => {
      need(Array.isArray(a.points) && a.points.every(isPoint) && typeof a.departureTime === 'string', 'tollRequest: needs points and departureTime');
      return { body: tollMatchBody(a.points as { lat: number; lon: number }[], a.departureTime as string) };
    },
    tollRead: (a) => {
      need((a.reply === undefined || typeof a.reply === 'string') && Array.isArray(a.points) && a.points.every(isPoint), 'tollRead: needs points');
      need(typeof a.date === 'string' && Number.isFinite(a.minutes), 'tollRead: needs date and minutes');
      const toll = readDriveToll((a.reply as string | undefined) ?? NO_TOLL_REPLY, a.points as { lat: number; lon: number }[], a.date as string, a.minutes as number);
      return toll ? { found: true, ...toll } : { found: false };
    },
    fuelRequest: (a) => {
      need(isPoint(a.at) && (FUEL_TYPES as readonly unknown[]).includes(a.fuel), `fuelRequest: needs at and a fuel of ${FUEL_TYPES.join(', ')}`);
      return { body: fuelRequestBody(a.at as { lat: number; lon: number }, a.fuel as FuelType) };
    },
    fuelRead: (a) => {
      need(typeof a.reply === 'string' && (FUEL_TYPES as readonly unknown[]).includes(a.fuel), 'fuelRead: needs reply and fuel');
      const stations = readFuelReply(a.reply as string, a.fuel as FuelType);
      return stations ? { found: true, stations } : { found: false, stations: [] };
    },
    tollCompare: (a) => {
      const priced = (v: unknown): v is DriveToll & { seconds: number } =>
        typeof v === 'object' && v !== null && ['minCents', 'maxCents', 'seconds'].every((k) => Number.isFinite((v as Record<string, unknown>)[k]));
      need(priced(a.shown) && priced(a.avoiding), 'tollCompare: shown and avoiding need minCents, maxCents and seconds');
      return { text: tollCompareText(a.shown as DriveToll & { seconds: number }, a.avoiding as DriveToll & { seconds: number }) };
    },
    licenceInfo: (a) => {
      need(typeof a.licence === 'string' && Object.prototype.hasOwnProperty.call(NSW_LICENCES, a.licence), `licenceInfo: licence must be one of ${Object.keys(NSW_LICENCES).join(', ')}`);
      need(Number.isFinite(a.departMin) && Number.isFinite(a.durationMin), 'licenceInfo: departMin and durationMin must be numbers');
      const licence = a.licence as LicenceId;
      const disclaimer = licenceDisclaimer(licence);
      return {
        reminders: licenceReminders(licence, { departMin: a.departMin as number, durationMin: a.durationMin as number }),
        bannedAreas: [...NSW_LICENCES[licence].bannedAreas],
        checkedOn: NSW_RULES_CHECKED_ON,
        ...(disclaimer !== undefined ? { disclaimer } : {}),
      };
    },
    hazardsRead: (a) => {
      need(Array.isArray(a.files) && a.files.every((f) => typeof f === 'string'), 'hazardsRead: files must be a list of texts');
      need(Array.isArray(a.points) && a.points.every(isPoint), 'hazardsRead: needs points');
      need(Number.isFinite(a.seconds) && Number.isFinite(a.nowMs), 'hazardsRead: seconds and nowMs must be numbers');
      const all = (a.files as string[]).flatMap((text) => {
        let json: unknown;
        try {
          json = JSON.parse(text);
        } catch {
          json = undefined;
        }
        // An unreadable file must not look like a clear road.
        need(typeof json === 'object' && json !== null && Array.isArray((json as { features?: unknown }).features), 'hazardsRead: a file is not a hazard list');
        return parseHazards(json);
      });
      const route = (a.points as { lat: number; lon: number }[]).map((p): [number, number] => [p.lat, p.lon]);
      const on = hazardsOnRoute(all, route, a.nowMs as number).sort((x, y) => Number(y.closed) - Number(x.closed));
      return {
        ...driveEta(a.seconds as number, on),
        hazards: on.map((h) => ({
          id: h.id, title: h.title || h.category || 'Hazard', lat: h.at[0], lon: h.at[1], closed: h.closed, hoursVary: h.hoursVary,
          ...(h.delayMin !== undefined ? { delayMin: h.delayMin } : {}),
        })),
        // v198: what a new route can be planned around. Works with set hours may not be on now, so they are left open.
        closures: on.filter((h) => h.closed && !h.hoursVary).flatMap((h) =>
          (h.lines.length ? h.lines : [[h.at]]).map((line) => line.map(([lat, lon]) => ({ lat, lon })))),
      };
    },
    parkingRead: (a) => {
      need(Array.isArray(a.replies) && a.replies.every((r) => typeof r === 'string') && isPoint(a.to), 'parkingRead: needs replies and to');
      let unreadable = 0;
      const parks = (a.replies as string[]).flatMap((reply): CarPark[] => {
        let park: CarPark | undefined;
        try {
          park = parseCarPark(JSON.parse(reply));
        } catch {
          park = undefined;
        }
        if (!park) unreadable++;
        return park ? [park] : [];
      });
      return { options: parkingOptions(parks, a.to as { lat: number; lon: number }), places: parks.map(({ id, lat, lon }) => ({ id, lat, lon })), unreadable };
    },
    driveGuideStart: (a) => {
      need(a.mode === undefined || a.mode === 'drive' || a.mode === 'cycle', 'driveGuideStart: mode is "drive" or "cycle"');
      const planned = a.mode === 'cycle' ? lastRide : lastDrive;
      need(planned !== undefined, `driveGuideStart: plan a ${a.mode === 'cycle' ? 'ride' : 'drive'} first`);
      driveGuide = { guide: startDriveGuide(planned!.graph, planned!.route, planned!.steps, a.mode === 'cycle' ? lastRide!.walking : undefined), state: INITIAL_DRIVE_STATE };
      return {};
    },
    driveGuideStep: (a): DriveGuideView => {
      need(driveGuide !== undefined, 'driveGuideStep: start a drive first');
      need(Number.isFinite(a.lat) && Number.isFinite(a.lon), 'driveGuideStep: lat and lon must be numbers');
      for (const k of ['accuracyM', 'speedMps'] as const) need(a[k] === undefined || (Number.isFinite(a[k]) && (a[k] as number) >= 0), `driveGuideStep: ${k} must be 0 or more`);
      need(Number.isFinite(a.tSec) || Number.isFinite(a.nowMs), 'driveGuideStep: give tSec (steady clock seconds) or nowMs (ms since 1970)');
      const out = stepDriveGuide(driveGuide!.guide, driveGuide!.state, {
        lat: a.lat as number, lon: a.lon as number, tSec: Number.isFinite(a.tSec) ? (a.tSec as number) : (a.nowMs as number) / 1000,
        ...(a.accuracyM !== undefined ? { accuracyM: a.accuracyM as number } : {}),
        ...(a.speedMps !== undefined ? { speedMps: a.speedMps as number } : {}),
      });
      driveGuide!.state = out.state;
      return out.view;
    },
    driveGuideStop: () => {
      driveGuide = undefined;
      return {};
    },
    boatGuideStart: (a) => {
      need(Array.isArray(a.path) && a.path.length >= 2 && a.path.every(isPoint), 'boatGuideStart: path needs at least two points');
      boatGuide = startBoatGuide(a.path as { lat: number; lon: number }[]);
      return { started: true };
    },
    boatGuideStep: (a): BoatGuideView => {
      need(boatGuide !== undefined, 'boatGuideStep: call boatGuideStart first');
      need(Number.isFinite(a.nowMs) && Number.isFinite(a.cruiseKnots) && (a.cruiseKnots as number) > 0, 'boatGuideStep: needs nowMs and cruiseKnots');
      const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined);
      const speed = num(a.speedMps), course = num(a.courseDeg);
      const fix = Number.isFinite(a.lat) && Number.isFinite(a.lon)
        ? { lat: a.lat as number, lon: a.lon as number, accuracyM: num(a.accuracyM) ?? 100, ...(speed !== undefined ? { speedMps: speed } : {}), ...(course !== undefined ? { courseDeg: course } : {}) }
        : undefined;
      const next = stepBoatGuide(boatGuide!, fix, a.nowMs as number, a.cruiseKnots as number);
      boatGuide = next.guide;
      return next.view;
    },
    boatGuideStop: () => {
      boatGuide = undefined;
      return {};
    },
    walkPath: (a) => {
      // The footpath to draw for one walk. Empty when there is no graph or no sensible route: the map then keeps its straight line.
      need(isPoint(a.from) && isPoint(a.to), 'walkPath: from and to need numeric lat and lon');
      return { path: (walkRouter && drawnWalk(walkRouter, a.from as { lat: number; lon: number }, a.to as { lat: number; lon: number })) ?? [] };
    },
    /** The crossing situations with their standard values, for the settings screen (v126). */
    crossingDefaults: (): { leadSec: number; quietGapSec: number; afterM: number; situations: { kind: SituationKind; label: string; enabled: boolean; wording: string; delivery: string[]; strength: string }[] } => {
      const standard = presetSettings('standard');
      const base = standard.situations;
      return { leadSec: standard.leadSec, quietGapSec: standard.quietGapSec, afterM: standard.afterM, situations: (Object.keys(base) as SituationKind[]).map((kind) => ({ kind, label: SITUATION_LABELS[kind], enabled: base[kind].enabled, wording: base[kind].wording, delivery: base[kind].delivery, strength: base[kind].strength })) };
    },
    walkGuideStart: (a) => {
      need(walkRouter !== undefined, 'walkGuideStart: call loadWalkGraph first');
      need(isPoint(a.from) && isPoint(a.to), 'walkGuideStart: from and to need numeric lat and lon');
      const preset = (a.preset ?? 'standard') as CrossingPreset;
      need(preset === 'standard' || preset === 'quiet' || preset === 'cautious', 'walkGuideStart: preset must be standard, quiet or cautious');
      need(a.speedMps === undefined || (Number.isFinite(a.speedMps) && (a.speedMps as number) > 0), 'walkGuideStart: speedMps must be more than 0');
      const walk = walkRouter.walk(a.from as { lat: number; lon: number }, a.to as { lat: number; lon: number });
      need(walk !== undefined && walk !== null, 'walkGuideStart: no footpath route between those points in the walking graph');
      return beginGuide(walk!, preset, a.speedMps as number | undefined, a.prefs as CrossingPrefs | undefined);
    },
    walkGuideStep: (a) => {
      need(walkGuide !== undefined, 'walkGuideStep: start a walk first');
      need(Number.isFinite(a.lat) && Number.isFinite(a.lon), 'walkGuideStep: lat and lon must be numbers');
      need(a.accuracyM === undefined || (Number.isFinite(a.accuracyM) && (a.accuracyM as number) >= 0), 'walkGuideStep: accuracyM must be 0 or more');
      need(Number.isFinite(a.tSec) || Number.isFinite(a.nowMs), 'walkGuideStep: give tSec (steady clock seconds) or nowMs (ms since 1970)');
      const tSec = Number.isFinite(a.tSec) ? (a.tSec as number) : (a.nowMs as number) / 1000;
      const out = stepWalkGuide(walkGuide.guide, walkGuide.state, { lat: a.lat as number, lon: a.lon as number, tSec, ...(a.accuracyM !== undefined ? { accuracyM: a.accuracyM as number } : {}) });
      walkGuide.state = out.state;
      return out.view;
    },
    walkGuideNext: (a) => {
      need(current !== undefined, 'walkGuideNext: plan a journey first');
      need(Number.isInteger(a.index) && (a.index as number) >= 0 && (a.index as number) < current.journeys.length, 'walkGuideNext: index must be a journey of the latest plan');
      need(Number.isInteger(a.afterLegIndex), 'walkGuideNext: afterLegIndex must be a whole number');
      const n = nextGuidableWalk(current.journeys[a.index as number]!, a.afterLegIndex as number);
      return { next: n ? { legIndex: n.index, distanceM: n.leg.distanceM, from: n.leg.from, to: n.leg.to } : null };
    },
    walkGuideTestStep: (a) => {
      need(walkGuide !== undefined, 'walkGuideTestStep: start a walk first');
      need(Number.isFinite(a.fraction) && (a.fraction as number) >= 0 && (a.fraction as number) <= 1, 'walkGuideTestStep: fraction must be 0 to 1');
      need(a.offsetM === undefined || Number.isFinite(a.offsetM), 'walkGuideTestStep: offsetM must be a number');
      need(a.accuracyM === undefined || (Number.isFinite(a.accuracyM) && (a.accuracyM as number) >= 0), 'walkGuideTestStep: accuracyM must be 0 or more');
      need(Number.isFinite(a.tSec), 'walkGuideTestStep: tSec must be a number');
      const total = walkGuide.guide.path.length > 1 ? stepTotal(walkGuide.guide) : 0;
      const fix = testFix(walkGuide.guide.path, (a.fraction as number) * total, (a.offsetM as number | undefined) ?? 0, (a.accuracyM as number | undefined) ?? 5, a.tSec as number);
      need(fix !== null, 'walkGuideTestStep: the walk has no path');
      const out = stepWalkGuide(walkGuide.guide, walkGuide.state, fix!);
      walkGuide.state = out.state;
      return { fix: { lat: fix!.lat, lon: fix!.lon }, view: out.view };
    },
    walkGuideReroute: (a) => {
      need(walkRouter !== undefined && walkGuide !== undefined, 'walkGuideReroute: start a walk first');
      need(isPoint(a), 'walkGuideReroute: lat and lon must be numbers');
      const walk = rerouteWalk(walkRouter, walkGuide.guide, a as { lat: number; lon: number });
      if (!walk) return { rerouted: false, reason: 'No footpath route from here.' };
      return { rerouted: true, ...beginGuide(walk, walkGuide.preset, walkGuide.speedMps, walkGuide.prefs) };
    },
    walkGuideStop: () => {
      walkGuide = undefined;
      return { stopped: true };
    },
    paceLoad: (a): BridgePace => {
      // A log made against a different walking model is not valid (section 4); there is no population model yet, so only an empty log or the baseline's matches.
      const saved = a.state === undefined || a.state === null ? undefined : parseCalibration(a.state);
      walkWatches = undefined;
      setPace(saved && saved.modelId === undefined ? saved : emptyCalibration());
      return paceView();
    },
    paceView: (): BridgePace => paceView(),
    paceReset: (): BridgePace => {
      walkWatches = undefined;
      setPace(emptyCalibration());
      return paceView();
    },
    paceWatchStart: (a): { watching: number } => {
      need(current !== undefined, 'paceWatchStart: plan a journey first');
      need(Number.isInteger(a.index) && (a.index as number) >= 0 && (a.index as number) < current.journeys.length, 'paceWatchStart: index must be a journey of the latest plan');
      need(typeof a.learn === 'boolean', 'paceWatchStart: learn must be true or false');
      if (a.learn !== true) {
        walkWatches = undefined;
        return { watching: 0 };
      }
      // Planned times come from the estimators directly under the personal pace, never from the leg's own (already personal) times.
      const reference = personalisedWalking({ access: accessWalk });
      const watches = startJourneyWatches(current.journeys[a.index as number]!, reference);
      walkWatches = { watches, learn: true };
      return { watching: watches.length };
    },
    paceWatchFeed: (a): { learned: number; reasons: string[]; changed: boolean; pace: BridgePace } => {
      need(Number.isFinite(a.lat) && Number.isFinite(a.lon), 'paceWatchFeed: lat and lon must be numbers');
      need(a.accuracyM === undefined || (Number.isFinite(a.accuracyM) && (a.accuracyM as number) >= 0), 'paceWatchFeed: accuracyM must be 0 or more');
      need(Number.isFinite(a.tSec) || Number.isFinite(a.nowMs), 'paceWatchFeed: give tSec (steady clock seconds) or nowMs (ms since 1970)');
      if (!walkWatches) return { learned: 0, reasons: [], changed: false, pace: paceView() };
      const timeSec = Number.isFinite(a.tSec) ? (a.tSec as number) : (a.nowMs as number) / 1000;
      const update = feedJourneyWatches(walkWatches.watches, { lat: a.lat as number, lon: a.lon as number, timeSec, ...(a.accuracyM !== undefined ? { accuracyM: a.accuracyM as number } : {}) });
      walkWatches.watches = update.watches;
      let next = pace, learned = 0;
      const reasons: string[] = [];
      for (const outcome of update.outcomes) {
        if (!outcome.observation) { reasons.push(outcome.reason ?? 'The walk was not timed.'); continue; }
        const added = addObservation(next, outcome.observation);
        if (added.accepted) { next = added.state; learned += 1; } else reasons.push(added.reason ?? 'The walk was not used.');
      }
      if (learned > 0) setPace(next);
      return { learned, reasons, changed: learned > 0, pace: paceView() };
    },
    paceWatchStop: (): { stopped: true } => {
      walkWatches = undefined;
      return { stopped: true };
    },
    vehicleNeeds: (): { feeds: { id: string; path: string }[]; tripIds: string[] } => {
      // Which vehicle feeds to download for the latest plan. Nothing about places leaves the phone.
      if (!current) return { feeds: [], tripIds: [] };
      const request = liveRequestFor(current.journeys);
      return { feeds: vehicleFeedsForModes(request.modes).map((f) => ({ id: f.id, path: f.path })), tripIds: request.tripIds };
    },
    /** Starts a fresh browse: forgets the last one and lists every vehicle feed to download. */
    vehiclesBrowseStart: (): { feeds: { id: string; path: string }[] } => {
      browseStore = {};
      return { feeds: VEHICLE_FEEDS.map((f) => ({ id: f.id, path: f.path })) };
    },
    /** Every fetched vehicle that matches `q`, and the notes that match it. At most 200 vehicles are returned. */
    vehiclesBrowse: (a): { total: number; matches: number; vehicles: { tripId: string; title: string; detail: string; stale: boolean }[]; notes: Note[] } => {
      need(timetable !== undefined, 'vehiclesBrowse: load the timetable first');
      need(Number.isFinite(a.nowMs), 'vehiclesBrowse: nowMs must be a number');
      const q = typeof a.q === 'string' ? a.q : '';
      // Built on first use: it is only needed here.
      if (dataIndex?.tt !== timetable) dataIndex = buildDataIndex(timetable);
      const rows = vehicleRows(dataIndex, browseStore, a.nowMs as number);
      const found = searchVehicles(rows, { q });
      return {
        total: rows.length,
        matches: found.length,
        vehicles: found.slice(0, 200).map((r) => ({
          tripId: r.tripId,
          title: [r.routeShort, r.headsign].filter(Boolean).join(' to ') || r.name,
          detail: [r.className || r.vehicle.model, r.name, r.stopName, fixAgeText(r.ageSec)].filter(Boolean).join(' · '),
          stale: r.stale,
        })),
        notes: searchNotes(notesFrom(a.state), q),
      };
    },
    // Timetable data browser (M1, v133; same functions as the web page /data.html). Times come back as text, ready to show. Timetable only: live delays are not in these calls.
    dataOverview: () => {
      const o = dataOverview(browseIndex());
      return { ...o, byMode: o.byMode.map((m) => ({ ...m, label: m.mode })) };
    },
    dataStops: (a) => {
      const mode = dataMode(a.mode, 'dataStops');
      const limit = dataLimit(a.limit);
      if (isPoint(a)) return { stops: nearestStops(browseIndex(), a.lat, a.lon, { ...(mode ? { mode } : {}), limit }).map((r) => ({ ...r, meters: Math.round(r.meters) })) };
      return { stops: searchStops(browseIndex(), typeof a.q === 'string' ? a.q : '', { ...(mode ? { mode } : {}), limit }) };
    },
    dataRoutes: (a) => {
      const mode = dataMode(a.mode, 'dataRoutes');
      return { routes: searchRoutes(browseIndex(), typeof a.q === 'string' ? a.q : '', { ...(mode ? { mode } : {}), limit: dataLimit(a.limit) }) };
    },
    dataAlerts: (a) => {
      const index = browseIndex();
      const q = typeof a.q === 'string' ? a.q.trim().toLowerCase() : '';
      const effect = typeof a.effect === 'string' ? a.effect : '';
      const shown = alerts.filter((x) => (!effect || x.effect === effect) && (!q || `${x.header} ${x.description ?? ''} ${x.id}`.toLowerCase().includes(q)));
      return {
        total: alerts.length,
        fetchedAtMs: alertsFetchedAtMs,
        feed: { id: ALERTS_FEED.id, path: ALERTS_FEED.path },
        effects: [...new Set(alerts.map((x) => x.effect))].sort().map((e) => ({ effect: e, label: effectLabel(e) })),
        alerts: shown.slice(0, dataLimit(a.limit, 100)).map((x) => {
          const t = alertTargets(index, x);
          return {
            ...dataAlertRows([x])[0]!, periods: x.periods,
            routes: t.routes.slice(0, 12), stops: t.stops.slice(0, 12).map((r) => ({ stop: r.stop, name: r.name, modes: r.modes })), moreStops: Math.max(0, t.stops.length - 12), runs: t.trips.slice(0, 6),
          };
        }),
      };
    },
    dataStop: (a) => {
      const index = browseIndex();
      need(Number.isInteger(a.stop) && (a.stop as number) >= 0 && (a.stop as number) < index.tt.stops.length, 'dataStop: stop must be a stop number from dataStops');
      need(typeof a.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(a.date), 'dataStop: date must be YYYY-MM-DD');
      need(Number.isFinite(a.fromSec) && (a.fromSec as number) >= 0, 'dataStop: fromSec must be seconds since midnight');
      const detail = stopDetail(index, a.stop as number)!;
      const board = dataDepartures(index, a.stop as number, a.date as string, a.fromSec as number, dataLimit(a.limit, 30));
      browseWanted = new Set(board.map((d) => stripFeedPrefix(d.tripId)));
      const departures = board.map((d) => {
        const r = routeRow(index, d.route);
        const status = liveAtStop(index, d.pattern, d.position, d.tripId, d.serviceDate, browseLive[stripFeedPrefix(d.tripId)]);
        const liveText = status === undefined ? '' : status.cancelled ? 'Cancelled' : status.skipped ? 'Does not stop here' : delayText(status.delaySec);
        const liveKind = status === undefined || (!status.cancelled && !status.skipped && status.delaySec === undefined) ? 'none'
          : status.cancelled || status.skipped ? 'bad' : (status.delaySec as number) >= 300 ? 'late' : 'ok';
        return { pattern: d.pattern, trip: d.trip, tripId: d.tripId, time: formatClock(d.depSec), headsign: d.headsign, serviceDate: d.serviceDate, route: r.shortName || r.longName, mode: r.mode, liveText, liveKind };
      });
      const liveModes = [...new Set(board.map((d) => routeRow(index, d.route).mode))].filter((m) => m !== 'other');
      const live = { feeds: feedsForModes(liveModes).map((f) => ({ id: f.id, path: f.path })), tripCount: browseWanted.size, fetchedAtMs: browseLiveFetchedAtMs, alerts: { id: ALERTS_FEED.id, path: ALERTS_FEED.path } };
      return {
        stop: detail.row, lat: detail.lat, lon: detail.lon, wheelchair: detail.wheelchair, parent: detail.parent?.name ?? detail.parent?.id ?? null,
        siblings: detail.siblings.filter((r) => r.stop !== a.stop), routes: detail.routes,
        sites: [detail.row, ...detail.siblings.filter((r) => r.stop !== a.stop)].slice(0, 30).map((r) => ({ name: r.name, lat: index.tt.stops[r.stop]!.lat, lon: index.tt.stops[r.stop]!.lon })),
        departures,
        live,
        alerts: dataAlertRows(alertsForStop(index, alerts, a.stop as number)),
        alertsFetchedAtMs,
      };
    },
    dataRoute: (a) => {
      const index = browseIndex();
      need(Number.isInteger(a.route) && (a.route as number) >= 0 && (a.route as number) < index.tt.routes.length, 'dataRoute: route must be a route number from dataRoutes');
      need(typeof a.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(a.date), 'dataRoute: date must be YYYY-MM-DD');
      need(a.nowSec === undefined || (Number.isFinite(a.nowSec) && (a.nowSec as number) >= 0), 'dataRoute: nowSec must be seconds since midnight');
      // Runs on the road now (scheduled), only when the caller says what time it is; their trips are what a live feed is kept for.
      const runs = a.nowSec === undefined ? [] : tripsRunningNow(index, a.route as number, a.date as string, a.nowSec as number);
      if (a.nowSec !== undefined) browseWanted = new Set(runs.map((t) => stripFeedPrefix(t.tripId)));
      const routeMode = routeRow(index, a.route as number).mode;
      return {
        route: routeRow(index, a.route as number),
        alerts: dataAlertRows(alertsForRoute(index, alerts, a.route as number)),
        alertsFetchedAtMs,
        alertsFeed: { id: ALERTS_FEED.id, path: ALERTS_FEED.path },
        running: runs.map((t) => {
          const status = liveSummary(browseLive[stripFeedPrefix(t.tripId)]);
          const liveText = status === undefined ? '' : status.cancelled ? 'Cancelled' : delayText(status.delaySec);
          const liveKind = status === undefined || (!status.cancelled && status.delaySec === undefined) ? 'none' : status.cancelled ? 'bad' : (status.delaySec as number) >= 300 ? 'late' : 'ok';
          return { pattern: t.pattern, trip: t.trip, tripId: t.tripId, start: formatClock(t.startSec), end: formatClock(t.endSec), headsign: t.headsign, serviceDate: t.serviceDate, liveText, liveKind };
        }),
        live: { feeds: feedsForModes(routeMode === 'other' ? [] : [routeMode]).map((f) => ({ id: f.id, path: f.path })), tripCount: browseWanted.size, fetchedAtMs: browseLiveFetchedAtMs, alerts: { id: ALERTS_FEED.id, path: ALERTS_FEED.path } },
        patterns: routePatternSummaries(index, a.route as number, a.date as string).map((p) => ({
          pattern: p.pattern, firstStop: p.firstStop, lastStop: p.lastStop, stopCount: p.stopCount, totalTrips: p.totalTrips, tripsOnDate: p.tripsOnDate,
          ...(p.firstDepSec !== undefined && p.lastDepSec !== undefined ? { first: formatClock(p.firstDepSec), last: formatClock(p.lastDepSec) } : {}),
        })),
      };
    },
    dataPatternTrips: (a) => {
      const index = browseIndex();
      need(Number.isInteger(a.pattern) && (a.pattern as number) >= 0 && (a.pattern as number) < index.tt.patterns.length, 'dataPatternTrips: pattern must be a pattern number from dataRoute');
      need(typeof a.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(a.date), 'dataPatternTrips: date must be YYYY-MM-DD');
      const trips = patternTripsOnDate(index, a.pattern as number, a.date as string);
      const pt = index.tt.patterns[a.pattern as number]!;
      return { total: trips.length, stops: pt.stops.map((i) => ({ name: index.tt.stops[i]!.name, lat: index.tt.stops[i]!.lat, lon: index.tt.stops[i]!.lon })), line: patternLine(index.tt, a.pattern as number), trips: trips.slice(0, dataLimit(a.limit, 200)).map((t) => ({ pattern: t.pattern, trip: t.trip, tripId: t.tripId, start: formatClock(t.startSec), end: formatClock(t.endSec) })) };
    },
    dataTrip: (a) => {
      const index = browseIndex();
      need(Number.isInteger(a.pattern) && (a.pattern as number) >= 0 && (a.pattern as number) < index.tt.patterns.length, 'dataTrip: pattern must be a pattern number');
      const pt = index.tt.patterns[a.pattern as number]!;
      need(Number.isInteger(a.trip) && (a.trip as number) >= 0 && (a.trip as number) < pt.trips.length, 'dataTrip: trip must be a trip number of that pattern');
      const trip = pt.trips[a.trip as number]!;
      const route = routeRow(index, pt.routeIndex);
      return {
        tripId: trip.tripId, route, line: patternLine(index.tt, a.pattern as number),
        service: serviceSummary(index.tt.services[trip.serviceIndex]) ?? null,
        stops: tripStopTimes(index, a.pattern as number, a.trip as number).map((t) => ({ position: t.position, stop: t.stop, name: t.name, lat: index.tt.stops[t.stop]!.lat, lon: index.tt.stops[t.stop]!.lon, arrive: formatClock(t.arrSec), depart: formatClock(t.depSec) })),
      };
    },
    vehicleLegs: (a): BridgeVehicles => {
      need(current !== undefined, 'vehicleLegs: plan a journey first');
      need(Number.isInteger(a.index) && (a.index as number) >= 0 && (a.index as number) < current.journeys.length, 'vehicleLegs: index must be a journey of the latest plan');
      need(Number.isFinite(a.nowMs), 'vehicleLegs: nowMs must be a number');
      const typed: Record<string, string> = {};
      if (a.typed !== undefined) {
        need(typeof a.typed === 'object' && a.typed !== null && !Array.isArray(a.typed), 'vehicleLegs: typed must map trip ids to set numbers');
        for (const [key, value] of Object.entries(a.typed as Record<string, unknown>)) if (typeof value === 'string' && value.trim()) typed[key] = value;
      }
      const kept = notesFrom(a.state);
      const response = vehiclesLoaded ? { v: 1 as const, fetchedAtMs: vehiclesFetchedAtMs, feeds: [], vehicles: vehicleStore } : null;
      const legs = journeyVehicles(current.journeys[a.index as number], response, a.nowMs as number, typed);
      return {
        vehiclesLoaded, fetchedAtMs: vehiclesFetchedAtMs, serviceDate: current.date,
        legs: legs.map((lv): BridgeVehicleLeg => ({
          legIndex: lv.legIndex, tripKey: lv.tripKey, mode: lv.leg.mode, routeShortName: lv.leg.routeShortName, routeId: lv.leg.routeId,
          view: lv.view, targets: noteTargets(lv.context), notes: matchNotes(kept, lv.context),
        })),
        markers: vehicleMarkers(legs),
      };
    },
    notesView: (a): BridgeNotes => notesOut(notesFrom(a.value)),
    noteAdd: (a): BridgeNotes & { ok: boolean; error?: string } => {
      need(typeof a.id === 'string' && a.id.length > 0, 'noteAdd: id must be text');
      need(typeof a.nowIso === 'string' && a.nowIso.length > 0, 'noteAdd: nowIso must be a time as text');
      need(typeof a.scope === 'string' && typeof a.key === 'string' && typeof a.text === 'string', 'noteAdd: scope, key and text must be text');
      const kept = notesFrom(a.state);
      need(!kept.some((n) => n.id === a.id), 'noteAdd: that id is already used');
      const made = createNote({
        scope: a.scope as NoteScope, key: a.key as string, text: a.text as string,
        ...(Array.isArray(a.tags) ? { tags: a.tags.filter((t): t is string => typeof t === 'string') } : {}),
        ...(typeof a.rating === 'number' ? { rating: a.rating } : {}),
        ...(typeof a.seenOn === 'string' ? { seenOn: a.seenOn } : {}),
        ...(typeof a.route === 'string' ? { route: a.route } : {}),
      }, a.id as string, a.nowIso as string);
      return made.ok ? { ok: true, ...notesOut([...kept, made.note]) } : { ok: false, error: made.error, ...notesOut(kept) };
    },
    noteEdit: (a): BridgeNotes & { ok: boolean; error?: string } => {
      need(typeof a.id === 'string', 'noteEdit: id must be text');
      need(typeof a.nowIso === 'string' && a.nowIso.length > 0, 'noteEdit: nowIso must be a time as text');
      const kept = notesFrom(a.state);
      const found = kept.find((n) => n.id === a.id);
      need(found !== undefined, 'noteEdit: no note with that id');
      const made = editNote(found, {
        ...(typeof a.text === 'string' ? { text: a.text } : {}),
        ...(Array.isArray(a.tags) ? { tags: a.tags.filter((t): t is string => typeof t === 'string') } : {}),
        ...(a.rating === null ? { rating: null } : typeof a.rating === 'number' ? { rating: a.rating } : {}),
      }, a.nowIso as string);
      return made.ok ? { ok: true, ...notesOut(kept.map((n) => (n.id === a.id ? made.note : n))) } : { ok: false, error: made.error, ...notesOut(kept) };
    },
    noteRemove: (a): BridgeNotes => {
      need(typeof a.id === 'string', 'noteRemove: id must be text');
      return notesOut(notesFrom(a.state).filter((n) => n.id !== a.id));
    },
    notesExport: (a): { json: string } => {
      need(typeof a.nowIso === 'string' && a.nowIso.length > 0, 'notesExport: nowIso must be a time as text');
      return { json: exportNotes(notesFrom(a.state), a.nowIso as string) };
    },
    notesImport: (a): BridgeNotes & { added: number; updated: number; unchanged: number; skipped: number; error?: string } => {
      need(typeof a.json === 'string', 'notesImport: json must be the file as text');
      const r = importNotes(a.json as string, notesFrom(a.state));
      return { ...notesOut(r.notes), added: r.added, updated: r.updated, unchanged: r.unchanged, skipped: r.skipped, ...(r.error ? { error: r.error } : {}) };
    },
    savedTripsView: (a): BridgeSaved => savedView(parseSavedTrips(a.value)),
    savedTripAdd: (a): BridgeSaved & { saved: boolean; reason?: string } => {
      need(current !== undefined, 'savedTripAdd: plan a journey first');
      need(Number.isInteger(a.index) && (a.index as number) >= 0 && (a.index as number) < current.journeys.length, 'savedTripAdd: index must be a journey of the latest plan');
      need(typeof a.id === 'string' && a.id.length > 0, 'savedTripAdd: id must be text');
      need(isPoint(a.origin) && isPoint(a.destination), 'savedTripAdd: origin and destination need numeric lat and lon');
      need(typeof a.plannedDate === 'string' && DATE.test(a.plannedDate) && Number.isFinite(a.plannedDepartAt), 'savedTripAdd: plannedDate must be YYYY-MM-DD and plannedDepartAt seconds since midnight');
      const r = addSavedTrip(savedState(a.state, 'savedTripAdd'), {
        id: a.id, ...(typeof a.name === 'string' ? { name: a.name } : {}), origin: a.origin as SavedPlace, destination: a.destination as SavedPlace,
        plannedDate: a.plannedDate as string, plannedDepartAt: a.plannedDepartAt as number, journey: current.journeys[a.index as number]!,
        ...(typeof a.passenger === 'string' ? { passenger: a.passenger } : {}), ...(Number.isFinite(a.nowMs) ? { now: new Date(a.nowMs as number) } : {}),
      });
      return { ...savedView(r.state), saved: r.saved, ...(r.reason ? { reason: r.reason } : {}) };
    },
    savedTripRename: (a): BridgeSaved => {
      need(typeof a.id === 'string' && typeof a.name === 'string', 'savedTripRename: id and name must be text');
      return savedView(renameSavedTrip(savedState(a.state, 'savedTripRename'), a.id as string, a.name as string));
    },
    savedTripRemove: (a): BridgeSaved => {
      need(typeof a.id === 'string', 'savedTripRemove: id must be text');
      return savedView(removeSavedTrip(savedState(a.state, 'savedTripRemove'), a.id as string));
    },
    savedTripReplan: (a): JourneyQuery => {
      const trip = parseSavedTrips({ version: 1, trips: [a.trip] }).trips[0];
      need(trip !== undefined, 'savedTripReplan: trip is not a saved trip');
      const w = a.when as { kind?: unknown; date?: unknown; departAt?: unknown } | undefined;
      need(w !== undefined && (w.kind === 'now' || w.kind === 'same-time' || w.kind === 'at'), 'savedTripReplan: when.kind must be now, same-time or at');
      if (w.kind === 'at') need(typeof w.date === 'string' && DATE.test(w.date) && Number.isFinite(w.departAt), 'savedTripReplan: "at" needs date (YYYY-MM-DD) and departAt (seconds since midnight)');
      return replanQuery(trip!, w as ReplanWhen, Number.isFinite(a.nowMs) ? new Date(a.nowMs as number) : new Date());
    },
    savedTripMatch: (a): { index: number | null } => {
      need(current !== undefined, 'savedTripMatch: plan a journey first');
      const trip = parseSavedTrips({ version: 1, trips: [a.trip] }).trips[0];
      need(trip !== undefined, 'savedTripMatch: trip is not a saved trip');
      return { index: findSameRoute(trip!, current.journeys) ?? null };
    },
    planMultiStop: (a, e): MultiStopResult & { ms: number } => {
      checkTrip(a, 'planMultiStop');
      need(Array.isArray(a.stops) && a.stops.every(isPoint), 'planMultiStop: stops must be a list of places with lat and lon');
      const t = now();
      const r = planMultiStop(e, a as unknown as MultiStopRequest);
      return { ...r, ms: Math.round(now() - t) };
    },
  };

  return {
    loadTimetable(bytes) {
      return reply(() => {
        const t = now();
        const tt = decodeTimetable(bytes);
        timetable = tt;
        shapes = {};
        const built = buildEngine()!;
        const stopModes = new Uint8Array(tt.stops.length);
        for (const pattern of tt.patterns) {
          const bit = modeBit(tt.routes[pattern.routeIndex]?.mode ?? 'other');
          for (const stop of pattern.stops) stopModes[stop] = (stopModes[stop] ?? 0) | bit;
        }
        groups = buildGroups(tt.stops, stopModes);
        timetable = tt;
        engine = built;
        loadMs = Math.round(now() - t);
        return info();
      });
    },
    loadLiveFeed(bytes, fetchedAtMs) {
      return reply(() => {
        need(current !== undefined, 'loadLiveFeed: plan a journey first');
        need(Number.isFinite(fetchedAtMs), 'loadLiveFeed: fetchedAtMs must be a number');
        const wanted = new Set(liveRequestFor(current.journeys).tripIds);
        const decoded = decodeTripUpdatesLite(bytes, wanted);
        Object.assign(liveTrips, decoded.trips);
        liveFetchedAtMs = Math.max(liveFetchedAtMs, fetchedAtMs);
        return { entities: decoded.entities, kept: decoded.kept, ...(decoded.feedTimeMs !== undefined ? { feedTimeMs: decoded.feedTimeMs } : {}) };
      });
    },
    loadVehicleFeed(bytes, fetchedAtMs) {
      return reply(() => {
        need(current !== undefined, 'loadVehicleFeed: plan a journey first');
        need(Number.isFinite(fetchedAtMs), 'loadVehicleFeed: fetchedAtMs must be a number');
        const wanted = new Set(liveRequestFor(current.journeys).tripIds);
        // Decoded first: a cut-off download throws here and the vehicles loaded before stay.
        const decoded = decodeVehiclesLite(bytes, wanted);
        Object.assign(vehicleStore, decoded.vehicles);
        vehiclesFetchedAtMs = Math.max(vehiclesFetchedAtMs, fetchedAtMs);
        vehiclesLoaded = true;
        return { entities: decoded.entities, kept: decoded.kept, ...(decoded.feedTimeMs !== undefined ? { feedTimeMs: decoded.feedTimeMs } : {}) };
      });
    },
    loadBrowseVehicleFeed(bytes) {
      return reply(() => {
        const decoded = decodeVehiclesLite(bytes);
        Object.assign(browseStore, decoded.vehicles);
        return { entities: decoded.entities, kept: decoded.kept };
      });
    },
    loadBrowseLiveFeed(bytes, fetchedAtMs) {
      return reply(() => {
        need(Number.isFinite(fetchedAtMs), 'loadBrowseLiveFeed: fetchedAtMs must be a number');
        need(browseWanted.size > 0, 'loadBrowseLiveFeed: open a stop with dataStop first');
        const decoded = decodeTripUpdatesLite(bytes, browseWanted);
        browseLive = { ...browseLive, ...decoded.trips };
        browseLiveFetchedAtMs = Math.max(browseLiveFetchedAtMs, fetchedAtMs);
        return { entities: decoded.entities, kept: decoded.kept, ...(decoded.feedTimeMs !== undefined ? { feedTimeMs: decoded.feedTimeMs } : {}) };
      });
    },
    loadWalkGraph(bytes) {
      return reply(() => {
        walkRouter = new WalkRouter(deserializeWalkGraph(bytes));
        footpathWalk = new FeaturedWalkEstimator(walkRouter, { baseline: TUNED_WALK_OPTIONS });
        walkGuide = undefined;
        return { bytes: bytes.length };
      });
    },
    loadRoadGraph(bytes) {
      return reply(() => {
        roadGraph = decodeRoadGraph(bytes);
        return { bytes: bytes.length };
      });
    },
    loadCycleGraph(bytes) {
      return reply(() => {
        cycleGraph = decodeRoadGraph(bytes);
        return { bytes: bytes.length };
      });
    },
    loadRoadTiles(bytes) {
      return reply(() => {
        const file = JSON.parse(utf8Decode(bytes)) as { tiles?: { elements?: OverpassElement[] }[] };
        need(Array.isArray(file.tiles), 'loadRoadTiles: needs tiles');
        const osm = overpassToOsm(file.tiles!.map((t) => t.elements ?? []));
        need(osm.ways.length > 0, 'loadRoadTiles: no roads in these pieces');
        roadGraph = buildCompactRoadGraph(osm);
        return { bytes: bytes.length };
      });
    },
    loadCarParks(bytes) {
      return reply(() => {
        const file = JSON.parse(utf8Decode(bytes)) as { formatVersion?: unknown; parks?: unknown };
        need(file.formatVersion === 1 && Array.isArray(file.parks) && file.parks.every(isPoint), 'loadCarParks: not a car parks file');
        carParks = file.parks as unknown as OsmCarPark[];
        return { bytes: bytes.length };
      });
    },
    loadWaterGrid(bytes) {
      return reply(() => {
        waterFile = decodeWaterFile(bytes);
        return { bytes: bytes.length };
      });
    },
    loadShapes(bytes) {
      return reply(() => {
        need(timetable !== undefined, 'loadShapes: load the timetable first');
        const file = JSON.parse(utf8Decode(bytes)) as { formatVersion?: unknown; shapes?: unknown };
        need(file.formatVersion === 1 && typeof file.shapes === 'object' && file.shapes !== null, 'loadShapes: not a route shapes file');
        shapes = file.shapes as Record<string, string>;
        return { shapes: Object.keys(shapes).length };
      });
    },
    loadAlertsFeed(bytes, fetchedAtMs) {
      return reply(() => {
        need(Number.isFinite(fetchedAtMs), 'loadAlertsFeed: fetchedAtMs must be a number');
        // Decoded first: a cut-off download throws here and the alerts loaded before stay.
        const decoded = decodeAlertsLite(bytes);
        alerts = decoded.alerts;
        alertsFetchedAtMs = fetchedAtMs;
        return { ...decoded.stats, ...(decoded.feedTimeMs !== undefined ? { feedTimeMs: decoded.feedTimeMs } : {}) };
      });
    },
    call(method, argsJson) {
      if (method === 'info') return reply(info);
      const fn = Object.prototype.hasOwnProperty.call(methods, method) ? methods[method] : undefined;
      if (!fn) return fail('unknown-method', `No method "${method}". Methods: info, ${Object.keys(methods).join(', ')}`);
      let args: unknown;
      try {
        args = argsJson === '' ? {} : JSON.parse(argsJson);
      } catch (e) {
        return fail('bad-json', e instanceof Error ? e.message : String(e));
      }
      if (typeof args !== 'object' || args === null || Array.isArray(args)) return fail('bad-args', 'Arguments must be a JSON object');
      const e = engine;
      // The road methods never read the timetable, so the web's drive page need not download it (v202).
      if (!e && !ROAD_ONLY.has(method)) return fail('not-loaded', 'Call loadTimetable first');
      return reply(() => fn(args as Record<string, unknown>, e!));
    },
  };
}
