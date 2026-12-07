/**
 * Helpers for the TfNSW Trip Planner API (/v1/tp/trip, rapidJSON output).
 * Kept free of network code so they can be unit tested.
 */

export interface TpLeg {
  /** Route label such as "T2", "M1", "160X", or "walk". */
  label: string;
  isWalk: boolean;
  departSec: number;
  arriveSec: number;
  fromName: string;
  toName: string;
}

export interface TpJourney {
  legs: TpLeg[];
  departSec: number;
  arriveSec: number;
}

const sydneyParts = new Intl.DateTimeFormat('en-AU', {
  timeZone: 'Australia/Sydney',
  hour12: false,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

/** Converts an ISO UTC timestamp to seconds since local (Sydney) midnight of the given YYYY-MM-DD day. */
export function isoToLocalSeconds(iso: string, serviceDate: string): number {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) throw new Error(`Unreadable time "${iso}"`);
  const parts: Record<string, string> = {};
  for (const part of sydneyParts.formatToParts(date)) parts[part.type] = part.value;
  const hour = Number(parts.hour) % 24;
  let seconds = hour * 3600 + Number(parts.minute) * 60 + Number(parts.second);
  const localDate = `${parts.year}-${parts.month}-${parts.day}`;
  if (localDate > serviceDate) seconds += 86400; // after midnight, still the same service day
  if (localDate < serviceDate) seconds -= 86400;
  return seconds;
}

interface RawLocation {
  name?: string;
  disassembledName?: string;
  departureTimePlanned?: string;
  arrivalTimePlanned?: string;
}

interface RawLeg {
  origin?: RawLocation;
  destination?: RawLocation;
  transportation?: { disassembledName?: string; number?: string; name?: string; product?: { class?: number } };
  footPathInfo?: unknown;
}

/**
 * Extracts journeys from a rapidJSON trip response. Uses planned (timetable) times, not
 * real-time estimates, so the comparison is against our scheduled timetable.
 * Walk legs have transportation product class 99 (footpath) or 100 (walk), or no route name.
 */
export function parseTripResponse(json: unknown, serviceDate: string): TpJourney[] {
  const journeys = (json as { journeys?: { legs?: RawLeg[] }[] }).journeys;
  if (!Array.isArray(journeys)) return [];
  const result: TpJourney[] = [];
  for (const journey of journeys) {
    const legs: TpLeg[] = [];
    for (const raw of journey.legs ?? []) {
      const depart = raw.origin?.departureTimePlanned;
      const arrive = raw.destination?.arrivalTimePlanned;
      if (!depart || !arrive) continue;
      const productClass = raw.transportation?.product?.class;
      const label = raw.transportation?.disassembledName ?? raw.transportation?.number ?? '';
      const isWalk = productClass === 99 || productClass === 100 || label === '';
      legs.push({
        label: isWalk ? 'walk' : label,
        isWalk,
        departSec: isoToLocalSeconds(depart, serviceDate),
        arriveSec: isoToLocalSeconds(arrive, serviceDate),
        fromName: raw.origin?.name ?? raw.origin?.disassembledName ?? '',
        toName: raw.destination?.name ?? raw.destination?.disassembledName ?? '',
      });
    }
    if (legs.length === 0) continue;
    result.push({ legs, departSec: legs[0]!.departSec, arriveSec: legs[legs.length - 1]!.arriveSec });
  }
  return result;
}

/** Builds the /v1/tp/trip query. Note TfNSW wants longitude first in coordinates. */
export function tripUrl(
  base: string,
  origin: { lat: number; lon: number; stopId?: string },
  destination: { lat: number; lon: number; stopId?: string },
  serviceDate: string,
  departSec: number,
  byStopId = false,
): string {
  const hh = String(Math.floor(departSec / 3600) % 24).padStart(2, '0');
  const mm = String(Math.floor((departSec % 3600) / 60)).padStart(2, '0');
  const coord = (p: { lat: number; lon: number }) => `${p.lon.toFixed(6)}:${p.lat.toFixed(6)}:EPSG:4326`;
  // Our ids look like "complete:200060": drop the feed prefix to get the TfNSW stop id.
  const rawId = (p: { stopId?: string }) => (p.stopId ?? '').replace(/^[^:]*:/, '');
  const useStop = byStopId && rawId(origin) !== '' && rawId(destination) !== '';
  const query = new URLSearchParams({
    outputFormat: 'rapidJSON',
    coordOutputFormat: 'EPSG:4326',
    depArrMacro: 'dep',
    itdDate: serviceDate.replaceAll('-', ''),
    itdTime: `${hh}${mm}`,
    type_origin: useStop ? 'stop' : 'coord',
    name_origin: useStop ? rawId(origin) : coord(origin),
    type_destination: useStop ? 'stop' : 'coord',
    name_destination: useStop ? rawId(destination) : coord(destination),
    calcNumberOfTrips: '4',
    TfNSWTR: 'true',
    version: '10.2.1.42',
  });
  return `${base.replace(/\/$/, '')}/trip?${query.toString()}`;
}
