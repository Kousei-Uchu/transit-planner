/**
 * Turns what the live vehicle feed says about a trip into what the traveller sees (docs/vehicle-features.md 3.1 to 3.4).
 * Pure TypeScript. Rules that matter:
 *  - Nothing is invented. A field the feed did not send is left out, never shown as "no".
 *  - A position older than STALE_FIX_SEC, or with no fix time, is not drawn.
 *  - Car types come from the feed (Metro names its cars) or from the fleet reference only when the car order cannot be misread
 *    (a formation that reads the same from both ends). Which end is the front is not known (spec 4.2), so no layout shows a front.
 */
import { fixAgeSec, OCCUPANCY_TEXT, STALE_FIX_SEC, type LiveCarriage, type LiveVehicle, type OccupancyLevel } from '@transit/realtime';
import { lookupBySetType, lookupFleet, NO_FLEET_DETAILS, type CarType, type FleetClass } from '@transit/vehicles';
import type { TransitMode } from '@transit/engine';
import { normaliseSetNumber, type NoteContext } from './notes';

export type FactSource = 'feed' | 'set type' | 'typed by you';

export interface CarView {
  order: number;
  label: string;
  /** Car type: the feed's own name (Metro) or the fleet reference's. */
  typeName?: string;
  typeSource?: FactSource;
  occupancy?: OccupancyLevel;
  occupancyText?: string;
  facilities: { text: string; source: FactSource }[];
}

export interface VehicleView {
  /** False when the feed has no vehicle for the trip (not assigned yet, or not reported). */
  present: boolean;
  headline: string;
  fleet: { found: true; className: string; matchedOn: string } | { found: false; message: string };
  setNumber?: { value: string; source: FactSource };
  occupancyText?: string;
  airConditioning?: string;
  /** Room for wheelchairs, from the feed's own count (TfNSW `wheelchair_accessible` is a number of wheelchairs, not a yes or no). */
  wheelchairText?: string;
  /** Buses and ferries: what the vehicle is called, so a traveller can spot it and keep notes on it. Absent where the feed sends none. */
  identity?: { label: 'Fleet number' | 'Vessel'; value: string; source: FactSource };
  /** Buses: the body maker or variant that follows the make and model in the feed's model string, when it has one. */
  modelDetail?: string;
  /**
   * The id vehicle notes attach to. Buses: the fleet number only (the bus feed's own id can change from trip to trip, so it is
   * not used; no fleet number means no vehicle note). Everything else: the feed's vehicle id, as before.
   */
  noteVehicleId?: string;
  position: { text: string; ageSec?: number; drawable: boolean };
  consist: CarView[];
  /** Shown whenever a consist is. Which end is the front is unconfirmed (spec 4.2). */
  layoutNote?: string;
  /** Shown when set notes cannot attach on their own. */
  setNumberHint?: string;
  /**
   * Sydney Trains only: the carriage numbers in the vehicle id, which is a dot-separated list of them (RTTA Technical Document v3.7,
   * section 3.3). TfNSW says the numbers are masked, and in real feeds they do not fall in one class's number block, so they are
   * shown as sent and never used to identify a class or a car.
   */
  carIds?: { ids: string[]; matchesConsist?: boolean };
}

/** "1734.9713.3616" to its numbers; undefined unless the id is two or more dot-separated digit groups. */
export function carIdsFromVehicleId(id: string | undefined): string[] | undefined {
  const text = id?.trim();
  return text && /^\d{1,6}(\.\d{1,6})+$/.test(text) ? text.split('.') : undefined;
}

export interface VehicleViewInput {
  mode: TransitMode;
  routeShortName?: string;
  vehicle: LiveVehicle | undefined;
  nowMs: number;
  /** A set number the traveller typed for this trip. Wins over the feed and is marked "typed by you". */
  typedSetNumber?: string;
}

export function ageText(ageSec: number): string {
  if (ageSec < 60) return `${ageSec} s ago`;
  if (ageSec < 3600) return `${Math.round(ageSec / 60)} min ago`;
  return `${Math.round(ageSec / 360) / 10} h ago`;
}

/**
 * TfNSW sends a bus model as \"make~model~body~variant\" (for example \"Scania~L94~Custom Coaches~TBA\"). The order is read from the
 * feed samples and the TfNSW forum, not from a TfNSW definition. Empty parts and placeholders such as TBA are dropped. A string
 * with no \"~\" is returned whole.
 */
export function busModelText(model: string | undefined): { headline: string; detail?: string } | undefined {
  const text = model?.trim();
  if (!text) return undefined;
  if (!text.includes('~')) return { headline: text };
  const parts = text.split('~').map((p) => p.trim()).filter((p) => p && !/^(tba|tbc|n\/a|unknown|-)$/i.test(p));
  if (parts.length === 0) return undefined;
  const detail = parts.slice(2).join(', ');
  return { headline: parts.slice(0, 2).join(' '), ...(detail ? { detail } : {}) };
}

/** \"Room for 2 wheelchairs\" from TfNSW's count; nothing for 0, a missing value or anything that is not a whole number. */
export function wheelchairText(count: number | undefined): string | undefined {
  if (count === undefined || !Number.isInteger(count) || count < 1) return undefined;
  return `Room for ${count} wheelchair${count === 1 ? '' : 's'}`;
}

function fleetFor(mode: TransitMode, model: string | undefined): { class?: FleetClass; matchedOn?: string } {
  if (!model) return {};
  const found = mode === 'rail' && /^[A-Za-z]$/.test(model.trim()) ? lookupBySetType(model) : lookupFleet(model);
  return found.found ? { class: found.fleet, matchedOn: found.matchedOn } : {};
}

/** A formation reads the same from both ends, so its order cannot be misread when the front is unknown. */
export function isSymmetric(cars: readonly string[]): boolean {
  return cars.length > 0 && cars.every((c, i) => c === cars[cars.length - 1 - i]);
}

/**
 * Cars in car order. Sydney Trains sends position_in_consist 1..n on every car, so when every car has a distinct positive
 * position the cars are sorted by it, whatever order the feed listed them in. Otherwise (Metro sends 0 for every car) the
 * list order is the only order there is and is kept.
 */
export function orderedCars(cars: readonly LiveCarriage[]): LiveCarriage[] {
  const positions = cars.map((c) => c.position);
  const usable = positions.every((p): p is number => typeof p === 'number' && p > 0) && new Set(positions).size === positions.length;
  return usable ? [...cars].sort((a, b) => (a.position as number) - (b.position as number)) : [...cars];
}

function facilitiesFromFeed(car: LiveCarriage): CarView['facilities'] {
  const out: CarView['facilities'] = [];
  if (car.quiet === true) out.push({ text: 'Quiet carriage', source: 'feed' });
  if (car.toilet === 'normal') out.push({ text: 'Toilet', source: 'feed' });
  if (car.toilet === 'accessible') out.push({ text: 'Accessible toilet', source: 'feed' });
  if (car.luggage === true) out.push({ text: 'Luggage rack', source: 'feed' });
  return out;
}

function facilitiesFromType(type: CarType): CarView['facilities'] {
  const f = type.facilities;
  if (!f) return [];
  const out: CarView['facilities'] = [];
  if (f.quiet === true) out.push({ text: 'Quiet carriage', source: 'set type' });
  if (f.toilet === 'present') out.push({ text: 'Toilet', source: 'set type' });
  if (f.toilet === 'accessible') out.push({ text: 'Accessible toilet', source: 'set type' });
  if ((f.luggageRack ?? 0) > 0) out.push({ text: 'Luggage rack', source: 'set type' });
  return out;
}

export function buildVehicleView(input: VehicleViewInput): VehicleView {
  const { mode, vehicle, nowMs } = input;
  const typed = input.typedSetNumber?.trim();
  if (!vehicle) {
    return {
      present: false,
      headline: 'Vehicle not assigned yet',
      fleet: { found: false, message: NO_FLEET_DETAILS },
      ...(typed ? { setNumber: { value: normaliseSetNumber(typed), source: 'typed by you' as const } } : {}),
      position: { text: 'No position: the live feed has no vehicle for this trip yet.', drawable: false },
      consist: [],
    };
  }

  const { class: fleet, matchedOn } = fleetFor(mode, vehicle.model);
  const fleetInfo: VehicleView['fleet'] = fleet
    ? { found: true, className: fleet.name, matchedOn: matchedOn ?? fleet.name }
    : { found: false, message: NO_FLEET_DETAILS };

  // The feed names the set only on Metro (vehicle id) and CBD light rail (label, car numbers). Elsewhere it names the class.
  const feedSet = mode === 'metro' ? vehicle.vehicleId : mode === 'tram' ? vehicle.label : undefined;
  const setNumber: VehicleView['setNumber'] = typed
    ? { value: normaliseSetNumber(typed), source: 'typed by you' }
    : feedSet?.trim() ? { value: normaliseSetNumber(feedSet), source: 'feed' } : undefined;

  const age = fixAgeSec(vehicle, nowMs);
  const position: VehicleView['position'] = !vehicle.position
    ? { text: 'The vehicle reported no position.', drawable: false }
    : age === undefined
      ? { text: 'Position time unknown, so it is not shown on the map.', drawable: false }
      : age > STALE_FIX_SEC
        ? { text: `Last position ${ageText(age)}: too old to show on the map.`, ageSec: age, drawable: false }
        : { text: `Position ${ageText(age)}${mode === 'rail' ? ' (trains report only when they pass a signal, so it can lag)' : ''}.`, ageSec: age, drawable: true };

  const symmetric = fleet?.formation ? isSymmetric(fleet.formation.cars) : false;
  const formation = fleet?.formation && vehicle.consist && fleet.formation.cars.length === vehicle.consist.length && symmetric ? fleet.formation.cars : undefined;
  const cars = orderedCars(vehicle.consist ?? []);
  const consist: CarView[] = cars.map((car, i) => {
    const feedFacilities = facilitiesFromFeed(car);
    const type = formation ? fleet?.carTypes.find((t) => t.id === formation[i]) : undefined;
    const typeFacilities = type ? facilitiesFromType(type) : [];
    // A fact the feed sent wins over the same fact from the set type.
    const facilities = [...feedFacilities, ...typeFacilities.filter((f) => !feedFacilities.some((g) => g.text === f.text))];
    return {
      order: car.order,
      label: car.name?.trim() || `Car ${car.position && car.position > 0 ? car.position : car.order}`,
      ...(car.name?.trim() ? { typeName: car.name.trim(), typeSource: 'feed' as const } : type ? { typeName: type.name, typeSource: 'set type' as const } : {}),
      ...(car.occupancy ? { occupancy: car.occupancy, occupancyText: OCCUPANCY_TEXT[car.occupancy] } : {}),
      facilities,
    };
  });

  const bus = mode === 'bus' ? busModelText(vehicle.model) : undefined;
  const fallbackHeadline = input.routeShortName ? `${input.routeShortName} vehicle` : 'Vehicle';
  // A bus model string that is all placeholders is never shown raw (no "~" separators on screen).
  const headline = fleet ? fleet.name : mode === 'bus' ? bus?.headline || fallbackHeadline : vehicle.model?.trim() || fallbackHeadline;
  // Buses: fleet number in the label. Ferries: vessel name in the id (docs/vehicle-features.md, real feed survey of 7 December).
  const fleetNumber = mode === 'bus' ? vehicle.label?.trim() : undefined;
  const vessel = mode === 'ferry' ? vehicle.vehicleId?.trim() : undefined;
  const identity: VehicleView['identity'] = fleetNumber ? { label: 'Fleet number', value: fleetNumber, source: 'feed' } : vessel ? { label: 'Vessel', value: vessel, source: 'feed' } : undefined;
  const noteVehicleId = mode === 'bus' ? fleetNumber || undefined : vehicle.vehicleId?.trim() || undefined;
  const wheelchair = wheelchairText(vehicle.wheelchair);
  return {
    present: true,
    headline,
    fleet: fleetInfo,
    ...(setNumber ? { setNumber } : {}),
    ...(vehicle.occupancy ? { occupancyText: OCCUPANCY_TEXT[vehicle.occupancy] } : {}),
    ...(vehicle.airConditioned === true ? { airConditioning: 'Air conditioned' } : vehicle.airConditioned === false ? { airConditioning: 'Not air conditioned' } : {}),
    ...(wheelchair ? { wheelchairText: wheelchair } : {}),
    ...(identity ? { identity } : {}),
    ...(bus?.detail ? { modelDetail: bus.detail } : {}),
    ...(noteVehicleId ? { noteVehicleId } : {}),
    position,
    consist,
    ...(mode === 'rail' && carIdsFromVehicleId(vehicle.vehicleId) ? { carIds: { ids: carIdsFromVehicleId(vehicle.vehicleId)!, ...(consist.length > 0 ? { matchesConsist: carIdsFromVehicleId(vehicle.vehicleId)!.length === consist.length } : {}) } } : {}),
    ...(consist.length > 0 ? { layoutNote: 'Which end is the front is not confirmed, so the cars are listed in the feed\'s order with no front marked.' } : {}),
    ...(!setNumber && mode === 'rail' ? { setNumberHint: 'The feed does not give the set number. Type it to keep notes on this set.' } : {}),
  };
}

/** What notes can attach to for this trip's vehicle. The set number is the typed one, else the feed's. */
export function noteContextFor(view: VehicleView, vehicle: LiveVehicle | undefined, trip: { routeId?: string; stopIds?: string[] }): NoteContext {
  const classId = view.fleet.found ? (lookupFleet(view.fleet.className).found ? (lookupFleet(view.fleet.className) as { found: true; fleet: FleetClass }).fleet.id : undefined) : undefined;
  return {
    ...(view.noteVehicleId ? { vehicleId: view.noteVehicleId } : {}),
    ...(view.setNumber ? { setNumber: view.setNumber.value } : {}),
    ...(classId ? { classId } : {}),
    ...(vehicle?.model && !classId ? { model: vehicle.model } : {}),
    ...(trip.routeId ? { routeId: trip.routeId } : {}),
    ...(trip.stopIds ? { stopIds: trip.stopIds } : {}),
    ...(view.consist.length > 0 ? { carCount: view.consist.length } : {}),
  };
}
