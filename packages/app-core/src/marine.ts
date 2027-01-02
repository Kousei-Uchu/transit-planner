/**
 * Boating, first slice (M11; docs/marine-navigation.md). Pure logic on a flat grid of water cells: a boat profile the
 * user enters, a search that keeps a safety margin off land and shallows, string-pulling that never cuts a corner the
 * search avoided, a hysteresis rule for live re-routing, and guidance in marine terms. Nothing here has seen real
 * charts. Not built: reading any map or depth data, tides, markers and channels, restricted areas, ferry traffic,
 * turning-radius rounding, any screen. This is a planning and awareness aid, never a certified navigation system.
 */
export const MARINE_SAFETY_STATEMENT =
  'This is a planning and awareness aid, not a certified navigation system. Depths, hazards and rules change and this data is incomplete. Always check current official charts, and never treat a route as safe.';

export type BoatType = 'runabout' | 'cabin_cruiser' | 'rib' | 'jet_ski';

export interface BoatProfile {
  type: BoatType;
  lengthM: number;
  powerKw: number;
  cruiseKnots: number;
  fuelLitresPerHour: number;
  /** How deep the boat sits. Needed to keep out of shallows. */
  draughtM: number;
  /** Optional: only for bridges, later. */
  airDraftM?: number;
  /** Optional: for the range check. */
  fuelCapacityLitres?: number;
}

export const KNOTS_TO_MPS = 1852 / 3600;
export const METRES_PER_NM = 1852;

/** Plain sentences for anything in the profile that cannot be right; empty when it is usable. */
export function checkBoatProfile(b: BoatProfile): string[] {
  const out: string[] = [];
  const positive: [keyof BoatProfile, string][] = [['lengthM', 'length'], ['powerKw', 'motor power'], ['cruiseKnots', 'cruising speed'], ['fuelLitresPerHour', 'fuel use'], ['draughtM', 'draught']];
  for (const [k, label] of positive) if (!(typeof b[k] === 'number' && (b[k] as number) > 0 && Number.isFinite(b[k] as number))) out.push(`Enter a ${label} above zero.`);
  if (b.fuelCapacityLitres !== undefined && !(b.fuelCapacityLitres > 0)) out.push('Enter a fuel capacity above zero, or leave it blank.');
  if (b.draughtM > b.lengthM) out.push('The draught is larger than the length; check both.');
  return out;
}

export interface TripEstimate {
  minutes: number;
  fuelLitres: number;
  /** With a fuel capacity entered: the rule of thirds (a third out, a third back, a third spare; proposed), as a one-way limit in metres. */
  oneWayRangeMetres?: number;
  withinRange?: boolean;
}

export function boatTrip(metres: number, boat: BoatProfile): TripEstimate {
  const hours = metres / (boat.cruiseKnots * KNOTS_TO_MPS) / 3600;
  const est: TripEstimate = { minutes: hours * 60, fuelLitres: hours * boat.fuelLitresPerHour };
  if (boat.fuelCapacityLitres !== undefined) {
    const range = ((boat.fuelCapacityLitres / 3) / boat.fuelLitresPerHour) * boat.cruiseKnots * METRES_PER_NM;
    est.oneWayRangeMetres = range;
    est.withinRange = metres <= range;
  }
  return est;
}

/** Cells are `cellM` metres square; x grows east, y grows north. `land` is 1 for land or anything not navigable. */
export interface WaterGrid {
  width: number;
  height: number;
  cellM: number;
  land: Uint8Array;
  /** Metres of water per cell; NaN or absent means unknown, which is warned about and never treated as deep. */
  depthM?: Float32Array;
  /** Posted speed limit per cell in knots, 0 for none (v189). */
  limitKnots?: Uint8Array;
}
export interface Cell { x: number; y: number }

export interface Point { x: number; y: number }

/** An area on the water, in cell units. `source` and `asOf` are shown with any warning it causes, never hidden. */
export interface WaterArea {
  polygon: readonly Point[];
  /** no_go: never enter. slow: a speed limit. caution: allowed, but costs 3 times as much and is warned about. */
  kind: 'no_go' | 'slow' | 'caution';
  /** Knots, for `slow`. */
  limitKnots?: number;
  name: string;
  source: string;
  asOf: string;
}

/** A vessel seen on the water (a ferry, for example), with its heading and speed, to keep clear of a little way ahead. */
export interface Traffic {
  x: number;
  y: number;
  headingDeg: number;
  knots: number;
  name: string;
}

/** A buoy or beacon. Lateral marks use the Australian convention (IALA region A): entering from the sea, red (port) is kept on the left and green (starboard) on the right. */
export interface Marker {
  x: number;
  y: number;
  kind: 'port' | 'starboard' | 'danger' | 'safe_water';
  name: string;
  source: string;
  asOf: string;
}

export interface MarineOptions {
  markers?: readonly Marker[];
  /** Per cell, how many times dearer the search counts it (v193). */
  costFactor?: Float32Array;
  /** Metres to keep from an isolated danger mark. Proposed default 100. */
  dangerClearM?: number;
  /** Metres to keep off land and shallows. Proposed default 50. */
  marginM?: number;
  /** Water needed under the keel beyond the draught. Proposed default 0.5 m. */
  underKeelM?: number;
  /** Tide height in metres above the depth datum, typed by the user until a tide source exists. Default 0, with a warning. */
  tideM?: number;
  areas?: readonly WaterArea[];
  traffic?: readonly Traffic[];
  /** How far ahead to predict traffic, in minutes. Proposed 3. */
  trafficLookaheadMin?: number;
  /** How far to keep from predicted traffic, in metres. Proposed 150. */
  trafficClearM?: number;
  /** Sailing only (v204): what each square's sailing time is multiplied by when choosing a way, 1 or more. */
  slowCells?: Float32Array;
}

export const CAUTION_FACTOR = 3;
export const TRAFFIC_FACTOR = 4;

export interface MarineRoute {
  /** The cells the search used. */
  path: Cell[];
  /** The path after string-pulling: the turning points only. */
  waypoints: Cell[];
  metres: number;
  /** Time along the search path at the cruising speed, or the zone limit where lower; no penalties counted. */
  minutes: number;
  /** Always includes the safety statement. */
  warnings: string[];
}

const idx = (g: WaterGrid, x: number, y: number) => y * g.width + x;
const inside = (g: WaterGrid, x: number, y: number) => x >= 0 && y >= 0 && x < g.width && y < g.height;

export function pointInPolygon(p: Point, polygon: readonly Point[]): boolean {
  let inPoly = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i]!, b = polygon[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inPoly = !inPoly;
  }
  return inPoly;
}

const dilate = (grid: WaterGrid, base: Uint8Array, r: number): Uint8Array => {
  if (r === 0) return base;
  const out = base.slice();
  for (let y = 0; y < grid.height; y++) for (let x = 0; x < grid.width; x++) {
    if (base[idx(grid, x, y)] !== 1) continue;
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (dx * dx + dy * dy <= r * r && inside(grid, x + dx, y + dy)) out[idx(grid, x + dx, y + dy)] = 1;
    }
  }
  return out;
};

/** Cells the boat may not occupy: land, water too shallow for the draught at this tide, no-go areas, and everything within the margin of those. */
export function blockedCells(grid: WaterGrid, boat: BoatProfile, options: MarineOptions = {}): Uint8Array {
  const need = boat.draughtM + (options.underKeelM ?? 0.5);
  const tide = options.tideM ?? 0;
  const base = new Uint8Array(grid.width * grid.height);
  for (let i = 0; i < base.length; i++) {
    const d = grid.depthM?.[i];
    if (grid.land[i] === 1 || (d !== undefined && !Number.isNaN(d) && d + tide < need)) base[i] = 1;
  }
  const dangerCells = Math.ceil((options.dangerClearM ?? 100) / grid.cellM);
  for (const m of options.markers ?? []) {
    if (m.kind !== 'danger') continue;
    for (let y = Math.floor(m.y - dangerCells); y <= Math.ceil(m.y + dangerCells); y++) for (let x = Math.floor(m.x - dangerCells); x <= Math.ceil(m.x + dangerCells); x++) {
      if (inside(grid, x, y) && Math.hypot(x - m.x, y - m.y) <= dangerCells) base[idx(grid, x, y)] = 1;
    }
  }
  for (const area of options.areas ?? []) {
    if (area.kind !== 'no_go') continue;
    for (let y = 0; y < grid.height; y++) for (let x = 0; x < grid.width; x++) if (pointInPolygon({ x, y }, area.polygon)) base[idx(grid, x, y)] = 1;
  }
  return dilate(grid, base, Math.ceil((options.marginM ?? 50) / grid.cellM));
}

interface Layers { speedKnots: Float32Array; penalty: Float32Array; crossed: Map<string, string> }

/** Soft layers: speed limits, caution areas and predicted traffic. `crossed` maps a warning key to its sentence, filled in only for cells a route uses. */
function softLayers(grid: WaterGrid, boat: BoatProfile, options: MarineOptions): Layers {
  const n = grid.width * grid.height;
  const speedKnots = new Float32Array(n).fill(boat.cruiseKnots);
  const penalty = new Float32Array(n).fill(1);
  const label = new Array<string | undefined>(n);
  const note = (a: WaterArea, what: string) => `${what}: ${a.name} (${a.source}, as of ${a.asOf}).`;
  const crossed = new Map<string, string>();
  if (grid.limitKnots) for (let i = 0; i < n; i++) {
    const limit = grid.limitKnots[i]!;
    if (limit === 0) continue;
    speedKnots[i] = Math.min(speedKnots[i]!, limit);
    penalty[i] = 1.0001; // keeps string-pulling from cutting across a zone the search went round
    crossed.set(String(i), `Passes through a ${limit} knot speed zone (Transport for NSW).`);
  }
  for (const area of options.areas ?? []) {
    if (area.kind === 'no_go') continue;
    for (let y = 0; y < grid.height; y++) for (let x = 0; x < grid.width; x++) {
      if (!pointInPolygon({ x, y }, area.polygon)) continue;
      const i = idx(grid, x, y);
      if (area.kind === 'slow' && area.limitKnots !== undefined) {
        speedKnots[i] = Math.min(speedKnots[i]!, area.limitKnots);
        penalty[i] = Math.max(penalty[i]!, 1.0001);
        label[i] = note(area, `Speed limit ${area.limitKnots} knots`);
      } else if (area.kind === 'caution') {
        penalty[i] = Math.max(penalty[i]!, CAUTION_FACTOR);
        label[i] = note(area, 'Caution area');
      }
    }
  }
  const look = options.trafficLookaheadMin ?? 3, clearCells = (options.trafficClearM ?? 150) / grid.cellM;
  for (const t of options.traffic ?? []) {
    const stepsPerMin = (t.knots * KNOTS_TO_MPS * 60) / grid.cellM;
    for (let m = 0; m <= look; m++) {
      const cx = t.x + Math.sin((t.headingDeg * Math.PI) / 180) * stepsPerMin * m, cy = t.y + Math.cos((t.headingDeg * Math.PI) / 180) * stepsPerMin * m;
      for (let y = Math.floor(cy - clearCells); y <= Math.ceil(cy + clearCells); y++) for (let x = Math.floor(cx - clearCells); x <= Math.ceil(cx + clearCells); x++) {
        if (!inside(grid, x, y) || Math.hypot(x - cx, y - cy) > clearCells) continue;
        const i = idx(grid, x, y);
        penalty[i] = Math.max(penalty[i]!, TRAFFIC_FACTOR);
        label[i] = `Keep clear of ${t.name}, predicted ${look} minutes ahead.`;
      }
    }
  }
  if (options.costFactor) for (let i = 0; i < n; i++) penalty[i] = Math.max(penalty[i]!, options.costFactor[i]!);
  for (let i = 0; i < n; i++) if (label[i]) crossed.set(String(i), label[i]!);
  return { speedKnots, penalty, crossed };
}

function lineClear(grid: WaterGrid, blocked: Uint8Array, penalty: Float32Array, a: Cell, b: Cell): boolean {
  const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) * 4));
  // A leg may run through a zone it starts or ends in, but may not cut into one the search went round.
  // Capped, so that a leg starting on a mark's wrong side does not carry on through it.
  const allowed = Math.min(TRAFFIC_FACTOR, Math.max(1, penalty[idx(grid, a.x, a.y)]!, penalty[idx(grid, b.x, b.y)]!));
  for (let i = 0; i <= steps; i++) {
    const x = Math.round(a.x + ((b.x - a.x) * i) / steps);
    const y = Math.round(a.y + ((b.y - a.y) * i) / steps);
    if (!inside(grid, x, y) || blocked[idx(grid, x, y)] === 1 || penalty[idx(grid, x, y)]! > allowed) return false;
  }
  return true;
}

/** How many blocked sight lines in a row end the search for a further turning point. */
const SIGHT_GIVE_UP = 60;

/** Plans a route over water, fastest by time with soft layers weighed in. Undefined when start or goal is not navigable or there is no way through. */
export function planMarineRoute(grid: WaterGrid, from: Cell, to: Cell, boat: BoatProfile, options: MarineOptions = {}): MarineRoute | undefined {
  const blocked = blockedCells(grid, boat, options);
  if (!inside(grid, from.x, from.y) || !inside(grid, to.x, to.y)) return undefined;
  if (blocked[idx(grid, from.x, from.y)] === 1 || blocked[idx(grid, to.x, to.y)] === 1) return undefined;
  const { speedKnots, penalty, crossed } = softLayers(grid, boat, options);
  const n = grid.width * grid.height;
  const g = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const cruiseMps = boat.cruiseKnots * KNOTS_TO_MPS;
  const h = (x: number, y: number) => (Math.hypot(to.x - x, to.y - y) * grid.cellM) / cruiseMps;
  const open: [number, number][] = [];
  const push = (f: number, i: number) => {
    let k = open.length;
    open.push([f, i]);
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (open[p]![0] <= f) break;
      open[k] = open[p]!;
      k = p;
    }
    open[k] = [f, i];
  };
  const pop = (): number => {
    const top = open[0]![1], last = open.pop()!;
    if (open.length > 0) {
      let k = 0;
      for (;;) {
        let c = 2 * k + 1;
        if (c >= open.length) break;
        if (c + 1 < open.length && open[c + 1]![0] < open[c]![0]) c++;
        if (open[c]![0] >= last[0]) break;
        open[k] = open[c]!;
        k = c;
      }
      open[k] = last;
    }
    return top;
  };
  const done = new Uint8Array(n);
  const start = idx(grid, from.x, from.y), goal = idx(grid, to.x, to.y);
  g[start] = 0;
  push(h(from.x, from.y), start);
  while (open.length > 0) {
    const i = pop();
    if (done[i]) continue;
    done[i] = 1;
    if (i === goal) break;
    const x = i % grid.width, y = (i - x) / grid.width;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dy === 0) continue;
      const nx = x + dx, ny = y + dy;
      if (!inside(grid, nx, ny) || blocked[idx(grid, nx, ny)] === 1) continue;
      if (dx !== 0 && dy !== 0 && (blocked[idx(grid, x + dx, y)] === 1 || blocked[idx(grid, x, y + dy)] === 1)) continue;
      const ni = idx(grid, nx, ny);
      const metres = (dx !== 0 && dy !== 0 ? Math.SQRT2 : 1) * grid.cellM;
      const cost = g[i]! + (metres / (speedKnots[ni]! * KNOTS_TO_MPS)) * penalty[ni]!;
      if (cost < g[ni]!) { g[ni] = cost; prev[ni] = i; push(cost + h(nx, ny), ni); }
    }
  }
  if (!Number.isFinite(g[goal]!)) return undefined;
  const path: Cell[] = [];
  for (let i = goal; i !== -1; i = prev[i]!) path.push({ x: i % grid.width, y: Math.floor(i / grid.width) });
  path.reverse();

  // String-pulling: from each kept point, jump to the furthest later point still in clear water and not through a soft layer.
  const waypoints: Cell[] = [path[0]!];
  let anchor = 0;
  while (anchor < path.length - 1) {
    let far = anchor + 1;
    for (let j = anchor + 2; j < path.length && j - far <= SIGHT_GIVE_UP; j++) if (lineClear(grid, blocked, penalty, path[anchor]!, path[j]!)) far = j;
    waypoints.push(path[far]!);
    anchor = far;
  }
  let metres = 0;
  for (let i = 1; i < waypoints.length; i++) metres += Math.hypot(waypoints[i]!.x - waypoints[i - 1]!.x, waypoints[i]!.y - waypoints[i - 1]!.y) * grid.cellM;
  let seconds = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!, b = path[i]!;
    seconds += (Math.hypot(b.x - a.x, b.y - a.y) * grid.cellM) / (speedKnots[idx(grid, b.x, b.y)]! * KNOTS_TO_MPS);
  }

  const warnings: string[] = [];
  const used = new Set<string>();
  for (const c of path) { const t = crossed.get(String(idx(grid, c.x, c.y))); if (t) used.add(t); }
  warnings.push(...used);
  if (!grid.depthM) warnings.unshift('No depth data was used, so shallow water is not checked.');
  else if (path.some((c) => Number.isNaN(grid.depthM![idx(grid, c.x, c.y)]!))) warnings.unshift('Part of this route crosses water with unknown depth.');
  if (grid.depthM && options.tideM === undefined) warnings.push('No tide height was entered, so depths are taken at the chart datum.');
  else if (options.tideM !== undefined) warnings.push(`Tide height ${options.tideM} m was entered by hand; check the real tide.`);
  warnings.push(MARINE_SAFETY_STATEMENT);
  return { path, waypoints, metres, minutes: seconds / 60, warnings };
}

/** A new route is offered only when it beats the current one by a margin, so two nearly equal routes do not flip. Proposed margin 10 percent. */
export const shouldOfferNewRoute = (currentCost: number, newCost: number, margin = 0.1): boolean => newCost < currentCost * (1 - margin);

export interface MarineLeg { bearingDeg: number; metres: number }

export function marineLegs(waypoints: readonly Cell[], cellM: number): MarineLeg[] {
  const legs: MarineLeg[] = [];
  for (let i = 1; i < waypoints.length; i++) {
    const dx = waypoints[i]!.x - waypoints[i - 1]!.x, dy = waypoints[i]!.y - waypoints[i - 1]!.y;
    legs.push({ bearingDeg: (Math.round((Math.atan2(dx, dy) * 180) / Math.PI) + 360) % 360, metres: Math.hypot(dx, dy) * cellM });
  }
  return legs;
}

const pad3 = (d: number) => String(Math.round(d) % 360).padStart(3, '0');

export function formatDistance(metres: number, units: 'nautical' | 'metric'): string {
  if (units === 'metric') return metres >= 1000 ? `${(metres / 1000).toFixed(1)} km` : `${Math.round(metres)} m`;
  return `${(metres / METRES_PER_NM).toFixed(1)} nautical miles`;
}

/** The turn from one heading to the next, in marine terms: starboard is right, port is left. */
export function turnPhrase(fromDeg: number, toDeg: number): string {
  const d = ((toDeg - fromDeg + 540) % 360) - 180;
  if (Math.abs(d) < 10) return 'Keep your heading';
  return `Turn to ${d > 0 ? 'starboard' : 'port'} ${Math.round(Math.abs(d))} degrees`;
}

/** One spoken or written line per leg, always with the time to the next waypoint. */
export function describeLegs(legs: readonly MarineLeg[], boat: BoatProfile, units: 'nautical' | 'metric' = 'nautical'): string[] {
  return legs.map((leg, i) => {
    const minutes = Math.max(1, Math.round(boatTrip(leg.metres, boat).minutes));
    const go = `head ${pad3(leg.bearingDeg)} degrees for ${formatDistance(leg.metres, units)}, about ${minutes} min`;
    if (i === 0) return `Head ${pad3(leg.bearingDeg)} degrees for ${formatDistance(leg.metres, units)}, about ${minutes} min`;
    const turn = turnPhrase(legs[i - 1]!.bearingDeg, leg.bearingDeg);
    return turn === 'Keep your heading' ? `Keep your heading for ${formatDistance(leg.metres, units)}, about ${minutes} min` : `${turn}, then ${go}`;
  });
}

export interface MarkerAdvice {
  /** In order along the route: "Keep the red marker (North Head No. 2) on your left". */
  advice: string[];
  /** Marks the route would pass on the wrong side. */
  warnings: string[];
}

/**
 * Checks the smoothed route against lateral marks within `lookM` of each leg. `inbound` is true when heading from the sea
 * towards the head of the channel, so red marks are kept to port (left) and green to starboard (right); false reverses that.
 */
export function markerAdvice(waypoints: readonly Cell[], cellM: number, markers: readonly Marker[], options: { inbound?: boolean; lookM?: number } = {}): MarkerAdvice {
  const inbound = options.inbound ?? true, look = (options.lookM ?? 150) / cellM;
  const out: MarkerAdvice = { advice: [], warnings: [] };
  const colour = (m: Marker) => (m.kind === 'port' ? 'red' : 'green');
  for (let i = 1; i < waypoints.length; i++) {
    const a = waypoints[i - 1]!, b = waypoints[i]!, dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy;
    const found: { m: Marker; along: number; left: boolean }[] = [];
    for (const m of markers) {
      if (m.kind !== 'port' && m.kind !== 'starboard') continue;
      const along = len2 === 0 ? 0 : ((m.x - a.x) * dx + (m.y - a.y) * dy) / len2;
      if (along < 0 || along > 1) continue;
      const px = a.x + dx * along, py = a.y + dy * along;
      if (Math.hypot(m.x - px, m.y - py) > look) continue;
      found.push({ m, along, left: dx * (m.y - a.y) - dy * (m.x - a.x) > 0 });
    }
    found.sort((p, q) => p.along - q.along);
    for (const { m, left } of found) {
      const wantLeft = (m.kind === 'port') === inbound;
      const side = wantLeft ? 'left' : 'right';
      if (left === wantLeft) out.advice.push(`Keep the ${colour(m)} marker (${m.name}) on your ${side}.`);
      else out.warnings.push(`You would pass the ${colour(m)} marker (${m.name}) on the wrong side, going ${inbound ? 'inbound' : 'outbound'} (${m.source}, as of ${m.asOf}).`);
    }
  }
  return out;
}

/** A turning circle proposed as three boat lengths, at least 10 m; the owner or a real boat profile should replace it. */
export const turnRadiusM = (boat: BoatProfile): number => Math.max(10, boat.lengthM * 3);

/**
 * Rounds each corner of the smoothed route to the turning radius, shrinking the radius where the legs are short, and keeps a
 * corner sharp when its arc would touch blocked water, so rounding never cuts a corner the search avoided. Points are in cell units.
 */
export function roundTurns(waypoints: readonly Cell[], grid: WaterGrid, blocked: Uint8Array, radiusM: number): Point[] {
  if (waypoints.length < 3) return waypoints.map((p) => ({ ...p }));
  const out: Point[] = [{ ...waypoints[0]! }];
  const rCells = radiusM / grid.cellM;
  for (let i = 1; i < waypoints.length - 1; i++) {
    const A = waypoints[i - 1]!, P = waypoints[i]!, B = waypoints[i + 1]!;
    const la = Math.hypot(A.x - P.x, A.y - P.y), lb = Math.hypot(B.x - P.x, B.y - P.y);
    const u = { x: (A.x - P.x) / la, y: (A.y - P.y) / la }, v = { x: (B.x - P.x) / lb, y: (B.y - P.y) / lb };
    const phi = Math.acos(Math.max(-1, Math.min(1, u.x * v.x + u.y * v.y)));
    if (phi > Math.PI - 0.02) { out.push({ ...P }); continue; }
    let t = rCells / Math.tan(phi / 2);
    const limit = 0.5 * Math.min(la, lb);
    if (t > limit) t = limit;
    const R = t * Math.tan(phi / 2);
    const T1 = { x: P.x + u.x * t, y: P.y + u.y * t }, T2 = { x: P.x + v.x * t, y: P.y + v.y * t };
    const bis = { x: u.x + v.x, y: u.y + v.y }, bl = Math.hypot(bis.x, bis.y);
    const c = R / Math.sin(phi / 2);
    const C = { x: P.x + (bis.x / bl) * c, y: P.y + (bis.y / bl) * c };
    let a1 = Math.atan2(T1.y - C.y, T1.x - C.x), a2 = Math.atan2(T2.y - C.y, T2.x - C.x);
    let d = a2 - a1;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    const steps = Math.max(2, Math.ceil(Math.abs(d) / (Math.PI / 36)));
    const arc: Point[] = [T1];
    for (let k = 1; k < steps; k++) arc.push({ x: C.x + R * Math.cos(a1 + (d * k) / steps), y: C.y + R * Math.sin(a1 + (d * k) / steps) });
    arc.push(T2);
    const clear = arc.every((q) => { const x = Math.round(q.x), y = Math.round(q.y); return inside(grid, x, y) && blocked[idx(grid, x, y)] === 0; });
    if (clear) out.push(...arc); else out.push({ ...P });
  }
  out.push({ ...waypoints[waypoints.length - 1]! });
  return out;
}

/** How far the position is from the current leg, in metres (distance to the segment, so off the end counts too). */
export function crossTrackMetres(position: Point, from: Cell, to: Cell, cellM: number): number {
  const dx = to.x - from.x, dy = to.y - from.y, len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((position.x - from.x) * dx + (position.y - from.y) * dy) / len2));
  return Math.hypot(position.x - (from.x + dx * t), position.y - (from.y + dy * t)) * cellM;
}

export interface RouteCheck {
  valid: boolean;
  /** Why a new route should be offered: the route is now blocked, or has run into a soft layer it avoided before. */
  reasons: string[];
}

/** Re-checks the rest of a route against current conditions (a new area, a lower tide, new traffic). Offer a new route when invalid; never switch automatically. */
export function routeStillValid(grid: WaterGrid, remaining: readonly Cell[], boat: BoatProfile, options: MarineOptions = {}): RouteCheck {
  const blocked = blockedCells(grid, boat, options);
  const { penalty } = softLayers(grid, boat, options);
  const reasons: string[] = [];
  if (remaining.some((c) => blocked[idx(grid, c.x, c.y)] === 1)) reasons.push('Part of the route is now blocked: shallow at this tide, a no-go area or a danger mark.');
  if (remaining.some((c) => penalty[idx(grid, c.x, c.y)]! >= TRAFFIC_FACTOR)) reasons.push('Traffic is predicted on the route.');
  return { valid: reasons.length === 0, reasons };
}
