/**
 * Cycling routes on the compact road graph (v188; docs/cycling.md). The graph is built with `buildCompactRoadGraph(data, 'cycle')`
 * into its own file, because it holds cycleways and paths that the driving file leaves out. Costs are `cycleLeg`'s proposed
 * figures. Hills are counted when the file has node heights (v192, `addHeights`); bridges and tunnels are taken as level.
 */
import type { CompactRoadGraph, CompactRoute } from './compactRoad';
import { cycleLeg, DEFAULT_CYCLE_PROFILE, PUSH_MPS, type CycleLeg, type CycleProfile } from './cycling';
import { haversine, ruleAllows } from './roadGraph';

const E7 = 1e7;

/** Surfaces that are not sealed. */
const UNPAVED = new Set(['unpaved', 'gravel', 'fine_gravel', 'compacted', 'dirt', 'earth', 'ground', 'sand', 'mud', 'grass', 'woodchips', 'pebblestone', 'rock']);
export type Surface = 'paved' | 'unpaved' | 'unknown';
/** What the map says. With no surface recorded, roads and footpaths are taken as sealed; paths, tracks and cycleways are not guessed. */
export function surfaceOf(tags: Readonly<Record<string, string>>): Surface {
  if (tags.surface) return UNPAVED.has(tags.surface) ? 'unpaved' : 'paved';
  return /^(path|track|cycleway)$/.test(tags.highway ?? '') ? 'unknown' : 'paved';
}
/** Proposed: what unsealed and unrecorded surfaces cost when the rider asks to avoid them. */
export const UNPAVED_FACTOR = 4;
export const UNKNOWN_SURFACE_FACTOR = 1.5;

export interface CycleOptions extends CycleProfile {
  avoidUnpaved?: boolean;
}

/** Proposed: heights are evened out with neighbours closer than this. */
const SMOOTH_M = 60;

/** Sets each node's height from `heightM`, then evens out the noise of a 30 m surface model by averaging with its neighbours. */
export function addHeights(g: CompactRoadGraph, heightM: (lat: number, lon: number) => number | undefined): number {
  const n = g.latE7.length;
  let h = new Float64Array(n);
  const known = new Uint8Array(n);
  let found = 0;
  for (let i = 0; i < n; i++) {
    const v = heightM(g.latE7[i]! / E7, g.lonE7[i]! / E7);
    if (v !== undefined) { h[i] = v; known[i] = 1; found++; }
  }
  for (let pass = 0; pass < 3; pass++) {
    const next = h.slice();
    for (let i = 0; i < n; i++) {
      let sum = 2 * h[i]!, weight = 2;
      for (let e = g.firstEdge[i]!; e < g.firstEdge[i + 1]!; e++) {
        // Only close neighbours: a height far along a long straight piece says nothing about this spot.
        const w = 1 - g.edgeMetres[e]! / SMOOTH_M;
        if (w > 0 && known[g.edgeTo[e]!]) { sum += w * h[g.edgeTo[e]!]!; weight += w; }
      }
      if (known[i]) next[i] = sum / weight;
    }
    h = next;
  }
  g.heightDm = Int16Array.from(h, (v) => Math.round(Math.max(-3000, Math.min(3000, v)) * 10));
  return found;
}

/** Metres climbed along edge `e`, negative downhill; level on bridges and tunnels, where the ground below is not the path. */
function riseM(g: CompactRoadGraph, e: number, from: number): number {
  const tags = g.tagSets[g.wayTags[g.edgeWay[e]! >>> 1]!]!;
  if (!g.heightDm || (tags.bridge && tags.bridge !== 'no') || (tags.tunnel && tags.tunnel !== 'no')) return 0;
  return (g.heightDm[g.edgeTo[e]!]! - g.heightDm[from]!) / 10;
}

export interface CycleRoute extends CompactRoute {
  /** Stretches on unsealed ground, as first and last indices into `points`. */
  unpaved: [number, number][];
  unpavedMetres: number;
  /** Stretches of path or track with no surface recorded. */
  unknownSurfaceMetres: number;
  /** Present when the file has heights. `profile` is pairs of metres along the route and height. */
  climbM?: number;
  descentM?: number;
  steepestPercent?: number;
  profile?: [number, number][];
  /** Stretches to push the bike, as first and last indices into `points`. */
  walking: [number, number][];
  walkingMetres: number;
}

/** `from` is the node the edge starts at, needed for its slope. */
function legOf(g: CompactRoadGraph, e: number, profile: CycleOptions, from: number): CycleLeg | undefined {
  const tags = g.tagSets[g.wayTags[g.edgeWay[e]! >>> 1]!]!;
  const metres = g.edgeMetres[e]!;
  // Very short pieces would turn a little noise into a cliff.
  const gradient = Math.max(-0.2, Math.min(0.2, riseM(g, e, from) / Math.max(30, metres)));
  const leg = cycleLeg({ tags, metres, gradient, backward: (g.edgeWay[e]! & 1) === 1 }, profile);
  if (!leg || !profile.avoidUnpaved) return leg;
  const surface = surfaceOf(tags);
  const factor = surface === 'unpaved' ? UNPAVED_FACTOR : surface === 'unknown' ? UNKNOWN_SURFACE_FACTOR : 1;
  return factor === 1 ? leg : { ...leg, cost: leg.cost * factor };
}

/** The closest node with a usable way out of it, within `maxMetres`. */
export function nearestCycleNode(g: CompactRoadGraph, lat: number, lon: number, maxMetres = 200, profile = DEFAULT_CYCLE_PROFILE): number | undefined {
  const dLat = (maxMetres / 111_000) * E7 * 1.05;
  const dLon = dLat / Math.max(0.01, Math.cos((lat * Math.PI) / 180));
  let best: number | undefined, bestD = maxMetres;
  for (let i = 0; i < g.latE7.length; i++) {
    if (Math.abs(g.latE7[i]! - lat * E7) > dLat || Math.abs(g.lonE7[i]! - lon * E7) > dLon) continue;
    const d = haversine(lat, lon, g.latE7[i]! / E7, g.lonE7[i]! / E7);
    if (d > bestD) continue;
    for (let e = g.firstEdge[i]!; e < g.firstEdge[i + 1]!; e++) if (legOf(g, e, profile, i)) { bestD = d; best = i; break; }
  }
  return best;
}

/** Least-cost ride between two nodes (A* over directed edges, so turn restrictions work while riding); undefined when there is none. */
export function routeCycle(g: CompactRoadGraph, from: number, to: number, profile: CycleOptions = DEFAULT_CYCLE_PROFILE): CycleRoute | undefined {
  const n = g.latE7.length;
  if (from < 0 || to < 0 || from >= n || to >= n) return undefined;
  const point = (i: number) => ({ lat: g.latE7[i]! / E7, lon: g.lonE7[i]! / E7 });
  if (from === to) return { path: [from], edges: [], points: [point(from)], metres: 0, seconds: 0, cost: 0, tolledMetres: 0, walking: [], walkingMetres: 0, unpaved: [], unpavedMetres: 0, unknownSurfaceMetres: 0 };
  const goal = point(to);
  // Nothing is faster than the steepest useful descent (1.4 times the flat speed), and no weight is under 1, so this is never too high.
  const perMetre = 0.999 / Math.max(PUSH_MPS, (profile.flatKmh / 3.6) * (g.heightDm ? 1.4 : 1));
  const left = (v: number) => haversine(g.latE7[v]! / E7, g.lonE7[v]! / E7, goal.lat, goal.lon) * perMetre;
  const dist = new Float64Array(g.edgeTo.length).fill(Infinity);
  const prev = new Int32Array(g.edgeTo.length).fill(-1);
  const heap: [number, number][] = [];
  const push = (key: number, e: number) => {
    let i = heap.length;
    heap.push([key, e]);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p]![0] <= key) break;
      heap[i] = heap[p]!;
      i = p;
    }
    heap[i] = [key, e];
  };
  const pop = (): [number, number] => {
    const top = heap[0]!, last = heap.pop()!;
    if (heap.length) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= heap.length) break;
        if (c + 1 < heap.length && heap[c + 1]![0] < heap[c]![0]) c++;
        if (heap[c]![0] >= last[0]) break;
        heap[i] = heap[c]!;
        i = c;
      }
      heap[i] = last;
    }
    return top;
  };
  const offer = (e: number, base: number, before: number, at: number) => {
    const leg = legOf(g, e, profile, at);
    if (!leg || base + leg.cost >= dist[e]!) return;
    dist[e] = base + leg.cost;
    prev[e] = before;
    push(dist[e]! + left(g.edgeTo[e]!), e);
  };
  for (let e = g.firstEdge[from]!; e < g.firstEdge[from + 1]!; e++) offer(e, 0, -1, from);
  let last = -1;
  while (heap.length) {
    const [key, e] = pop();
    const d = dist[e]!, v = g.edgeTo[e]!;
    if (key > d + left(v)) continue;
    if (v === to) { last = e; break; }
    const way = g.wayId[g.edgeWay[e]! >>> 1]!;
    // Someone pushing a bike is on foot, so turn rules do not bind them.
    const came = prev[e]! < 0 ? from : g.edgeTo[prev[e]!]!;
    const rule = g.rules.size > 0 && !legOf(g, e, profile, came)!.walking ? g.rules.get(`${way}|${v}`) : undefined;
    for (let f = g.firstEdge[v]!; f < g.firstEdge[v + 1]!; f++) {
      if (rule && !ruleAllows(rule, way, came, g.wayId[g.edgeWay[f]! >>> 1]!, g.edgeTo[f]!)) continue;
      offer(f, d, e, v);
    }
  }
  if (last < 0) return undefined;
  const edges: number[] = [];
  for (let e = last; e !== -1; e = prev[e]!) edges.push(e);
  edges.reverse();
  const path = [from, ...edges.map((e) => g.edgeTo[e]!)];
  let metres = 0, seconds = 0, walkingMetres = 0, unpavedMetres = 0, unknownSurfaceMetres = 0;
  const walking: [number, number][] = [], unpaved: [number, number][] = [];
  const addRun = (runs: [number, number][], i: number) => {
    const run = runs[runs.length - 1];
    if (run && run[1] === i) run[1] = i + 1;
    else runs.push([i, i + 1]);
  };
  // Height along the route, built from the rises so that bridges and tunnels stay level.
  const along: [number, number][] = [[0, g.heightDm ? g.heightDm[from]! / 10 : 0]];
  edges.forEach((e, i) => {
    const leg = legOf(g, e, profile, path[i]!)!;
    const length = g.edgeMetres[e]!;
    metres += length;
    seconds += leg.seconds;
    along.push([metres, along[i]![1] + riseM(g, e, path[i]!)]);
    const surface = surfaceOf(g.tagSets[g.wayTags[g.edgeWay[e]! >>> 1]!]!);
    if (surface === 'unpaved') { unpavedMetres += length; addRun(unpaved, i); }
    if (surface === 'unknown') unknownSurfaceMetres += length;
    if (leg.walking) { walkingMetres += length; addRun(walking, i); }
  });
  const route: CycleRoute = { path, edges, points: path.map(point), metres, seconds, cost: dist[last]!, tolledMetres: 0, walking, walkingMetres, unpaved, unpavedMetres, unknownSurfaceMetres };
  return g.heightDm ? { ...route, ...hills(along) } : route;
}

/** Proposed: a rise or fall under this is taken as noise. */
const CLIMB_STEP_M = 3;

function hills(along: [number, number][]): Pick<CycleRoute, 'climbM' | 'descentM' | 'steepestPercent' | 'profile'> {
  let climbM = 0, descentM = 0, steepest = 0, level = along[0]![1], behind = 0;
  for (const [at, height] of along) {
    if (height - level >= CLIMB_STEP_M) { climbM += height - level; level = height; }
    else if (level - height >= CLIMB_STEP_M) { descentM += level - height; level = height; }
    // Steepest uphill held over at least 100 m.
    while (at - along[behind + 1]![0] >= 100) behind++;
    const run = at - along[behind]![0];
    if (run >= 100) steepest = Math.max(steepest, (height - along[behind]![1]) / run);
  }
  const step = Math.max(1, along[along.length - 1]![0] / 150);
  const profile: [number, number][] = [];
  for (const p of along) if (!profile.length || p[0] - profile[profile.length - 1]![0] >= step || p === along[along.length - 1]) profile.push([Math.round(p[0]), Math.round(p[1] * 10) / 10]);
  return { climbM, descentM, steepestPercent: steepest * 100, profile };
}
