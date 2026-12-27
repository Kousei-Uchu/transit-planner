import type { TransitMode } from '@transit/engine';
import { absoluteUrl, type FetchLiveOptions } from './client';
import type { LiveFeedId, LiveFeedStatus } from './types';

/**
 * Live vehicle positions, occupancy and train consists (docs/vehicle-features.md). Field meanings come from TfNSW's
 * GTFS-realtime 1007 extension proto (portal) and were checked against the real feeds with `check-vehicles` on 7 December 2026.
 */

export interface VehicleFeedSpec {
  id: LiveFeedId;
  /** Path under https://api.transport.nsw.gov.au (docs/tfnsw-data-sources.md section 4). Answered by a real key on 7 December 2026. */
  path: string;
  modes: TransitMode[];
}

export const VEHICLE_FEEDS: readonly VehicleFeedSpec[] = [
  { id: 'sydneytrains', path: '/v2/gtfs/vehiclepos/sydneytrains', modes: ['rail'] },
  { id: 'metro', path: '/v2/gtfs/vehiclepos/metro', modes: ['metro'] },
  { id: 'nswtrains', path: '/v1/gtfs/vehiclepos/nswtrains', modes: ['rail'] },
  { id: 'lightrail-innerwest', path: '/v2/gtfs/vehiclepos/lightrail/innerwest', modes: ['tram'] },
  { id: 'lightrail-cbd', path: '/v1/gtfs/vehiclepos/lightrail/cbdandsoutheast', modes: ['tram'] },
  { id: 'ferries-sydney', path: '/v1/gtfs/vehiclepos/ferries/sydneyferries', modes: ['ferry'] },
  { id: 'buses', path: '/v1/gtfs/vehiclepos/buses', modes: ['bus'] },
];

export function vehicleFeedsForModes(modes: readonly TransitMode[]): VehicleFeedSpec[] {
  return VEHICLE_FEEDS.filter((feed) => feed.modes.some((mode) => modes.includes(mode)));
}

/** GTFS-realtime OccupancyStatus, as a word. `undefined` means the feed said nothing. */
export type OccupancyLevel = 'empty' | 'many_seats' | 'few_seats' | 'standing_room' | 'crushed' | 'full' | 'not_accepting';

const OCCUPANCY_LEVELS: readonly OccupancyLevel[] = ['empty', 'many_seats', 'few_seats', 'standing_room', 'crushed', 'full', 'not_accepting'];

export function occupancyLevel(value: number | undefined): OccupancyLevel | undefined {
  return value === undefined ? undefined : OCCUPANCY_LEVELS[value];
}

export const OCCUPANCY_TEXT: Record<OccupancyLevel, string> = {
  empty: 'Empty',
  many_seats: 'Many seats available',
  few_seats: 'Few seats available',
  standing_room: 'Standing room only',
  crushed: 'Crushed standing room',
  full: 'Full',
  not_accepting: 'Not accepting passengers',
};

export type ToiletKind = 'none' | 'normal' | 'accessible';

/** One carriage of a consist, in the order the feed lists them. Every field except `order` is present only when the feed sent it. */
export interface LiveCarriage {
  /** 1-based place in the feed's list. Metro sends position 0 for every car, so the list order is the only order there is. */
  order: number;
  /** `position_in_consist` as sent (Sydney Trains 1..n; Metro always 0). */
  position?: number;
  /** Metro sends the car type here ("DTC1", "MPC1"); Sydney Trains sends nothing. */
  name?: string;
  occupancy?: OccupancyLevel;
  /** Only on the carriages that sent the flag. Metro sends false for every car, Sydney Trains never sends it. */
  quiet?: boolean;
  toilet?: ToiletKind;
  luggage?: boolean;
}

export interface LiveVehicle {
  /** `vehicle.id` as sent (opaque for Sydney Trains, the set number on Metro, a vessel name for ferries). */
  vehicleId?: string;
  /** `vehicle.label` as sent (trip text on Sydney Trains and NSW TrainLink; a set or fleet number on Metro, CBD light rail and buses). */
  label?: string;
  /** TfNSW `vehicle_model`: a set type letter on Sydney Trains ("A", "M", "T"), a model name elsewhere. */
  model?: string;
  airConditioned?: boolean;
  /** `wheelchair_accessible`: per TfNSW's own proto file, the number of wheelchairs the vehicle can accommodate (default 0). 1 on almost every vehicle seen. */
  wheelchair?: number;
  position?: { lat: number; lon: number; bearing?: number; speedMps?: number; trackDirection?: 'up' | 'down' };
  /** When the vehicle's own fix was made, seconds since the Unix epoch. Absent when the feed sent none or sent 0. */
  fixTimeSec?: number;
  /**
   * `stop_id` as sent. On Sydney Trains this is a track location code such as "Blacktown.BN96 Loc", not a stop in the timetable
   * (RTTA Technical Document v3.7, section 3.6); other feeds may send real stop ids.
   */
  currentStopId?: string;
  /** Trip `route_id` as sent (for example "WST_2c"). */
  routeId?: string;
  /** Trip `schedule_relationship` as a number (0 scheduled). */
  scheduleRelationship?: number;
  /** `current_stop_sequence`, when sent. */
  stopSequence?: number;
  stopStatus?: 'incoming' | 'stopped' | 'in_transit';
  /** `congestion_level` as a number (1 smooth, 2 stop and go, 3 congestion, 4 severe); absent when 0 or unsent. */
  congestion?: number;
  /** TfNSW `performing_prior_trip`: the vehicle is still finishing an earlier trip. */
  performingPriorTrip?: boolean;
  /** TfNSW `special_vehicle_attributes`, raw (meaning not documented in v3.7). */
  specialAttributes?: number;
  occupancy?: OccupancyLevel;
  /** Trains with a consist only. Capped at 20 carriages. */
  consist?: LiveCarriage[];
  /** Which feed the vehicle came from. Only set on answers to `all=1` requests (the browse view), where the trip may not be in the timetable. */
  feed?: LiveFeedId;
}

export interface VehiclesResponse {
  v: 1;
  /** When this response was assembled, ms since the Unix epoch. The app works out the age of a fix from `fixTimeSec` and this. */
  fetchedAtMs: number;
  feeds: LiveFeedStatus[];
  /** Keyed by the realtime trip id. Trips with no vehicle in the feed are absent. */
  vehicles: Record<string, LiveVehicle>;
  /** Set on `all=1` answers when more than MAX_ALL_VEHICLES were in the feeds and the list was cut. */
  truncated?: boolean;
}

/** The most vehicles one `all=1` answer carries. Sydney buses are the only feed that comes near it. */
export const MAX_ALL_VEHICLES = 6000;

/** Where the vehicles endpoint lives when only the delays address is known. */
export function vehiclesUrlFromLiveUrl(liveUrl: string | undefined): string | undefined {
  if (!liveUrl) return undefined;
  try {
    const url = new URL(liveUrl);
    if (!/\/delays\/?$/.test(url.pathname)) return undefined;
    url.pathname = url.pathname.replace(/\/delays\/?$/, '/vehicles');
    url.search = '';
    return url.toString();
  } catch {
    return undefined;
  }
}

/** Age of a fix in seconds, from the vehicle's own timestamp. Undefined when the vehicle gave none. */
export function fixAgeSec(vehicle: LiveVehicle, nowMs: number): number | undefined {
  return vehicle.fixTimeSec === undefined ? undefined : Math.max(0, Math.round(nowMs / 1000 - vehicle.fixTimeSec));
}

/** Positions older than this are not drawn: Sydney Trains keeps stale runs in its feed for hours (check-vehicles, 7 December 2026). */
export const STALE_FIX_SEC = 600;

/**
 * Asks the proxy for the vehicles on the given trips. Only trip ids and modes are sent. Throws on network or protocol
 * errors; callers should catch and carry on without vehicles.
 */
export async function fetchVehicles(baseUrl: string, modes: readonly TransitMode[], tripIds: readonly string[], options: FetchLiveOptions = {}): Promise<VehiclesResponse> {
  const url = absoluteUrl(baseUrl);
  url.searchParams.set('modes', modes.join(','));
  url.searchParams.set('trips', tripIds.join(','));
  return requestVehicles(url, options);
}

/**
 * Asks the proxy for every vehicle in the feeds of the given modes (the data browser's vehicle list). Nothing about the person is
 * sent, only the modes. Buses can be thousands of vehicles, so the proxy caps the answer (see `truncated`).
 */
export async function fetchAllVehicles(baseUrl: string, modes: readonly TransitMode[], options: FetchLiveOptions = {}): Promise<VehiclesResponse> {
  const url = absoluteUrl(baseUrl);
  url.searchParams.set('modes', modes.join(','));
  url.searchParams.set('all', '1');
  return requestVehicles(url, { timeoutMs: 20_000, ...options });
}

async function requestVehicles(url: URL, options: FetchLiveOptions): Promise<VehiclesResponse> {
  const doFetch = options.fetchImpl ?? fetch;
  const response = await doFetch(url.toString(), { signal: AbortSignal.timeout(options.timeoutMs ?? 8000), headers: { accept: 'application/json' } });
  if (!response.ok) throw new Error(`Vehicle data unavailable (HTTP ${response.status}).`);
  const body = (await response.json()) as Partial<VehiclesResponse>;
  if (body.v !== 1 || typeof body.vehicles !== 'object' || body.vehicles === null || !Array.isArray(body.feeds)) {
    throw new Error('Vehicle response was not in the expected format.');
  }
  return body as VehiclesResponse;
}
