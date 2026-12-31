/**
 * The compact DRIVING road graph (M10k step 2, v166; docs/ios-modes-plan.md). The graph holds only what does not depend on the
 * driver's choices (where roads go, how long each piece is, its road tags, lights, roundabouts, turn restrictions). Times and costs
 * are worked out while routing, so changing a preference needs no rebuild. The cost rules are the ones `roadGraph.ts` uses.
 * Held in typed arrays, saved as one binary file ("RDG1"). Cycling (v188) uses the same layout in its own file; see `cycleRoute.ts`.
 */
import { NSW_LICENCES } from './licence';
import { COMPLICATED_AT, driveCost, junctionComplexity, NO_DRIVE_PREFS, type RoadPiece } from './drivingPrefs';
import {
  DEFAULT_SIGNAL_SECONDS, DEFAULT_TRAFFIC_FACTOR, drivableWays, driveDirections, driveSeconds, haversine, placeFactor, PREFERRED_STREET_FACTOR, preferredSet, roadContext, ruleAllows, turnRules,
  type OsmData, type OsmNode, type RoadOptions, type TurnCosts, type TurnRule, TURN_BACK_SECONDS,
} from './roadGraph';

/** The road tags kept in the file. A driver's own tag rule on any other key will not match. */
export const KEPT_ROAD_TAGS = [
  'highway', 'junction', 'maxspeed', 'toll', 'surface', 'lanes', 'lanes:forward', 'lanes:backward', 'turn:lanes',
  'turn:lanes:forward', 'turn:lanes:backward', 'name', 'ref', 'destination', 'destination:ref', 'bridge', 'tunnel', 'learner_ban',
] as const;

/** Extra tags `cycleLeg` reads, kept only in the cycling file. */
export const KEPT_CYCLE_TAGS = [
  'bicycle', 'foot', 'access', 'oneway', 'oneway:bicycle', 'cycleway', 'cycleway:left', 'cycleway:right', 'cycleway:both',
] as const;

/** Set in `nodeFlags` where there are traffic lights. */
export const SIGNALS = 1;
const COMPLICATED = 2;
const ON_ROUNDABOUT = 4;
const ROUNDABOUT_SIGNALS = 8;
/** Coordinates are stored as whole ten-millionths of a degree, OpenStreetMap's own precision. */
const E7 = 1e7;

export interface CompactRoadGraph {
  latE7: Int32Array;
  lonE7: Int32Array;
  nodeFlags: Uint8Array;
  /** Exits of the roundabout the node sits on. */
  exits: Uint8Array;
  /** The edges leaving node i are firstEdge[i] up to firstEdge[i + 1]. */
  firstEdge: Uint32Array;
  edgeTo: Uint32Array;
  edgeMetres: Float32Array;
  /** Way index times 2, plus 1 when the edge runs against the way's drawn direction. */
  edgeWay: Uint32Array;
  /** OSM way id and index into `tagSets`, per way. */
  wayId: Uint32Array;
  wayTags: Uint32Array;
  tagSets: Readonly<Record<string, string>>[];
  rules: Map<string, TurnRule>;
  /** Precomputed distances that steer the search (v169); absent in files written before it. */
  landmarks?: Landmarks;
  /** Ground height per node in decimetres (v192), cycling file only. */
  heightDm?: Int16Array;
}

/**
 * Drive times to and from a few far-apart "landmark" nodes, at posted speeds with no lights or traffic: the least any drive can take,
 * whatever the preferences. By the triangle inequality they bound the time left to a destination much more closely than a straight
 * line does, so a search looks at far fewer roads and still finds the least-cost route (A* with landmarks).
 */
export interface Landmarks {
  count: number;
  /** Seconds per stored step. */
  unit: number;
  /** Landmark to node, and node to landmark: node i, landmark l is at i * count + l. 65535 means no way through. */
  from: Uint16Array;
  to: Uint16Array;
}

const LANDMARKS = 8;
/** How many of them one search uses: the ones that bound its own start best. */
const LANDMARKS_PER_SEARCH = 4;
const UNREACHED = 0xffff;

export function buildCompactRoadGraph(data: OsmData, mode: 'drive' | 'cycle' = 'drive'): CompactRoadGraph {
  const cycle = mode === 'cycle';
  const byId = new Map<number, OsmNode>();
  for (const n of data.nodes) byId.set(n.id, n);
  // A bike may be ridden or pushed almost anywhere, so every way is kept and `cycleLeg` decides while routing.
  const ways = cycle ? data.ways.filter((w) => w.tags.highway !== undefined) : drivableWays(data);
  const { roundabouts, junctionAt } = roadContext(ways, byId, mode);
  const keys: readonly string[] = cycle ? [...KEPT_ROAD_TAGS, ...KEPT_CYCLE_TAGS] : KEPT_ROAD_TAGS;

  const index = new Map<number, number>();
  const nodeIds: number[] = [];
  const idx = (id: number): number => {
    let i = index.get(id);
    if (i === undefined) { i = nodeIds.length; index.set(id, i); nodeIds.push(id); }
    return i;
  };

  const tagSets: Record<string, string>[] = [];
  const tagIndex = new Map<string, number>();
  const wayId = new Uint32Array(ways.length);
  const wayTags = new Uint32Array(ways.length);
  const from: number[] = [], to: number[] = [], metres: number[] = [], way: number[] = [];
  ways.forEach((w, wi) => {
    const kept: Record<string, string> = {};
    for (const k of keys) if (w.tags[k] !== undefined) kept[k] = w.tags[k]!;
    const key = JSON.stringify(kept);
    let t = tagIndex.get(key);
    if (t === undefined) { t = tagSets.length; tagIndex.set(key, t); tagSets.push(kept); }
    wayId[wi] = w.id;
    wayTags[wi] = t;
    // Both ways for a bike: against a one-way street it can still be pushed.
    const [forwardOk, backwardOk] = cycle ? [true, true] : driveDirections(w.tags);
    for (let i = 0; i + 1 < w.nodes.length; i++) {
      const a = byId.get(w.nodes[i]!);
      const b = byId.get(w.nodes[i + 1]!);
      if (!a || !b) continue;
      const d = haversine(a.lat, a.lon, b.lat, b.lon);
      if (forwardOk) { from.push(idx(a.id)); to.push(idx(b.id)); metres.push(d); way.push(wi * 2); }
      if (backwardOk) { from.push(idx(b.id)); to.push(idx(a.id)); metres.push(d); way.push(wi * 2 + 1); }
    }
  });

  const n = nodeIds.length;
  const latE7 = new Int32Array(n), lonE7 = new Int32Array(n), nodeFlags = new Uint8Array(n), exits = new Uint8Array(n);
  nodeIds.forEach((id, i) => {
    const node = byId.get(id)!;
    latE7[i] = Math.round(node.lat * E7);
    lonE7[i] = Math.round(node.lon * E7);
    let flags = node.tags?.highway === 'traffic_signals' ? SIGNALS : 0;
    const junction = junctionAt(id);
    if (junction && junctionComplexity(junction) >= COMPLICATED_AT) flags |= COMPLICATED;
    const r = roundabouts.get(id);
    if (r) { flags |= ON_ROUNDABOUT | (r.signals ? ROUNDABOUT_SIGNALS : 0); exits[i] = Math.min(255, r.exits); }
    nodeFlags[i] = flags;
  });

  // Group the edges by their start node, keeping the order they were made in.
  const firstEdge = new Uint32Array(n + 1);
  for (const f of from) firstEdge[f + 1]!++;
  for (let i = 0; i < n; i++) firstEdge[i + 1]! += firstEdge[i]!;
  const next = firstEdge.slice(0, n);
  const edgeTo = new Uint32Array(from.length), edgeWay = new Uint32Array(from.length), edgeMetres = new Float32Array(from.length);
  for (let i = 0; i < from.length; i++) {
    const e = next[from[i]!]!++;
    edgeTo[e] = to[i]!;
    edgeMetres[e] = metres[i]!;
    edgeWay[e] = way[i]!;
  }
  const rules = turnRules(data, mode, (id) => index.get(id));
  const g: CompactRoadGraph = { latE7, lonE7, nodeFlags, exits, firstEdge, edgeTo, edgeMetres, edgeWay, wayId, wayTags, tagSets, rules };
  // The landmarks are drive times, so they would mislead a cycling search.
  if (n > 0 && !cycle) g.landmarks = buildLandmarks(g, LANDMARKS);
  return g;
}

/** Least seconds for every edge: posted speed, the wait at traffic lights (v181), no traffic. */
function baseSeconds(g: CompactRoadGraph): Float64Array {
  const perMetre = g.tagSets.map((tags) => driveSeconds(tags, 1000, false, { trafficFactor: 1 }) / 1000);
  const out = new Float64Array(g.edgeTo.length);
  const lights = g.tagSets.map((tags) => driveSeconds(tags, 0, true, { trafficFactor: 1 }));
  for (let e = 0; e < out.length; e++) {
    const t = g.wayTags[g.edgeWay[e]! >>> 1]!;
    out[e] = perMetre[t]! * g.edgeMetres[e]! + (g.nodeFlags[g.edgeTo[e]!]! & SIGNALS ? lights[t]! : 0);
  }
  return out;
}

/** Plain Dijkstra over nodes: the least weight from `source` to every node, Infinity where there is no way. */
function spread(first: Uint32Array, to: Uint32Array, weight: Float64Array, source: number): Float64Array {
  const dist = new Float64Array(first.length - 1).fill(Infinity);
  dist[source] = 0;
  const open = new Heap();
  open.push(0, source);
  while (open.size > 0) {
    const [d, v] = open.pop();
    if (d > dist[v]!) continue;
    for (let e = first[v]!; e < first[v + 1]!; e++) {
      const next = d + weight[e]!;
      if (next < dist[to[e]!]!) { dist[to[e]!] = next; open.push(next, to[e]!); }
    }
  }
  return dist;
}

/** Picks landmarks far apart from each other (each the node farthest from those already picked) and measures from and to each. */
function buildLandmarks(g: CompactRoadGraph, wanted: number): Landmarks | undefined {
  const n = g.latE7.length, edges = g.edgeTo.length;
  const weight = baseSeconds(g);
  // The same roads backwards, for distances towards a landmark.
  const rFirst = new Uint32Array(n + 1);
  for (let e = 0; e < edges; e++) rFirst[g.edgeTo[e]! + 1]!++;
  for (let i = 0; i < n; i++) rFirst[i + 1]! += rFirst[i]!;
  const next = rFirst.slice(0, n);
  const rTo = new Uint32Array(edges), rWeight = new Float64Array(edges);
  for (let v = 0; v < n; v++) for (let e = g.firstEdge[v]!; e < g.firstEdge[v + 1]!; e++) {
    const r = next[g.edgeTo[e]!]!++;
    rTo[r] = v;
    rWeight[r] = weight[e]!;
  }
  // Start from the best connected of a few nodes, so that a cut-off scrap of road is not taken for the network.
  let start = 0, most = -1;
  let nearest: Float64Array | undefined;
  for (let k = 0; k < 5; k++) {
    const node = Math.floor(((k + 0.5) * n) / 5);
    const out = spread(g.firstEdge, g.edgeTo, weight, node), back = spread(rFirst, rTo, rWeight, node);
    const both = out.map((d, i) => d + back[i]!);
    let reached = 0;
    for (let i = 0; i < n; i++) if (both[i]! < Infinity) reached++;
    if (reached > most) { most = reached; start = node; nearest = both; }
    if (reached > n / 2) break;
  }
  const froms: Float64Array[] = [], tos: Float64Array[] = [];
  let longest = 0;
  for (let l = 0; l < wanted; l++) {
    let far = start, farthest = 0;
    for (let i = 0; i < n; i++) if (nearest![i]! < Infinity && nearest![i]! > farthest) { farthest = nearest![i]!; far = i; }
    if (farthest === 0) break;
    const out = spread(g.firstEdge, g.edgeTo, weight, far), back = spread(rFirst, rTo, rWeight, far);
    froms.push(out);
    tos.push(back);
    for (let i = 0; i < n; i++) {
      for (const d of [out[i]!, back[i]!]) if (d < Infinity && d > longest) longest = d;
      // The first landmark replaces the arbitrary starting node as what the others must be far from.
      const d = out[i]! + back[i]!;
      nearest![i] = l === 0 ? d : Math.min(nearest![i]!, d);
    }
  }
  const count = froms.length;
  if (count === 0) return undefined;
  const unit = longest > 0 ? longest / (UNREACHED - 1) : 1;
  const pack = (all: Float64Array[]): Uint16Array => {
    const a = new Uint16Array(n * count);
    for (let i = 0; i < n; i++) for (let l = 0; l < count; l++) a[i * count + l] = all[l]![i]! < Infinity ? Math.floor(all[l]![i]! / unit) : UNREACHED;
    return a;
  };
  return { count, unit, from: pack(froms), to: pack(tos) };
}

// ---- the file: "RDG1", header length, header JSON, then each array on a 4-byte boundary, little-endian ----

const MAGIC = 0x31474452; // "RDG1" read little-endian
const pad4 = (n: number): number => (n + 3) & ~3;

function ascii(text: string): Uint8Array {
  // The header escapes everything outside ASCII, so no TextEncoder is needed (the phone's JavaScript may lack it).
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i);
  return out;
}

export function encodeRoadGraph(g: CompactRoadGraph): Uint8Array {
  const rules = [...g.rules].map(([key, r]) => [key, [...r.noTo], [...r.onlyTo]]);
  const marks = g.landmarks ? { count: g.landmarks.count, unit: g.landmarks.unit } : undefined;
  const json = JSON.stringify({ nodes: g.latE7.length, edges: g.edgeTo.length, ways: g.wayId.length, tagSets: g.tagSets, rules, marks, heights: g.heightDm ? true : undefined })
    .replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
  const header = ascii(json);
  const arrays = [g.latE7, g.lonE7, g.nodeFlags, g.exits, g.firstEdge, g.edgeTo, g.edgeMetres, g.edgeWay, g.wayId, g.wayTags, ...(g.landmarks ? [g.landmarks.from, g.landmarks.to] : []), ...(g.heightDm ? [g.heightDm] : [])];
  const size = arrays.reduce((sum, a) => sum + pad4(a.byteLength), 8 + pad4(header.length));
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  view.setUint32(0, MAGIC, true);
  view.setUint32(4, header.length, true);
  out.set(header, 8);
  let at = 8 + pad4(header.length);
  for (const a of arrays) {
    out.set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), at);
    at += pad4(a.byteLength);
  }
  return out;
}

/** Reads a file made by `encodeRoadGraph`. The arrays are views on `bytes` when it is 4-byte aligned, so it is not copied twice. */
export function decodeRoadGraph(bytes: Uint8Array): CompactRoadGraph {
  const b = bytes.byteOffset % 4 === 0 ? bytes : bytes.slice();
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length < 8 || view.getUint32(0, true) !== MAGIC) throw new Error('Not a road graph file (RDG1)');
  const headerLength = view.getUint32(4, true);
  let text = '';
  for (let i = 0; i < headerLength; i += 8192) text += String.fromCharCode(...b.subarray(8 + i, 8 + Math.min(headerLength, i + 8192)));
  const h = JSON.parse(text) as { nodes: number; edges: number; ways: number; tagSets: Record<string, string>[]; rules: [string, number[], number[]][]; marks?: { count: number; unit: number }; heights?: boolean };
  let at = 8 + pad4(headerLength);
  const take = <T>(Type: { new (buffer: ArrayBufferLike, offset: number, length: number): T; BYTES_PER_ELEMENT: number }, length: number): T => {
    const size = length * Type.BYTES_PER_ELEMENT;
    if (at + size > b.length) throw new Error('Road graph file is cut short');
    const a = new Type(b.buffer, b.byteOffset + at, length);
    at += pad4(size);
    return a;
  };
  // Order matters: it is the order the arrays were written in.
  const latE7 = take(Int32Array, h.nodes), lonE7 = take(Int32Array, h.nodes), nodeFlags = take(Uint8Array, h.nodes), exits = take(Uint8Array, h.nodes);
  const firstEdge = take(Uint32Array, h.nodes + 1), edgeTo = take(Uint32Array, h.edges), edgeMetres = take(Float32Array, h.edges);
  const edgeWay = take(Uint32Array, h.edges), wayId = take(Uint32Array, h.ways), wayTags = take(Uint32Array, h.ways);
  const rules = new Map<string, TurnRule>(h.rules.map(([key, no, only]) => [key, { noTo: new Set(no), onlyTo: new Set(only) }]));
  const g: CompactRoadGraph = { latE7, lonE7, nodeFlags, exits, firstEdge, edgeTo, edgeMetres, edgeWay, wayId, wayTags, tagSets: h.tagSets, rules };
  if (h.marks) {
    const { count, unit } = h.marks;
    g.landmarks = { count, unit, from: take(Uint16Array, h.nodes * count), to: take(Uint16Array, h.nodes * count) };
  }
  if (h.heights) g.heightDm = take(Int16Array, h.nodes);
  return g;
}

// ---- routing ----

export interface CompactRoute {
  /** Node indices from start to end. */
  path: number[];
  /** Edge indices, one fewer than `path`. */
  edges: number[];
  points: { lat: number; lon: number }[];
  metres: number;
  seconds: number;
  cost: number;
  tolledMetres: number;
}

/**
 * Seconds and cost of edges under one set of options (cost is Infinity when an edge must not be used). Speeds and lights are worked
 * out once per kind of road, and with no preferences the cost is simply the time: without a compiler, as in the app, working each
 * edge out from its tags was most of the search.
 */
function edgeReader(g: CompactRoadGraph, options: RoadOptions, preferred: ReadonlySet<string>): { seconds: (e: number) => number; cost: (e: number) => number } {
  const perMetre = new Float64Array(g.tagSets.length).fill(NaN);
  const lights = new Float64Array(g.tagSets.length);
  const drive = options.drive ?? NO_DRIVE_PREFS;
  const choosy = Object.values(drive.set).some((v) => v !== 'off') || drive.roads.length > 0 || drive.rules.length > 0;
  const placed = preferred.size > 0 || (options.avoidAreas?.length ?? 0) > 0;
  // What `driveCost` adds up to for one kind of road at one kind of node: it is always `seconds * times + plus`.
  const known = new Map<number, { times: number; plus: number }>();
  const preference = (t: number, to: number): { times: number; plus: number } => {
    const flags = g.nodeFlags[to]! & (COMPLICATED | ON_ROUNDABOUT | ROUNDABOUT_SIGNALS);
    const key = (t * 256 + (flags & ON_ROUNDABOUT ? g.exits[to]! : 0)) * 16 + flags;
    let found = known.get(key);
    if (!found) {
      const tags = g.tagSets[t]!;
      const piece: RoadPiece = { tags, complicated: (flags & COMPLICATED) !== 0 };
      if (flags & ON_ROUNDABOUT && tags.junction === 'roundabout') piece.roundabout = { exits: g.exits[to]!, signals: (flags & ROUNDABOUT_SIGNALS) !== 0 };
      const plus = driveCost(piece, 0, drive);
      found = plus === Infinity ? { times: 0, plus } : { times: (driveCost(piece, 1000, drive) - plus) / 1000, plus };
      known.set(key, found);
    }
    return found;
  };
  const seconds = (e: number): number => {
    const t = g.wayTags[g.edgeWay[e]! >>> 1]!;
    let per = perMetre[t]!;
    if (per !== per) { // NaN: the first edge of this kind
      per = perMetre[t] = driveSeconds(g.tagSets[t]!, 1000, false, options) / 1000;
      lights[t] = driveSeconds(g.tagSets[t]!, 0, true, options);
    }
    const s = per * g.edgeMetres[e]!;
    return g.nodeFlags[g.edgeTo[e]!]! & SIGNALS ? s + lights[t]! : s;
  };
  const tollFactor = options.tollFactor ?? 1;
  // v198: roads that must not be used at all.
  const closed = options.closedEdges;
  const parkBan = options.licence !== undefined && NSW_LICENCES[options.licence].bannedAreas.length > 0;
  const cost = (e: number): number => {
    if (closed?.[e]) return Infinity;
    if (parkBan && g.tagSets[g.wayTags[g.edgeWay[e]! >>> 1]!]!.learner_ban === 'yes') return Infinity;
    const s = seconds(e);
    if (!choosy && !placed && tollFactor === 1) return s;
    const t = g.wayTags[g.edgeWay[e]! >>> 1]!;
    const to = g.edgeTo[e]!;
    let c = g.tagSets[t]!.toll === 'yes' ? s * tollFactor : s;
    if (choosy) {
      const p = preference(t, to);
      c = p.plus === Infinity ? Infinity : c * p.times + p.plus; // `c` rather than `s`, so the toll factor is kept
    }
    if (!placed) return c;
    const factor = placeFactor(g.latE7[to]! / E7, g.lonE7[to]! / E7, g.tagSets[t]!.name, options, preferred);
    return factor === Infinity ? Infinity : c * factor;
  };
  return { seconds, cost };
}

/** The closest node with a usable edge out of it, within `maxMetres`. */
export function nearestCompactNode(g: CompactRoadGraph, lat: number, lon: number, maxMetres = 200, options: RoadOptions = {}): number | undefined {
  const read = edgeReader(g, options, preferredSet(options));
  // A rough box test first: working out the true distance to millions of nodes is slow on a phone.
  const dLat = (maxMetres / 111_000) * E7 * 1.05;
  const dLon = dLat / Math.max(0.01, Math.cos((lat * Math.PI) / 180));
  let best: number | undefined;
  let bestD = maxMetres;
  for (let i = 0; i < g.latE7.length; i++) {
    if (Math.abs(g.latE7[i]! - lat * E7) > dLat || Math.abs(g.lonE7[i]! - lon * E7) > dLon) continue;
    const d = haversine(lat, lon, g.latE7[i]! / E7, g.lonE7[i]! / E7);
    if (d > bestD) continue;
    for (let e = g.firstEdge[i]!; e < g.firstEdge[i + 1]!; e++) {
      if (read.cost(e) < Infinity) { bestD = d; best = i; break; }
    }
  }
  return best;
}

/** A binary heap of (cost, edge) held in two arrays. */
class Heap {
  private keys: number[] = [];
  private items: number[] = [];
  get size(): number { return this.keys.length; }
  push(key: number, item: number): void {
    let i = this.keys.length;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.keys[p]! <= key) break;
      this.keys[i] = this.keys[p]!;
      this.items[i] = this.items[p]!;
      i = p;
    }
    this.keys[i] = key;
    this.items[i] = item;
  }
  pop(): [number, number] {
    const top: [number, number] = [this.keys[0]!, this.items[0]!];
    const key = this.keys.pop()!;
    const item = this.items.pop()!;
    const n = this.keys.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && this.keys[c + 1]! < this.keys[c]!) c++;
        if (this.keys[c]! >= key) break;
        this.keys[i] = this.keys[c]!;
        this.items[i] = this.items[c]!;
        i = c;
      }
      this.keys[i] = key;
      this.items[i] = item;
    }
    return top;
  }
}

/** Per graph and licence: the least seconds a metre can take on any road in the file, without traffic. */
const fastestSeen = new WeakMap<CompactRoadGraph, Map<string, number>>();
function fastestPerMetre(g: CompactRoadGraph, options: RoadOptions): number {
  let byLicence = fastestSeen.get(g);
  if (!byLicence) fastestSeen.set(g, (byLicence = new Map()));
  let fastest = byLicence.get(options.licence ?? '');
  if (fastest === undefined) {
    fastest = Infinity;
    const free: RoadOptions = { licence: options.licence, trafficFactor: 1 };
    for (const tags of g.tagSets) fastest = Math.min(fastest, driveSeconds(tags, 1000, false, free) / 1000);
    byLicence.set(options.licence ?? '', fastest);
  }
  return fastest;
}

/**
 * A figure for the cost still to go from a node that is never too high, so the search can head towards the destination and still
 * find the least-cost route (A*). Uses the landmarks when the file has them, else the straight line at the fastest road's speed.
 */
function costLeft(g: CompactRoadGraph, from: number, to: number, options: RoadOptions, preferred: ReadonlySet<string>): (v: number) => number {
  // The most a cost can fall below the posted-speed time: less traffic than assumed, and a favourite street's discount.
  const scale = (options.trafficFactor ?? DEFAULT_TRAFFIC_FACTOR) * (preferred.size > 0 ? PREFERRED_STREET_FACTOR : 1) * 0.999;
  // The landmarks count the usual wait at lights, so a search set to wait less cannot use them.
  const marks = (options.signalSeconds ?? DEFAULT_SIGNAL_SECONDS) >= DEFAULT_SIGNAL_SECONDS ? g.landmarks : undefined;
  if (!marks) {
    const perMetre = fastestPerMetre(g, options) * scale; // 0.999 covers rounding in the stored lengths and coordinates.
    const lat = g.latE7[to]! / E7, lon = g.lonE7[to]! / E7;
    return (v) => haversine(g.latE7[v]! / E7, g.lonE7[v]! / E7, lat, lon) * perMetre;
  }
  const { count, unit, from: out, to: back } = marks;
  const bound = (v: number, l: number): number => {
    let best = 0;
    const a = out[v * count + l]!, b = out[to * count + l]!;
    if (a !== UNREACHED && b !== UNREACHED && b - a > best) best = b - a;
    const c = back[v * count + l]!, d = back[to * count + l]!;
    if (c !== UNREACHED && d !== UNREACHED && c - d > best) best = c - d;
    return best;
  };
  const use = Array.from({ length: count }, (_, l) => l).sort((x, y) => bound(from, y) - bound(from, x)).slice(0, LANDMARKS_PER_SEARCH);
  const seen = new Float64Array(g.latE7.length).fill(-1);
  return (v) => {
    let h = seen[v]!;
    if (h >= 0) return h;
    let steps = 0;
    for (let i = 0; i < use.length; i++) {
      const s = bound(v, use[i]!);
      if (s > steps) steps = s;
    }
    // One step off: each stored figure was rounded down.
    h = seen[v] = steps > 1 ? (steps - 1) * unit * scale : 0;
    return h;
  };
}

/** Nodes with a turn rule, so the search knows where it must stop and look at the choices properly. */
function ruledNodes(g: CompactRoadGraph): Uint8Array {
  const ruled = new Uint8Array(g.latE7.length);
  for (const key of g.rules.keys()) ruled[Number(key.slice(key.indexOf('|') + 1))] = 1;
  return ruled;
}

/**
 * The only edge worth taking on from node `v`, reached from node `came`, or -1 when there is a real choice to make. Most nodes are
 * bends in a road: one way on, plus the way back. Turning back there can only matter when the node behind has a turn rule (drive past,
 * turn round and arrive from the other side); otherwise the first visit there was cheaper and offered every road.
 */
function onlyWayOn(g: CompactRoadGraph, ruled: Uint8Array, v: number, came: number): number {
  if (ruled[v] || ruled[came]) return -1;
  let only = -1;
  for (let f = g.firstEdge[v]!; f < g.firstEdge[v + 1]!; f++) {
    if (g.edgeTo[f] === came) continue;
    if (only >= 0) return -1;
    only = f;
  }
  return only;
}

const isLane = (tags: Readonly<Record<string, string>>): boolean =>
  /\blane$/i.test(tags.name ?? '') && /^(residential|service|unclassified)$/.test(tags.highway ?? '');

/** What going from edge `a`, which started at node `came`, on to edge `b` adds to the cost. Zero where there is no choice. */
function turnCost(g: CompactRoadGraph, costs: TurnCosts, came: number, a: number, b: number): number {
  const v = g.edgeTo[a]!, next = g.edgeTo[b]!;
  if (next === came) return costs.uturn;
  let choice = false;
  for (let f = g.firstEdge[v]!; f < g.firstEdge[v + 1]! && !choice; f++) choice = f !== b && g.edgeTo[f] !== came;
  if (!choice) return 0; // a bend in the road, however sharp
  // East and north offsets of each leg; their cross and dot products give the change of direction.
  const shrink = Math.cos((g.latE7[v]! / E7) * (Math.PI / 180));
  const x1 = (g.lonE7[v]! - g.lonE7[came]!) * shrink, y1 = g.latE7[v]! - g.latE7[came]!;
  const x2 = (g.lonE7[next]! - g.lonE7[v]!) * shrink, y2 = g.latE7[next]! - g.latE7[v]!;
  const angle = Math.atan2(x1 * y2 - y1 * x2, x1 * x2 + y1 * y2); // positive is to the left
  const turn = Math.abs(angle) < Math.PI / 4 ? 0 : angle > 0 ? costs.left : costs.right;
  const intoLane = isLane(g.tagSets[g.wayTags[g.edgeWay[b]! >>> 1]!]!) && !isLane(g.tagSets[g.wayTags[g.edgeWay[a]! >>> 1]!]!);
  return turn + (intoLane ? costs.lane : 0);
}

/** Least-cost drive between two nodes (A* over directed edges, so turn restrictions work); undefined when there is none. */
export function routeCompact(g: CompactRoadGraph, from: number, to: number, options: RoadOptions = {}): CompactRoute | undefined {
  const n = g.latE7.length;
  if (from < 0 || to < 0 || from >= n || to >= n) return undefined;
  const point = (i: number) => ({ lat: g.latE7[i]! / E7, lon: g.lonE7[i]! / E7 });
  if (from === to) return { path: [from], edges: [], points: [point(from)], metres: 0, seconds: 0, cost: 0, tolledMetres: 0 };
  const preferred = preferredSet(options);
  const dist = new Float64Array(g.edgeTo.length).fill(Infinity);
  const prev = new Int32Array(g.edgeTo.length).fill(-1);
  const open = new Heap();
  const read = edgeReader(g, options, preferred);
  const remaining = costLeft(g, from, to, options, preferred);
  const ruled = ruledNodes(g);
  // Offers edge `e`, then follows the road on through its bends without queueing each one: only the next real choice (or the
  // destination) goes on the queue. `came` is the node `e` starts at.
  const offer = (e: number, base: number, before: number, came: number): void => {
    let d = base + read.cost(e);
    while (d < dist[e]!) {
      dist[e] = d;
      prev[e] = before;
      const v = g.edgeTo[e]!;
      const on = v === to ? -1 : onlyWayOn(g, ruled, v, came);
      if (on < 0) { open.push(d + remaining(v), e); return; }
      d += read.cost(on);
      before = e;
      came = v;
      e = on;
    }
  };
  const turningBack = (e: number): number => {
    if (options.heading === undefined) return 0;
    const v = g.edgeTo[e]!;
    const east = (g.lonE7[v]! - g.lonE7[from]!) * Math.cos((g.latE7[from]! / E7) * (Math.PI / 180));
    const bearing = (Math.atan2(east, g.latE7[v]! - g.latE7[from]!) * 180) / Math.PI;
    const off = Math.abs(((((bearing - options.heading) % 360) + 540) % 360) - 180);
    return off > 120 ? TURN_BACK_SECONDS : 0;
  };
  for (let e = g.firstEdge[from]!; e < g.firstEdge[from + 1]!; e++) offer(e, turningBack(e), -1, from);
  let last = -1;
  while (open.size > 0) {
    const [key, e] = open.pop();
    const d = dist[e]!;
    const v = g.edgeTo[e]!;
    if (key > d + remaining(v)) continue; // a dearer, earlier offer of an edge since reached more cheaply
    if (v === to) { last = e; break; }
    const way = g.wayId[g.edgeWay[e]! >>> 1]!;
    const rule = g.rules.size > 0 ? g.rules.get(`${way}|${v}`) : undefined;
    // Where this edge started is only needed to spot a U-turn: it is where its predecessor ended.
    const came = prev[e]! < 0 ? from : g.edgeTo[prev[e]!]!;
    for (let f = g.firstEdge[v]!; f < g.firstEdge[v + 1]!; f++) {
      if (rule && !ruleAllows(rule, way, came, g.wayId[g.edgeWay[f]! >>> 1]!, g.edgeTo[f]!)) continue;
      offer(f, options.turnCosts ? d + turnCost(g, options.turnCosts, came, e, f) : d, e, v);
    }
  }
  if (last < 0) return undefined;
  const edges: number[] = [];
  for (let e = last; e !== -1; e = prev[e]!) edges.push(e);
  edges.reverse();
  const path = [from, ...edges.map((e) => g.edgeTo[e]!)];
  let metres = 0, seconds = 0, tolledMetres = 0;
  for (const e of edges) {
    metres += g.edgeMetres[e]!;
    seconds += read.seconds(e);
    if (g.tagSets[g.wayTags[g.edgeWay[e]! >>> 1]!]!.toll === 'yes') tolledMetres += g.edgeMetres[e]!;
  }
  return { path, edges, points: path.map(point), metres, seconds, cost: dist[last]!, tolledMetres };
}
