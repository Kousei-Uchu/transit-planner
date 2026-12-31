/**
 * Road graph, first slice (M10h; docs/road-navigation.md section 8). Pure logic: OpenStreetMap nodes and ways in, a
 * directed graph for driving or cycling out, and a least-cost route over it. The edge costs come from `drivingPrefs.ts`
 * and `cycling.ts`. Not built: turn restrictions, traffic signal delays, lanes per turn, tiles, a real-data run, speed
 * on the phone. Every default speed is proposed.
 */
import { driveCost, NO_DRIVE_PREFS, type DrivePrefs, type JunctionShape, type RoadPiece } from './drivingPrefs';
import { licenceSpeedKmh, type LicenceId } from './licence';
import { cycleLeg, DEFAULT_CYCLE_PROFILE, type CycleProfile } from './cycling';

export interface OsmNode {
  id: number;
  lat: number;
  lon: number;
  /** Height in metres, when a source gave one; used for gradients when cycling. */
  ele?: number;
  tags?: Readonly<Record<string, string>>;
}
export interface OsmWay {
  id: number;
  nodes: readonly number[];
  tags: Readonly<Record<string, string>>;
}
export interface OsmRelation {
  id: number;
  tags: Readonly<Record<string, string>>;
  members: readonly { type: 'node' | 'way' | 'relation'; ref: number; role: string }[];
}
export interface OsmData {
  nodes: readonly OsmNode[];
  ways: readonly OsmWay[];
  /** Turn restrictions are read from these (type=restriction, one via node). Via ways are not handled. */
  relations?: readonly OsmRelation[];
}

export type RoadMode = 'drive' | 'cycle';

export interface RoadEdge {
  /** Unique within the graph. */
  id: number;
  from: number;
  to: number;
  metres: number;
  seconds: number;
  /** Weighted seconds: what the router minimises. */
  cost: number;
  wayId: number;
  /** Cycling only: the rider gets off and pushes. */
  walking?: boolean;
  /** Driving only: the way is tagged `toll=yes`. */
  toll?: boolean;
}

/** What a node says about leaving it after arriving along one way: ways that are banned, or the only ways allowed. */
export interface TurnRule {
  noTo: Set<number>;
  onlyTo: Set<number>;
}

export interface RoadGraph {
  mode: RoadMode;
  /** Keyed `fromWayId|viaNodeId`. Assumes the from way ends at the via node, as OpenStreetMap maps restrictions. */
  rules: Map<string, TurnRule>;
  lat: Float64Array;
  lon: Float64Array;
  /** OSM node id for each graph index. */
  ids: number[];
  adj: RoadEdge[][];
}

export interface RoadOptions {
  drive?: DrivePrefs;
  cycle?: CycleProfile;
  /** Driving: plan with the lower of the posted limit and this licence's cap (v140). Undefined: the posted limit. */
  licence?: LicenceId;
  /** Driving: average wait added when an edge ends at traffic lights. Proposed 15 s, untried; 0 turns it off. */
  signalSeconds?: number;
  /** Driving: multiplies every driving time to stand in for traffic (v165). Default {@link DEFAULT_TRAFFIC_FACTOR}; 1 means free flow. */
  trafficFactor?: number;
  /** Places to keep out of: an edge ending inside one costs 3 times as much (avoid, proposed) or is dropped (never). */
  avoidAreas?: readonly AvoidArea[];
  /** Driving on the compact graph (v198): 1 for each edge that must not be used, from `closedEdges`. */
  closedEdges?: Uint8Array;
  /** Street names to favour: an edge on a way with one of these names costs 0.8 times as much (proposed). Compared ignoring case. */
  preferStreets?: readonly string[];
  /** Driving on the compact graph: what turns cost when choosing a route. Undefined: nothing. */
  turnCosts?: TurnCosts;
  /**
   * Driving on the compact graph: what the time on a toll road is multiplied by when choosing a route (v174), so it is only taken
   * when it saves real time. Not counted in the drive time shown. Undefined: tolls make no difference.
   */
  tollFactor?: number;
  /**
   * Driving on the compact graph: the compass course the car is already on, in degrees (v177). Setting off more than 120 degrees
   * away from it costs {@link TURN_BACK_SECONDS}, so a new route does not start by asking for a U-turn when there is another way.
   */
  heading?: number;
}

/** Proposed, not tried in a car. */
export const TURN_BACK_SECONDS = 120;

/** A toll road has to save about a fifth of the time spent on it to be worth choosing. */
export const DEFAULT_TOLL_FACTOR = 1.2;

export interface AvoidArea {
  lat: number;
  lon: number;
  radiusMetres: number;
  strength: 'avoid' | 'never';
}

export const AVOID_AREA_FACTOR = 3;
export const PREFERRED_STREET_FACTOR = 0.8;

export const DEFAULT_SIGNAL_SECONDS = 15;

/**
 * A ROUGH FIX (v165): one number for traffic, all day, every road. Five trips compared with a map app on 27 December 2026 had distances
 * within 7 percent but times 8 to 18 percent shorter (mean about 13 percent), so driving times are multiplied by 1.13. It does not know
 * the time of day, school terms, events or the road; adaptive traffic prediction is on the roadmap (X10).
 */
export const DEFAULT_TRAFFIC_FACTOR = 1.13;

/** Km/h when a way has no usable `maxspeed`. Proposed; NSW built-up default is 50. */
export const DEFAULT_KMH: Record<string, number> = {
  motorway: 100, trunk: 80, primary: 60, secondary: 60, tertiary: 50,
  unclassified: 50, residential: 50, living_street: 10, service: 20,
};
const DRIVABLE = new Set(Object.keys(DEFAULT_KMH));
const CYCLABLE = new Set([...DRIVABLE, 'motorway', 'cycleway', 'footway', 'pedestrian', 'path', 'track', 'steps']);
const NON_ACCESS = new Set(['no', 'private']);

export function haversine(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const rad = Math.PI / 180;
  const dLat = (bLat - aLat) * rad;
  const dLon = (bLon - aLon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function bearing(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const rad = Math.PI / 180;
  const y = Math.sin((bLon - aLon) * rad) * Math.cos(bLat * rad);
  const x = Math.cos(aLat * rad) * Math.sin(bLat * rad) - Math.sin(aLat * rad) * Math.cos(bLat * rad) * Math.cos((bLon - aLon) * rad);
  return ((Math.atan2(y, x) / rad) + 360) % 360;
}

/** A posted limit in km/h, or undefined for "none", "signals", mph values we do not convert and other text. */
export function parseMaxspeed(value: string | undefined): number | undefined {
  const m = /^(\d{1,3})(\s*km\/h)?$/.exec((value ?? '').trim());
  return m ? Number(m[1]) : undefined;
}

const baseHighway = (tags: Readonly<Record<string, string>>): string => (tags.highway ?? '').replace(/_link$/, '');

/** Whether the way is one-way in its drawn direction (1), against it (-1), or not (0), for cars. */
function carOneway(tags: Readonly<Record<string, string>>): -1 | 0 | 1 {
  const o = tags.oneway;
  if (o === '-1' || o === 'reverse') return -1;
  if (o === 'yes' || o === 'true' || o === '1') return 1;
  if (o === 'no') return 0;
  return tags.junction === 'roundabout' || baseHighway(tags) === 'motorway' ? 1 : 0;
}

function carMayUse(tags: Readonly<Record<string, string>>): boolean {
  if (!DRIVABLE.has(baseHighway(tags))) return false;
  if (tags.service === 'driveway' || tags.service === 'parking_aisle') return false;
  for (const k of ['access', 'motor_vehicle', 'motorcar', 'vehicle']) if (tags[k] && NON_ACCESS.has(tags[k]!)) return false;
  return true;
}

export const drivableWays = (data: OsmData): OsmWay[] => data.ways.filter((w) => carMayUse(w.tags));

/** What each node touches, the roundabout each node sits on, and the shape of each junction. None of it depends on preferences. */
export function roadContext(usable: readonly OsmWay[], byId: ReadonlyMap<number, OsmNode>, mode: RoadMode) {
  const touching = new Map<number, OsmWay[]>();
  for (const w of usable) for (const id of new Set(w.nodes)) (touching.get(id) ?? touching.set(id, []).get(id)!).push(w);

  const roundabouts = new Map<number, { exits: number; signals: boolean }>();
  if (mode === 'drive') {
    for (const w of usable.filter((x) => x.tags.junction === 'roundabout')) {
      const exits = new Set<number>();
      let signals = false;
      for (const id of w.nodes) {
        if (byId.get(id)?.tags?.highway === 'traffic_signals') signals = true;
        for (const other of touching.get(id) ?? []) if (other.tags.junction !== 'roundabout') exits.add(other.id);
      }
      const info = { exits: exits.size, signals };
      for (const id of w.nodes) roundabouts.set(id, info);
    }
  }

  const junctionAt = (id: number): JunctionShape | undefined => {
    const here = byId.get(id);
    const ways = touching.get(id);
    if (!here || !ways || ways.length < 2) return undefined;
    const legs: { bearingDeg: number; lanes: number }[] = [];
    for (const w of ways) {
      w.nodes.forEach((nid, i) => {
        if (nid !== id) return;
        for (const j of [i - 1, i + 1]) {
          const other = byId.get(w.nodes[j] ?? -1);
          if (other) legs.push({ bearingDeg: bearing(here.lat, here.lon, other.lat, other.lon), lanes: Number(w.tags.lanes) || 1 });
        }
      });
    }
    return { legs, signals: here.tags?.highway === 'traffic_signals', merges: 0 };
  };
  return { roundabouts, junctionAt };
}

/** Which ways along a drawn segment a car may go: [forward, backward]. */
export function driveDirections(tags: Readonly<Record<string, string>>): [boolean, boolean] {
  const oneway = carOneway(tags);
  return [oneway !== -1, oneway !== 1];
}

/** Seconds to drive one segment: the planned speed, the wait when it ends at lights, and the traffic factor. */
export function driveSeconds(tags: Readonly<Record<string, string>>, metres: number, toSignals: boolean, options: RoadOptions): number {
  const kmh = parseMaxspeed(tags.maxspeed) ?? DEFAULT_KMH[baseHighway(tags)] ?? 50;
  const planKmh = options.licence ? licenceSpeedKmh(kmh, options.licence) : kmh;
  const lights = toSignals && tags.junction !== 'roundabout' ? options.signalSeconds ?? DEFAULT_SIGNAL_SECONDS : 0;
  return (metres / (planKmh / 3.6) + lights) * (options.trafficFactor ?? DEFAULT_TRAFFIC_FACTOR);
}

/**
 * What a manoeuvre adds when choosing a route, in seconds (v172). It steers away from zig-zags and back lanes but is not counted
 * in the drive time shown, which was calibrated without it. Used by the compact road graph only.
 */
export interface TurnCosts {
  left: number;
  /** Across oncoming traffic, so dearer than a left in Australia. */
  right: number;
  uturn: number;
  /** Turning off a street into a lane. */
  lane: number;
}
export const DEFAULT_TURN_COSTS: TurnCosts = { left: 5, right: 10, uturn: 60, lane: 30 };

export const preferredSet = (options: RoadOptions): Set<string> =>
  new Set((options.preferStreets ?? []).map((n) => n.trim().toLowerCase()).filter((n) => n !== ''));

/** What the avoid areas and preferred streets do to an edge's cost; Infinity when it must not be used. */
export function placeFactor(toLat: number, toLon: number, name: string | undefined, options: RoadOptions, preferred: ReadonlySet<string>): number {
  let factor = 1;
  for (const area of options.avoidAreas ?? []) {
    if (haversine(area.lat, area.lon, toLat, toLon) > area.radiusMetres) continue;
    if (area.strength === 'never') return Infinity;
    factor = Math.max(factor, AVOID_AREA_FACTOR);
  }
  return preferred.has((name ?? '').trim().toLowerCase()) ? factor * PREFERRED_STREET_FACTOR : factor;
}

/** Turn restrictions, keyed `fromWayId|viaIndex`, for the nodes `indexOf` knows. */
export function turnRules(data: OsmData, mode: RoadMode, indexOf: (nodeId: number) => number | undefined): Map<string, TurnRule> {
  const rules = new Map<string, TurnRule>();
  const restrictionKey = mode === 'drive' ? ['restriction', 'restriction:motorcar'] : ['restriction:bicycle'];
  const exceptions = mode === 'drive' ? ['motorcar', 'motor_vehicle', 'vehicle'] : ['bicycle'];
  for (const rel of data.relations ?? []) {
    if (rel.tags.type !== 'restriction' && rel.tags.type !== 'restriction:bicycle') continue;
    const kind = rel.tags.type === 'restriction:bicycle' ? rel.tags['restriction:bicycle'] ?? rel.tags.restriction : restrictionKey.map((k) => rel.tags[k]).find((v) => v);
    if (!kind || (rel.tags.type === 'restriction:bicycle') !== (mode === 'cycle')) continue;
    if ((rel.tags.except ?? '').split(';').some((x) => exceptions.includes(x.trim()))) continue;
    const via = rel.members.filter((m) => m.role === 'via');
    const fromWay = rel.members.find((m) => m.role === 'from' && m.type === 'way');
    const toWay = rel.members.find((m) => m.role === 'to' && m.type === 'way');
    if (via.length !== 1 || via[0]!.type !== 'node' || !fromWay || !toWay) continue;
    const viaIndex = indexOf(via[0]!.ref);
    if (viaIndex === undefined) continue;
    const key = `${fromWay.ref}|${viaIndex}`;
    const rule = rules.get(key) ?? { noTo: new Set<number>(), onlyTo: new Set<number>() };
    if (kind.startsWith('no_')) rule.noTo.add(toWay.ref);
    else if (kind.startsWith('only_')) rule.onlyTo.add(toWay.ref);
    else continue;
    rules.set(key, rule);
  }
  return rules;
}

/** Whether a rule lets a vehicle that arrived along `arriveWay` (from node `arriveFrom`) leave along `leaveWay` to `leaveTo`. */
export function ruleAllows(rule: TurnRule, arriveWay: number, arriveFrom: number, leaveWay: number, leaveTo: number): boolean {
  const uTurn = leaveWay === arriveWay && leaveTo === arriveFrom;
  if (rule.noTo.has(leaveWay) && (leaveWay !== arriveWay || uTurn)) return false;
  return rule.onlyTo.size === 0 || rule.onlyTo.has(leaveWay);
}

/** Builds the graph for one mode. Every pair of neighbouring nodes in a way becomes an edge each way it may be used. */
export function buildRoadGraph(data: OsmData, mode: RoadMode, options: RoadOptions = {}): RoadGraph {
  const drive = options.drive ?? NO_DRIVE_PREFS;
  const profile = options.cycle ?? DEFAULT_CYCLE_PROFILE;
  const byId = new Map<number, OsmNode>();
  for (const n of data.nodes) byId.set(n.id, n);

  const preferred = preferredSet(options);
  const usable = mode === 'drive' ? drivableWays(data) : data.ways.filter((w) => CYCLABLE.has(baseHighway(w.tags)));
  const { roundabouts, junctionAt } = roadContext(usable, byId, mode);
  const wantsJunctions = mode === 'drive' && (drive.set.complicated ?? 'off') !== 'off';

  const index = new Map<number, number>();
  const ids: number[] = [];
  const idx = (id: number): number => {
    let i = index.get(id);
    if (i === undefined) { i = ids.length; index.set(id, i); ids.push(id); }
    return i;
  };
  const edges: { from: number; edge: Omit<RoadEdge, 'id' | 'from'> }[] = [];

  for (const w of usable) {
    const [forwardOk, backwardOk] = mode === 'drive' ? driveDirections(w.tags) : [true, true];
    for (let i = 0; i + 1 < w.nodes.length; i++) {
      const a = byId.get(w.nodes[i]!);
      const b = byId.get(w.nodes[i + 1]!);
      if (!a || !b) continue;
      const metres = haversine(a.lat, a.lon, b.lat, b.lon);
      for (const backward of [false, true]) {
        if (!(backward ? backwardOk : forwardOk)) continue;
        const [from, to] = backward ? [b, a] : [a, b];
        let edge: Omit<RoadEdge, 'id' | 'from'> | undefined;
        if (mode === 'drive') {
          const seconds = driveSeconds(w.tags, metres, to.tags?.highway === 'traffic_signals', options);
          const piece: RoadPiece = { tags: w.tags };
          const r = roundabouts.get(to.id);
          if (w.tags.junction === 'roundabout' && r) piece.roundabout = r;
          if (wantsJunctions) piece.junction = junctionAt(to.id);
          const cost = driveCost(piece, seconds, drive);
          if (Number.isFinite(cost)) edge = { to: idx(to.id), metres, seconds, cost, wayId: w.id, ...(w.tags.toll === 'yes' ? { toll: true } : {}) };
        } else {
          const gradient = from.ele !== undefined && to.ele !== undefined && metres > 0 ? (to.ele - from.ele) / metres : undefined;
          const leg = cycleLeg({ tags: w.tags, metres, backward, ...(gradient === undefined ? {} : { gradient }) }, profile);
          if (leg) edge = { to: idx(to.id), metres, seconds: leg.seconds, cost: leg.cost, wayId: w.id, ...(leg.walking ? { walking: true } : {}) };
        }
        if (edge) {
          const factor = placeFactor(to.lat, to.lon, w.tags.name, options, preferred);
          if (factor === Infinity) continue;
          edge = { ...edge, cost: edge.cost * factor };
          edges.push({ from: idx(from.id), edge });
        }
      }
    }
  }

  const lat = new Float64Array(ids.length);
  const lon = new Float64Array(ids.length);
  ids.forEach((id, i) => { const n = byId.get(id)!; lat[i] = n.lat; lon[i] = n.lon; });
  const adj: RoadEdge[][] = ids.map(() => []);
  let nextId = 0;
  for (const { from, edge } of edges) adj[from]!.push({ ...edge, id: nextId++, from });

  const rules = turnRules(data, mode, (id) => index.get(id));
  return { mode, rules, lat, lon, ids, adj };
}

/** The graph index of the closest node that has an edge, within `maxMetres`; undefined when none is. */
/** Whether a vehicle that arrived along `arrive` may leave along `leave`. Going straight on along the same way is never a restricted turn; coming straight back is. */
export function turnAllowed(graph: RoadGraph, arrive: RoadEdge, leave: RoadEdge): boolean {
  const rule = graph.rules.get(`${arrive.wayId}|${arrive.to}`);
  return !rule || ruleAllows(rule, arrive.wayId, arrive.from, leave.wayId, leave.to);
}

export function nearestNode(graph: RoadGraph, lat: number, lon: number, maxMetres = 200): number | undefined {
  let best: number | undefined;
  let bestD = maxMetres;
  for (let i = 0; i < graph.ids.length; i++) {
    if (graph.adj[i]!.length === 0) continue;
    const d = haversine(lat, lon, graph.lat[i]!, graph.lon[i]!);
    if (d <= bestD) { bestD = d; best = i; }
  }
  return best;
}

export interface RoadRoute {
  /** Graph indices from start to end. */
  path: number[];
  /** OSM node ids, same order. */
  nodeIds: number[];
  metres: number;
  seconds: number;
  cost: number;
  /** Metres where a cyclist pushes. */
  pushedMetres: number;
  /** Metres on ways tagged as toll roads, so the route can say it has tolls before prices exist (M10i). */
  tolledMetres: number;
}

/** Least-cost route between two graph indices (Dijkstra, binary heap); undefined when there is none. */
export function routeRoad(graph: RoadGraph, from: number, to: number): RoadRoute | undefined {
  const n = graph.ids.length;
  if (from < 0 || to < 0 || from >= n || to >= n) return undefined;
  if (graph.rules.size > 0) return routeWithTurns(graph, from, to);
  const dist = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const via: (RoadEdge | undefined)[] = new Array(n);
  const heap: [number, number][] = [];
  const push = (d: number, v: number) => {
    heap.push([d, v]);
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p]![0] <= heap[i]![0]) break;
      [heap[p], heap[i]] = [heap[i]!, heap[p]!];
      i = p;
    }
  };
  const pop = (): [number, number] => {
    const top = heap[0]!;
    const last = heap.pop()!;
    if (heap.length > 0) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < heap.length && heap[l]![0] < heap[m]![0]) m = l;
        if (r < heap.length && heap[r]![0] < heap[m]![0]) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i]!, heap[m]!];
        i = m;
      }
    }
    return top;
  };
  dist[from] = 0;
  push(0, from);
  while (heap.length > 0) {
    const [d, v] = pop();
    if (d > dist[v]!) continue;
    if (v === to) break;
    for (const e of graph.adj[v]!) {
      const nd = d + e.cost;
      if (nd < dist[e.to]!) { dist[e.to] = nd; prev[e.to] = v; via[e.to] = e; push(nd, e.to); }
    }
  }
  if (!Number.isFinite(dist[to]!)) return undefined;
  const path: number[] = [];
  let metres = 0, seconds = 0, pushedMetres = 0, tolledMetres = 0;
  for (let v = to; v !== -1; v = prev[v]!) {
    path.push(v);
    const e = via[v];
    if (v !== from && e) { metres += e.metres; seconds += e.seconds; if (e.walking) pushedMetres += e.metres; if (e.toll) tolledMetres += e.metres; }
  }
  path.reverse();
  return { path, nodeIds: path.map((i) => graph.ids[i]!), metres, seconds, cost: dist[to]!, pushedMetres, tolledMetres };
}

/** Same search as `routeRoad`, but over directed edges, so a turn restriction can depend on how the vehicle arrived. */
function routeWithTurns(graph: RoadGraph, from: number, to: number): RoadRoute | undefined {
  if (from === to) return { path: [from], nodeIds: [graph.ids[from]!], metres: 0, seconds: 0, cost: 0, pushedMetres: 0, tolledMetres: 0 };
  const edgeCount = graph.adj.reduce((sum, list) => sum + list.length, 0);
  const dist = new Float64Array(edgeCount).fill(Infinity);
  const prev = new Int32Array(edgeCount).fill(-1);
  const byId = new Array<RoadEdge>(edgeCount);
  for (const list of graph.adj) for (const e of list) byId[e.id] = e;
  // A plain sorted insert keeps this short; it is the slow path, used only where restrictions exist. Measure before improving.
  const open: [number, number][] = [];
  const push = (d: number, id: number) => {
    let i = open.length;
    while (i > 0 && open[i - 1]![0] < d) i--;
    open.splice(i, 0, [d, id]);
  };
  for (const e of graph.adj[from]!) { dist[e.id] = e.cost; push(e.cost, e.id); }
  let last = -1;
  while (open.length > 0) {
    const [d, id] = open.pop()!;
    if (d > dist[id]!) continue;
    const e = byId[id]!;
    if (e.to === to) { last = id; break; }
    for (const f of graph.adj[e.to]!) {
      if (!turnAllowed(graph, e, f)) continue;
      const nd = d + f.cost;
      if (nd < dist[f.id]!) { dist[f.id] = nd; prev[f.id] = id; push(nd, f.id); }
    }
  }
  if (last < 0) return undefined;
  const used: RoadEdge[] = [];
  for (let id = last; id !== -1; id = prev[id]!) used.push(byId[id]!);
  used.reverse();
  const path = [from, ...used.map((e) => e.to)];
  let metres = 0, seconds = 0, pushedMetres = 0, tolledMetres = 0;
  for (const e of used) { metres += e.metres; seconds += e.seconds; if (e.walking) pushedMetres += e.metres; if (e.toll) tolledMetres += e.metres; }
  return { path, nodeIds: path.map((i) => graph.ids[i]!), metres, seconds, cost: dist[last]!, pushedMetres, tolledMetres };
}
