import type { PlaceHit } from './places';

/** Greater Sydney: left, top, right, bottom. */
const VIEWBOX = '150.2,-33.3,151.7,-34.5';

/**
 * Address and place search through OpenStreetMap's public Nominatim service. The text typed is sent to
 * nominatim.openstreetmap.org, so it only runs when the person asks (button or Enter), never per keystroke,
 * as the service's usage policy requires. Stop and station search stays on the device.
 */
export async function geocode(query: string, signal?: AbortSignal): Promise<PlaceHit[]> {
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&countrycodes=au&viewbox=${VIEWBOX}&bounded=1&q=${encodeURIComponent(query)}`;
  const response = await fetch(url, { signal, headers: { 'Accept-Language': 'en-AU' } });
  if (!response.ok) throw new Error(`Address search failed (HTTP ${response.status}).`);
  const rows = (await response.json()) as { lat: string; lon: string; name?: string; display_name: string }[];
  return rows.map((row) => ({
    name: row.name ? `${row.name}, ${row.display_name.split(', ').slice(1, 3).join(', ')}` : row.display_name.split(', ').slice(0, 3).join(', '),
    lat: Number(row.lat),
    lon: Number(row.lon),
    modes: [],
    stopCount: 0,
  }));
}
