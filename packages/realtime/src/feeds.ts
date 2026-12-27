import type { TransitMode } from '@transit/engine';
import type { LiveFeedId, LiveFeedSpec } from './types';

/** Largest number of trip ids one request may carry. The proxy rejects more. */
export const MAX_TRIPS_PER_REQUEST = 24;

/**
 * Realtime trip-update feeds. Paths are from docs/tfnsw-data-sources.md and have NOT been called with a live key.
 * Sydney Trains v1 realtime was deprecated on 27 May 2025, so it uses v2. Metro uses v2.
 */
export const LIVE_FEEDS: readonly LiveFeedSpec[] = [
  { id: 'sydneytrains', path: '/v2/gtfs/realtime/sydneytrains', modes: ['rail'], evidence: 'secondary' },
  { id: 'nswtrains', path: '/v1/gtfs/realtime/nswtrains', modes: ['rail'], evidence: 'portal' },
  { id: 'metro', path: '/v2/gtfs/realtime/metro', modes: ['metro'], evidence: 'secondary' },
  { id: 'lightrail-innerwest', path: '/v2/gtfs/realtime/lightrail/innerwest', modes: ['tram'], evidence: 'secondary' },
  { id: 'lightrail-cbd', path: '/v1/gtfs/realtime/lightrail/cbdandsoutheast', modes: ['tram'], evidence: 'secondary' },
  { id: 'buses', path: '/v1/gtfs/realtime/buses', modes: ['bus'], evidence: 'portal' },
  { id: 'regionbuses', path: '/v1/gtfs/realtime/regionbuses/', modes: ['bus'], evidence: 'portal' },
  { id: 'ferries-sydney', path: '/v1/gtfs/realtime/ferries/sydneyferries', modes: ['ferry'], evidence: 'secondary' },
];

export const LIVE_MODES: readonly TransitMode[] = ['rail', 'metro', 'tram', 'bus', 'ferry'];

export function isLiveMode(value: string): value is TransitMode {
  return (LIVE_MODES as readonly string[]).includes(value);
}

/** The feeds that can hold trips of the given modes, without duplicates. */
export function feedsForModes(modes: readonly TransitMode[]): LiveFeedSpec[] {
  return LIVE_FEEDS.filter((feed) => feed.modes.some((mode) => modes.includes(mode)));
}

export function feedSpec(id: LiveFeedId): LiveFeedSpec | undefined {
  return LIVE_FEEDS.find((feed) => feed.id === id);
}

/**
 * Compiled ids look like `sydneytrains:1234`: the compiler prefixes each id with the feed folder name.
 * Realtime feeds use the bare id.
 */
export function stripFeedPrefix(id: string): string {
  const i = id.indexOf(':');
  return i >= 0 ? id.slice(i + 1) : id;
}

/**
 * The service alerts feed (every mode in one file). The proxy downloads it for the web app; the iPhone app downloads it itself
 * with the owner's key (v72). Path from docs/tfnsw-data-sources.md section 5; the owner's real-data run on 7 Dec decoded it as protobuf, 283 alerts (STATUS.md, v33).
 */
export const ALERTS_FEED = { id: 'alerts', path: '/v2/gtfs/alerts/all' } as const;
