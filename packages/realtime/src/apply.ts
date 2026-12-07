import type { ConnectionCheck, Journey, Leg, LiveDisruption, LiveLegInfo, TransitLeg } from '@transit/engine';
import { stripFeedPrefix } from './feeds';
import type { LiveResponse, LiveTrip } from './types';

/** A change with less than this much live slack is shown as tight. The engine plans changes with at least 60 s. */
export const TIGHT_CONNECTION_SEC = 60;

const dateKeyOf = (date: string): string => date.replace(/-/g, '');

/** The date key (YYYYMMDD) `days` after the given date (YYYY-MM-DD or YYYYMMDD). Timezone independent. */
export function shiftDateKey(date: string, days: number): string {
  const digits = dateKeyOf(date);
  const moved = new Date(Date.UTC(Number(digits.slice(0, 4)), Number(digits.slice(4, 6)) - 1, Number(digits.slice(6, 8)) + days));
  const pad = (n: number, width: number): string => String(n).padStart(width, '0');
  return `${pad(moved.getUTCFullYear(), 4)}${pad(moved.getUTCMonth() + 1, 2)}${pad(moved.getUTCDate(), 2)}`;
}

/**
 * Works out the live view of one transit leg from its trip's update list.
 * Returns undefined when the feed says nothing usable about this leg (the caller then shows scheduled times).
 *
 * GTFS-realtime semantics: a delay reported at a stop carries on to the following stops until the next update.
 * Stops the feed has already dropped (the vehicle has passed them) are absent, so the delay in force at the
 * boarding stop is taken from the last update before the first stop of this leg that the feed does list.
 */
export function liveLegInfo(leg: TransitLeg, trip: LiveTrip, fetchedAtMs: number): LiveLegInfo | undefined {
  if (trip.cancelled) {
    return {
      departSec: leg.departSec,
      arriveSec: leg.arriveSec,
      departDelaySec: 0,
      arriveDelaySec: 0,
      cancelled: true,
      boardingSkipped: false,
      alightingSkipped: false,
      estimated: false,
      fetchedAtMs,
    };
  }

  const ids = leg.stops.map((place) => stripFeedPrefix(place.stopId ?? ''));
  const position = new Map<string, number>();
  trip.stops.forEach((stop, i) => {
    if (!position.has(stop[0])) position.set(stop[0], i);
  });

  let carry: number | undefined = trip.delay;
  const firstListed = ids.findIndex((id) => position.has(id));
  if (firstListed >= 0) {
    for (let j = (position.get(ids[firstListed] as string) as number) - 1; j >= 0; j--) {
      const earlier = trip.stops[j] as LiveTrip['stops'][number];
      const d = earlier[2] ?? earlier[1];
      if (d !== null) {
        carry = d;
        break;
      }
    }
  }

  const arrival: (number | undefined)[] = [];
  const departure: (number | undefined)[] = [];
  const estimated: boolean[] = [];
  const skipped: boolean[] = [];
  for (let i = 0; i < ids.length; i++) {
    const at = position.get(ids[i] as string);
    const update = at === undefined ? undefined : trip.stops[at];
    const reported = update !== undefined && (update[1] !== null || update[2] !== null);
    if (update && reported) {
      arrival.push(update[1] ?? update[2] ?? carry);
      departure.push(update[2] ?? update[1] ?? carry);
      estimated.push(false);
      const d = update[2] ?? update[1];
      if (d !== null && d !== undefined) carry = d;
    } else {
      arrival.push(carry);
      departure.push(carry);
      estimated.push(true);
    }
    skipped.push(update?.[3] === 1);
  }

  const last = ids.length - 1;
  const boardingSkipped = skipped[0] === true;
  const alightingSkipped = skipped[last] === true;
  // Leading stops with nothing to carry take the first delay we do know. An approximation, flagged as estimated.
  const firstKnown = [...departure, ...arrival].find((d) => d !== undefined);
  const skippedAny = boardingSkipped || alightingSkipped;
  const departDelay = departure[0] ?? firstKnown ?? (skippedAny ? 0 : undefined);
  const arriveDelay = arrival[last] ?? firstKnown ?? (skippedAny ? 0 : undefined);
  if (departDelay === undefined || arriveDelay === undefined) return undefined;

  return {
    departSec: leg.departSec + departDelay,
    arriveSec: leg.arriveSec + arriveDelay,
    departDelaySec: departDelay,
    arriveDelaySec: arriveDelay,
    cancelled: false,
    boardingSkipped,
    alightingSkipped,
    estimated: estimated[0] === true || estimated[last] === true,
    fetchedAtMs,
  };
}

/**
 * The first transit leg that cannot be used as planned (cancelled, skipped at a needed stop, or boarded too late),
 * with where the traveller would be before it. Planning again from that place and time gives alternatives.
 * Returns undefined when nothing is wrong.
 */
export function findDisruption(legs: readonly Leg[], connections: readonly ConnectionCheck[]): LiveDisruption | undefined {
  let index = -1;
  let kind: LiveDisruption['kind'] = 'missed';
  const consider = (i: number, k: LiveDisruption['kind']): void => {
    if (index < 0 || i < index) {
      index = i;
      kind = k;
    }
  };
  legs.forEach((leg, i) => {
    if (leg.kind !== 'transit' || !leg.live) return;
    if (leg.live.cancelled) consider(i, 'cancelled');
    else if (leg.live.boardingSkipped || leg.live.alightingSkipped) consider(i, 'skipped');
  });
  for (const check of connections) {
    if (check.level !== 'missed') continue;
    const next = legs.findIndex((leg, i) => i > check.legIndex && leg.kind === 'transit');
    if (next >= 0) consider(next, 'missed');
  }
  if (index < 0) return undefined;

  let previous: TransitLeg | undefined;
  for (let i = index - 1; i >= 0; i--) {
    const leg = legs[i] as Leg;
    if (leg.kind === 'transit') {
      previous = leg;
      break;
    }
  }
  if (previous) {
    return { kind, legIndex: index, from: previous.to, readyAtSec: previous.live && !previous.live.cancelled ? previous.live.arriveSec : previous.arriveSec };
  }
  const first = legs[0] as Leg;
  return { kind, legIndex: index, from: first.from, readyAtSec: first.departSec };
}

/**
 * Returns a copy of the journey with live times and connection checks added. Scheduled fields are never changed,
 * so this is safe to call again on every refresh, with the planned journey as input.
 *
 * `serviceDate` is the query date (YYYY-MM-DD or YYYYMMDD). A realtime trip that names a different start date is another run
 * of the same trip id and is ignored.
 */
export function applyLive(journey: Journey, response: LiveResponse, serviceDate: string): Journey {
  const dateKey = dateKeyOf(serviceDate);
  const previousDateKey = shiftDateKey(serviceDate, -1);
  const legs: Leg[] = [];
  const connections: ConnectionCheck[] = [];
  let transitLegs = 0;
  let withLive = 0;
  let anyCancelled = false;
  let clock: number | undefined; // live time at the end of the previous leg
  let previousTransit = -1;

  journey.legs.forEach((leg, index) => {
    if (leg.kind === 'walk') {
      legs.push(leg);
      const duration = leg.arriveSec - leg.departSec;
      clock = (clock === undefined ? leg.departSec : clock) + duration;
      return;
    }
    transitLegs += 1;
    const trip = response.trips[stripFeedPrefix(leg.tripId)];
    // A previous-day run (serviceDayOffset -1) belongs to the day before the query date. Its feed entry must say so;
    // an entry with no start date could be today's run of the same trip id, so it is not used.
    const usable =
      trip !== undefined &&
      (leg.serviceDayOffset === -1 ? trip.start === previousDateKey : trip.start === undefined || trip.start === dateKey);
    const info = usable ? liveLegInfo(leg, trip, response.fetchedAtMs) : undefined;
    const { live: _old, ...scheduled } = leg;
    legs.push(info ? { ...scheduled, live: info, status: 'official_realtime' } : scheduled);

    const departSec = info && !info.cancelled ? info.departSec : leg.departSec;
    const arriveSec = info && !info.cancelled ? info.arriveSec : leg.arriveSec;
    if (info) withLive += 1;
    if (info?.cancelled) anyCancelled = true;

    if (previousTransit >= 0 && clock !== undefined) {
      const slackSec = departSec - clock;
      connections.push({
        legIndex: previousTransit,
        slackSec,
        level: info?.cancelled || slackSec < 0 ? 'missed' : slackSec < TIGHT_CONNECTION_SEC ? 'tight' : 'ok',
      });
    }
    previousTransit = index;
    clock = arriveSec;
  });

  const coverage = transitLegs === 0 || withLive === 0 ? 'none' : withLive === transitLegs ? 'full' : 'partial';
  const arriveSec = clock ?? journey.arriveSec;
  const disruption = findDisruption(legs, connections);
  const { live: _previous, ...planned } = journey;
  return {
    ...planned,
    legs,
    status: coverage === 'full' ? 'official_realtime' : journey.status === 'official_realtime' ? 'scheduled' : journey.status,
    live: {
      arriveSec,
      arriveDelaySec: arriveSec - journey.arriveSec,
      coverage,
      anyCancelled,
      connections,
      ...(disruption ? { disruption } : {}),
      fetchedAtMs: response.fetchedAtMs,
    },
  };
}

export function applyLiveToAll(journeys: readonly Journey[], response: LiveResponse | null, serviceDate: string): Journey[] {
  return response ? journeys.map((journey) => applyLive(journey, response, serviceDate)) : [...journeys];
}
