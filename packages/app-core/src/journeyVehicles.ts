/**
 * Joins a journey's transit legs to the live vehicles the proxy returned (docs/vehicle-features.md 3.1 and 3.5).
 * Pure TypeScript. The match is by realtime trip id, the same key live delays use; a leg with no vehicle in the response
 * gets a view that says "Vehicle not assigned yet".
 */
import type { Journey, TransitLeg } from '@transit/engine';
import { stripFeedPrefix, type LiveVehicle, type VehiclesResponse } from '@transit/realtime';
import type { NoteContext } from './notes';
import { buildVehicleView, noteContextFor, type VehicleView } from './vehicleView';

export interface LegVehicle {
  legIndex: number;
  /** Realtime trip id (feed prefix removed): the key into the proxy response and into typed set numbers. */
  tripKey: string;
  leg: TransitLeg;
  vehicle: LiveVehicle | undefined;
  view: VehicleView;
  context: NoteContext;
}

export interface VehicleMarker {
  legIndex: number;
  lat: number;
  lon: number;
  bearing?: number;
  mode: TransitLeg['mode'];
  /** For the line colour on the map. */
  routeId?: string;
  routeShortName?: string;
  label: string;
}

/** Legs that can have a vehicle: every transit leg except mode "other". */
export function vehicleLegs(journey: Journey | null | undefined): { legIndex: number; leg: TransitLeg }[] {
  const out: { legIndex: number; leg: TransitLeg }[] = [];
  (journey?.legs ?? []).forEach((leg, legIndex) => {
    if (leg.kind === 'transit' && leg.mode !== 'other') out.push({ legIndex, leg });
  });
  return out;
}

export function journeyVehicles(
  journey: Journey | null | undefined,
  response: VehiclesResponse | null,
  nowMs: number,
  typedSetNumbers: Readonly<Record<string, string>> = {},
): LegVehicle[] {
  return vehicleLegs(journey).map(({ legIndex, leg }) => {
    const tripKey = stripFeedPrefix(leg.tripId);
    // A previous-day run (serviceDayOffset -1) is still a vehicle on the road now, so it is matched the same way.
    const vehicle = response?.vehicles[tripKey];
    const typed = typedSetNumbers[tripKey];
    const view = buildVehicleView({ mode: leg.mode, routeShortName: leg.routeShortName, vehicle, nowMs, ...(typed ? { typedSetNumber: typed } : {}) });
    const stopIds = [...new Set(leg.stops.map((s) => stripFeedPrefix(s.stopId ?? '')).filter(Boolean))];
    const context = noteContextFor(view, vehicle, { routeId: stripFeedPrefix(leg.routeId), stopIds });
    return { legIndex, tripKey, leg, vehicle, view, context };
  });
}

/** Map markers for the vehicles whose last fix is recent enough to draw. */
export function vehicleMarkers(legs: readonly LegVehicle[]): VehicleMarker[] {
  return legs.flatMap((lv) => {
    const p = lv.vehicle?.position;
    if (!lv.view.position.drawable || !p) return [];
    return [{
      legIndex: lv.legIndex, lat: p.lat, lon: p.lon, mode: lv.leg.mode, routeId: lv.leg.routeId, routeShortName: lv.leg.routeShortName,
      ...(p.bearing !== undefined ? { bearing: p.bearing } : {}),
      label: `${lv.leg.routeShortName || lv.leg.mode}: ${lv.view.headline}`,
    }];
  });
}
