import type { Journey, Place, TransitLeg, TransitMode } from '@transit/engine';
import { shiftDateKey } from './apply';
import { stripFeedPrefix } from './feeds';
import type { AlertEffect, AlertEntity, AlertsResponse, LiveAlert } from './types';

export type AlertSeverity = 'info' | 'warn' | 'bad';

/** How the alert came to be matched: the exact run, the route, a stop the traveller uses, or a whole mode. */
export type AlertReason = 'trip' | 'route' | 'stop' | 'mode';

export interface MatchedAlert {
  alert: LiveAlert;
  severity: AlertSeverity;
  reason: AlertReason;
  /** Indexes into journey.legs of the transit legs the alert touches, ascending. */
  legIndexes: number[];
}

export interface JourneyAlerts {
  /** Most serious first, then most specific, then in feed order. Each alert appears once. */
  matched: MatchedAlert[];
  /** The loudest severity among them, or 'none'. */
  severity: AlertSeverity | 'none';
}

const NONE: JourneyAlerts = { matched: [], severity: 'none' };

export function effectSeverity(effect: AlertEffect): AlertSeverity {
  switch (effect) {
    case 'no_service':
      return 'bad';
    case 'reduced_service':
    case 'significant_delays':
    case 'detour':
    case 'modified_service':
    case 'stop_moved':
    case 'accessibility_issue':
      return 'warn';
    default:
      return 'info';
  }
}

const SEVERITY_RANK: Record<AlertSeverity, number> = { bad: 0, warn: 1, info: 2 };
const REASON_RANK: Record<AlertReason, number> = { trip: 0, route: 1, stop: 2, mode: 3 };

export function effectLabel(effect: AlertEffect): string {
  switch (effect) {
    case 'no_service': return 'No service';
    case 'reduced_service': return 'Reduced service';
    case 'significant_delays': return 'Significant delays';
    case 'detour': return 'Detour';
    case 'additional_service': return 'Extra service';
    case 'modified_service': return 'Changed service';
    case 'stop_moved': return 'Stop moved';
    case 'accessibility_issue': return 'Accessibility';
    default: return 'Notice';
  }
}

/** Maps a GTFS route_type (basic or extended codes) to a mode, or undefined when it is not one the planner uses. */
export function modeOfRouteType(routeType: number): TransitMode | undefined {
  if (routeType === 0 || (routeType >= 900 && routeType < 1000)) return 'tram';
  if (routeType === 1 || routeType === 400 || (routeType >= 401 && routeType < 500)) return 'metro';
  if (routeType === 2 || (routeType >= 100 && routeType < 200)) return 'rail';
  if (routeType === 3 || (routeType >= 200 && routeType < 300) || (routeType >= 700 && routeType < 800)) return 'bus';
  if (routeType === 4 || (routeType >= 1000 && routeType < 1100) || (routeType >= 1200 && routeType < 1300)) return 'ferry';
  return undefined;
}

/** Only web addresses are worth a link. Anything else (javascript:, data:, a bare word) is dropped. */
export function safeAlertUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : undefined;
  } catch {
    return undefined;
  }
}

/** Seconds since the Unix epoch at 00:00 Sydney time on the given date (YYYY-MM-DD or YYYYMMDD). */
export function sydneyDayStartSec(serviceDate: string): number {
  const digits = serviceDate.replace(/-/g, '');
  const y = Number(digits.slice(0, 4));
  const m = Number(digits.slice(4, 6));
  const d = Number(digits.slice(6, 8));
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Australia/Sydney', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  });
  const offsetMs = (utcMs: number): number => {
    const p: Record<string, string> = {};
    for (const part of formatter.formatToParts(new Date(utcMs))) p[part.type] = part.value;
    const hour = p.hour === '24' ? 0 : Number(p.hour);
    const local = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), hour, Number(p.minute), Number(p.second));
    return local - Math.floor(utcMs / 1000) * 1000;
  };
  const guess = Date.UTC(y, m - 1, d);
  const first = guess - offsetMs(guess);
  return Math.round((guess - offsetMs(first)) / 1000);
}

function overlaps(alert: LiveAlert, fromSec: number, toSec: number): boolean {
  if (alert.periods.length === 0) return true;
  return alert.periods.some(([start, end]) => (start === null || start <= toSec) && (end === null || end >= fromSec));
}

function stopNamed(stop: Place, id: string): boolean {
  if (stop.stopId !== undefined && stripFeedPrefix(stop.stopId) === id) return true;
  return stop.parentStopId !== undefined && stripFeedPrefix(stop.parentStopId) === id;
}

function legMatchesEntity(leg: TransitLeg, entity: AlertEntity, effect: AlertEffect, serviceDate: string): AlertReason | undefined {
  const hasConstraint = entity.route !== undefined || entity.routeType !== undefined || entity.trip !== undefined || entity.stop !== undefined;
  if (!hasConstraint) return undefined;
  if (entity.trip !== undefined) {
    if (stripFeedPrefix(leg.tripId) !== entity.trip) return undefined;
    // A previous-day run (serviceDayOffset -1) started the day before the query date.
    const legDate = leg.serviceDayOffset === -1 ? shiftDateKey(serviceDate, -1) : serviceDate.replace(/-/g, '');
    if (entity.tripStart && entity.tripStart !== legDate) return undefined;
  }
  if (entity.route !== undefined && stripFeedPrefix(leg.routeId) !== entity.route) return undefined;
  if (entity.routeType !== undefined && modeOfRouteType(entity.routeType) !== leg.mode) return undefined;
  if (entity.stop !== undefined) {
    const last = leg.stops.length - 1;
    // Boarding and alighting stops always count. A stop the vehicle only passes matters only when the alert says it is closed or detoured.
    const passing = effect === 'no_service' || effect === 'detour';
    // An alert names either the platform or stand itself or the station it belongs to (TfNSW alerts mostly use the station id).
    const hit = leg.stops.some((stop, i) => (i === 0 || i === last || passing) && stopNamed(stop, entity.stop as string));
    if (!hit) return undefined;
  }
  if (entity.trip !== undefined) return 'trip';
  if (entity.route !== undefined) return 'route';
  if (entity.stop !== undefined) return 'stop';
  return 'mode';
}

/**
 * Which alerts touch this journey. A transit leg is touched when an alert's selector matches it (see AlertEntity) and the
 * alert is active at some point while the leg runs (live times when the leg has them). Walking legs are never matched;
 * a problem at a station is matched through the vehicle legs that board or alight there.
 */
export function alertsForJourney(journey: Journey, alerts: readonly LiveAlert[], serviceDate: string): JourneyAlerts {
  if (alerts.length === 0) return NONE;
  const dayStart = sydneyDayStartSec(serviceDate);
  const found: MatchedAlert[] = [];
  for (const alert of alerts) {
    const legIndexes: number[] = [];
    let reason: AlertReason | undefined;
    journey.legs.forEach((leg, index) => {
      if (leg.kind !== 'transit') return;
      const from = dayStart + (leg.live?.departSec ?? leg.departSec);
      const to = dayStart + (leg.live?.arriveSec ?? leg.arriveSec);
      if (!overlaps(alert, from, to)) return;
      for (const entity of alert.entities) {
        const why = legMatchesEntity(leg, entity, alert.effect, serviceDate);
        if (!why) continue;
        legIndexes.push(index);
        if (reason === undefined || REASON_RANK[why] < REASON_RANK[reason]) reason = why;
        break;
      }
    });
    if (reason !== undefined) found.push({ alert, severity: effectSeverity(alert.effect), reason, legIndexes });
  }
  if (found.length === 0) return NONE;
  const order = new Map(found.map((m, i) => [m, i]));
  found.sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || REASON_RANK[a.reason] - REASON_RANK[b.reason] || (order.get(a) as number) - (order.get(b) as number));
  return { matched: found, severity: found[0]!.severity };
}

/** Alerts for each journey in a list, in the same order. */
export function alertsForAll(journeys: readonly Journey[], response: AlertsResponse | null, serviceDate: string): JourneyAlerts[] {
  return journeys.map((journey) => (response ? alertsForJourney(journey, response.alerts, serviceDate) : NONE));
}

/** One short line for a journey card, or undefined when no alert touches it. */
export function journeyAlertNote(alerts: JourneyAlerts): string | undefined {
  const n = alerts.matched.length;
  if (n === 0) return undefined;
  const serious = alerts.matched.filter((m) => m.severity === 'bad').length;
  const base = `${n} service alert${n === 1 ? '' : 's'}`;
  return serious > 0 ? `${base} (${serious === n ? 'no service' : `${serious} with no service`})` : base;
}
