import type { PlaceHit } from './places';

/** Greater Sydney: left, top, right, bottom. */
export const GEOCODE_VIEWBOX = '150.2,-33.3,151.7,-34.5';

export interface NominatimRow { lat?: string; lon?: string; name?: string; display_name?: string; category?: string; type?: string }

/** The URL of one address search. `bounded=1` keeps results inside Greater Sydney, where the timetable is. */
export function geocodeUrl(query: string): string {
  return `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&countrycodes=au&viewbox=${GEOCODE_VIEWBOX}&bounded=1&q=${encodeURIComponent(query.trim())}`;
}

/** Rows to places: a row without a usable position or name is dropped, and two rows within 30 m with the same name count once. */
export function parseGeocodeRows(rows: unknown): PlaceHit[] {
  if (!Array.isArray(rows)) return [];
  const out: PlaceHit[] = [];
  for (const raw of rows as NominatimRow[]) {
    const lat = Number(raw?.lat);
    const lon = Number(raw?.lon);
    const parts = (raw?.display_name ?? '').split(', ').filter(Boolean);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
    const name = raw.name?.trim() ? `${raw.name.trim()}, ${parts.slice(1, 3).join(', ')}`.replace(/, $/, '') : parts.slice(0, 3).join(', ');
    if (!name) continue;
    if (out.some((h) => h.name === name && Math.abs(h.lat - lat) < 0.0003 && Math.abs(h.lon - lon) < 0.0003)) continue;
    out.push({ name, lat, lon, modes: [], stopCount: 0 });
  }
  return out;
}

/** Address results that only repeat a stop or station already listed (same name, ignoring case) are left out. */
export function withoutStopRepeats(hits: PlaceHit[], stops: PlaceHit[]): PlaceHit[] {
  const names = new Set(stops.map((s) => s.name.trim().toLowerCase()));
  return hits.filter((h) => !names.has(h.name.trim().toLowerCase()) && !names.has(h.name.split(',')[0]!.trim().toLowerCase()));
}

/**
 * Address and place search through OpenStreetMap's public Nominatim service. The text typed is sent to
 * nominatim.openstreetmap.org, so it only runs when the person asks (button or Enter), never per keystroke,
 * as the service's usage policy requires. Stop and station search stays on the device.
 */
export async function geocode(query: string, signal?: AbortSignal, fetchImpl: typeof fetch = fetch): Promise<PlaceHit[]> {
  const response = await fetchImpl(geocodeUrl(query), { signal, headers: { 'Accept-Language': 'en-AU' } });
  if (!response.ok) throw new Error(`Address search failed (HTTP ${response.status}).`);
  return parseGeocodeRows(await response.json());
}
