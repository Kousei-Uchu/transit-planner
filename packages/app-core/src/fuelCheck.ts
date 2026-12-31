/**
 * Pump prices from NSW FuelCheck (v195): what to ask `/FuelPriceCheck/v1/fuel/prices/nearby` and how to read the answer.
 * The phone does the asking with the driver's own api.nsw key. Built from published examples; not yet run against the real service.
 */
export const FUEL_TYPES = ['U91', 'E10', 'P95', 'P98', 'DL', 'PDL', 'LPG'] as const;
export type FuelType = (typeof FUEL_TYPES)[number];

/** Proposed: how far from the start to look, and how many stations to show. */
export const FUEL_RADIUS_KM = 5, FUEL_SHOWN = 5;

export function fuelRequestBody(at: { lat: number; lon: number }, fuel: FuelType): string {
  return JSON.stringify({
    fueltype: fuel,
    brand: [],
    latitude: at.lat.toFixed(6),
    longitude: at.lon.toFixed(6),
    radius: String(FUEL_RADIUS_KM),
    sortby: 'price',
    sortascending: 'true',
  });
}

export interface FuelStation {
  id: string;
  name: string;
  address: string;
  centsPerLitre: number;
  lat: number;
  lon: number;
  km: number;
  /** As FuelCheck wrote it. */
  updated: string;
}

interface Reply {
  stations?: { code?: string | number; name?: string; address?: string; location?: { latitude?: number; longitude?: number; distance?: number } }[];
  prices?: { stationcode?: string | number; fueltype?: string; price?: number; lastupdated?: string }[];
}

/** The cheapest stations in a reply, cheapest first. Undefined when the reply is not one we understand. */
export function readFuelReply(text: string, fuel: FuelType): FuelStation[] | undefined {
  let reply: Reply;
  try {
    reply = JSON.parse(text) as Reply;
  } catch {
    return undefined;
  }
  if (!Array.isArray(reply?.stations) || !Array.isArray(reply.prices)) return undefined;
  const stations = new Map(reply.stations.map((s) => [String(s.code), s]));
  return reply.prices
    .flatMap((p) => {
      const id = String(p.stationcode), s = stations.get(id), at = s?.location;
      const price = Number(p.price);
      if (!s || p.fueltype !== fuel || !(price > 0) || !Number.isFinite(at?.latitude) || !Number.isFinite(at?.longitude)) return [];
      return [{ id, name: s.name ?? 'Service station', address: s.address ?? '', centsPerLitre: price, lat: at!.latitude!, lon: at!.longitude!, km: Number(at!.distance) || 0, updated: p.lastupdated ?? '' }];
    })
    .sort((a, b) => a.centsPerLitre - b.centsPerLitre || a.km - b.km)
    .slice(0, FUEL_SHOWN);
}
