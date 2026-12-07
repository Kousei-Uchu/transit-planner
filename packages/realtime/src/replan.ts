import type { Journey, JourneyQuery, LiveDisruption } from '@transit/engine';
import { applyLiveToAll } from './apply';
import type { LiveResponse } from './types';

/**
 * The query that plans the rest of a disrupted journey again: from where the traveller would be when the
 * disruption hits, at the live time they would be there, to the original destination.
 * Returns undefined when the journey has no disruption.
 */
export function replanQueryFor(journey: Journey, serviceDate: string): { query: JourneyQuery; disruption: LiveDisruption } | undefined {
  const disruption = journey.live?.disruption;
  if (!disruption) return undefined;
  const last = journey.legs[journey.legs.length - 1];
  if (!last) return undefined;
  const { from } = disruption;
  const query: JourneyQuery = {
    origin: { lat: from.lat, lon: from.lon, name: from.name },
    destination: { lat: last.to.lat, lon: last.to.lon, name: last.to.name },
    date: serviceDate.includes('-') ? serviceDate : `${serviceDate.slice(0, 4)}-${serviceDate.slice(4, 6)}-${serviceDate.slice(6, 8)}`,
    departAt: disruption.readyAtSec,
  };
  return { query, disruption };
}

/** Later data wins for a trip both responses know about. The newer feed statuses and time are kept. */
export function mergeLive(base: LiveResponse | null, extra: LiveResponse | null): LiveResponse | null {
  if (!base) return extra;
  if (!extra) return base;
  const [older, newer] = extra.fetchedAtMs >= base.fetchedAtMs ? [base, extra] : [extra, base];
  const feeds = [...newer.feeds, ...older.feeds.filter((f) => !newer.feeds.some((g) => g.id === f.id))];
  return { v: 1, fetchedAtMs: newer.fetchedAtMs, feeds, trips: { ...older.trips, ...newer.trips } };
}

export interface ReplanOptions {
  journey: Journey;
  serviceDate: string;
  /** The live data the disrupted journey was judged against. */
  response: LiveResponse | null;
  /** Runs the planner. Receives the query with the live overlay already set. */
  plan: (query: JourneyQuery) => Promise<Journey[]> | Journey[];
  /** Asks for live data on these journeys' trips. May return null (nothing to ask) or throw (then timetable times are used). */
  fetchLive: (journeys: Journey[]) => Promise<LiveResponse | null>;
  /** Planning rounds. After each, live data for the new trips is fetched and the search repeated if it found more. Default 2. */
  maxPasses?: number;
}

export interface ReplanResult {
  disruption: LiveDisruption;
  query: JourneyQuery;
  /** Alternatives with live times applied, best live arrival first. */
  journeys: Journey[];
  /** Everything known after the last fetch; use it for later refreshes. */
  response: LiveResponse | null;
  passes: number;
}

/**
 * Finds alternatives for a disrupted journey. The first pass plans around what is already known (the cancelled run,
 * delays on the old trips). The alternatives use trips nobody has asked the feed about yet, so each pass fetches
 * live data for them and plans again if that changed anything, up to `maxPasses`.
 */
export async function replanDisrupted(options: ReplanOptions): Promise<ReplanResult | undefined> {
  const built = replanQueryFor(options.journey, options.serviceDate);
  if (!built) return undefined;
  let response = options.response;
  let journeys: Journey[] = [];
  let passes = 0;
  const maxPasses = Math.max(1, options.maxPasses ?? 2);
  let previousKey = '';
  for (; passes < maxPasses; ) {
    passes += 1;
    const found = await options.plan({ ...built.query, ...(response ? { live: response.trips } : {}) });
    journeys = found;
    const key = found.map((j) => j.legs.map((l) => (l.kind === 'transit' ? l.tripId : '-')).join('>')).join('|');
    if (key === previousKey) break;
    previousKey = key;
    let extra: LiveResponse | null = null;
    try {
      extra = await options.fetchLive(found);
    } catch {
      extra = null;
    }
    if (!extra) break;
    response = mergeLive(response, extra);
    if (passes >= maxPasses) break;
  }
  const shown = applyLiveToAll(journeys, response, built.query.date).sort(
    (a, b) => (a.live && a.live.coverage !== 'none' ? a.live.arriveSec : a.arriveSec) - (b.live && b.live.coverage !== 'none' ? b.live.arriveSec : b.arriveSec) || a.transfers - b.transfers,
  );
  return { disruption: built.disruption, query: built.query, journeys: shown, response, passes };
}
