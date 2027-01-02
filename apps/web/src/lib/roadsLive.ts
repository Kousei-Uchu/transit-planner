/** Toll prices and Park&Ride through the proxy (v206). Off unless VITE_ROADS_URL is set, e.g. https://your-proxy.vercel.app/api */
export const ROADS_URL = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_ROADS_URL;

async function text(path: string, body?: string): Promise<string> {
  const r = await fetch(`${ROADS_URL}${path}`, body === undefined ? undefined : { method: 'POST', headers: { 'content-type': 'application/json' }, body });
  if (!r.ok) throw Object.assign(new Error(r.status === 429 ? 'Too many requests. Try again in a few minutes.' : `The proxy answered HTTP ${r.status}.`), { status: r.status });
  return r.text();
}

export const tollMatch = (body: string): Promise<string> => text('/toll', body);

type Places = Record<string, [number, number] | null>;
const KEY = 'carParkPlaces';
function known(): Places {
  try {
    return (JSON.parse(localStorage.getItem(KEY) ?? '{}') as Places) ?? {};
  } catch {
    return {};
  }
}

/**
 * The replies for car parks that may be near `to`. The feed gives a position only with each car park's own reply, so
 * positions are remembered and later searches ask only about the near ones, as the iPhone does. `null` is one that has gone.
 */
export async function carParkReplies(to: { lat: number; lon: number }): Promise<{ replies: string[]; missed: number }> {
  const ids = Object.keys(JSON.parse(await text('/carpark')) as Record<string, string>).sort();
  const places = known();
  const near = (id: string): boolean => {
    if (!(id in places)) return true;
    const at = places[id];
    return !!at && Math.hypot((at[0] - to.lat) * 111_320, (at[1] - to.lon) * 111_320 * Math.cos((to.lat * Math.PI) / 180)) <= 1600;
  };
  const replies: string[] = [];
  let missed = 0;
  for (const id of ids.filter(near)) {
    // The service limits how fast it is asked.
    await new Promise((r) => setTimeout(r, 250));
    try {
      replies.push(await text(`/carpark?facility=${encodeURIComponent(id)}`));
    } catch (e) {
      const status = (e as { status?: number }).status;
      if (status === 429) throw e;
      if (status === 404) places[id] = null;
      else missed++;
    }
  }
  remember(places);
  return { replies, missed };
}

export function remember(places: Places): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...known(), ...places }));
  } catch {
    // Private browsing: the next search asks about them all again.
  }
}
