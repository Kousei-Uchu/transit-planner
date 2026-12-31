/**
 * Roads a driving route must not use (v198): reported closures, and the parks a learner may not drive in.
 */
import type { CompactRoadGraph } from './compactRoad';
import type { OsmData } from './roadGraph';

/** A closure as [lat, lon] points: a stretch of road, or one point. */
export type Closure = readonly (readonly [number, number])[];

/** How near a road must be to a closure to be taken as closed. Proposed. */
export const CLOSURE_METRES = 20;
/** A road crossing a closed stretch (or passing over it) is left open when it differs by more than this. Proposed. */
const PARALLEL_DEGREES = 30;

/**
 * One byte per edge, 1 where it is closed. The hazard feed's direction of travel is not matched, so both directions close.
 */
export function closedEdges(g: CompactRoadGraph, closures: readonly Closure[]): Uint8Array {
  const out = new Uint8Array(g.edgeTo.length);
  const pieces = closures.flatMap((c) => (c.length === 1 ? [[c[0]!, c[0]!]] : c.slice(1).map((p, i) => [c[i]!, p])));
  if (pieces.length === 0) return out;
  const ky = 111_320;
  const kx = ky * Math.cos((pieces[0]![0]![0] * Math.PI) / 180);
  // Flat metres. `boxes` skips the true distance for the millions of edges nowhere near a closure.
  const segments = pieces.map(([a, b]) => ({ ax: a![1] * kx, ay: a![0] * ky, bx: b![1] * kx, by: b![0] * ky }));
  const reach = 500; // half the longest road segment expected between two map nodes
  const boxes = segments.map((s) => ({
    x0: Math.min(s.ax, s.bx) - reach, x1: Math.max(s.ax, s.bx) + reach, y0: Math.min(s.ay, s.by) - reach, y1: Math.max(s.ay, s.by) + reach,
  }));
  const distance = (px: number, py: number, ax: number, ay: number, bx: number, by: number): number => {
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
    return Math.hypot(px - ax - t * dx, py - ay - t * dy);
  };
  for (let from = 0; from < g.latE7.length; from++) {
    const x = (g.lonE7[from]! / 1e7) * kx, y = (g.latE7[from]! / 1e7) * ky;
    if (!boxes.some((b) => x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1)) continue;
    for (let e = g.firstEdge[from]!; e < g.firstEdge[from + 1]!; e++) {
      const to = g.edgeTo[e]!;
      const x2 = (g.lonE7[to]! / 1e7) * kx, y2 = (g.latE7[to]! / 1e7) * ky;
      const closed = segments.some((s) => {
        const point = s.ax === s.bx && s.ay === s.by;
        if (point) return distance(s.ax, s.ay, x, y, x2, y2) <= CLOSURE_METRES;
        if (distance((x + x2) / 2, (y + y2) / 2, s.ax, s.ay, s.bx, s.by) > CLOSURE_METRES) return false;
        const turn = Math.abs(Math.atan2(y2 - y, x2 - x) - Math.atan2(s.by - s.ay, s.bx - s.ax)) % Math.PI;
        return (Math.min(turn, Math.PI - turn) * 180) / Math.PI <= PARALLEL_DEGREES;
      });
      if (closed) out[e] = 1;
    }
  }
  return out;
}

/** The outline of a park: every segment of its outer boundary, in any order. */
export interface ParkOutline {
  name: string;
  segments: [[number, number], [number, number]][];
}

/** Even-odd rule, which works on unordered segments as long as together they close. Points are [lat, lon]. */
function inside(lat: number, lon: number, park: ParkOutline): boolean {
  let odd = false;
  for (const [a, b] of park.segments) {
    if (a[0] > lat !== b[0] > lat && lon < a[1] + ((lat - a[0]) / (b[0] - a[0])) * (b[1] - a[1])) odd = !odd;
  }
  return odd;
}

/**
 * Marks every way that lies wholly inside one of the parks with `learner_ban=yes`. A road that only crosses or edges a
 * park keeps some node outside, and stays open.
 */
export function tagBannedWays(data: OsmData, parks: readonly ParkOutline[]): { data: OsmData; tagged: number } {
  const nodes = new Map(data.nodes.map((n) => [n.id, n]));
  let tagged = 0;
  const ways = data.ways.map((w) => {
    const points = w.nodes.map((id) => nodes.get(id)).filter((n) => n !== undefined);
    if (!w.tags.highway || points.length === 0 || !parks.some((p) => points.every((n) => inside(n.lat, n.lon, p)))) return w;
    tagged++;
    return { ...w, tags: { ...w.tags, learner_ban: 'yes' } };
  });
  return { data: { ...data, ways }, tagged };
}

/** Reads Overpass `out geom` JSON: parks as closed ways, or relations with outer (and inner) member ways. */
export function parseParks(json: unknown): ParkOutline[] {
  type Geometry = { lat: number; lon: number }[];
  const elements = (json as { elements?: { tags?: { name?: string }; geometry?: Geometry; members?: { geometry?: Geometry }[] }[] }).elements ?? [];
  return elements.flatMap((el) => {
    const lines = el.geometry ? [el.geometry] : (el.members ?? []).flatMap((m) => (m.geometry ? [m.geometry] : []));
    const segments = lines.flatMap((line) =>
      line.slice(1).map((p, i): [[number, number], [number, number]] => [[line[i]!.lat, line[i]!.lon], [p.lat, p.lon]]),
    );
    return segments.length > 2 ? [{ name: el.tags?.name ?? 'park', segments }] : [];
  });
}
