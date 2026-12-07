import { BaselineWalkEstimator, type WalkEstimator } from './walking';
import { haversineMeters } from './geo';
import type { LatLon, WalkEstimate } from './types';

/**
 * Pedestrian graph from OpenStreetMap (v43) and a walking estimator that routes on it.
 *
 * Status: built and tested on small hand-made fixtures only. It has NOT been run on real OSM data (the build
 * environment cannot reach OSM servers) and its speed and fixed-time defaults have NOT been tuned against the TfNSW
 * Trip Planner. The walk estimates the engine was tuned with (straight line x 1.3, 1.04 m/s, +100 s) are a different
 * model, so compare and re-tune before switching the app over (see docs/walking-graph.md).
 *
 * Licence: OSM data is ODbL; the app must show "(c) OpenStreetMap contributors" wherever it uses this data.
 */

// ---------------------------------------------------------------------------
// Input: Overpass JSON elements
// ---------------------------------------------------------------------------

export interface OsmNode { type: 'node'; id: number; lat: number; lon: number; tags?: Record<string, string> }
export interface OsmWay { type: 'way'; id: number; nodes: number[]; tags?: Record<string, string> }
export type OsmElement = OsmNode | OsmWay | { type: string; id: number };

/** Highway values a pedestrian can normally use. Trunk roads only count when tagged foot=yes or designated. */
const WALKABLE = new Set([
  'footway', 'path', 'pedestrian', 'steps', 'residential', 'living_street', 'service', 'unclassified', 'tertiary',
  'tertiary_link', 'secondary', 'secondary_link', 'primary', 'primary_link', 'track', 'cycleway', 'platform', 'road',
]);
const FOOT_OK = new Set(['yes', 'designated', 'permissive']);

/** True if a way can be walked, going by its tags. */
export function isWalkableWay(tags: Record<string, string> | undefined): boolean {
  if (!tags) return false;
  const hw = tags.highway;
  const isPlatform = tags.railway === 'platform' || tags.public_transport === 'platform' || hw === 'platform';
  if (!hw && !isPlatform) return false;
  if (tags.foot === 'no' || tags.access === 'no') return false;
  if ((tags.access === 'private' || tags.service === 'driveway') && !FOOT_OK.has(tags.foot ?? '')) {
    // Private ways are skipped unless foot access is stated; driveways are still the way to a front door but would
    // create shortcuts through private land, so they are left out too.
    return false;
  }
  if (isPlatform) return true;
  if (hw === 'trunk' || hw === 'trunk_link') return FOOT_OK.has(tags.foot ?? '');
  return WALKABLE.has(hw!);
}

/** Extra seconds for entering a node (waiting at lights). 0 for most nodes. */
function nodeExtraSec(tags: Record<string, string> | undefined): number {
  if (!tags) return 0;
  if (tags.crossing === 'traffic_signals' || tags.highway === 'traffic_signals') return 20;
  if (tags.highway === 'crossing' && tags.crossing !== 'uncontrolled' && tags.crossing !== 'unmarked') return 8;
  return 0;
}

// ---------------------------------------------------------------------------
// Graph
// ---------------------------------------------------------------------------

export const STEPS_TIME_FACTOR = 1.6;
const MICRO = 1e6;

/** Compressed sparse row graph. Edge i goes from the node whose offsets range holds i to targets[i]. */
export interface WalkGraph {
  nodeCount: number;
  /** Degrees x 1e6. */
  latMicro: Int32Array;
  lonMicro: Int32Array;
  /** Seconds added when entering this node (crossings). */
  extraSec: Uint8Array;
  /** 1 if the node is in a large connected piece of the network (usable as a snap target). */
  main: Uint8Array;
  offsets: Uint32Array;
  targets: Uint32Array;
  lengthM: Float32Array;
  /** 1 if the edge is steps. */
  steps: Uint8Array;
}

export interface BuildStats { ways: number; nodes: number; edges: number; mainNodes: number; droppedSmallPieces: number }

/** Smallest connected piece kept as a snap target. Smaller pieces are usually isolated car parks or mapping islands. */
const MIN_MAIN_NODES = 40;

export function buildWalkGraph(elements: Iterable<OsmElement>): { graph: WalkGraph; stats: BuildStats } {
  const nodeInfo = new Map<number, { lat: number; lon: number; extra: number }>();
  const ways: OsmWay[] = [];
  const seenWay = new Set<number>();
  for (const el of elements) {
    if (el.type === 'node') {
      const n = el as OsmNode;
      nodeInfo.set(n.id, { lat: n.lat, lon: n.lon, extra: nodeExtraSec(n.tags) });
    } else if (el.type === 'way') {
      const w = el as OsmWay;
      if (seenWay.has(w.id) || !Array.isArray(w.nodes) || w.nodes.length < 2 || !isWalkableWay(w.tags)) continue;
      seenWay.add(w.id);
      ways.push(w);
    }
  }

  // Dense indexes for nodes used by a walkable way.
  const index = new Map<number, number>();
  const used: number[] = [];
  for (const w of ways) {
    for (const id of w.nodes) {
      if (!nodeInfo.has(id) || index.has(id)) continue;
      index.set(id, used.length);
      used.push(id);
    }
  }
  const n = used.length;
  const latMicro = new Int32Array(n);
  const lonMicro = new Int32Array(n);
  const extraSec = new Uint8Array(n);
  used.forEach((id, i) => {
    const info = nodeInfo.get(id)!;
    latMicro[i] = Math.round(info.lat * MICRO);
    lonMicro[i] = Math.round(info.lon * MICRO);
    extraSec[i] = info.extra;
  });

  // Undirected edges (pedestrians ignore one-way rules).
  const from: number[] = [];
  const to: number[] = [];
  const len: number[] = [];
  const stp: number[] = [];
  const parent = new Int32Array(n).map((_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) { parent[x] = parent[parent[x]!]!; x = parent[x]!; }
    return x;
  };
  for (const w of ways) {
    const isSteps = w.tags?.highway === 'steps' ? 1 : 0;
    for (let k = 0; k + 1 < w.nodes.length; k++) {
      const a = index.get(w.nodes[k]!);
      const b = index.get(w.nodes[k + 1]!);
      if (a === undefined || b === undefined || a === b) continue;
      const d = haversineMeters(
        { lat: latMicro[a]! / MICRO, lon: lonMicro[a]! / MICRO },
        { lat: latMicro[b]! / MICRO, lon: lonMicro[b]! / MICRO },
      );
      from.push(a, b); to.push(b, a); len.push(d, d); stp.push(isSteps, isSteps);
      parent[find(a)] = find(b);
    }
  }

  const m = from.length;
  const offsets = new Uint32Array(n + 1);
  for (let i = 0; i < m; i++) offsets[from[i]! + 1]!++;
  for (let i = 0; i < n; i++) offsets[i + 1]! += offsets[i]!;
  const fill = offsets.slice(0, n);
  const targets = new Uint32Array(m);
  const lengthM = new Float32Array(m);
  const steps = new Uint8Array(m);
  for (let i = 0; i < m; i++) {
    const slot = fill[from[i]!]!++;
    targets[slot] = to[i]!;
    lengthM[slot] = len[i]!;
    steps[slot] = stp[i]!;
  }

  const size = new Map<number, number>();
  for (let i = 0; i < n; i++) { const r = find(i); size.set(r, (size.get(r) ?? 0) + 1); }
  const main = new Uint8Array(n);
  let mainNodes = 0;
  for (let i = 0; i < n; i++) if ((size.get(find(i)) ?? 0) >= MIN_MAIN_NODES) { main[i] = 1; mainNodes++; }
  let dropped = 0;
  for (const s of size.values()) if (s < MIN_MAIN_NODES) dropped++;

  return {
    graph: { nodeCount: n, latMicro, lonMicro, extraSec, main, offsets, targets, lengthM, steps },
    stats: { ways: ways.length, nodes: n, edges: m, mainNodes, droppedSmallPieces: dropped },
  };
}

// ---------------------------------------------------------------------------
// Binary format: "WGR1", counts, then the arrays
// ---------------------------------------------------------------------------

export function serializeWalkGraph(g: WalkGraph): Uint8Array {
  const n = g.nodeCount;
  const m = g.targets.length;
  const pad = (x: number): number => (x + 3) & ~3;
  const sizes = [n * 4, n * 4, pad(n), pad(n), (n + 1) * 4, m * 4, m * 4, pad(m)];
  const total = 16 + sizes.reduce((a, b) => a + b, 0);
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  out.set([0x57, 0x47, 0x52, 0x31], 0); // WGR1
  view.setUint32(4, n, true);
  view.setUint32(8, m, true);
  let pos = 16;
  const put = (a: ArrayBufferView): void => {
    out.set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), pos);
    pos += pad(a.byteLength);
  };
  put(g.latMicro); put(g.lonMicro); put(g.extraSec); put(g.main); put(g.offsets); put(g.targets); put(g.lengthM); put(g.steps);
  return out;
}

export function deserializeWalkGraph(bytes: Uint8Array): WalkGraph {
  if (bytes.length < 16 || bytes[0] !== 0x57 || bytes[1] !== 0x47 || bytes[2] !== 0x52 || bytes[3] !== 0x31) {
    throw new Error('Not a walk graph file (bad header)');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = view.getUint32(4, true);
  const m = view.getUint32(8, true);
  const pad = (x: number): number => (x + 3) & ~3;
  const need = 16 + n * 8 + pad(n) * 2 + (n + 1) * 4 + m * 8 + pad(m);
  if (bytes.length !== need) throw new Error(`Walk graph file has ${bytes.length} bytes, expected ${need}`);
  // Copy so the typed arrays are aligned whatever the source offset was.
  const buf = bytes.slice(16).buffer;
  let pos = 0;
  const take = <T>(Ctor: new (b: ArrayBuffer, o: number, l: number) => T, count: number, bytesPer: number): T => {
    const a = new Ctor(buf, pos, count);
    pos += pad(count * bytesPer);
    return a;
  };
  return {
    nodeCount: n,
    latMicro: take(Int32Array, n, 4), lonMicro: take(Int32Array, n, 4),
    extraSec: take(Uint8Array, n, 1), main: take(Uint8Array, n, 1),
    offsets: take(Uint32Array, n + 1, 4), targets: take(Uint32Array, m, 4),
    lengthM: take(Float32Array, m, 4), steps: take(Uint8Array, m, 1),
  };
}

// ---------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------

export interface WalkRoute { distanceM: number; seconds: number; nodes: number[] }

class MinHeap {
  private keys: number[] = [];
  private vals: number[] = [];
  get size(): number { return this.keys.length; }
  push(key: number, val: number): void {
    const k = this.keys, v = this.vals;
    let i = k.length;
    k.push(key); v.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p]! <= key) break;
      k[i] = k[p]!; v[i] = v[p]!; i = p;
    }
    k[i] = key; v[i] = val;
  }
  pop(): { key: number; val: number } {
    const k = this.keys, v = this.vals;
    const top = { key: k[0]!, val: v[0]! };
    const lk = k.pop()!, lv = v.pop()!;
    const n = k.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && k[c + 1]! < k[c]!) c++;
        if (k[c]! >= lk) break;
        k[i] = k[c]!; v[i] = v[c]!; i = c;
      }
      k[i] = lk; v[i] = lv;
    }
    return top;
  }
}

export interface WalkRouterOptions {
  /** Walking speed on the flat in m/s. Default 1.25. Not tuned. */
  speedMps?: number;
  /** Largest distance from a query point to the node it snaps to. Default 250 m. */
  snapRadiusM?: number;
  /** Cell size of the snapping grid in degrees. Default 0.002 (about 200 m). */
  cellDeg?: number;
  /** Give up after settling this many nodes. Default 150,000. */
  maxSettled?: number;
}

export class WalkRouter {
  readonly speedMps: number;
  readonly snapRadiusM: number;
  private readonly cellDeg: number;
  private readonly maxSettled: number;
  private readonly grid = new Map<number, number[]>();
  private readonly best: Float64Array;
  private readonly prev: Int32Array;
  private readonly closed: Uint8Array;

  constructor(readonly graph: WalkGraph, options: WalkRouterOptions = {}) {
    this.speedMps = options.speedMps ?? 1.25;
    this.snapRadiusM = options.snapRadiusM ?? 250;
    this.cellDeg = options.cellDeg ?? 0.002;
    this.maxSettled = options.maxSettled ?? 150_000;
    this.best = new Float64Array(graph.nodeCount).fill(Infinity);
    this.prev = new Int32Array(graph.nodeCount).fill(-1);
    this.closed = new Uint8Array(graph.nodeCount);
    for (let i = 0; i < graph.nodeCount; i++) {
      if (!graph.main[i]) continue;
      const key = this.key(graph.latMicro[i]! / MICRO, graph.lonMicro[i]! / MICRO);
      const b = this.grid.get(key);
      if (b) b.push(i); else this.grid.set(key, [i]);
    }
  }

  private cx(lon: number): number { return Math.floor(lon / this.cellDeg); }
  private cy(lat: number): number { return Math.floor(lat / this.cellDeg); }
  private key(lat: number, lon: number): number { return (this.cy(lat) + 200_000) * 1_000_003 + (this.cx(lon) + 200_000); }

  point(i: number): LatLon { return { lat: this.graph.latMicro[i]! / MICRO, lon: this.graph.lonMicro[i]! / MICRO }; }

  /** Nearest usable graph node within the snap radius, or undefined. Searches the cell and its 8 neighbours, then the next ring. */
  snap(p: LatLon): { node: number; distanceM: number } | undefined {
    let bestNode = -1, bestD = Infinity;
    const cy = this.cy(p.lat), cx = this.cx(p.lon);
    for (let ring = 1; ring <= 2 && bestNode < 0; ring++) {
      for (let dy = -ring; dy <= ring; dy++) {
        for (let dx = -ring; dx <= ring; dx++) {
          const bucket = this.grid.get((cy + dy + 200_000) * 1_000_003 + (cx + dx + 200_000));
          if (!bucket) continue;
          for (const i of bucket) {
            const d = haversineMeters(p, this.point(i));
            if (d < bestD) { bestD = d; bestNode = i; }
          }
        }
      }
    }
    return bestNode >= 0 && bestD <= this.snapRadiusM ? { node: bestNode, distanceM: bestD } : undefined;
  }

  /** A* between two nodes. Returns undefined if unreachable within the settle limit or the cost limit. */
  route(source: number, target: number, maxSeconds = Infinity): WalkRoute | undefined {
    const g = this.graph;
    if (source === target) return { distanceM: 0, seconds: 0, nodes: [source] };
    const tp = this.point(target);
    const touched: number[] = [];
    const heap = new MinHeap();
    const h = (i: number): number => haversineMeters(this.point(i), tp) / this.speedMps;
    this.best[source] = 0; this.prev[source] = -1; touched.push(source);
    heap.push(h(source), source);
    let settled = 0;
    let found = false;
    while (heap.size > 0) {
      const { key, val: u } = heap.pop();
      if (this.closed[u]) continue;
      if (key > maxSeconds) break;
      this.closed[u] = 1;
      if (u === target) { found = true; break; }
      if (++settled > this.maxSettled) break;
      const base = this.best[u]!;
      for (let e = g.offsets[u]!; e < g.offsets[u + 1]!; e++) {
        const v = g.targets[e]!;
        if (this.closed[v]) continue;
        const cost = base + (g.lengthM[e]! / this.speedMps) * (g.steps[e] ? STEPS_TIME_FACTOR : 1) + g.extraSec[v]!;
        if (cost < this.best[v]!) {
          if (this.best[v] === Infinity) touched.push(v);
          this.best[v] = cost; this.prev[v] = u;
          heap.push(cost + h(v), v);
        }
      }
    }
    let result: WalkRoute | undefined;
    if (found) {
      const nodes: number[] = [];
      for (let i = target; i !== -1; i = this.prev[i]!) nodes.push(i);
      nodes.reverse();
      let dist = 0;
      for (let k = 0; k + 1 < nodes.length; k++) {
        const a = nodes[k]!;
        for (let e = g.offsets[a]!; e < g.offsets[a + 1]!; e++) {
          if (g.targets[e] === nodes[k + 1]) { dist += g.lengthM[e]!; break; }
        }
      }
      result = { distanceM: dist, seconds: this.best[target]!, nodes };
    }
    for (const i of touched) { this.best[i] = Infinity; this.prev[i] = -1; this.closed[i] = 0; }
    return result;
  }

  /** Why a walk could not be routed, for the check tool. Cheap checks first; the route is only tried when both ends snap. */
  diagnose(from: LatLon, to: LatLon): { reason: 'ok' | 'noSnapFrom' | 'noSnapTo' | 'noRoute'; snapFromM?: number; snapToM?: number } {
    const a = this.snap(from);
    const b = this.snap(to);
    if (!a) return { reason: 'noSnapFrom', snapToM: b?.distanceM };
    if (!b) return { reason: 'noSnapTo', snapFromM: a.distanceM };
    const r = this.route(a.node, b.node);
    return { reason: r ? 'ok' : 'noRoute', snapFromM: a.distanceM, snapToM: b.distanceM };
  }

  /** Walk between two points: snap both, route, add the straight bits at the ends. */
  walk(from: LatLon, to: LatLon, maxSeconds = Infinity): { distanceM: number; seconds: number; path: LatLon[] } | undefined {
    const a = this.snap(from);
    const b = this.snap(to);
    if (!a || !b) return undefined;
    const r = this.route(a.node, b.node, maxSeconds);
    if (!r) return undefined;
    return {
      distanceM: r.distanceM + a.distanceM + b.distanceM,
      seconds: r.seconds + (a.distanceM + b.distanceM) / this.speedMps,
      path: [from, ...r.nodes.map((i) => this.point(i)), to],
    };
  }
}

// ---------------------------------------------------------------------------
// Estimator
// ---------------------------------------------------------------------------

export interface GraphWalkOptions {
  /** Seconds added to every routed walk of at least 15 m straight line (crossings are already counted; this is for finding the way). Default 40. Not tuned. */
  fixedSec?: number;
  optimisticFactor?: number;
  conservativeFactor?: number;
  /** A routed walk longer than this multiple of the straight line plus 400 m is treated as a bad route. Default 3. */
  maxDetour?: number;
  /** Cache size in pairs. Default 20,000. */
  cacheSize?: number;
}

/**
 * Walking estimates from the pedestrian graph. Falls back to the baseline estimator when a point is too far from
 * any path or no route is found, so it never makes a journey disappear.
 */
export class GraphWalkEstimator implements WalkEstimator {
  private readonly fixedSec: number;
  private readonly optimisticFactor: number;
  private readonly conservativeFactor: number;
  private readonly maxDetour: number;
  private readonly cacheSize: number;
  private readonly cache = new Map<string, WalkEstimate>();
  /** How often the graph answered and how often the fallback did, for the check tool. */
  readonly counts = { routed: 0, fallback: 0, noSnap: 0, noRoute: 0, tooLong: 0 };

  constructor(
    private readonly router: WalkRouter,
    private readonly fallback: WalkEstimator = new BaselineWalkEstimator(),
    options: GraphWalkOptions = {},
  ) {
    this.fixedSec = options.fixedSec ?? 40;
    this.optimisticFactor = options.optimisticFactor ?? 0.9;
    this.conservativeFactor = options.conservativeFactor ?? 1.3;
    this.maxDetour = options.maxDetour ?? 3;
    this.cacheSize = options.cacheSize ?? 20_000;
  }

  estimate(from: LatLon, to: LatLon): WalkEstimate {
    const straight = haversineMeters(from, to);
    const key = `${from.lat.toFixed(5)},${from.lon.toFixed(5)}|${to.lat.toFixed(5)},${to.lon.toFixed(5)}`;
    const hit = this.cache.get(key);
    if (hit) return hit;
    let out: WalkEstimate | undefined;
    const limitSec = ((straight * this.maxDetour + 400) / this.router.speedMps) * STEPS_TIME_FACTOR + 120;
    const r = this.router.walk(from, to, limitSec);
    if (r && r.distanceM <= straight * this.maxDetour + 400) {
      const expected = Math.round(r.seconds + (straight >= 15 ? this.fixedSec : 0));
      out = {
        distanceM: Math.round(r.distanceM),
        optimisticSec: Math.round(expected * this.optimisticFactor),
        expectedSec: expected,
        conservativeSec: Math.round(expected * this.conservativeFactor),
        confidence: 0.5,
      };
      this.counts.routed++;
    } else {
      out = this.fallback.estimate(from, to);
      this.counts.fallback++;
      if (r) this.counts.tooLong++;
      else if (this.router.diagnose(from, to).reason === 'noRoute') this.counts.noRoute++;
      else this.counts.noSnap++;
    }
    if (this.cache.size >= this.cacheSize) this.cache.delete(this.cache.keys().next().value as string);
    this.cache.set(key, out);
    return out;
  }
}
