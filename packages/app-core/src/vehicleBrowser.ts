/**
 * Browsing live vehicles in the data browser: joins what the vehicle feeds say (position, set, occupancy, consist) with the
 * timetable (route, destination, current stop name), then searches, filters and counts them. Pure TypeScript, no network or DOM.
 *
 * A vehicle is keyed by the realtime trip id it is running. A trip the timetable does not hold (a regional run outside the crop, a
 * run added today, a feed whose ids differ) still shows, with what the feed says and no route.
 */
import type { TransitMode } from '@transit/engine';
import { OCCUPANCY_TEXT, STALE_FIX_SEC, VEHICLE_FEEDS, fixAgeSec, stripFeedPrefix, type LiveVehicle, type OccupancyLevel } from '@transit/realtime';
import { lookupBySetType, lookupFleet } from '@transit/vehicles';
import { findTrip, type DataIndex } from './dataBrowser';
import { MODE_ORDER } from './modes';

export interface VehicleRow {
  /** The realtime trip id the vehicle is running (the key of the feed's answer). */
  tripId: string;
  vehicle: LiveVehicle;
  /** From the matched route, else from the feed the vehicle came from. */
  mode: TransitMode | undefined;
  feed: string | undefined;
  /** True when the trip id is in the timetable. */
  matched: boolean;
  route: number | undefined;
  routeShort: string;
  routeLong: string;
  /** Last stop of the run's pattern. Empty when the trip is not in the timetable. */
  headsign: string;
  /** Timetable stop index of the vehicle's current stop, when the feed named one that the timetable knows. */
  stop: number | undefined;
  stopName: string;
  /** Fleet class from the fleet reference (for example "Waratah (A set)"), empty when unknown. */
  className: string;
  /** What the person reads first: the feed's label, else its vehicle id, else the trip id. */
  name: string;
  hasPosition: boolean;
  ageSec: number | undefined;
  /** A fix older than STALE_FIX_SEC. A vehicle with no timestamp is not called stale (nothing says it is). */
  stale: boolean;
  /** Lower case text that search looks in. */
  haystack: string;
}

/** The fleet class the model names (for example set letter "A" on a train), or empty when the fleet reference has none. */
export function fleetClassName(mode: TransitMode | undefined, model: string | undefined): string {
  if (!model?.trim()) return '';
  const found = mode === 'rail' && /^[A-Za-z]$/.test(model.trim()) ? lookupBySetType(model) : lookupFleet(model);
  return found.found ? found.fleet.name : '';
}

const feedMode = (feed: string | undefined): TransitMode | undefined => VEHICLE_FEEDS.find((f) => f.id === feed)?.modes[0];

/** One vehicle joined with the timetable. */
export function vehicleRow(index: DataIndex, tripId: string, vehicle: LiveVehicle, nowMs: number): VehicleRow {
  const found = findTrip(index, tripId);
  const pattern = found ? index.tt.patterns[found.pattern] : undefined;
  const route = pattern ? index.tt.routes[pattern.routeIndex] : undefined;
  const lastStop = pattern ? index.tt.stops[pattern.stops[pattern.stops.length - 1] as number] : undefined;
  const stop = vehicle.currentStopId === undefined ? undefined : index.stopByRealtimeId.get(stripFeedPrefix(vehicle.currentStopId));
  const stopName = stop === undefined ? '' : index.tt.stops[stop]?.name ?? '';
  const ageSec = fixAgeSec(vehicle, nowMs);
  const name = vehicle.label || vehicle.vehicleId || tripId;
  const mode = route?.mode ?? feedMode(vehicle.feed);
  const row: VehicleRow = {
    tripId,
    vehicle,
    mode,
    feed: vehicle.feed,
    matched: found !== undefined,
    route: pattern?.routeIndex,
    routeShort: route?.shortName ?? '',
    routeLong: route?.longName ?? '',
    headsign: lastStop?.name ?? '',
    stop,
    stopName,
    className: fleetClassName(mode, vehicle.model),
    name,
    hasPosition: vehicle.position !== undefined,
    ageSec,
    stale: ageSec !== undefined && ageSec > STALE_FIX_SEC,
    haystack: '',
  };
  row.haystack = [name, vehicle.vehicleId, vehicle.label, vehicle.model, row.className, tripId, route?.shortName, route?.longName, row.headsign, stopName, vehicle.feed]
    .filter(Boolean).join(' ').toLowerCase();
  return row;
}

/** Natural order: "T2" before "T10", numbers before letters. */
const natural = (a: string, b: string): number => a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' });

/** Every vehicle of an answer as rows, in a steady order (mode, route, name). Runs the timetable does not know come last in their mode. */
export function vehicleRows(index: DataIndex, vehicles: Record<string, LiveVehicle>, nowMs: number): VehicleRow[] {
  return Object.entries(vehicles)
    .map(([tripId, vehicle]) => vehicleRow(index, tripId, vehicle, nowMs))
    .sort((a, b) =>
      MODE_ORDER.indexOf(a.mode ?? 'other') - MODE_ORDER.indexOf(b.mode ?? 'other')
      || Number(a.routeShort === '') - Number(b.routeShort === '') // runs with no route in the timetable last within their mode
      || natural(a.routeShort, b.routeShort) || natural(a.name, b.name) || natural(a.tripId, b.tripId));
}

export interface VehicleFilter {
  /** Every word must appear somewhere in the vehicle's text. */
  q?: string;
  mode?: TransitMode;
  /** Drop vehicles whose last fix is older than STALE_FIX_SEC. */
  hideStale?: boolean;
  limit?: number;
}

export function searchVehicles(rows: readonly VehicleRow[], filter: VehicleFilter = {}): VehicleRow[] {
  const words = (filter.q ?? '').toLowerCase().split(/[\s,/()-]+/).filter(Boolean);
  const out: VehicleRow[] = [];
  for (const row of rows) {
    if (filter.mode && row.mode !== filter.mode) continue;
    if (filter.hideStale && row.stale) continue;
    if (words.some((w) => !row.haystack.includes(w))) continue;
    out.push(row);
    if (filter.limit !== undefined && out.length >= filter.limit) break;
  }
  return out;
}

export interface VehicleSummary {
  total: number;
  byMode: { mode: TransitMode | 'unknown'; count: number }[];
  /** The ten most common models (set letters on Sydney Trains, model names elsewhere), then nothing else. */
  byModel: { model: string; count: number }[];
  byOccupancy: { level: OccupancyLevel | 'none'; text: string; count: number }[];
  /**
   * Who sends whole-vehicle occupancy: per feed, how many vehicles report it, how many do not, and how many of each have a stale position.
   * Some feeds never send it (NSW TrainLink, light rail and ferries in the 7 December 2026 survey), so "Not reported" is mostly a feed fact.
   */
  occupancyByFeed: { feed: string; reporting: number; notReporting: number; stale: number }[];
  withPosition: number;
  stale: number;
  withConsist: number;
  /** Trips that are in the timetable. */
  matched: number;
}

const OCCUPANCY_ORDER: (OccupancyLevel | 'none')[] = ['empty', 'many_seats', 'few_seats', 'standing_room', 'crushed', 'full', 'not_accepting', 'none'];

export function summariseVehicles(rows: readonly VehicleRow[]): VehicleSummary {
  const modes = new Map<TransitMode | 'unknown', number>();
  const models = new Map<string, number>();
  const occupancy = new Map<OccupancyLevel | 'none', number>();
  const summary: VehicleSummary = { total: rows.length, byMode: [], byModel: [], byOccupancy: [], withPosition: 0, stale: 0, withConsist: 0, matched: 0, occupancyByFeed: [] };
  const feeds = new Map<string, { feed: string; reporting: number; notReporting: number; stale: number }>();
  for (const row of rows) {
    modes.set(row.mode ?? 'unknown', (modes.get(row.mode ?? 'unknown') ?? 0) + 1);
    if (row.vehicle.model) models.set(row.vehicle.model, (models.get(row.vehicle.model) ?? 0) + 1);
    const level = row.vehicle.occupancy ?? 'none';
    occupancy.set(level, (occupancy.get(level) ?? 0) + 1);
    const feedKey = row.vehicle.feed ?? 'unknown';
    const feedRow = feeds.get(feedKey) ?? { feed: feedKey, reporting: 0, notReporting: 0, stale: 0 };
    if (row.vehicle.occupancy) feedRow.reporting += 1; else feedRow.notReporting += 1;
    if (row.stale) feedRow.stale += 1;
    feeds.set(feedKey, feedRow);
    if (row.hasPosition) summary.withPosition += 1;
    if (row.stale) summary.stale += 1;
    if (row.vehicle.consist && row.vehicle.consist.length > 0) summary.withConsist += 1;
    if (row.matched) summary.matched += 1;
  }
  summary.byMode = [...modes].map(([mode, count]) => ({ mode, count })).sort((a, b) => MODE_ORDER.indexOf(a.mode === 'unknown' ? 'other' : a.mode) - MODE_ORDER.indexOf(b.mode === 'unknown' ? 'other' : b.mode));
  summary.byModel = [...models].map(([model, count]) => ({ model, count })).sort((a, b) => b.count - a.count || natural(a.model, b.model)).slice(0, 10);
  summary.byOccupancy = OCCUPANCY_ORDER.filter((level) => occupancy.has(level)).map((level) => ({ level, text: level === 'none' ? 'Not reported' : OCCUPANCY_TEXT[level], count: occupancy.get(level) as number }));
  summary.occupancyByFeed = [...feeds.values()].sort((a, b) => b.reporting + b.notReporting - (a.reporting + a.notReporting));
  return summary;
}

/** "3 min ago", "just now", "2 h ago"; empty when the vehicle sent no timestamp. */
export function fixAgeText(ageSec: number | undefined): string {
  if (ageSec === undefined) return '';
  if (ageSec < 20) return 'just now';
  if (ageSec < 90) return `${ageSec} s ago`;
  if (ageSec < 5400) return `${Math.round(ageSec / 60)} min ago`;
  return `${Math.round(ageSec / 3600)} h ago`;
}

/** Speed in km/h from the feed's metres per second, or empty. */
export function speedText(speedMps: number | undefined): string {
  return speedMps === undefined ? '' : `${Math.round(speedMps * 3.6)} km/h`;
}

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
/** A bearing in degrees as a compass point, for example 95 gives "E". */
export function bearingText(bearing: number | undefined): string {
  if (bearing === undefined || !Number.isFinite(bearing)) return '';
  return COMPASS[Math.round((((bearing % 360) + 360) % 360) / 45) % 8] as string;
}
