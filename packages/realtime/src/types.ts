import type { TransitMode } from '@transit/engine';

/**
 * The wire format between the proxy (apps/proxy) and the apps.
 *
 * The proxy decodes TfNSW's protobuf feeds and returns only the trips the app asked for, in this compact JSON form.
 * Phones never talk to TfNSW and never hold the API key.
 */

/** One stop in a trip's update list: [stopId, arrivalDelaySec | null, departureDelaySec | null, flag]. */
export type LiveStop = [stopId: string, arrivalDelaySec: number | null, departureDelaySec: number | null, flag: LiveStopFlag];

/** 0 = scheduled as normal, 1 = stop skipped, 2 = no data for this stop. */
export type LiveStopFlag = 0 | 1 | 2;

export interface LiveTrip {
  /** Service date the realtime feed says this run belongs to (YYYYMMDD), if it said. */
  start?: string;
  /** The whole trip is cancelled. */
  cancelled?: boolean;
  /** Trip-level delay in seconds, when the feed gives one. Used only where no per-stop update applies. */
  delay?: number;
  /** In trip order, exactly as the feed listed them. Stops the feed no longer lists (already passed) are absent. */
  stops: LiveStop[];
}

export type LiveFeedId =
  | 'sydneytrains'
  | 'metro'
  | 'lightrail-innerwest'
  | 'lightrail-cbd'
  | 'buses'
  | 'regionbuses'
  | 'nswtrains'
  | 'ferries-sydney';

export interface LiveFeedStatus {
  id: LiveFeedId;
  ok: boolean;
  /** Header timestamp of the upstream feed, in ms since the Unix epoch. */
  feedTimeMs?: number;
  /** When the proxy last fetched it successfully, in ms since the Unix epoch. */
  fetchedAtMs?: number;
  /** True when the proxy served an older copy because the fresh fetch failed. */
  stale?: boolean;
  error?: string;
}

export interface LiveResponse {
  v: 1;
  /** When this response was assembled, ms since the Unix epoch. */
  fetchedAtMs: number;
  feeds: LiveFeedStatus[];
  /** Keyed by the realtime trip id (the compiled id without its feed prefix). Trips with no live data are simply absent. */
  trips: Record<string, LiveTrip>;
}

export interface LiveFeedSpec {
  id: LiveFeedId;
  /** Path under https://api.transport.nsw.gov.au */
  path: string;
  modes: TransitMode[];
  /** Whether the path is confirmed on an official TfNSW page or only seen in community sources (docs/tfnsw-data-sources.md). */
  evidence: 'portal' | 'secondary';
}

// ---------------------------------------------------------------------------------------------------------------------
// Service alerts (GTFS-realtime Alert). Unlike trip updates, the alerts request carries nothing about the journey: the
// proxy returns every alert that is active in the next 48 hours and the app works out which ones touch the journey.
// ---------------------------------------------------------------------------------------------------------------------

/** GTFS-realtime Alert.Effect, as a word. */
export type AlertEffect =
  | 'no_service'
  | 'reduced_service'
  | 'significant_delays'
  | 'detour'
  | 'additional_service'
  | 'modified_service'
  | 'other'
  | 'unknown'
  | 'stop_moved'
  | 'no_effect'
  | 'accessibility_issue';

/**
 * Which parts of the network an alert is about. Every field that is present must match (route 2 AND stop S9 means
 * "route 2 at S9"). A selector that names only an agency is dropped by the proxy because the timetable has no agencies.
 */
export interface AlertEntity {
  route?: string;
  /** GTFS route_type, basic (0 tram, 1 metro, 2 rail, 3 bus, 4 ferry) or extended (for example 700 bus). */
  routeType?: number;
  trip?: string;
  /** Service date of the trip (YYYYMMDD), when the alert gives one. */
  tripStart?: string;
  stop?: string;
}

export interface LiveAlert {
  id: string;
  effect: AlertEffect;
  /** Plain text, at most 200 characters. The apps must show it as text, never as HTML. */
  header: string;
  /** Plain text, at most 800 characters. */
  description?: string;
  /** Only http or https addresses survive the proxy. */
  url?: string;
  /** Active periods as [startSec, endSec] in seconds since the Unix epoch; null means open-ended. No periods means always active. */
  periods: [startSec: number | null, endSec: number | null][];
  entities: AlertEntity[];
}

export interface AlertsResponse {
  v: 1;
  /** When this response was assembled, ms since the Unix epoch. */
  fetchedAtMs: number;
  feed: { ok: boolean; feedTimeMs?: number; fetchedAtMs?: number; stale?: boolean; error?: string };
  alerts: LiveAlert[];
  /** True when more alerts were active than the proxy would send (most serious first, the rest dropped). */
  truncated?: boolean;
}
