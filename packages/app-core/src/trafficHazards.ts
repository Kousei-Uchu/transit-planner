/**
 * Live Traffic NSW hazards along a driving route (M10d; docs/road-navigation.md section 5). Pure logic: the GeoJSON of
 * one hazard file goes in. Format from TfNSW's developer guide v1.9 (November 2023), not yet checked on a real feed.
 * The guide says coordinates are latitude first; every example in it is longitude first, so that is what is read.
 */
export interface TrafficHazard {
  id: number;
  title: string;
  category: string;
  /** [lat, lon] */
  at: [number, number];
  /** Stretches of road the hazard covers, as [lat, lon] points. */
  lines: [number, number][][];
  /** A road is reported fully closed (not only some lanes). */
  closed: boolean;
  lanes: string[];
  speedLimitKmh?: number;
  delayMin?: number;
  startMs?: number;
  endMs?: number;
  ended: boolean;
  impacting: boolean;
  /** Planned works with set hours, which are free text and not interpreted. */
  hoursVary: boolean;
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' ? (v as Obj) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const text = (v: unknown): string => (typeof v === 'string' && v.trim() !== 'null' ? v.trim() : '');
const positive = (v: unknown): number | undefined => (typeof v === 'number' && v > 0 ? v : undefined);

/** Google's encoded polyline format, five decimal places. */
export function decodePolyline(coords: string): [number, number][] {
  const out: [number, number][] = [];
  let i = 0;
  let lat = 0;
  let lon = 0;
  const next = (): number => {
    let result = 0;
    let shift = 0;
    let byte: number;
    do {
      byte = coords.charCodeAt(i++) - 63;
      result |= (byte & 31) << shift;
      shift += 5;
    } while (byte >= 32);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (i < coords.length) {
    lat += next();
    lon += next();
    out.push([lat / 1e5, lon / 1e5]);
  }
  return out;
}

export function parseHazards(json: unknown): TrafficHazard[] {
  return list(obj(json).features).flatMap((feature) => {
    const f = obj(feature);
    const p = obj(f.properties);
    const [lon, lat] = list(obj(f.geometry).coordinates);
    if (typeof f.id !== 'number' || typeof lat !== 'number' || typeof lon !== 'number' || Math.abs(lat) > 90) return [];
    const roads = list(p.roads).map(obj);
    const impacts = roads.flatMap((r) =>
      list(r.impactedLanes).map((l) => ({ street: text(r.mainStreet), ...obj(l) }) as Obj & { street: string }),
    );
    const speed = positive(p.speedLimit);
    const delay = positive(p.expectedDelay);
    return [
      {
        id: f.id,
        title: text(p.headline) || [text(p.displayName), text(roads[0]?.mainStreet), text(roads[0]?.suburb)].filter(Boolean).join(', '),
        category: text(p.mainCategory),
        at: [lat, lon] as [number, number],
        lines: list(p.encodedPolylines).map((e) => decodePolyline(text(obj(e).coords))).filter((l) => l.length > 1),
        closed: impacts.some((l) => text(l.extent).toLowerCase() === 'closed'),
        lanes: impacts.map((l) => [l.street, text(l.affectedDirection), text(l.description), text(l.extent)].filter(Boolean).join(', ')),
        ...(speed ? { speedLimitKmh: speed } : {}),
        ...(delay ? { delayMin: delay } : {}),
        ...(typeof p.start === 'number' ? { startMs: p.start } : {}),
        ...(typeof p.end === 'number' ? { endMs: p.end } : {}),
        ended: p.ended === true,
        impacting: p.impactingNetwork !== false,
        hoursVary: list(p.periods).length > 0,
      },
    ];
  });
}

/** Metres from a point to a segment, flat-earth, good to a few metres at these distances. */
function toSegmentM(p: [number, number], a: [number, number], b: [number, number]): number {
  const ky = 111_320;
  const kx = ky * Math.cos((p[0] * Math.PI) / 180);
  const ax = (a[1] - p[1]) * kx;
  const ay = (a[0] - p[0]) * ky;
  const dx = (b[1] - a[1]) * kx;
  const dy = (b[0] - a[0]) * ky;
  const t = dx || dy ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy))) : 0;
  return Math.hypot(ax + t * dx, ay + t * dy);
}

/**
 * Hazards in force at `nowMs` within `maxM` of the route. The feed's direction of travel is not matched, so a hazard
 * on the other carriageway is included.
 */
export function hazardsOnRoute(
  hazards: readonly TrafficHazard[],
  route: readonly [number, number][],
  nowMs: number,
  maxM = 50,
): TrafficHazard[] {
  // Route segments by grid square, so a statewide file is not compared with every segment of a long route.
  const SQUARE = 0.01;
  const margin = maxM / 90_000; // degrees, generous for both directions at NSW latitudes
  const squares = new Map<string, number[]>();
  for (let i = 0; i + 1 < route.length; i++) {
    const a = route[i]!, b = route[i + 1]!;
    for (let y = Math.floor((Math.min(a[0], b[0]) - margin) / SQUARE); y <= Math.floor((Math.max(a[0], b[0]) + margin) / SQUARE); y++) {
      for (let x = Math.floor((Math.min(a[1], b[1]) - margin) / SQUARE); x <= Math.floor((Math.max(a[1], b[1]) + margin) / SQUARE); x++) {
        const key = `${y},${x}`;
        const held = squares.get(key);
        if (held) held.push(i);
        else squares.set(key, [i]);
      }
    }
  }
  const near = (p: [number, number]): boolean =>
    (squares.get(`${Math.floor(p[0] / SQUARE)},${Math.floor(p[1] / SQUARE)}`) ?? []).some((i) => toSegmentM(p, route[i]!, route[i + 1]!) <= maxM);
  return hazards.filter(
    (h) =>
      !h.ended &&
      h.impacting &&
      (h.startMs === undefined || h.startMs <= nowMs) &&
      (h.endMs === undefined || h.endMs >= nowMs) &&
      (near(h.at) || h.lines.some((line) => line.some(near))),
  );
}

export interface DriveEta {
  seconds: number;
  /** Shown with every arrival time, so it never looks better informed than it is. */
  basis: string;
}

/** Posted-speed time plus delays the feed reports. There is no source of historical road speeds. */
export function driveEta(postedSeconds: number, onRoute: readonly TrafficHazard[] | undefined): DriveEta {
  if (!onRoute) return { seconds: postedSeconds, basis: 'Based on posted speeds. Live traffic not available.' };
  // Works with set hours may not be on now, so they add no time and claim no closure.
  const current = onRoute.filter((h) => !h.hoursVary);
  const delay = current.reduce((sum, h) => sum + (h.delayMin ?? 0) * 60, 0);
  const closed = current.some((h) => h.closed) ? ' A road on this route is reported closed.' : '';
  const basis = delay
    ? 'Based on posted speeds and reported delays.'
    : onRoute.length
      ? 'Based on posted speeds. Hazards reported, with no delay figure.'
      : 'Based on posted speeds. No hazards reported on the route.';
  return { seconds: postedSeconds + delay, basis: basis + closed };
}
