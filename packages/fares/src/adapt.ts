import { haversineMeters } from '@transit/engine';
import type { Journey, Leg, TransitLeg } from '@transit/engine';
import { airportFeeKind, normaliseStationName, railDistanceKm } from './rail-distances';
import { estimateFare, type FareEstimate, type FareLeg, type FareOptions, type FareGroup, type KmRange } from './fares';

/**
 * Distances (see docs/opal-fares.md):
 * - Train and Metro are charged on track distance. When both stations are found in Opal's distance table (matched by name)
 *   that figure is used with no range. Otherwise the stops are summed as a fallback: straight lines between consecutive stops
 *   are a little short of track distance, so the expected value is raised 3 percent and the top of the range 8 percent
 *   (a guess, not checked).
 * - Bus, light rail and ferry are charged on straight-line distance between stops, so the planner's own coordinates
 *   are used, with a 2 percent range for differences between the timetable's coordinates and Opal's.
 */
export const RAIL_TRACK_FACTOR = { low: 1, expected: 1.03, high: 1.08 } as const;
export const POINT_TO_POINT_RANGE = { low: 0.98, expected: 1, high: 1.02 } as const;

/**
 * The Stockton Ferry (Newcastle to Stockton, run by Newcastle Transport) is in the Opal network but uses BUS fares and rules; a bus
 * to Stockton Ferry change is an intra-modal bus transfer, and off-peak applies. It is the only ferry north of Sydney's
 * harbour and the Central Coast, so a ferry leg in the Hunter (north of -33.2) or with "Stockton" in a stop name is treated as it.
 */
export function isStocktonFerry(leg: TransitLeg): boolean {
  if (leg.mode !== 'ferry') return false;
  return /stockton/i.test(leg.from.name) || /stockton/i.test(leg.to.name) || (leg.from.lat > -33.2 && leg.to.lat > -33.2);
}

/** Sydney Ferries Manly Ferry (F1): Circular Quay to Manly. Matched by route name F1 or Manly at either end. */
export function isManlyFerry(leg: TransitLeg): boolean {
  if (leg.mode !== 'ferry' || isStocktonFerry(leg)) return false;
  return /^F1$/i.test(leg.routeShortName.trim()) || /manly/i.test(leg.from.name) || /manly/i.test(leg.to.name);
}

/** NSW TrainLink regional and regional bus feeds (the route id starts with the feed name). Their fares are not estimated (Q27, X7). */
export function isRegional(leg: TransitLeg): boolean {
  return /^(nswtrains|regionbuses):/.test(leg.routeId);
}

/** Fare group of a leg: like groupOf, except that the Stockton Ferry is priced as a bus. */
export function legGroup(leg: TransitLeg): FareGroup {
  if (isRegional(leg)) return 'unpriced';
  return isStocktonFerry(leg) ? 'bus' : groupOf(leg.mode);
}

export function groupOf(mode: TransitLeg['mode']): FareGroup {
  switch (mode) {
    case 'rail': case 'metro': return 'rail';
    case 'bus': return 'bus';
    case 'tram': return 'lightRail';
    case 'ferry': return 'ferry';
    default: return 'unpriced';
  }
}

/**
 * Sydney Trains lines are T1, T2...; Metro is M1; anything else on the rail network (intercity and regional lines such
 * as BMT, CCN, SCO) is NSW TrainLink, whose morning peak starts at 06:00. A route with no short name is treated as Sydney.
 * Heuristic: check it against the real timetable with `npm run check-fares`.
 */
export function serviceOf(leg: TransitLeg): 'sydney' | 'intercity' {
  if (leg.mode !== 'rail') return 'sydney';
  const name = leg.routeShortName.trim();
  return name === '' || /^T\d+$/i.test(name) ? 'sydney' : 'intercity';
}

export function kmRange(leg: TransitLeg): KmRange & { source: 'table' | 'estimate' } {
  const group = legGroup(leg);
  if (group === 'rail') {
    const exact = railDistanceKm(leg.from.name, leg.to.name);
    if (exact !== undefined) return { low: exact, expected: exact, high: exact, source: 'table' };
    let m = 0;
    for (let i = 1; i < leg.stops.length; i++) m += haversineMeters(leg.stops[i - 1]!, leg.stops[i]!);
    const km = m / 1000;
    return { low: km * RAIL_TRACK_FACTOR.low, expected: km * RAIL_TRACK_FACTOR.expected, high: km * RAIL_TRACK_FACTOR.high, source: 'estimate' };
  }
  const km = haversineMeters(leg.from, leg.to) / 1000;
  return { low: km * POINT_TO_POINT_RANGE.low, expected: km * POINT_TO_POINT_RANGE.expected, high: km * POINT_TO_POINT_RANGE.high, source: 'estimate' };
}

export function fareLegFromTransit(leg: TransitLeg): FareLeg {
  const group = legGroup(leg);
  const { source, ...km } = kmRange(leg);
  return {
    group,
    km,
    kmSource: source,
    departSec: leg.departSec,
    arriveSec: leg.arriveSec,
    service: serviceOf(leg),
    airport: group === 'rail' ? airportFeeKind(leg.from.name, leg.to.name) : undefined,
    manly: isManlyFerry(leg) || undefined,
  };
}

/**
 * Fare estimate for a planned journey. Uses the scheduled times of the legs (live delays do not change what Opal charges
 * unless they push a tap-on across a peak boundary, which is ignored). Walk legs are skipped.
 * `date` is the query date the leg times are relative to.
 */
/**
 * A change between Sydney Trains, NSW TrainLink intercity and Sydney Metro services at the same station happens inside the
 * gates (transportnsw.info "Opal benefits": no need to tap off and on between them, a single fare is charged), so Opal sees one
 * trip from the first boarding station to the last alighting station and charges that distance, not the larger of the two legs.
 * This joins such legs (rail or metro, same station by name, less than the transfer window apart) into one. A change that needs
 * a walk between differently named stations stays two trips in one intra-modal run, at the higher band.
 * The Metro-to-train part rests on the Opal benefits page only: check one real trip (docs/opal-fares.md).
 */
const isRailOrMetro = (l: TransitLeg): boolean => l.mode === 'rail' || l.mode === 'metro';

export function mergeTrainChanges(legs: TransitLeg[], windowSec = 3600): TransitLeg[] {
  const out: TransitLeg[] = [];
  for (const leg of legs) {
    const prev = out[out.length - 1];
    if (
      prev && !isRegional(prev) && !isRegional(leg) && isRailOrMetro(prev) && isRailOrMetro(leg) &&
      normaliseStationName(prev.to.name) === normaliseStationName(leg.from.name) &&
      leg.departSec - prev.arriveSec < windowSec
    ) {
      out[out.length - 1] = {
        ...prev,
        to: leg.to,
        arriveSec: leg.arriveSec,
        stops: [...prev.stops, ...leg.stops.slice(1)],
        // Peak windows follow the first tap-on, so the first leg's route decides Sydney or intercity.
      };
    } else out.push(leg);
  }
  return out;
}

export function estimateJourneyFare(journey: Journey, options: FareOptions): FareEstimate {
  const transit = journey.legs.filter((l: Leg): l is TransitLeg => l.kind === 'transit');
  return estimateFare(mergeTrainChanges(transit).map(fareLegFromTransit), options);
}
