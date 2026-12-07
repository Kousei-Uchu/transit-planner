import type { LiveOverlay, LiveTripUpdate, Pattern, PatternTrip, Seconds, TimetableStop } from './types';

/** Marks a position a vehicle will not serve. Larger than any real time, so it is never boarded or alighted at. */
export const NEVER: Seconds = 0x7fffffff;

/** Compiled ids look like `sydneytrains:1234`; realtime feeds use the bare id. */
export function realtimeId(id: string): string {
  const i = id.indexOf(':');
  return i >= 0 ? id.slice(i + 1) : id;
}

/**
 * Delays at every position of a trip, following GTFS-realtime: a delay reported at a stop carries on to the
 * following stops until the next report. The feed lists only the stops still ahead of the vehicle, so positions
 * before the first listed stop take the trip-level delay, or else the first delay the feed does give (an estimate).
 * Positions are matched to the feed's list in order, so a stop that appears twice in a pattern is handled.
 */
export function perPositionDelays(
  update: LiveTripUpdate,
  stopIds: readonly string[],
): { arr: number[]; dep: number[]; skipped: boolean[] } {
  const list = update.stops;
  let carry: number | undefined = update.delay;
  if (carry === undefined) {
    for (const entry of list) {
      const known = entry[1] ?? entry[2];
      if (known !== null && known !== undefined) {
        carry = known;
        break;
      }
    }
  }
  let current = carry ?? 0;
  const arr: number[] = [];
  const dep: number[] = [];
  const skipped: boolean[] = [];
  let pointer = 0;
  for (const id of stopIds) {
    let hit = -1;
    for (let j = pointer; j < list.length; j++) {
      if ((list[j] as LiveTripUpdate['stops'][number])[0] === id) {
        hit = j;
        break;
      }
    }
    if (hit < 0) {
      arr.push(current);
      dep.push(current);
      skipped.push(false);
      continue;
    }
    pointer = hit + 1;
    const [, a, d, flag] = list[hit] as LiveTripUpdate['stops'][number];
    const arrival = a ?? d ?? current;
    const departure = d ?? a ?? current;
    arr.push(arrival);
    dep.push(departure);
    skipped.push(flag === 1);
    if ((d ?? a) !== null && (d ?? a) !== undefined) current = (d ?? a) as number;
  }
  return { arr, dep, skipped };
}

/**
 * The trip as it will really run: delayed times, skipped stops made unusable, a cancelled run made inactive
 * (service index -1 matches no calendar). Departures are never moved earlier than the timetable, because a
 * vehicle running early still waits, and a traveller cannot count on catching it early.
 */
export function adjustedTrip(trip: PatternTrip, update: LiveTripUpdate, stopIds: readonly string[]): PatternTrip {
  if (update.cancelled) return { ...trip, serviceIndex: -1 };
  const delays = perPositionDelays(update, stopIds);
  const arr = trip.arr.map((t, i) => (delays.skipped[i] ? NEVER : t + (delays.arr[i] as number)));
  const dep = trip.dep.map((t, i) => (delays.skipped[i] ? NEVER : t + Math.max(0, delays.dep[i] as number)));
  return { ...trip, arr, dep };
}

/**
 * Locates trips by realtime id. Built once, on first use, because most searches carry no live data.
 * Value is `patternIndex * 2^20 + tripIndex`, or a list of those when two feeds share an id.
 */
export function buildTripLocator(patterns: readonly Pattern[]): Map<string, number | number[]> {
  const map = new Map<string, number | number[]>();
  patterns.forEach((pattern, patternIndex) => {
    pattern.trips.forEach((trip, tripIndex) => {
      const key = realtimeId(trip.tripId);
      const code = patternIndex * 1048576 + tripIndex;
      const known = map.get(key);
      if (known === undefined) map.set(key, code);
      else if (typeof known === 'number') map.set(key, [known, code]);
      else known.push(code);
    });
  });
  return map;
}

/**
 * Copies of the patterns that have live updates, with those trips replaced. Trip indices are unchanged, so a
 * label that names a trip index means the same trip in the copy and in the timetable.
 */
export function buildShadowPatterns(
  overlay: LiveOverlay,
  serviceDate: string,
  patterns: readonly Pattern[],
  stops: readonly TimetableStop[],
  locator: Map<string, number | number[]>,
  /**
   * Skip updates that do not name `serviceDate` as their start. Used for runs of the previous service day, where an
   * update with no start date could just as well belong to today's run of the same trip id.
   */
  requireStart = false,
): Map<number, Pattern> | undefined {
  const dateKey = serviceDate.replace(/-/g, '');
  const shadow = new Map<number, Pattern>();
  for (const [id, update] of Object.entries(overlay)) {
    if (requireStart ? update.start !== dateKey : update.start !== undefined && update.start !== dateKey) continue;
    const found = locator.get(id);
    if (found === undefined) continue;
    for (const code of typeof found === 'number' ? [found] : found) {
      const patternIndex = Math.floor(code / 1048576);
      const tripIndex = code % 1048576;
      let copy = shadow.get(patternIndex);
      const original = patterns[patternIndex] as Pattern;
      if (!copy) {
        copy = { ...original, trips: original.trips.slice() };
        shadow.set(patternIndex, copy);
      }
      const stopIds = original.stops.map((s) => realtimeId((stops[s] as TimetableStop).id));
      copy.trips[tripIndex] = adjustedTrip(original.trips[tripIndex] as PatternTrip, update, stopIds);
    }
  }
  return shadow.size > 0 ? shadow : undefined;
}
