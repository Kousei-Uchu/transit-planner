/**
 * Park and walk, first part (M10f; docs/road-navigation.md section 7): TfNSW Park&Ride car parks and the list to
 * choose from. The field names (`spots`, `occupancy.total`, `location`, `MessageDate`) are as other developers use
 * them, NOT checked against TfNSW's documentation or a real reply. The feed has no prices or opening hours.
 */
export interface CarPark {
  id: string;
  name: string;
  suburb: string;
  lat: number;
  lon: number;
  spaces?: number;
  free?: number;
  /** The feed's own time text for the count. */
  checked?: string;
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' ? (v as Obj) : {});
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
/** The feed sends numbers as text. */
const num = (v: unknown): number | undefined => {
  const n = typeof v === 'number' ? v : text(v) ? Number(v) : NaN;
  return Number.isFinite(n) ? n : undefined;
};

export function parseCarPark(json: unknown): CarPark | undefined {
  const j = obj(json);
  const where = obj(j.location);
  const lat = num(where.latitude);
  const lon = num(where.longitude);
  const id = text(j.facility_id);
  if (!id || lat === undefined || lon === undefined) return undefined;
  const spaces = num(j.spots);
  const taken = num(obj(j.occupancy).total);
  const free = spaces !== undefined && taken !== undefined ? Math.max(0, spaces - taken) : undefined;
  return {
    id,
    name: text(j.facility_name) || `Car park ${id}`,
    suburb: text(where.suburb),
    lat,
    lon,
    ...(spaces !== undefined ? { spaces } : {}),
    ...(free !== undefined ? { free } : {}),
    ...(text(j.MessageDate) ? { checked: text(j.MessageDate) } : {}),
  };
}

export interface ParkingOption extends CarPark {
  straightM: number;
  /** A rough figure until a walking route is asked for. */
  walkMin: number;
  status: string;
}

function metres(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const ky = 111_320;
  return Math.hypot((bLat - aLat) * ky, (bLon - aLon) * ky * Math.cos((aLat * Math.PI) / 180));
}

/** Car parks within reach of a place, nearest first. Full ones stay listed; the traveller chooses. */
export function parkingOptions(parks: readonly CarPark[], to: { lat: number; lon: number }, maxM = 1500): ParkingOption[] {
  return parks
    .map((p) => {
      const straightM = Math.round(metres(to.lat, to.lon, p.lat, p.lon));
      const status =
        p.free === undefined ? 'Spaces not known' : p.free === 0 ? 'Full' : `${p.free} spaces free`;
      // 1.3 times the straight line, at 1.3 m/s.
      return { ...p, straightM, walkMin: Math.max(1, Math.round(straightM / 60)), status };
    })
    .filter((p) => p.straightM <= maxM)
    .sort((a, b) => a.straightM - b.straightM);
}
