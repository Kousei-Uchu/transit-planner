/**
 * The toll price of a drive, from TfNSW's Toll Calculator match call. On 29 December 2026 its replies for two southbound harbour
 * crossings had no Harbour Bridge or Tunnel toll, so that one is added here when the reply lacks it.
 */
import { NSW_PUBLIC_HOLIDAYS } from '../../fares/src/tables';
import { encodePolyline } from './polyline';

type Point = { lat: number; lon: number };

export interface DriveToll {
  minCents: number;
  maxCents: number;
  harbour: 'none' | 'in-reply' | 'added' | 'unknown';
  /** TfNSW matched the route poorly, so the price may be for other roads. */
  unsure: boolean;
}

/** The body to POST to /v2/roads/toll_calc/match, as a car. */
export function tollMatchBody(points: readonly Point[], departureTime: string): string {
  return JSON.stringify({ polyline: encodePolyline(points), vehicleClass: 'A', departureTime });
}

/** A southbound pass over the middle of the harbour: the bridge or the tunnel. */
function crossesHarbourSouth(points: readonly Point[]): boolean {
  const LAT = -33.852;
  return points.some((p, i) => {
    const next = points[i + 1];
    return next !== undefined && p.lat > LAT && next.lat <= LAT && p.lon > 151.205 && p.lon < 151.222;
  });
}

/** Cars, at the local Sydney time. Undefined outside the dates these prices are for (July 2026 to June 2027). */
function harbourCents(date: string, minutes: number): number | undefined {
  if (date < '2026-07-01' || date > '2027-06-30') return undefined;
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  if (day === 0 || day === 6 || NSW_PUBLIC_HOLIDAYS.has(date)) return minutes >= 480 && minutes < 1200 ? 341 : 285;
  if ((minutes >= 390 && minutes < 570) || (minutes >= 960 && minutes < 1140)) return 455;
  return minutes >= 570 && minutes < 960 ? 341 : 285;
}

/** `reply` is the response text; `date` (YYYY-MM-DD) and `minutes` are Sydney time. Undefined when the reply holds no price. */
export function readDriveToll(reply: string, points: readonly Point[], date: string, minutes: number): DriveToll | undefined {
  let body: any;
  try {
    body = JSON.parse(reply);
  } catch {
    return undefined;
  }
  const match = body?.match ?? body;
  if (typeof match?.minChargeInCents !== 'number' || typeof match.maxChargeInCents !== 'number') return undefined;
  let minCents: number = match.minChargeInCents, maxCents: number = match.maxChargeInCents;
  let harbour: DriveToll['harbour'] = 'none';
  if (crossesHarbourSouth(points)) {
    const listed = /harbour (bridge|tunnel)/i.test(JSON.stringify(match.tollsCharged ?? []));
    const cents = harbourCents(date, minutes);
    harbour = listed ? 'in-reply' : cents === undefined ? 'unknown' : 'added';
    if (harbour === 'added') {
      minCents += cents!;
      maxCents += cents!;
    }
  }
  return { minCents, maxCents, harbour, unsure: !(match.confidence >= 0.9) };
}
