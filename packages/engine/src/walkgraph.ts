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

/**
 * What kind of road crossing a node is, kept per node (v75, for walking guidance, docs/walking-guidance.md section 5).
 * 0 means no crossing is mapped here, which is not the same as "safe to cross anywhere".
 */
export const CROSSING = { none: 0, signals: 1, zebra: 2, marked: 3, uncontrolled: 4, unmarked: 5, rail: 6, busway: 7 } as const;
export type CrossingName = keyof typeof CROSSING;
const CROSSING_NAMES = Object.keys(CROSSING) as CrossingName[];

/**
 * The crossing kind a node's OpenStreetMap tags give, strongest first: rail (v85: `railway=level_crossing`, `crossing` or
 * `tram_crossing`, which wins over any road crossing tags on the same node), signals, zebra, marked, uncontrolled, unmarked.
 * A `highway=crossing` node that says nothing more counts as marked, which is also how its waiting time is costed.
 * `highway=traffic_signals` alone counts as signals (the same rule as the +20 s). A node with no crossing tags is 0.
 */
export function crossingKindOf(tags: Record<string, string> | undefined): number {
  if (!tags) return CROSSING.none;
  if (tags.railway === 'level_crossing' || tags.railway === 'crossing' || tags.railway === 'tram_crossing') return CROSSING.rail;
  const kind = tags.crossing ?? tags['crossing:markings'];
  if (tags.highway === 'traffic_signals' || tags.crossing === 'traffic_signals' || tags['crossing:signals'] === 'yes') return CROSSING.signals;
  if (tags.highway !== 'crossing' && tags.crossing === undefined) return CROSSING.none;
  if (kind === 'zebra' || tags['crossing:markings'] === 'zebra' || tags.crossing_ref === 'zebra') return CROSSING.zebra;
  if (kind === 'uncontrolled') return CROSSING.uncontrolled;
  if (kind === 'unmarked') return CROSSING.unmarked;
  return CROSSING.marked;
}

// ---------------------------------------------------------------------------
// Graph
// ---------------------------------------------------------------------------

/**
 * What kind of way an edge belongs to, kept per edge (v78, for walking guidance, docs/walking-guidance.md section 5).
 * Low 4 bits of an edge's code: a `ROAD_CLASS` value. 0 means unknown (a way whose tags give no class), not "small".
 */
/**
 * Landmarks kept per node (v82, docs/walking-guidance.md section 2.1): things a walker sees without looking for them. Only
 * station entrances so far, because the downloaded tiles hold only the nodes of walkable ways: a mapped entrance usually sits
 * on the footpath that leads in. Buildings, parks and venues need a bigger download (docs/open-questions.md Q34).
 */
export const LANDMARK = { none: 0, station_entrance: 1, park: 2, public_building: 3 } as const;
export type LandmarkName = keyof typeof LANDMARK;
const LANDMARK_NAMES = Object.keys(LANDMARK) as LandmarkName[];

/**
 * The landmark kind of a feature from the landmark download (scripts/fetch-landmarks.sh, v83, Q34): a station entrance, a
 * named park, or a named public building (town hall, library, place of worship, museum, stadium, shopping centre). A park
 * or building with no name is no help to a walker and gives none.
 */
export function poiKindOf(tags: Record<string, string> | undefined): number {
  if (!tags) return LANDMARK.none;
  const entrance = landmarkKindOf(tags);
  if (entrance !== LANDMARK.none) return entrance;
  if (streetNameOf(tags) === undefined) return LANDMARK.none;
  if (tags.leisure === 'park') return LANDMARK.park;
  if (['townhall', 'library', 'place_of_worship'].includes(tags.amenity ?? '') || tags.tourism === 'museum' || tags.leisure === 'stadium' || tags.shop === 'mall') return LANDMARK.public_building;
  return LANDMARK.none;
}

/** How far apart points along a park or building outline are kept, in metres. */
export const LANDMARK_OUTLINE_SPACING_M = 25;

/** The landmark kind a node's tags give: `railway=train_station_entrance` or `railway=subway_entrance` is a station entrance. */
export function landmarkKindOf(tags: Record<string, string> | undefined): number {
  if (!tags) return LANDMARK.none;
  if (tags.railway === 'train_station_entrance' || tags.railway === 'subway_entrance') return LANDMARK.station_entrance;
  return LANDMARK.none;
}

export const ROAD_CLASS = { unknown: 0, path: 1, service: 2, pedestrian: 3, local: 4, collector: 5, arterial: 6, main: 7, trunk: 8 } as const;
export type RoadClassName = keyof typeof ROAD_CLASS;
export const ROAD_CLASS_NAMES = Object.keys(ROAD_CLASS) as RoadClassName[];
/** Edge code bits above the class: the edge is on a bridge or in a tunnel, so a road it passes over or under is not crossed. */
export const EDGE_BRIDGE = 0x10;
export const EDGE_TUNNEL = 0x20;
/** v85: the way is a link road (`highway=*_link`: a slip lane or ramp), so a crossing of it is a slip-lane crossing. */
export const EDGE_LINK = 0x40;
/**
 * v86: on a road (class local or bigger) the way says it has no footpath on either side (`sidewalk=no` or `none`, or both sides
 * `no`), so a walker is on the carriageway. Shares the bit with `EDGE_SHARED`, which only footpaths and cycleways get: a way
 * is never both, and `isNoFootpathCode` / `isSharedPathCode` check the class. Nothing is said for a road with no sidewalk tag at all.
 */
export const EDGE_NO_FOOTPATH = 0x80;
/** v85: a footpath or cycleway that both walkers and cyclists may use and that is not marked `segregated=yes`, so riders can come up quietly from behind. */
export const EDGE_SHARED = 0x80;
const EDGE_CLASS_MASK = 0x0f;

const CLASS_BY_HIGHWAY: Record<string, number> = {
  footway: ROAD_CLASS.path, path: ROAD_CLASS.path, steps: ROAD_CLASS.path, cycleway: ROAD_CLASS.path, track: ROAD_CLASS.path,
  platform: ROAD_CLASS.path, bridleway: ROAD_CLASS.path, corridor: ROAD_CLASS.path,
  service: ROAD_CLASS.service,
  pedestrian: ROAD_CLASS.pedestrian,
  residential: ROAD_CLASS.local, living_street: ROAD_CLASS.local, unclassified: ROAD_CLASS.local, road: ROAD_CLASS.local,
  tertiary: ROAD_CLASS.collector, tertiary_link: ROAD_CLASS.collector,
  secondary: ROAD_CLASS.arterial, secondary_link: ROAD_CLASS.arterial,
  primary: ROAD_CLASS.main, primary_link: ROAD_CLASS.main,
  trunk: ROAD_CLASS.trunk, trunk_link: ROAD_CLASS.trunk,
};

/**
 * The code kept for every edge of a way: its `ROAD_CLASS` plus the bridge and tunnel bits (and, v85, the link and shared-path bits). A platform with no highway tag is a
 * path. `bridge=no`, `tunnel=no` and an absent tag are not grade-separated; `tunnel=building_passage` and `covered` are not
 * tunnels under a road, so they do not count either.
 */
export function edgeCodeOf(tags: Record<string, string> | undefined): number {
  if (!tags) return ROAD_CLASS.unknown;
  const hw = tags.highway;
  let code: number = hw === undefined ? ROAD_CLASS.path : (CLASS_BY_HIGHWAY[hw] ?? ROAD_CLASS.unknown);
  if (hw !== undefined && hw.endsWith('_link')) code |= EDGE_LINK;
  if (tags.segregated !== 'yes' && (
    (hw === 'cycleway' && FOOT_OK.has(tags.foot ?? '')) ||
    ((hw === 'footway' || hw === 'path' || hw === 'pedestrian') && (tags.bicycle === 'yes' || tags.bicycle === 'designated'))
  )) code |= EDGE_SHARED;
  if ((code & EDGE_CLASS_MASK) >= ROAD_CLASS.local && noSidewalk(tags)) code |= EDGE_NO_FOOTPATH;
  if (tags.bridge !== undefined && tags.bridge !== 'no') code |= EDGE_BRIDGE;
  if (tags.tunnel !== undefined && tags.tunnel !== 'no' && tags.tunnel !== 'building_passage' && tags.tunnel !== 'covered') code |= EDGE_TUNNEL;
  return code;
}

const NO_SIDE = new Set(['no', 'none']);
/** True if the tags say there is no footpath on either side of a road. A tag that is missing, or says `separate`, `yes`, `left`, `right` or `both`, is not "no". */
function noSidewalk(tags: Record<string, string>): boolean {
  if (NO_SIDE.has(tags.sidewalk ?? '') || NO_SIDE.has(tags['sidewalk:both'] ?? '')) return true;
  return NO_SIDE.has(tags['sidewalk:left'] ?? '') && NO_SIDE.has(tags['sidewalk:right'] ?? '');
}

/** True if the edge code is a road with no footpath beside it, going by its own tags (v86). */
export function isNoFootpathCode(code: number): boolean {
  return (code & EDGE_NO_FOOTPATH) !== 0 && (code & EDGE_CLASS_MASK) >= ROAD_CLASS.local;
}

/** True if the edge code is a footpath or cycleway shared with cyclists (v85). */
export function isSharedPathCode(code: number): boolean {
  return (code & EDGE_SHARED) !== 0 && (code & EDGE_CLASS_MASK) < ROAD_CLASS.local;
}

/** The `ROAD_CLASS` value in an edge code. */
export function roadClassOfCode(code: number): number {
  return code & EDGE_CLASS_MASK;
}

/** Longest street name kept, in characters. Longer names are cut off rather than dropped. */
const MAX_NAME_CHARS = 80;

/** The street name a way's tags give: `name`, trimmed, with runs of spaces collapsed; undefined if empty or absent. */
export function streetNameOf(tags: Record<string, string> | undefined): string | undefined {
  const raw = tags?.name;
  if (typeof raw !== 'string') return undefined;
  const name = raw.replace(/\s+/g, ' ').trim();
  return name ? name.slice(0, MAX_NAME_CHARS) : undefined;
}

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
  /** Per node, a `CROSSING` value. Absent in graph files made before v75 (read as "no crossing information"). */
  crossing?: Uint8Array;
  /** Per edge, an edge code (`ROAD_CLASS` in the low 4 bits, then `EDGE_BRIDGE` and `EDGE_TUNNEL`). Absent in files made before v78 (read as "no road class information"). */
  edgeCode?: Uint8Array;
  /** Per edge, an index into `names` (0 means the way has no name). Absent in files made before v80. */
  nameId?: Uint16Array | Uint32Array;
  /** The street names; `names[0]` is always the empty string. Shared by every edge that carries the name. */
  names?: string[];
  /**
   * Per edge, for an unnamed footpath or sidewalk: the name id of the named road running beside it (0 when none was found).
   * Absent in files made before v81. Same width as `nameId`. Found at build time by `findRoadBeside`.
   */
  besideNameId?: Uint16Array | Uint32Array;
  /** Per edge, the `ROAD_CLASS` of the road in `besideNameId` (0 when none). Absent in files made before v81. */
  besideClass?: Uint8Array;
  /**
   * The nodes that are landmarks (v82), sorted by node: `landmarkNode[i]` is a node index, `landmarkKind[i]` a `LANDMARK`
   * value and `landmarkNameId[i]` an index into `names` (0 when it has no name). Sparse, because almost no node is one.
   * Absent in files made before v82.
   */
  landmarkNode?: Uint32Array;
  landmarkKind?: Uint8Array;
  landmarkNameId?: Uint16Array | Uint32Array;
  /**
   * Landmarks that are not walking-graph nodes (v83, from the landmark download): one point per station entrance, and points
   * every `LANDMARK_OUTLINE_SPACING_M` along each park and building outline. Degrees x 1e6, a `LANDMARK` kind and a name id
   * (the shared name table). Absent in files made before v83.
   */
  pointLat?: Int32Array;
  pointLon?: Int32Array;
  pointKind?: Uint8Array;
  pointNameId?: Uint16Array | Uint32Array;
}

/** Points along a polyline, at least `spacingM` apart, with long segments filled in, ends included. */
function outlinePoints(geom: readonly { lat: number; lon: number }[], spacingM: number): { lat: number; lon: number }[] {
  const out: { lat: number; lon: number }[] = [];
  if (geom.length === 0) return out;
  out.push(geom[0]!);
  let sinceLast = 0;
  for (let k = 1; k < geom.length; k++) {
    const a = geom[k - 1]!, b = geom[k]!;
    const d = haversineMeters(a, b);
    let used = 0;
    while (sinceLast + (d - used) >= spacingM) {
      used += spacingM - sinceLast;
      const t = d === 0 ? 0 : used / d;
      out.push({ lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t });
      sinceLast = 0;
    }
    sinceLast += d - used;
  }
  const last = geom[geom.length - 1]!;
  if (sinceLast > spacingM / 4) out.push(last);
  return out;
}

/**
 * How a road "beside" an unnamed footpath is found (v81, docs/walking-guidance.md section 4). A footpath edge borrows a
 * road's name when its midpoint lies within `maxM` of a named road segment (and projects onto that segment, not past its
 * ends), the two run within `maxAngleDeg` of parallel, and both are on the ground or both on a bridge or in a tunnel.
 * `footway=sidewalk` gets the wider distance because a sidewalk is drawn beside the road by definition; other unnamed paths
 * get the narrow one so a path through a park does not take the name of a street it merely passes. First guesses, not tuned.
 */
export const BESIDE_DEFAULTS = { sidewalkMaxM: 20, otherPathMaxM: 10, maxAngleDeg: 25, minClass: ROAD_CLASS.pedestrian } as const;

export interface BuildStats { /** Landmarks from the landmark download that are not graph nodes, by kind (each feature once), and the points kept for them (v83). */ pointLandmarks?: { byKind: Record<string, number>; points: number }; /** Landmark nodes on walkable ways, by kind, and how many of them have a name (v82). */ landmarks?: { byKind: Record<string, number>; named: number }; /** Unnamed footpath edges (each way once) that borrowed the name of a road beside them, and their share of all unnamed path edges. */ beside?: { edges: number; shareOfUnnamedPaths: number }; ways: number; nodes: number; edges: number; mainNodes: number; droppedSmallPieces: number; /** Nodes with a mapped crossing, by kind name. */ crossings?: Record<string, number>; /** Edges (each way counted once) by road class name. */ roadClasses?: Record<string, number>; /** Edges on a bridge or in a tunnel (each way counted once). */ gradeSeparated?: { bridge: number; tunnel: number }; /** Distinct street names kept, and the share of edges (each way once) that have one. */ streetNames?: { distinct: number; namedEdgeShare: number } }

/** Smallest connected piece kept as a snap target. Smaller pieces are usually isolated car parks or mapping islands. */
const MIN_MAIN_NODES = 40;

function countCrossings(crossing: Uint8Array): Record<string, number> {
  const out: Record<string, number> = {};
  for (const kind of crossing) if (kind !== CROSSING.none) { const name = CROSSING_NAMES[kind]!; out[name] = (out[name] ?? 0) + 1; }
  return out;
}

function countNamed(nameId: Uint16Array | Uint32Array): number {
  let named = 0;
  for (let i = 0; i < nameId.length; i++) if (nameId[i]) named++;
  return named;
}

function countRoadClasses(edgeCode: Uint8Array): { roadClasses: Record<string, number>; gradeSeparated: { bridge: number; tunnel: number } } {
  const roadClasses: Record<string, number> = {};
  const gradeSeparated = { bridge: 0, tunnel: 0 };
  // Every way is stored in both directions, so halve.
  for (const code of edgeCode) {
    const name = ROAD_CLASS_NAMES.find((k) => ROAD_CLASS[k] === roadClassOfCode(code))!;
    roadClasses[name] = (roadClasses[name] ?? 0) + 0.5;
    if (code & EDGE_BRIDGE) gradeSeparated.bridge += 0.5;
    if (code & EDGE_TUNNEL) gradeSeparated.tunnel += 0.5;
  }
  return { roadClasses, gradeSeparated };
}

/** An element of the landmark download (`out geom`): ways and relation members carry their outline as `geometry`. */
export interface OsmLandmarkElement { type: string; id: number; lat?: number; lon?: number; tags?: Record<string, string>; geometry?: { lat: number; lon: number }[]; members?: { geometry?: { lat: number; lon: number }[] }[] }

export function buildWalkGraph(elements: Iterable<OsmElement>, landmarkElements: Iterable<OsmLandmarkElement> = []): { graph: WalkGraph; stats: BuildStats } {
  const nodeInfo = new Map<number, { lat: number; lon: number; extra: number; crossing: number }>();
  const landmarkInfo = new Map<number, { kind: number; name: string | undefined }>();
  const ways: OsmWay[] = [];
  const seenWay = new Set<number>();
  const busNodes = new Set<number>(); // nodes of busways (v86), which are not walkable but are crossed
  for (const el of elements) {
    if (el.type === 'node') {
      const n = el as OsmNode;
      nodeInfo.set(n.id, { lat: n.lat, lon: n.lon, extra: nodeExtraSec(n.tags), crossing: crossingKindOf(n.tags) });
      const lk = landmarkKindOf(n.tags);
      if (lk !== LANDMARK.none) landmarkInfo.set(n.id, { kind: lk, name: streetNameOf(n.tags) });
    } else if (el.type === 'way') {
      const w = el as OsmWay;
      if (Array.isArray(w.nodes) && (w.tags?.highway === 'busway' || w.tags?.highway === 'bus_guideway')) for (const id of w.nodes) busNodes.add(id);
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
  const crossing = new Uint8Array(n);
  used.forEach((id, i) => {
    const info = nodeInfo.get(id)!;
    latMicro[i] = Math.round(info.lat * MICRO);
    lonMicro[i] = Math.round(info.lon * MICRO);
    extraSec[i] = info.extra;
    crossing[i] = info.crossing === CROSSING.rail ? info.crossing : busNodes.has(id) ? CROSSING.busway : info.crossing;
  });

  // Undirected edges (pedestrians ignore one-way rules).
  const from: number[] = [];
  const to: number[] = [];
  const len: number[] = [];
  const stp: number[] = [];
  const code: number[] = [];
  const nameOf: number[] = [];
  const names: string[] = [''];
  const nameIndex = new Map<string, number>();
  const parent = new Int32Array(n).map((_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) { parent[x] = parent[parent[x]!]!; x = parent[x]!; }
    return x;
  };
  const besideIndex = roadsBesideIndex(ways, index, latMicro, lonMicro, () => {
    // Name ids are handed out in way order below; the index needs them first, so it shares the same table.
    return { names, nameIndex };
  });
  const besideId: number[] = [];
  const besideCls: number[] = [];
  let besideEdges = 0, unnamedPathEdges = 0;
  for (const w of ways) {
    const isSteps = w.tags?.highway === 'steps' ? 1 : 0;
    const wayCode = edgeCodeOf(w.tags);
    const wayName = streetNameOf(w.tags);
    let wayNameId = 0;
    if (wayName !== undefined) {
      wayNameId = nameIndex.get(wayName) ?? 0;
      if (!wayNameId) { wayNameId = names.length; names.push(wayName); nameIndex.set(wayName, wayNameId); }
    }
    for (let k = 0; k + 1 < w.nodes.length; k++) {
      const a = index.get(w.nodes[k]!);
      const b = index.get(w.nodes[k + 1]!);
      if (a === undefined || b === undefined || a === b) continue;
      const d = haversineMeters(
        { lat: latMicro[a]! / MICRO, lon: lonMicro[a]! / MICRO },
        { lat: latMicro[b]! / MICRO, lon: lonMicro[b]! / MICRO },
      );
      from.push(a, b); to.push(b, a); len.push(d, d); stp.push(isSteps, isSteps); code.push(wayCode, wayCode); nameOf.push(wayNameId, wayNameId);
      let bId = 0, bCls = 0;
      if (wayNameId === 0 && roadClassOfCode(wayCode) === ROAD_CLASS.path && w.tags?.footway !== 'crossing' && w.tags?.highway !== 'crossing') {
        unnamedPathEdges++;
        const maxM = w.tags?.footway === 'sidewalk' ? BESIDE_DEFAULTS.sidewalkMaxM : BESIDE_DEFAULTS.otherPathMaxM;
        const hit = besideIndex.find(latMicro[a]!, lonMicro[a]!, latMicro[b]!, lonMicro[b]!, wayCode & (EDGE_BRIDGE | EDGE_TUNNEL), maxM);
        if (hit) { bId = hit.nameId; bCls = hit.cls; besideEdges++; }
      }
      besideId.push(bId, bId); besideCls.push(bCls, bCls);
      parent[find(a)] = find(b);
    }
  }

  // The landmark download (v83): a station entrance that is a graph node joins the node landmarks; everything else is a point.
  const pLat: number[] = [], pLon: number[] = [], pKind: number[] = [], pName: number[] = [];
  const pByKind: Record<string, number> = {};
  const nameIdFor = (name: string | undefined): number => {
    if (name === undefined) return 0;
    let nid = nameIndex.get(name) ?? 0;
    if (!nid) { nid = names.length; names.push(name); nameIndex.set(name, nid); }
    return nid;
  };
  const seenPoi = new Set<string>();
  for (const el of landmarkElements) {
    const kind = poiKindOf(el.tags);
    if (kind === LANDMARK.none || seenPoi.has(`${el.type}/${el.id}`)) continue;
    seenPoi.add(`${el.type}/${el.id}`); // tiles overlap at their edges
    const name = streetNameOf(el.tags);
    if (el.type === 'node' && typeof el.lat === 'number' && typeof el.lon === 'number') {
      if (index.has(el.id)) { if (!landmarkInfo.has(el.id)) landmarkInfo.set(el.id, { kind, name }); continue; }
      pLat.push(Math.round(el.lat * MICRO)); pLon.push(Math.round(el.lon * MICRO)); pKind.push(kind); pName.push(nameIdFor(name));
      const kn = LANDMARK_NAMES[kind]!; pByKind[kn] = (pByKind[kn] ?? 0) + 1;
      continue;
    }
    const lines = el.geometry ? [el.geometry] : (el.members ?? []).map((mb) => mb.geometry ?? []).filter((g) => g.length > 0);
    if (lines.length === 0) continue;
    const nid = nameIdFor(name);
    for (const line of lines) for (const p of outlinePoints(line, LANDMARK_OUTLINE_SPACING_M)) {
      pLat.push(Math.round(p.lat * MICRO)); pLon.push(Math.round(p.lon * MICRO)); pKind.push(kind); pName.push(nid);
    }
    const kn = LANDMARK_NAMES[kind]!; pByKind[kn] = (pByKind[kn] ?? 0) + 1;
  }

  // Landmarks on a walkable way, in node order. Their names share the street name table.
  const lmNode: number[] = [], lmKind: number[] = [], lmName: number[] = [];
  const lmByKind: Record<string, number> = {};
  let lmNamed = 0;
  used.forEach((osmId, i) => {
    const lm = landmarkInfo.get(osmId);
    if (!lm) return;
    let nid = 0;
    if (lm.name !== undefined) {
      nid = nameIndex.get(lm.name) ?? 0;
      if (!nid) { nid = names.length; names.push(lm.name); nameIndex.set(lm.name, nid); }
      lmNamed++;
    }
    lmNode.push(i); lmKind.push(lm.kind); lmName.push(nid);
    const kn = LANDMARK_NAMES[lm.kind]!;
    lmByKind[kn] = (lmByKind[kn] ?? 0) + 1;
  });

  const m = from.length;
  const offsets = new Uint32Array(n + 1);
  for (let i = 0; i < m; i++) offsets[from[i]! + 1]!++;
  for (let i = 0; i < n; i++) offsets[i + 1]! += offsets[i]!;
  const fill = offsets.slice(0, n);
  const targets = new Uint32Array(m);
  const lengthM = new Float32Array(m);
  const steps = new Uint8Array(m);
  const edgeCode = new Uint8Array(m);
  const nameId = names.length <= 0xffff ? new Uint16Array(m) : new Uint32Array(m);
  const besideNameId = names.length <= 0xffff ? new Uint16Array(m) : new Uint32Array(m);
  const besideClass = new Uint8Array(m);
  for (let i = 0; i < m; i++) {
    const slot = fill[from[i]!]!++;
    targets[slot] = to[i]!;
    lengthM[slot] = len[i]!;
    steps[slot] = stp[i]!;
    edgeCode[slot] = code[i]!;
    nameId[slot] = nameOf[i]!;
    besideNameId[slot] = besideId[i]!;
    besideClass[slot] = besideCls[i]!;
  }

  const size = new Map<number, number>();
  for (let i = 0; i < n; i++) { const r = find(i); size.set(r, (size.get(r) ?? 0) + 1); }
  const main = new Uint8Array(n);
  let mainNodes = 0;
  for (let i = 0; i < n; i++) if ((size.get(find(i)) ?? 0) >= MIN_MAIN_NODES) { main[i] = 1; mainNodes++; }
  let dropped = 0;
  for (const s of size.values()) if (s < MIN_MAIN_NODES) dropped++;

  return {
    graph: { nodeCount: n, latMicro, lonMicro, extraSec, main, offsets, targets, lengthM, steps, crossing, edgeCode, nameId, names, besideNameId, besideClass,
      landmarkNode: Uint32Array.from(lmNode), landmarkKind: Uint8Array.from(lmKind),
      landmarkNameId: names.length <= 0xffff ? Uint16Array.from(lmName) : Uint32Array.from(lmName),
      pointLat: Int32Array.from(pLat), pointLon: Int32Array.from(pLon), pointKind: Uint8Array.from(pKind),
      pointNameId: names.length <= 0xffff ? Uint16Array.from(pName) : Uint32Array.from(pName) },
    stats: { landmarks: { byKind: lmByKind, named: lmNamed }, pointLandmarks: { byKind: pByKind, points: pLat.length }, beside: { edges: besideEdges, shareOfUnnamedPaths: unnamedPathEdges === 0 ? 0 : besideEdges / unnamedPathEdges }, ways: ways.length, nodes: n, edges: m, mainNodes, droppedSmallPieces: dropped, crossings: countCrossings(crossing), ...countRoadClasses(edgeCode), streetNames: { distinct: names.length - 1, namedEdgeShare: m === 0 ? 0 : countNamed(nameId) / m } },
  };
}

/**
 * A grid of named road segments (class `BESIDE_DEFAULTS.minClass` and up), for finding the road beside a footpath. Each
 * segment is filed under every cell its box (grown by the widest search distance) touches, so a query reads one cell.
 * Coordinates are flattened around each query point, which is accurate to well under a metre at these distances.
 */
function roadsBesideIndex(
  ways: readonly OsmWay[], index: ReadonlyMap<number, number>, latMicro: Int32Array, lonMicro: Int32Array,
  table: () => { names: string[]; nameIndex: Map<string, number> },
): { find(aLat: number, aLon: number, bLat: number, bLon: number, grade: number, maxM: number): { nameId: number; cls: number } | undefined } {
  const CELL = 500; // micro-degrees, about 50 m
  const GROW = Math.ceil((Math.max(BESIDE_DEFAULTS.sidewalkMaxM, BESIDE_DEFAULTS.otherPathMaxM) / 111_000) * MICRO);
  const cells = new Map<number, number[]>();
  const seg: number[] = []; // per segment: aLat, aLon, bLat, bLon, nameId, cls, grade
  const { names, nameIndex } = table();
  const key = (iy: number, ix: number): number => (iy + 400_000) * 800_000 + (ix + 400_000);
  for (const w of ways) {
    const code = edgeCodeOf(w.tags);
    const cls = roadClassOfCode(code);
    const name = streetNameOf(w.tags);
    if (name === undefined || cls < BESIDE_DEFAULTS.minClass || cls === ROAD_CLASS.unknown) continue;
    let id = nameIndex.get(name) ?? 0;
    if (!id) { id = names.length; names.push(name); nameIndex.set(name, id); }
    for (let k = 0; k + 1 < w.nodes.length; k++) {
      const a = index.get(w.nodes[k]!), b = index.get(w.nodes[k + 1]!);
      if (a === undefined || b === undefined || a === b) continue;
      const s = seg.length / 7;
      seg.push(latMicro[a]!, lonMicro[a]!, latMicro[b]!, lonMicro[b]!, id, cls, code & (EDGE_BRIDGE | EDGE_TUNNEL));
      const y0 = Math.floor((Math.min(latMicro[a]!, latMicro[b]!) - GROW) / CELL), y1 = Math.floor((Math.max(latMicro[a]!, latMicro[b]!) + GROW) / CELL);
      const x0 = Math.floor((Math.min(lonMicro[a]!, lonMicro[b]!) - GROW) / CELL), x1 = Math.floor((Math.max(lonMicro[a]!, lonMicro[b]!) + GROW) / CELL);
      for (let iy = y0; iy <= y1; iy++) for (let ix = x0; ix <= x1; ix++) {
        const kk = key(iy, ix);
        const list = cells.get(kk);
        if (list) list.push(s); else cells.set(kk, [s]);
      }
    }
  }
  const cosMax = Math.cos((BESIDE_DEFAULTS.maxAngleDeg * Math.PI) / 180);
  return {
    find(aLat, aLon, bLat, bLon, grade, maxM) {
      const midLat = (aLat + bLat) / 2, midLon = (aLon + bLon) / 2;
      const list = cells.get(key(Math.floor(midLat / CELL), Math.floor(midLon / CELL)));
      if (!list) return undefined;
      const kx = (Math.cos((midLat / MICRO) * Math.PI / 180) * 111_320) / MICRO, ky = 110_540 / MICRO; // metres per micro-degree
      const px = (bLon - aLon) * kx, py = (bLat - aLat) * ky;
      const pLen = Math.hypot(px, py);
      if (pLen < 0.5) return undefined; // too short to have a direction
      let best: { nameId: number; cls: number } | undefined, bestD = Infinity;
      for (const s of list) {
        const o = s * 7;
        if (seg[o + 6] !== grade) continue;
        const ax = (seg[o + 1]! - midLon) * kx, ay = (seg[o]! - midLat) * ky;
        const bx = (seg[o + 3]! - midLon) * kx, by = (seg[o + 2]! - midLat) * ky;
        const rx = bx - ax, ry = by - ay;
        const rLen2 = rx * rx + ry * ry;
        if (rLen2 < 0.25) continue;
        if (Math.abs(px * rx + py * ry) / (pLen * Math.sqrt(rLen2)) < cosMax) continue; // not parallel (either direction)
        const t = -(ax * rx + ay * ry) / rLen2; // the midpoint is the origin
        if (t < 0 || t > 1) continue; // beyond the road segment's ends
        const d = Math.hypot(ax + t * rx, ay + t * ry);
        if (d <= maxM && d < bestD) { bestD = d; best = { nameId: seg[o + 4]!, cls: seg[o + 5]! }; }
      }
      return best;
    },
  };
}

// ---------------------------------------------------------------------------
// Binary format: "WGR1" (v43), "WGR2" (v75, adds a per-node crossing array) or "WGR3" (v78, adds a per-edge code array after it) or "WGR4" (v80, adds street names: a per-edge name id and a name table) or "WGR5" (v81, adds the road beside each footpath: a per-edge name id and a per-edge class) or "WGR6" (v82, adds landmark nodes: a count, then node indices, kinds and name ids) or "WGR7" (v83, adds point landmarks: a count, then latitudes, longitudes, kinds and name ids, last), counts, then the arrays
// ---------------------------------------------------------------------------

// UTF-8 by hand: the iPhone bridge runs in JavaScriptCore with no host objects, so TextEncoder and TextDecoder do not exist there.
function encodeUtf8(str: string): Uint8Array {
  const out: number[] = [];
  for (const ch of str) {
    let c = ch.codePointAt(0)!;
    if (c >= 0xd800 && c <= 0xdfff) c = 0xfffd; // a lone surrogate
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return Uint8Array.from(out);
}

/** Decodes UTF-8; a malformed or truncated sequence becomes U+FFFD and decoding carries on. */
function decodeUtf8(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length;) {
    const c = b[i]!;
    const extra = c < 0x80 ? 0 : c >= 0xf0 && c < 0xf8 ? 3 : c >= 0xe0 ? 2 : c >= 0xc2 && c < 0xe0 ? 1 : -1;
    if (extra < 0 || c >= 0xf8 || i + extra >= b.length + (extra === 0 ? 1 : 0)) { s += '\ufffd'; i++; continue; }
    let cp = extra === 0 ? c : c & (0x3f >> extra);
    let ok = true;
    for (let k = 1; k <= extra; k++) {
      const cc = b[i + k]!;
      if ((cc & 0xc0) !== 0x80) { ok = false; break; }
      cp = (cp << 6) | (cc & 63);
    }
    if (!ok || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) { s += '\ufffd'; i++; continue; }
    s += String.fromCodePoint(cp);
    i += extra + 1;
  }
  return s;
}

export function serializeWalkGraph(g: WalkGraph): Uint8Array {
  const n = g.nodeCount;
  const m = g.targets.length;
  const pad = (x: number): number => (x + 3) & ~3;
  const withNames = g.names !== undefined || g.nameId !== undefined;
  if (withNames && (!g.names || !g.nameId)) throw new Error('A walk graph with street names needs both names and nameId');
  const withEdgeCode = g.edgeCode !== undefined || withNames;
  if (withEdgeCode && (g.edgeCode === undefined || g.crossing === undefined)) throw new Error('A walk graph with edge codes or names must also have edge codes and crossings (WGR3 and WGR4 hold both)');
  if (g.edgeCode && g.edgeCode.length !== m) throw new Error(`edgeCode has ${g.edgeCode.length} entries, expected ${m}`);
  const withCrossing = g.crossing !== undefined;
  const withBeside = g.besideNameId !== undefined || g.besideClass !== undefined;
  if (withBeside && (!g.besideNameId || !g.besideClass || !withNames)) throw new Error('A walk graph with roads beside footpaths needs besideNameId, besideClass and street names (WGR5)');
  const withLandmarks = g.landmarkNode !== undefined || g.landmarkKind !== undefined || g.landmarkNameId !== undefined;
  if (withLandmarks) {
    if (!g.landmarkNode || !g.landmarkKind || !g.landmarkNameId || !withBeside) throw new Error('A walk graph with landmarks needs landmarkNode, landmarkKind, landmarkNameId and roads beside footpaths (WGR6)');
    const c = g.landmarkNode.length;
    if (g.landmarkKind.length !== c || g.landmarkNameId.length !== c) throw new Error('landmarkNode, landmarkKind and landmarkNameId must be the same length');
    for (let i = 0; i < c; i++) {
      if (g.landmarkNode[i]! >= n) throw new Error(`Landmark node ${g.landmarkNode[i]} is not in the graph`);
      if (i > 0 && g.landmarkNode[i]! <= g.landmarkNode[i - 1]!) throw new Error('Landmark nodes must be sorted and distinct');
      if (g.landmarkKind[i] === LANDMARK.none || g.landmarkKind[i]! >= LANDMARK_NAMES.length) throw new Error(`Landmark kind ${g.landmarkKind[i]} is not known`);
      if (g.landmarkNameId[i]! > g.names!.length - 1) throw new Error(`Landmark name id ${g.landmarkNameId[i]} is not in the name table`);
    }
  }
  const withPoints = g.pointLat !== undefined || g.pointLon !== undefined || g.pointKind !== undefined || g.pointNameId !== undefined;
  if (withPoints) {
    if (!g.pointLat || !g.pointLon || !g.pointKind || !g.pointNameId || !withLandmarks) throw new Error('A walk graph with point landmarks needs pointLat, pointLon, pointKind, pointNameId and node landmarks (WGR7)');
    const c = g.pointLat.length;
    if (g.pointLon.length !== c || g.pointKind.length !== c || g.pointNameId.length !== c) throw new Error('pointLat, pointLon, pointKind and pointNameId must be the same length');
    for (let i = 0; i < c; i++) {
      if (g.pointKind[i] === LANDMARK.none || g.pointKind[i]! >= LANDMARK_NAMES.length) throw new Error(`Point landmark kind ${g.pointKind[i]} is not known`);
      if (g.pointNameId[i]! > g.names!.length - 1) throw new Error(`Point landmark name id ${g.pointNameId[i]} is not in the name table`);
    }
  }
  let nameBlock: Uint8Array | undefined;
  if (withNames) {
    const names = g.names!, ids = g.nameId!;
    if (names.length < 1 || names[0] !== '') throw new Error('names[0] must be the empty string');
    if (ids.length !== m) throw new Error(`nameId has ${ids.length} entries, expected ${m}`);
    const count = names.length - 1;
    const width = count <= 0xffff ? 2 : 4;
    for (const id of ids) if (id > count) throw new Error(`nameId ${id} is not in the name table of ${count} names`);
    const encoded = names.slice(1).map((s) => encodeUtf8(s));
    const blobBytes = encoded.reduce((a, b) => a + b.length, 0);
    if (encoded.some((b) => b.length > 0xffff)) throw new Error('A street name is longer than 65535 bytes');
    if (withBeside) {
      if (g.besideNameId!.length !== m || g.besideClass!.length !== m) throw new Error(`besideNameId and besideClass need ${m} entries`);
      for (const id of g.besideNameId!) if (id > count) throw new Error(`besideNameId ${id} is not in the name table of ${count} names`);
    }
    nameBlock = new Uint8Array(8 + pad(m * width) + pad(count * 2) + pad(blobBytes) + (withBeside ? pad(m * width) + pad(m) : 0) + (withLandmarks ? 4 + g.landmarkNode!.length * 4 + pad(g.landmarkNode!.length) + pad(g.landmarkNode!.length * width) : 0) + (withPoints ? 4 + g.pointLat!.length * 8 + pad(g.pointLat!.length) + pad(g.pointLat!.length * width) : 0));
    const nv = new DataView(nameBlock.buffer);
    nv.setUint32(0, count, true);
    nv.setUint32(4, blobBytes, true);
    let at = 8;
    for (let i = 0; i < m; i++) { if (width === 2) nv.setUint16(at + i * 2, ids[i]!, true); else nv.setUint32(at + i * 4, ids[i]!, true); }
    at += pad(m * width);
    encoded.forEach((b, i) => nv.setUint16(at + i * 2, b.length, true));
    at += pad(count * 2);
    for (const b of encoded) { nameBlock.set(b, at); at += b.length; }
    at = 8 + pad(m * width) + pad(count * 2) + pad(blobBytes);
    if (withBeside) {
      const bid = g.besideNameId!;
      for (let i = 0; i < m; i++) { if (width === 2) nv.setUint16(at + i * 2, bid[i]!, true); else nv.setUint32(at + i * 4, bid[i]!, true); }
      at += pad(m * width);
      nameBlock.set(g.besideClass!, at);
      at += pad(m);
    }
    if (withLandmarks) {
      const c = g.landmarkNode!.length;
      nv.setUint32(at, c, true); at += 4;
      for (let i = 0; i < c; i++) nv.setUint32(at + i * 4, g.landmarkNode![i]!, true);
      at += c * 4;
      nameBlock.set(g.landmarkKind!, at); at += pad(c);
      for (let i = 0; i < c; i++) { if (width === 2) nv.setUint16(at + i * 2, g.landmarkNameId![i]!, true); else nv.setUint32(at + i * 4, g.landmarkNameId![i]!, true); }
      at += pad(c * width);
    }
    if (withPoints) {
      const c = g.pointLat!.length;
      nv.setUint32(at, c, true); at += 4;
      for (let i = 0; i < c; i++) nv.setInt32(at + i * 4, g.pointLat![i]!, true);
      at += c * 4;
      for (let i = 0; i < c; i++) nv.setInt32(at + i * 4, g.pointLon![i]!, true);
      at += c * 4;
      nameBlock.set(g.pointKind!, at); at += pad(c);
      for (let i = 0; i < c; i++) { if (width === 2) nv.setUint16(at + i * 2, g.pointNameId![i]!, true); else nv.setUint32(at + i * 4, g.pointNameId![i]!, true); }
    }
  }
  const sizes = [n * 4, n * 4, pad(n), pad(n), (n + 1) * 4, m * 4, m * 4, pad(m), ...(withCrossing ? [pad(n)] : []), ...(withEdgeCode ? [pad(m)] : [])];
  const total = 16 + sizes.reduce((a, b) => a + b, 0) + (nameBlock?.length ?? 0);
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  out.set([0x57, 0x47, 0x52, withPoints ? 0x37 : withLandmarks ? 0x36 : withBeside ? 0x35 : withNames ? 0x34 : withEdgeCode ? 0x33 : withCrossing ? 0x32 : 0x31], 0); // WGR7, WGR6, WGR5, WGR4, WGR3, WGR2 or WGR1
  view.setUint32(4, n, true);
  view.setUint32(8, m, true);
  let pos = 16;
  const put = (a: ArrayBufferView): void => {
    out.set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), pos);
    pos += pad(a.byteLength);
  };
  put(g.latMicro); put(g.lonMicro); put(g.extraSec); put(g.main); put(g.offsets); put(g.targets); put(g.lengthM); put(g.steps);
  if (g.crossing) put(g.crossing);
  if (g.edgeCode) put(g.edgeCode);
  if (nameBlock) out.set(nameBlock, pos);
  return out;
}

export function deserializeWalkGraph(bytes: Uint8Array): WalkGraph {
  if (bytes.length < 16 || bytes[0] !== 0x57 || bytes[1] !== 0x47 || bytes[2] !== 0x52 || bytes[3]! < 0x31 || bytes[3]! > 0x37) {
    throw new Error('Not a walk graph file (bad header)');
  }
  const version = bytes[3]! - 0x30;
  const hasCrossing = version >= 2;
  const hasEdgeCode = version >= 3;
  const hasNames = version >= 4;
  const hasBeside = version >= 5;
  const hasLandmarks = version >= 6;
  const hasPoints = version >= 7;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = view.getUint32(4, true);
  const m = view.getUint32(8, true);
  const pad = (x: number): number => (x + 3) & ~3;
  const fixed = 16 + n * 8 + pad(n) * 2 + (n + 1) * 4 + m * 8 + pad(m) + (hasCrossing ? pad(n) : 0) + (hasEdgeCode ? pad(m) : 0);
  let need = fixed;
  let count = 0, blobBytes = 0, width = 2;
  if (hasNames) {
    if (bytes.length < fixed + 8) throw new Error(`Walk graph file has ${bytes.length} bytes, expected at least ${fixed + 8}`);
    count = view.getUint32(fixed, true);
    blobBytes = view.getUint32(fixed + 4, true);
    width = count <= 0xffff ? 2 : 4;
    need = fixed + 8 + pad(m * width) + pad(count * 2) + pad(blobBytes) + (hasBeside ? pad(m * width) + pad(m) : 0);
    if (hasLandmarks) {
      if (bytes.length < need + 4) throw new Error(`Walk graph file has ${bytes.length} bytes, expected at least ${need + 4}`);
      const c = view.getUint32(need, true);
      need += 4 + c * 4 + pad(c) + pad(c * width);
    }
    if (hasPoints) {
      if (bytes.length < need + 4) throw new Error(`Walk graph file has ${bytes.length} bytes, expected at least ${need + 4}`);
      const c = view.getUint32(need, true);
      need += 4 + c * 8 + pad(c) + pad(c * width);
    }
  }
  if (bytes.length !== need) throw new Error(`Walk graph file has ${bytes.length} bytes, expected ${need}`);
  // Copy so the typed arrays are aligned whatever the source offset was.
  const buf = bytes.slice(16).buffer;
  let pos = 0;
  const take = <T>(Ctor: new (b: ArrayBuffer, o: number, l: number) => T, c: number, bytesPer: number): T => {
    const a = new Ctor(buf, pos, c);
    pos += pad(c * bytesPer);
    return a;
  };
  const graph: WalkGraph = {
    nodeCount: n,
    latMicro: take(Int32Array, n, 4), lonMicro: take(Int32Array, n, 4),
    extraSec: take(Uint8Array, n, 1), main: take(Uint8Array, n, 1),
    offsets: take(Uint32Array, n + 1, 4), targets: take(Uint32Array, m, 4),
    lengthM: take(Float32Array, m, 4), steps: take(Uint8Array, m, 1),
    ...(hasCrossing ? { crossing: take(Uint8Array, n, 1) } : {}),
    ...(hasEdgeCode ? { edgeCode: take(Uint8Array, m, 1) } : {}),
  };
  if (hasNames) {
    pos += 8;
    const nameId = width === 2 ? take(Uint16Array, m, 2) : take(Uint32Array, m, 4);
    const lengths = take(Uint16Array, count, 2);
    const blob = new Uint8Array(buf, pos, blobBytes);
    const names = [''];
    let at = 0;
    for (let i = 0; i < count; i++) {
      const len = lengths[i]!;
      if (at + len > blobBytes) throw new Error('Walk graph file has a name table that runs past its end');
      names.push(decodeUtf8(blob.subarray(at, at + len)));
      at += len;
    }
    for (const id of nameId) if (id > count) throw new Error(`Walk graph file has a name id ${id} outside its name table of ${count}`);
    graph.nameId = nameId;
    graph.names = names;
    if (hasBeside) {
      pos += pad(blobBytes);
      const besideNameId = width === 2 ? take(Uint16Array, m, 2) : take(Uint32Array, m, 4);
      const besideClass = take(Uint8Array, m, 1);
      for (const id of besideNameId) if (id > count) throw new Error(`Walk graph file has a beside name id ${id} outside its name table of ${count}`);
      graph.besideNameId = besideNameId;
      graph.besideClass = besideClass;
    }
    if (hasLandmarks) {
      const c = new DataView(buf, pos, 4).getUint32(0, true);
      pos += 4;
      const landmarkNode = take(Uint32Array, c, 4);
      const landmarkKind = take(Uint8Array, c, 1);
      const landmarkNameId = width === 2 ? take(Uint16Array, c, 2) : take(Uint32Array, c, 4);
      for (let i = 0; i < c; i++) {
        if (landmarkNode[i]! >= n || (i > 0 && landmarkNode[i]! <= landmarkNode[i - 1]!)) throw new Error('Walk graph file has landmark nodes out of range or out of order');
        if (landmarkKind[i] === LANDMARK.none || landmarkKind[i]! >= LANDMARK_NAMES.length) throw new Error(`Walk graph file has an unknown landmark kind ${landmarkKind[i]}`);
        if (landmarkNameId[i]! > count) throw new Error(`Walk graph file has a landmark name id ${landmarkNameId[i]} outside its name table of ${count}`);
      }
      graph.landmarkNode = landmarkNode;
      graph.landmarkKind = landmarkKind;
      graph.landmarkNameId = landmarkNameId;
    }
    if (hasPoints) {
      const c = new DataView(buf, pos, 4).getUint32(0, true);
      pos += 4;
      const pointLat = take(Int32Array, c, 4);
      const pointLon = take(Int32Array, c, 4);
      const pointKind = take(Uint8Array, c, 1);
      const pointNameId = width === 2 ? take(Uint16Array, c, 2) : take(Uint32Array, c, 4);
      for (let i = 0; i < c; i++) {
        if (pointKind[i] === LANDMARK.none || pointKind[i]! >= LANDMARK_NAMES.length) throw new Error(`Walk graph file has an unknown point landmark kind ${pointKind[i]}`);
        if (pointNameId[i]! > count) throw new Error(`Walk graph file has a point landmark name id ${pointNameId[i]} outside its name table of ${count}`);
      }
      Object.assign(graph, { pointLat, pointLon, pointKind, pointNameId });
    }
  }
  return graph;
}

// ---------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------

export interface WalkRoute { distanceM: number; seconds: number; nodes: number[] }

/** A side street (or the street turned into) met on a routed walk, for "the second street on the right". */
export interface PathJunction {
  node: number;
  /** Metres along the whole walk, counted the same way as `PathCrossing.alongM`. */
  alongM: number;
  /** Which side of the direction of travel the street leaves on. `both` when there is one on each side. */
  side: 'left' | 'right' | 'both';
  lat: number;
  lon: number;
}

/** Streets leaving at less than this angle from straight on, or more than 180 minus this from straight back, are not side streets. */
const JUNCTION_MIN_ANGLE_DEG = 30;

function bearingOf(a: LatLon, b: LatLon): number {
  const r = Math.PI / 180;
  const dLon = (b.lon - a.lon) * r;
  const y = Math.sin(dLon) * Math.cos(b.lat * r);
  const x = Math.cos(a.lat * r) * Math.sin(b.lat * r) - Math.sin(a.lat * r) * Math.cos(b.lat * r) * Math.cos(dLon);
  return ((Math.atan2(y, x) / r) + 360) % 360;
}

/** A mapped crossing on a routed walk. */
export interface PathCrossing {
  node: number;
  /** v85: a road with a link-road edge (`EDGE_LINK`) meets the crossing node, so it is a slip-lane crossing. Absent when not, or for files made before v78. */
  slip?: true;
  kind: Exclude<CrossingName, 'none'>;
  /** Metres along the whole walk (from the start point, including the straight bit to the first graph node). */
  alongM: number;
  lat: number;
  lon: number;
}

/**
 * A road the routed walk goes straight across with no crossing node mapped there (v79, docs/walking-guidance.md section 3.1).
 * Found from the graph alone, so it only says "the data shows a road here and no crossing", never that it is safe or busy.
 */
export interface PathImplicitCrossing {
  node: number;
  /** v85: one of the roads crossed is a link road (slip lane). */
  slip?: true;
  /** The class of the busiest road met there, as a `RoadClassName`. */
  roadClass: RoadClassName;
  /** Metres along the whole walk, counted the same way as `PathCrossing.alongM`. */
  alongM: number;
  lat: number;
  lon: number;
}

/** A stretch of the walk on a footpath or cycleway shared with cyclists (v85). `node` is the first route node of the stretch. */
export interface PathShared {
  node: number;
  /** Metres along the whole walk where the stretch starts and ends, counted the same way as `PathCrossing.alongM`. */
  fromM: number;
  toM: number;
}

/** A stretch of the walk on a road whose tags say it has no footpath (v86), shaped like `PathShared`. */
export type PathNoFootpath = PathShared;

/** A landmark on a routed walk, or a step off it (v82). */
export interface PathLandmark {
  /** The graph node, for a landmark that is one; absent for a point landmark (a park or building outline, a lone entrance). */
  node?: number;
  kind: Exclude<LandmarkName, 'none'>;
  /** The landmark's own name (for a station entrance, as mapped, for example "Eddy Avenue"); absent when it has none. */
  name?: string;
  /**
   * Metres along the whole walk of the route node it is at or beside, counted like `PathCrossing.alongM`. A park or building
   * the walk passes for a while is reported where it comes within reach, where it is closest and where it goes out of reach.
   */
  alongM: number;
  /** Metres off the route: 0 when the route passes through it. */
  offM: number;
  lat: number;
  lon: number;
}

/** A stretch of a routed walk on one named (or unnamed) way, for "turn left onto George Street". */
export interface PathStreet {
  /** The street name, absent where the way has none (most footpaths and sidewalks). */
  name?: string;
  /** The biggest road class among the stretch's edges; for a stretch named from the road beside it, that road's class. */
  roadClass: RoadClassName;
  /** True when the walk is on a footpath or sidewalk and the name is the road's beside it (v81), not the footpath's own. */
  beside?: true;
  /** Metres along the whole walk where the stretch starts and ends, counted the same way as `PathCrossing.alongM`. */
  fromM: number;
  toM: number;
}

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
  /**
   * The lowest `ROAD_CLASS` that counts as a street when counting side streets (`junctionsAlong`). Default `ROAD_CLASS.pedestrian`,
   * so footpaths, sidewalks, crossing footways, tracks and service lanes are not "streets". Ignored for a graph file without road
   * classes, and an edge of unknown class always counts (it is not known to be small). Not tuned on real data.
   */
  junctionMinClass?: number;
  /**
   * The lowest `ROAD_CLASS` that counts as a road when looking for crossings with no crossing node (`implicitCrossingsAlong`).
   * Default `ROAD_CLASS.local`: the spec says "above a service road or a path", and pedestrian streets are left out because
   * they have no traffic to listen for (a deliberate narrowing; set `ROAD_CLASS.pedestrian` for the literal reading).
   */
  implicitMinClass?: number;
  /**
   * Name an unnamed footpath or sidewalk after the road beside it, where the graph file found one (v81, file format WGR5).
   * Default true. Ignored for older files, which do not have it.
   */
  besideNames?: boolean;
  /** A landmark this many metres or less off a route node, by one edge, is reported by `landmarksAlong` (v82). Default 15 m. */
  landmarkNearM?: number;
  /** A point landmark (a park or building outline point, a lone entrance) this close to a route node is reported (v83). Default 25 m. */
  landmarkPointM?: number;
}

export class WalkRouter {
  readonly speedMps: number;
  readonly snapRadiusM: number;
  private readonly cellDeg: number;
  private readonly maxSettled: number;
  private readonly junctionMinClass: number;
  private readonly implicitMinClass: number;
  private readonly useBeside: boolean;
  private readonly landmarkNearM: number;
  private readonly landmarkPointM: number;
  private pointGrid?: Map<number, number[]>;
  private readonly grid = new Map<number, number[]>();
  private readonly best: Float64Array;
  private readonly prev: Int32Array;
  private readonly closed: Uint8Array;

  constructor(readonly graph: WalkGraph, options: WalkRouterOptions = {}) {
    this.speedMps = options.speedMps ?? 1.25;
    this.snapRadiusM = options.snapRadiusM ?? 250;
    this.cellDeg = options.cellDeg ?? 0.002;
    this.maxSettled = options.maxSettled ?? 150_000;
    this.junctionMinClass = options.junctionMinClass ?? ROAD_CLASS.pedestrian;
    this.implicitMinClass = options.implicitMinClass ?? ROAD_CLASS.local;
    this.useBeside = options.besideNames ?? true;
    this.landmarkNearM = options.landmarkNearM ?? 15;
    this.landmarkPointM = options.landmarkPointM ?? 25;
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

  /**
   * The mapped crossings among a route's nodes, in walking order, with their distance along the walk. `leadM` is the
   * distance walked before the first node (the straight bit from the start point). Empty for a graph file made before
   * v75, which has no crossing information; that is "unknown", not "none".
   */
  crossingsAlong(nodes: readonly number[], leadM = 0): PathCrossing[] {
    const g = this.graph;
    const out: PathCrossing[] = [];
    if (!g.crossing) return out;
    let along = leadM;
    nodes.forEach((node, k) => {
      if (k > 0) {
        const a = nodes[k - 1]!;
        for (let e = g.offsets[a]!; e < g.offsets[a + 1]!; e++) {
          if (g.targets[e] === node) { along += g.lengthM[e]!; break; }
        }
      }
      const kind = g.crossing![node] ?? 0;
      if (kind !== CROSSING.none) {
        const p = this.point(node);
        let slip = false;
        if (g.edgeCode) for (let e = g.offsets[node]!; e < g.offsets[node + 1]!; e++) if (g.edgeCode[e]! & EDGE_LINK) { slip = true; break; }
        out.push({ node, kind: CROSSING_NAMES[kind] as PathCrossing['kind'], ...(slip ? { slip: true as const } : {}), alongM: along, lat: p.lat, lon: p.lon });
      }
    });
    return out;
  }

  /**
   * The streets that leave a route, found from the graph alone (no new data in the file): at every node of the route that
   * has at least three distinct neighbours, each neighbour other than the one just come from that leaves at 30 to 150
   * degrees from the direction of travel is a street on the left or the right. The street the route turns into counts, which
   * is what the guidance code's "second street on the right" wants. Nodes with two neighbours are bends, not junctions.
   * With road classes in the file (v78), a way below `junctionMinClass` (by default a footpath, sidewalk, crossing footway,
   * track or service lane) that is not part of the route is not a street, so it is not counted. A file made before v78 has no
   * road classes and every neighbour counts, as in v77. A way that carries the route is always counted, so turning onto a
   * footpath still reads as a junction. **Unchecked on real data**: what a "street" is in Sydney's OSM tagging (laneways tagged
   * service, shared paths tagged footway) is a guess.
   */
  junctionsAlong(nodes: readonly number[], leadM = 0): PathJunction[] {
    const g = this.graph;
    const out: PathJunction[] = [];
    let along = leadM;
    for (let k = 0; k < nodes.length; k++) {
      const node = nodes[k]!;
      if (k > 0) {
        const a = nodes[k - 1]!;
        for (let e = g.offsets[a]!; e < g.offsets[a + 1]!; e++) {
          if (g.targets[e] === node) { along += g.lengthM[e]!; break; }
        }
      }
      if (k === 0 || k === nodes.length - 1) continue;
      const neighbours = new Set<number>();
      for (let e = g.offsets[node]!; e < g.offsets[node + 1]!; e++) if (g.targets[e] !== node) neighbours.add(g.targets[e]!);
      if (neighbours.size < 3) continue;
      // With road classes, a way too small to be a street (and not on the route) does not make a junction.
      const isStreet = (other: number): boolean => {
        if (!g.edgeCode || other === nodes[k - 1] || other === nodes[k + 1]) return true;
        for (let e = g.offsets[node]!; e < g.offsets[node + 1]!; e++) {
          if (g.targets[e] !== other) continue;
          const cls = roadClassOfCode(g.edgeCode[e]!);
          if (cls === ROAD_CLASS.unknown || cls >= this.junctionMinClass) return true;
        }
        return false;
      };
      const here = this.point(node);
      const heading = bearingOf(this.point(nodes[k - 1]!), here);
      let left = false, right = false;
      for (const other of neighbours) {
        if (other === nodes[k - 1] || !isStreet(other)) continue;
        let delta = bearingOf(here, this.point(other)) - heading;
        delta = ((delta + 540) % 360) - 180; // -180 to 180, positive to the right
        if (Math.abs(delta) < JUNCTION_MIN_ANGLE_DEG || Math.abs(delta) > 180 - JUNCTION_MIN_ANGLE_DEG) continue;
        if (delta > 0) right = true; else left = true;
      }
      if (left || right) out.push({ node, alongM: along, side: left && right ? 'both' : left ? 'left' : 'right', lat: here.lat, lon: here.lon });
    }
    return out;
  }

  /**
   * Roads the route goes straight across with no crossing mapped. At a route node (not an end) that is not a mapped crossing:
   * the way in and the way out are both known to be smaller than a road (below `implicitMinClass`) and neither is on a bridge
   * or in a tunnel, the route carries on within 60 degrees of straight, and roads (at or above `implicitMinClass`, not on a
   * bridge or in a tunnel) leave on both the left and the right, which is what a road passing through looks like. A path that
   * only ends at a road, a route that turns onto a road, a road with no node shared with the path, and a graph file without
   * road classes all give nothing. **Misses** crossings where the path and road do not share a node and where a path meets
   * the road only on one side; **false positives** are possible where OSM joins a path to a road it does not really cross
   * (a path under a bridge drawn on the ground, say). Unchecked on real data.
   */
  implicitCrossingsAlong(nodes: readonly number[], leadM = 0): PathImplicitCrossing[] {
    const g = this.graph;
    const out: PathImplicitCrossing[] = [];
    if (!g.edgeCode) return out;
    const grade = EDGE_BRIDGE | EDGE_TUNNEL;
    // The code of the strongest edge from `a` to `b` (the biggest class), or -1 if there is none.
    const codeBetween = (a: number, b: number): number => {
      let best = -1;
      for (let e = g.offsets[a]!; e < g.offsets[a + 1]!; e++) {
        if (g.targets[e] !== b) continue;
        const code = g.edgeCode![e]!;
        if (best < 0 || roadClassOfCode(code) > roadClassOfCode(best)) best = code;
      }
      return best;
    };
    let along = leadM;
    for (let k = 0; k < nodes.length; k++) {
      const node = nodes[k]!;
      if (k > 0) {
        const a = nodes[k - 1]!;
        for (let e = g.offsets[a]!; e < g.offsets[a + 1]!; e++) {
          if (g.targets[e] === node) { along += g.lengthM[e]!; break; }
        }
      }
      if (k === 0 || k === nodes.length - 1) continue;
      if (g.crossing && g.crossing[node] !== CROSSING.none) continue; // mapped: reported by crossingsAlong
      const prev = nodes[k - 1]!, next = nodes[k + 1]!;
      const inCode = codeBetween(prev, node), outCode = codeBetween(node, next);
      if (inCode < 0 || outCode < 0 || (inCode | outCode) & grade) continue;
      const inCls = roadClassOfCode(inCode), outCls = roadClassOfCode(outCode);
      if (inCls === ROAD_CLASS.unknown || outCls === ROAD_CLASS.unknown || inCls >= this.implicitMinClass || outCls >= this.implicitMinClass) continue;
      const here = this.point(node);
      const heading = bearingOf(this.point(prev), here);
      const turn = ((bearingOf(here, this.point(next)) - heading + 540) % 360) - 180;
      if (Math.abs(turn) > 60) continue;
      let left = false, right = false, top = 0, slip = false;
      const seen = new Set<number>();
      for (let e = g.offsets[node]!; e < g.offsets[node + 1]!; e++) {
        const other = g.targets[e]!;
        if (other === node || other === prev || other === next || seen.has(other)) continue;
        seen.add(other);
        const code = codeBetween(node, other);
        const cls = roadClassOfCode(code);
        if (code & grade || cls < this.implicitMinClass) continue; // unknown (0) is below any minimum, so an unknown way is not a road here
        const delta = ((bearingOf(here, this.point(other)) - heading + 540) % 360) - 180;
        if (Math.abs(delta) < JUNCTION_MIN_ANGLE_DEG || Math.abs(delta) > 180 - JUNCTION_MIN_ANGLE_DEG) continue;
        if (delta > 0) right = true; else left = true;
        top = Math.max(top, cls);
        if (code & EDGE_LINK) slip = true;
      }
      if (left && right) out.push({ node, roadClass: ROAD_CLASS_NAMES.find((n) => ROAD_CLASS[n] === top)!, ...(slip ? { slip: true as const } : {}), alongM: along, lat: here.lat, lon: here.lon });
    }
    return out;
  }

  /**
   * The route cut into stretches by the way it runs on: consecutive edges with the same street name (or all with none) make
   * one stretch, which starts where the route enters the first node (`leadM`). Empty for a file without street names or road
   * classes. **Limit:** a walk that follows a sidewalk gets the sidewalk's own name, which OpenStreetMap usually leaves empty,
   * so a name is only found where a way the route runs along carries one; the street beside the sidewalk is not looked up.
   */
  /**
   * The landmarks the route passes through, and those one short edge (up to `landmarkNearM`) off a route node, such as an
   * entrance at the end of a stub of footpath. Each landmark once, at its nearest point along the walk. Empty for files made
   * before v82.
   */
  landmarksAlong(nodes: readonly number[], leadM = 0): PathLandmark[] {
    const g = this.graph;
    const out: PathLandmark[] = [];
    if (!g.landmarkNode || !g.landmarkKind || g.landmarkNode.length === 0) {
      this.pointLandmarksAlong(nodes, leadM, out);
      return out.sort((x, y) => x.alongM - y.alongM);
    }
    const find = (node: number): number => {
      let lo = 0, hi = g.landmarkNode!.length - 1;
      while (lo <= hi) { const mid = (lo + hi) >> 1; const v = g.landmarkNode![mid]!; if (v === node) return mid; if (v < node) lo = mid + 1; else hi = mid - 1; }
      return -1;
    };
    const seen = new Map<number, number>(); // landmark index -> position in out
    const add = (i: number, alongM: number, offM: number): void => {
      const at = seen.get(i);
      if (at !== undefined && out[at]!.offM <= offM) return;
      const node = g.landmarkNode![i]!;
      const nid = g.landmarkNameId?.[i] ?? 0;
      const name = nid && g.names ? g.names[nid] : undefined;
      const p = this.point(node);
      const item: PathLandmark = { node, kind: LANDMARK_NAMES[g.landmarkKind![i]!] as PathLandmark['kind'], ...(name ? { name } : {}), alongM, offM, lat: p.lat, lon: p.lon };
      if (at !== undefined) out[at] = item; else { seen.set(i, out.length); out.push(item); }
    };
    let along = leadM;
    nodes.forEach((node, k) => {
      if (k > 0) {
        const a = nodes[k - 1]!;
        for (let e = g.offsets[a]!; e < g.offsets[a + 1]!; e++) if (g.targets[e] === node) { along += g.lengthM[e]!; break; }
      }
      const here = find(node);
      if (here >= 0) add(here, along, 0);
      for (let e = g.offsets[node]!; e < g.offsets[node + 1]!; e++) {
        if (g.lengthM[e]! > this.landmarkNearM) continue;
        const j = find(g.targets[e]!);
        if (j >= 0) add(j, along, g.lengthM[e]!);
      }
    });
    this.pointLandmarksAlong(nodes, leadM, out);
    return out.sort((x, y) => x.alongM - y.alongM);
  }

  /**
   * The stretches of the route on a footpath or cycleway shared with cyclists (`EDGE_SHARED`, v85), joined when they touch.
   * Empty for a file made before v78. Found from the tags only: it says the way is open to bikes, not that any ride on it.
   */
  sharedPathsAlong(nodes: readonly number[], leadM = 0): PathShared[] {
    return this.stretchesAlong(nodes, leadM, isSharedPathCode);
  }

  /**
   * The stretches of the route on a road whose own tags say it has no footpath (`EDGE_NO_FOOTPATH`, v86), joined when they
   * touch. **Explicit only:** a road with no sidewalk tag is not reported, because most Sydney roads have a footpath mapped as
   * a separate way and the data cannot say which do not. Empty for a file made before v78.
   */
  noFootpathAlong(nodes: readonly number[], leadM = 0): PathNoFootpath[] {
    return this.stretchesAlong(nodes, leadM, isNoFootpathCode);
  }

  private stretchesAlong(nodes: readonly number[], leadM: number, test: (code: number) => boolean): PathShared[] {
    const g = this.graph;
    const out: PathShared[] = [];
    if (!g.edgeCode) return out;
    let along = leadM;
    for (let k = 1; k < nodes.length; k++) {
      const a = nodes[k - 1]!, b = nodes[k]!;
      let len = 0, hit = true, found = false;
      for (let e = g.offsets[a]!; e < g.offsets[a + 1]!; e++) {
        if (g.targets[e] !== b) continue;
        found = true; len = g.lengthM[e]!;
        if (!test(g.edgeCode[e]!)) hit = false;
        break;
      }
      if (!found) continue;
      if (hit) {
        const last = out[out.length - 1];
        if (last && Math.abs(last.toM - along) < 0.5) last.toM = along + len; else out.push({ node: a, fromM: along, toM: along + len });
      }
      along += len;
    }
    return out;
  }

  private static readonly POINT_CELL = 500; // micro-degrees, about 50 m

  /** Adds the point landmarks (v83) within `landmarkPointM` of route nodes: per landmark and stretch in reach, its first, closest and last place. */
  private pointLandmarksAlong(nodes: readonly number[], leadM: number, out: PathLandmark[]): void {
    const g = this.graph;
    if (!g.pointLat || !g.pointLon || !g.pointKind || !g.pointNameId || g.pointLat.length === 0) return;
    const cell = WalkRouter.POINT_CELL;
    const key = (iy: number, ix: number): number => (iy + 400_000) * 800_000 + (ix + 400_000);
    if (!this.pointGrid) {
      this.pointGrid = new Map();
      for (let i = 0; i < g.pointLat.length; i++) {
        const k = key(Math.floor(g.pointLat[i]! / cell), Math.floor(g.pointLon[i]! / cell));
        const list = this.pointGrid.get(k);
        if (list) list.push(i); else this.pointGrid.set(k, [i]);
      }
    }
    // A landmark is its kind and name; a nameless entrance is its own point.
    const ident = (i: number): string => (g.pointNameId![i] ? `${g.pointKind![i]}:${g.pointNameId![i]}` : `p${i}`);
    type Run = { i: number; first: { along: number; d: number }; best: { along: number; d: number }; last: { along: number; d: number }; seenAt: number };
    const open = new Map<string, Run>();
    const done: Run[] = [];
    const reach = Math.ceil(this.landmarkPointM / 111_000 * MICRO / cell) || 1;
    let along = leadM;
    nodes.forEach((node, k) => {
      if (k > 0) {
        const a = nodes[k - 1]!;
        for (let e = g.offsets[a]!; e < g.offsets[a + 1]!; e++) if (g.targets[e] === node) { along += g.lengthM[e]!; break; }
      }
      const p = this.point(node);
      const nearest = new Map<string, { i: number; d: number }>();
      const cy = Math.floor(g.latMicro[node]! / cell), cx = Math.floor(g.lonMicro[node]! / cell);
      for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) {
        for (const i of this.pointGrid!.get(key(cy + dy, cx + dx)) ?? []) {
          const d = haversineMeters(p, { lat: g.pointLat![i]! / MICRO, lon: g.pointLon![i]! / MICRO });
          if (d > this.landmarkPointM) continue;
          const id = ident(i);
          const cur = nearest.get(id);
          if (!cur || d < cur.d) nearest.set(id, { i, d });
        }
      }
      for (const [id, hit] of nearest) {
        const here = { along, d: hit.d };
        const run = open.get(id);
        if (run && run.seenAt === k - 1) { run.last = here; if (hit.d < run.best.d) { run.best = here; run.i = hit.i; } run.seenAt = k; }
        else { if (run) done.push(run); open.set(id, { i: hit.i, first: here, best: here, last: here, seenAt: k }); }
      }
    });
    done.push(...open.values());
    for (const run of done) {
      const nid = g.pointNameId![run.i]!;
      const name = nid && g.names ? g.names[nid] : undefined;
      const places = [run.first, run.best, run.last].filter((pl, j, all) => all.findIndex((q) => Math.abs(q.along - pl.along) < 10) === j);
      for (const pl of places) {
        out.push({ kind: LANDMARK_NAMES[g.pointKind![run.i]!] as PathLandmark['kind'], ...(name ? { name } : {}), alongM: pl.along, offM: pl.d, lat: g.pointLat![run.i]! / MICRO, lon: g.pointLon![run.i]! / MICRO });
      }
    }
  }

  streetsAlong(nodes: readonly number[], leadM = 0): PathStreet[] {
    const g = this.graph;
    const out: PathStreet[] = [];
    if (!g.nameId || !g.names || !g.edgeCode) return out;
    const besideId = this.useBeside ? g.besideNameId : undefined;
    const besideCls = this.useBeside ? g.besideClass : undefined;
    let along = leadM;
    let cur: { id: number; cls: number; beside: boolean; fromM: number } | undefined;
    const close = (toM: number): void => {
      if (!cur) return;
      const name = g.names![cur.id];
      out.push({ ...(name ? { name } : {}), roadClass: ROAD_CLASS_NAMES.find((n) => ROAD_CLASS[n] === cur!.cls)!, ...(cur.beside ? { beside: true as const } : {}), fromM: cur.fromM, toM });
    };
    for (let k = 1; k < nodes.length; k++) {
      const a = nodes[k - 1]!, b = nodes[k]!;
      // Among parallel edges a to b, the one with the name wins, then the bigger class.
      let best = -1;
      for (let e = g.offsets[a]!; e < g.offsets[a + 1]!; e++) {
        if (g.targets[e] !== b) continue;
        if (best < 0 || (g.nameId[e] !== 0 && g.nameId[best] === 0) || (g.nameId[e] !== 0) === (g.nameId[best] !== 0) && roadClassOfCode(g.edgeCode[e]!) > roadClassOfCode(g.edgeCode[best]!)) best = e;
      }
      if (best < 0) continue;
      let id = g.nameId[best]!, cls = roadClassOfCode(g.edgeCode[best]!), beside = false;
      const len = g.lengthM[best]!;
      // An unnamed footpath takes the name and class of the road beside it, if the build found one (v81).
      if (id === 0 && besideId && besideCls && besideId[best]! !== 0) { id = besideId[best]!; cls = besideCls[best]!; beside = true; }
      if (!cur || cur.id !== id) { close(along); cur = { id, cls, beside, fromM: along }; }
      else { cur.cls = Math.max(cur.cls, cls); cur.beside = cur.beside && beside; }
      along += len;
    }
    close(along);
    return out;
  }

  /** Walk between two points: snap both, route, add the straight bits at the ends. */
  walk(from: LatLon, to: LatLon, maxSeconds = Infinity): { distanceM: number; seconds: number; path: LatLon[]; crossings: PathCrossing[]; implicitCrossings: PathImplicitCrossing[]; junctions: PathJunction[]; streets: PathStreet[]; landmarks: PathLandmark[]; sharedPaths: PathShared[]; noFootpath: PathNoFootpath[] } | undefined {
    const a = this.snap(from);
    const b = this.snap(to);
    if (!a || !b) return undefined;
    const r = this.route(a.node, b.node, maxSeconds);
    if (!r) return undefined;
    return {
      distanceM: r.distanceM + a.distanceM + b.distanceM,
      seconds: r.seconds + (a.distanceM + b.distanceM) / this.speedMps,
      path: [from, ...r.nodes.map((i) => this.point(i)), to],
      crossings: this.crossingsAlong(r.nodes, a.distanceM),
      implicitCrossings: this.implicitCrossingsAlong(r.nodes, a.distanceM),
      junctions: this.junctionsAlong(r.nodes, a.distanceM),
      streets: this.streetsAlong(r.nodes, a.distanceM),
      landmarks: this.landmarksAlong(r.nodes, a.distanceM),
      sharedPaths: this.sharedPathsAlong(r.nodes, a.distanceM),
      noFootpath: this.noFootpathAlong(r.nodes, a.distanceM),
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
