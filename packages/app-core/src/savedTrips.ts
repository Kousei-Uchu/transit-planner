import type { Journey, JourneyQuery, Leg } from '@transit/engine';
import { parseClock, sydneyNow } from './time';

/**
 * Saved trips (M15, docs/saved-trips.md). A saved trip is a starting point, not a fixed plan: it keeps the two places, the
 * time it was planned for and a short snapshot of the journey that was chosen, and opening it plans again, live. Pure
 * TypeScript with a storage seam, like `walkCalibration.ts`: the web app backs it with IndexedDB, the iPhone with a file.
 * Nothing leaves the device from here, and nothing here makes a network call.
 */

export const SAVED_TRIPS_SCHEMA = 1;
export const MAX_SAVED_TRIPS = 50;
export const MAX_TRIP_NAME = 80;

export interface SavedPlace { name: string; lat: number; lon: number }

/** One leg of the snapshot. Enough to show the trip in a list and to recognise it in a new plan. */
export interface SavedLeg {
  kind: 'walk' | 'transit';
  from: string;
  to: string;
  /** Transit legs only: the route's short name, such as "T1", and its id. */
  route?: string;
  routeId?: string;
}

export interface SavedTrip {
  id: string;
  name: string;
  origin: SavedPlace;
  destination: SavedPlace;
  /** Service date (YYYY-MM-DD) and the time of day (seconds since midnight) it was planned for. */
  plannedDate: string;
  plannedDepartAt: number;
  /** The journey that was chosen, as it was planned (scheduled times, never live ones). */
  journey: { departSec: number; arriveSec: number; transfers: number; legs: SavedLeg[] };
  passenger?: string;
  /** ISO 8601. */
  savedAt: string;
}

export interface SavedTripsState { version: 1; trips: SavedTrip[] }

export const emptySavedTrips = (): SavedTripsState => ({ version: 1, trips: [] });

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

function readPlace(v: unknown): SavedPlace | undefined {
  if (typeof v !== 'object' || v === null) return undefined;
  const p = v as Record<string, unknown>;
  if (!isNum(p.lat) || !isNum(p.lon) || Math.abs(p.lat) > 90 || Math.abs(p.lon) > 180) return undefined;
  return { name: typeof p.name === 'string' && p.name.trim() ? p.name.trim().slice(0, 120) : 'Place', lat: p.lat, lon: p.lon };
}

function readLeg(v: unknown): SavedLeg | undefined {
  if (typeof v !== 'object' || v === null) return undefined;
  const l = v as Record<string, unknown>;
  if ((l.kind !== 'walk' && l.kind !== 'transit') || typeof l.from !== 'string' || typeof l.to !== 'string') return undefined;
  return {
    kind: l.kind, from: l.from.slice(0, 120), to: l.to.slice(0, 120),
    ...(typeof l.route === 'string' ? { route: l.route.slice(0, 40) } : {}),
    ...(typeof l.routeId === 'string' ? { routeId: l.routeId.slice(0, 80) } : {}),
  };
}

function readTrip(v: unknown): SavedTrip | undefined {
  if (typeof v !== 'object' || v === null) return undefined;
  const t = v as Record<string, unknown>;
  const origin = readPlace(t.origin), destination = readPlace(t.destination);
  const j = t.journey as Record<string, unknown> | null | undefined;
  if (typeof t.id !== 'string' || !t.id || typeof t.name !== 'string' || !origin || !destination) return undefined;
  if (!isDate(t.plannedDate) || !isNum(t.plannedDepartAt) || typeof t.savedAt !== 'string') return undefined;
  if (typeof j !== 'object' || j === null || !isNum(j.departSec) || !isNum(j.arriveSec) || !isNum(j.transfers) || !Array.isArray(j.legs)) return undefined;
  const legs = j.legs.map(readLeg);
  if (legs.some((l) => !l)) return undefined;
  return {
    id: t.id, name: t.name.slice(0, MAX_TRIP_NAME), origin, destination, plannedDate: t.plannedDate, plannedDepartAt: t.plannedDepartAt,
    journey: { departSec: j.departSec, arriveSec: j.arriveSec, transfers: j.transfers, legs: legs as SavedLeg[] },
    ...(typeof t.passenger === 'string' ? { passenger: t.passenger } : {}),
    savedAt: t.savedAt,
  };
}

/**
 * Reads saved trips back from storage. Unusable trips are dropped one by one (a damaged one does not lose the rest);
 * a value that is not a list of this version gives an empty list. Duplicate ids keep the first.
 */
export function parseSavedTrips(value: unknown): SavedTripsState {
  if (typeof value !== 'object' || value === null) return emptySavedTrips();
  const s = value as { version?: unknown; trips?: unknown };
  if (s.version !== 1 || !Array.isArray(s.trips)) return emptySavedTrips();
  const seen = new Set<string>();
  const trips: SavedTrip[] = [];
  for (const raw of s.trips) {
    const t = readTrip(raw);
    if (t && !seen.has(t.id)) { seen.add(t.id); trips.push(t); }
  }
  return { version: 1, trips: trips.slice(0, MAX_SAVED_TRIPS) };
}

/** A compact snapshot of a journey. Live times are not kept: a saved trip is the plan as scheduled. */
export function snapshotJourney(journey: Journey): SavedTrip['journey'] {
  const legs = journey.legs.map((leg: Leg): SavedLeg => leg.kind === 'transit'
    ? { kind: 'transit', from: leg.from.name, to: leg.to.name, route: leg.routeShortName, routeId: leg.routeId }
    : { kind: 'walk', from: leg.from.name, to: leg.to.name });
  return { departSec: journey.departSec, arriveSec: journey.arriveSec, transfers: journey.transfers, legs };
}

export interface NewSavedTrip {
  id: string;
  /** Left out or blank: "Origin to Destination". */
  name?: string;
  origin: SavedPlace;
  destination: SavedPlace;
  plannedDate: string;
  plannedDepartAt: number;
  journey: Journey;
  passenger?: string;
  now?: Date;
}

export const defaultTripName = (origin: SavedPlace, destination: SavedPlace): string => `${origin.name} to ${destination.name}`.slice(0, MAX_TRIP_NAME);

/** Adds a trip at the top of the list, newest first. Refuses a full list rather than dropping a saved trip silently. */
export function addSavedTrip(state: SavedTripsState, input: NewSavedTrip): { state: SavedTripsState; saved: boolean; reason?: string; trip?: SavedTrip } {
  if (state.trips.length >= MAX_SAVED_TRIPS) return { state, saved: false, reason: `You can keep ${MAX_SAVED_TRIPS} saved trips. Delete one to save another.` };
  if (state.trips.some((t) => t.id === input.id)) return { state, saved: false, reason: 'That trip is already saved.' };
  const origin = readPlace(input.origin), destination = readPlace(input.destination);
  if (!origin || !destination) return { state, saved: false, reason: 'The trip needs a start and an end with positions.' };
  if (!isDate(input.plannedDate) || !isNum(input.plannedDepartAt)) return { state, saved: false, reason: 'The trip needs the date and time it was planned for.' };
  const name = (input.name ?? '').trim().slice(0, MAX_TRIP_NAME) || defaultTripName(origin, destination);
  const trip: SavedTrip = {
    id: input.id, name, origin, destination, plannedDate: input.plannedDate, plannedDepartAt: input.plannedDepartAt,
    journey: snapshotJourney(input.journey), ...(input.passenger ? { passenger: input.passenger } : {}), savedAt: (input.now ?? new Date()).toISOString(),
  };
  return { state: { version: 1, trips: [trip, ...state.trips] }, saved: true, trip };
}

export function renameSavedTrip(state: SavedTripsState, id: string, name: string): SavedTripsState {
  const clean = name.trim().slice(0, MAX_TRIP_NAME);
  if (!clean) return state;
  return { version: 1, trips: state.trips.map((t) => (t.id === id ? { ...t, name: clean } : t)) };
}

export function removeSavedTrip(state: SavedTripsState, id: string): SavedTripsState {
  return { version: 1, trips: state.trips.filter((t) => t.id !== id) };
}

/** When to plan a saved trip again: right now, at the time it was saved for on today's date, or at a chosen date and time. */
export type ReplanWhen = { kind: 'now' } | { kind: 'same-time' } | { kind: 'at'; date: string; departAt: number };

/** The query that plans a saved trip again. The saved places and passenger are used; the saved journey is only a starting point. */
export function replanQuery(trip: SavedTrip, when: ReplanWhen, now: Date = new Date()): JourneyQuery {
  const today = sydneyNow(now);
  const at = when.kind === 'at' ? { date: when.date, departAt: when.departAt }
    : when.kind === 'same-time' ? { date: today.date, departAt: trip.plannedDepartAt % 86_400 }
      : { date: today.date, departAt: parseClock(today.time) };
  return { origin: { lat: trip.origin.lat, lon: trip.origin.lon, name: trip.origin.name }, destination: { lat: trip.destination.lat, lon: trip.destination.lon, name: trip.destination.name }, ...at };
}

/**
 * Which of the new journeys is the saved trip's own route: the one whose vehicle legs use the same routes in the same
 * order (walks are ignored), the earliest such if several. Undefined when none does, so the screen can say the old way
 * is not available now.
 */
export function findSameRoute(trip: SavedTrip, journeys: readonly Journey[]): number | undefined {
  const sig = (legs: readonly { kind: string; routeId?: string }[]): string => legs.filter((l) => l.kind === 'transit').map((l) => l.routeId ?? '').join('>');
  const want = sig(trip.journey.legs);
  const i = journeys.findIndex((j) => sig(j.legs.map((l) => (l.kind === 'transit' ? { kind: 'transit', routeId: l.routeId } : { kind: 'walk' }))) === want);
  return i < 0 ? undefined : i;
}

/** One line for a list: "08:12 to 08:51, 1 change: T1, then 333". Walk-only trips say so. */
export function describeSavedTrip(trip: SavedTrip, clock: (sec: number) => string): string {
  const routes = trip.journey.legs.filter((l) => l.kind === 'transit').map((l) => l.route ?? 'vehicle');
  const changes = trip.journey.transfers === 0 ? 'direct' : `${trip.journey.transfers} change${trip.journey.transfers === 1 ? '' : 's'}`;
  const how = routes.length === 0 ? 'walk only' : `${changes}: ${routes.join(', then ')}`;
  return `${clock(trip.journey.departSec)} to ${clock(trip.journey.arriveSec)}, ${how}`;
}

// ---------------------------------------------------------------------------
// Storage seam
// ---------------------------------------------------------------------------

export interface SavedTripsStore {
  /** The stored value, or undefined when nothing was saved. May be anything: it is checked on the way in. */
  read(): Promise<unknown>;
  write(value: SavedTripsState): Promise<void>;
}

/** The saved trips, or an empty list when nothing usable is stored. A failed read gives an empty list. */
export async function loadSavedTrips(store: SavedTripsStore): Promise<SavedTripsState> {
  try { return parseSavedTrips(await store.read()); } catch { return emptySavedTrips(); }
}

/** Saves, and says plainly when the device refused. The new state is still returned so the screen shows it. */
export async function persistSavedTrips(store: SavedTripsStore, state: SavedTripsState): Promise<{ state: SavedTripsState; saved: boolean; reason?: string }> {
  try { await store.write(state); return { state, saved: true }; } catch { return { state, saved: false, reason: 'The change could not be saved on this device.' }; }
}
