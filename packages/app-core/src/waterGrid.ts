/**
 * The water file for boating (v189; docs/marine-navigation.md): a grid over the waters around Sydney saying, per cell, land or
 * water, whether TfNSW marks it as shallow (under about 2 m), and any posted speed limit. Land and water come from
 * OpenStreetMap: its coastline has water on the right, and rivers and lakes are areas. Built once on a computer.
 * Shallow cells are closed to every boat (proposed): the data says only "under about 2 m", which could be a dry sandbank.
 * Depth everywhere else is unknown. Not certified for navigation.
 */
import { blockedCells, KNOTS_TO_MPS, marineLegs, planMarineRoute, type BoatProfile, type Cell, type MarineLeg, type WaterGrid } from './marine';
import { CHANNEL, passedWrongSide, wrongSideCells, type WaterMark } from './waterMarks';

export interface LatLon { lat: number; lon: number }
/** Rings of one area; a point inside an odd number of them is inside, so holes and islands work. */
export type Rings = readonly (readonly LatLon[])[];

export interface WaterSource {
  /** Each in OpenStreetMap's drawn order: land to the left, water to the right. */
  coastlines: readonly (readonly LatLon[])[];
  water: readonly Rings[];
  shallow: readonly Rings[];
  zones: readonly { knots: number; rings: Rings }[];
}

export interface WaterFile {
  south: number;
  west: number;
  dLat: number;
  dLon: number;
  cellM: number;
  width: number;
  height: number;
  /** When the file was made, for the screen to show. */
  made: string;
  /** Bit 0 land, bit 1 shallow, bits 2 to 6 the speed limit in knots, bit 7 marked channel. */
  cells: Uint8Array;
  /** Navigation marks and their wrong sides (v193). */
  marks?: WaterMark[];
}

const LAND = 1, SHALLOW = 2;

/** Part of the water file as a planning grid. Shallow water outside a marked channel is given a depth nothing floats in. */
export function waterWindow(f: WaterFile, x0: number, y0: number, width: number, height: number): WaterGrid {
  const n = width * height;
  const grid: WaterGrid = { width, height, cellM: f.cellM, land: new Uint8Array(n), depthM: new Float32Array(n).fill(NaN), limitKnots: new Uint8Array(n) };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const v = f.cells[(y + y0) * f.width + x + x0]!, i = y * width + x;
    grid.land[i] = v & LAND;
    if (v & SHALLOW && !(v & CHANNEL)) grid.depthM![i] = -1000;
    grid.limitKnots![i] = (v >> 2) & 31;
  }
  return grid;
}

export interface Box { south: number; west: number; north: number; east: number }

/** Calls `set` for every cell whose centre is inside the rings. */
function fill(f: WaterFile, rings: Rings, set: (i: number) => void): void {
  const crossings = new Map<number, number[]>();
  for (const ring of rings) {
    for (let k = 0; k < ring.length; k++) {
      const a = ring[k]!, b = ring[(k + 1) % ring.length]!;
      const ay = (a.lat - f.south) / f.dLat - 0.5, by = (b.lat - f.south) / f.dLat - 0.5;
      if (ay === by) continue;
      const ax = (a.lon - f.west) / f.dLon - 0.5, bx = (b.lon - f.west) / f.dLon - 0.5;
      for (let y = Math.max(0, Math.ceil(Math.min(ay, by))); y < Math.max(ay, by) && y < f.height; y++) {
        const x = ax + ((y - ay) / (by - ay)) * (bx - ax);
        const row = crossings.get(y);
        if (row) row.push(x);
        else crossings.set(y, [x]);
      }
    }
  }
  for (const [y, xs] of crossings) {
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      for (let x = Math.max(0, Math.ceil(xs[k]!)); x <= Math.min(f.width - 1, Math.floor(xs[k + 1]!)); x++) set(y * f.width + x);
    }
  }
}

export function buildWaterFile(source: WaterSource, box: Box, cellM = 20, made = ''): WaterFile {
  const dLat = cellM / 111_320;
  const dLon = dLat / Math.cos((((box.south + box.north) / 2) * Math.PI) / 180);
  const width = Math.ceil((box.east - box.west) / dLon), height = Math.ceil((box.north - box.south) / dLat);
  const n = width * height;
  const f: WaterFile = { south: box.south, west: box.west, dLat, dLon, cellM, width, height, made, cells: new Uint8Array(n) };
  const at = (x: number, y: number) => (x >= 0 && y >= 0 && x < width && y < height ? y * width + x : -1);
  const gx = (p: LatLon) => (p.lon - f.west) / dLon, gy = (p: LatLon) => (p.lat - f.south) / dLat;

  // The coastline as a wall, so that the land and the sea fall into separate pieces.
  const coast = new Uint8Array(n);
  for (const line of source.coastlines) {
    for (let k = 1; k < line.length; k++) {
      const ax = gx(line[k - 1]!), ay = gy(line[k - 1]!), bx = gx(line[k]!), by = gy(line[k]!);
      const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) * 2));
      for (let s = 0; s <= steps; s++) {
        const i = at(Math.floor(ax + ((bx - ax) * s) / steps), Math.floor(ay + ((by - ay) * s) / steps));
        if (i >= 0) coast[i] = 1;
      }
    }
  }
  const piece = new Int32Array(n);
  const queue = new Int32Array(n);
  let pieces = 0;
  for (let seed = 0; seed < n; seed++) {
    if (coast[seed] || piece[seed]) continue;
    piece[seed] = ++pieces;
    let head = 0, tail = 0;
    queue[tail++] = seed;
    while (head < tail) {
      const i = queue[head++]!, x = i % width, y = (i - x) / width;
      for (const j of [at(x - 1, y), at(x + 1, y), at(x, y - 1), at(x, y + 1)]) {
        if (j >= 0 && !coast[j] && !piece[j]) { piece[j] = pieces; queue[tail++] = j; }
      }
    }
  }
  // Each stretch of coast votes: the piece on its right is water, on its left land. The majority decides, so a slip in one place does not flood a suburb.
  const votes = new Int32Array(pieces + 1);
  for (const line of source.coastlines) {
    for (let k = 1; k < line.length; k++) {
      const ax = gx(line[k - 1]!), ay = gy(line[k - 1]!), bx = gx(line[k]!), by = gy(line[k]!);
      const length = Math.hypot(bx - ax, by - ay);
      if (length === 0) continue;
      const mx = (ax + bx) / 2, my = (ay + by) / 2, rx = ((by - ay) / length) * 1.5, ry = (-(bx - ax) / length) * 1.5;
      const right = at(Math.floor(mx + rx), Math.floor(my + ry)), left = at(Math.floor(mx - rx), Math.floor(my - ry));
      if (right >= 0) votes[piece[right]!]! += 1;
      if (left >= 0) votes[piece[left]!]! -= 1;
    }
  }
  const areaWater = new Uint8Array(n);
  for (const rings of source.water) fill(f, rings, (i) => { areaWater[i] = 1; });
  const sea = (i: number) => piece[i]! > 0 && votes[piece[i]!]! > 0;
  for (let i = 0; i < n; i++) if (!areaWater[i] && !sea(i)) f.cells[i] = LAND;
  // Where the coastline crosses a river mouth into a river area, the wall must not dam it.
  for (let i = 0; i < n; i++) {
    if (!coast[i] || areaWater[i]) continue;
    const x = i % width, y = (i - x) / width;
    let fromSea = false, fromRiver = false;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const j = at(x + dx, y + dy);
      if (j < 0) continue;
      if (sea(j)) fromSea = true;
      if (areaWater[j] && !coast[j]) fromRiver = true;
    }
    if (fromSea && fromRiver) f.cells[i] = 0;
  }
  for (const rings of source.shallow) fill(f, rings, (i) => { f.cells[i]! |= SHALLOW; });
  for (const zone of source.zones) {
    const knots = Math.min(31, Math.max(1, Math.round(zone.knots)));
    fill(f, zone.rings, (i) => {
      const held = (f.cells[i]! >> 2) & 31;
      if (held === 0 || knots < held) f.cells[i] = (f.cells[i]! & 3) | (knots << 2);
    });
  }
  return f;
}

const MAGIC = 0x31525457; // "WTR1" read little-endian

export function encodeWaterFile(f: WaterFile): Uint8Array {
  const { cells, ...head } = f;
  const json = JSON.stringify(head);
  const out = new Uint8Array(8 + json.length + cells.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, MAGIC, true);
  view.setUint32(4, json.length, true);
  for (let i = 0; i < json.length; i++) out[8 + i] = json.charCodeAt(i);
  out.set(cells, 8 + json.length);
  return out;
}

export function decodeWaterFile(bytes: Uint8Array): WaterFile {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 8 || view.getUint32(0, true) !== MAGIC) throw new Error('Not a water file (WTR1)');
  const length = view.getUint32(4, true);
  const head = JSON.parse(String.fromCharCode(...bytes.subarray(8, 8 + length))) as Omit<WaterFile, 'cells'>;
  const cells = bytes.subarray(8 + length);
  if (cells.length !== head.width * head.height) throw new Error('Water file is cut short');
  return { ...head, cells };
}

/** Proposed: what a square costs, as a multiple, at 20 m and 40 m off land or shallows, and on a mark's wrong side. */
const NEAR_FACTOR = 3, CLOSE_FACTOR = 1.5;
/** What crossing a navigation mark's wrong side multiplies the cost by, for power and sail. */
export const WRONG_SIDE_FACTOR = 25;
/** Proposed: how far a start or end may be moved to reach open water. */
export const BOAT_SNAP_M = 200;
/** The most cells searched at once: a phone's memory and patience. */
export const MAX_SEARCH_CELLS = 3_000_000;

export type BoatPlan =
  | { found: true; path: LatLon[]; metres: number; minutes: number; legs: MarineLeg[]; warnings: string[]; movedStartM: number; movedEndM: number; litres?: number }
  | { found: false; reason: 'outside-area' | 'no-water-near-start' | 'no-water-near-end' | 'too-far' | 'no-route' };

export function planBoat(f: WaterFile, from: LatLon, to: LatLon, boat: { cruiseKnots: number; draughtM: number; fuelLitresPerHour?: number }): BoatPlan {
  const cell = (p: LatLon) => ({ x: Math.floor((p.lon - f.west) / f.dLon), y: Math.floor((p.lat - f.south) / f.dLat) });
  const a = cell(from), b = cell(to);
  const out = (c: Cell) => c.x < 0 || c.y < 0 || c.x >= f.width || c.y >= f.height;
  if (out(a) || out(b)) return { found: false, reason: 'outside-area' };
  const profile: BoatProfile = { type: 'runabout', lengthM: 1, powerKw: 1, cruiseKnots: boat.cruiseKnots, fuelLitresPerHour: boat.fuelLitresPerHour ?? 1, draughtM: boat.draughtM };
  const apart = Math.hypot(b.x - a.x, b.y - a.y) * f.cellM;
  let searched = 0;
  // A narrow window first; if the way round a headland leaves it, a wider one.
  for (const pad of [Math.max(1500, apart * 0.4), Math.max(5000, apart * 1.5)]) {
    const cells = Math.ceil(pad / f.cellM);
    const x0 = Math.max(0, Math.min(a.x, b.x) - cells), y0 = Math.max(0, Math.min(a.y, b.y) - cells);
    const width = Math.min(f.width, Math.max(a.x, b.x) + cells + 1) - x0, height = Math.min(f.height, Math.max(a.y, b.y) + cells + 1) - y0;
    if (width * height > MAX_SEARCH_CELLS) return { found: false, reason: searched ? 'no-route' : 'too-far' };
    if (width * height === searched) break;
    searched = width * height;
    const grid = waterWindow(f, x0, y0, width, height);
    // No fixed margin, which closed the upper Parramatta River: staying off the shore is a cost instead.
    const blocked = blockedCells(grid, profile, { marginM: 0 });
    const cost = new Float32Array(searched).fill(1);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      if (!blocked[y * width + x]) continue;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const nx = x + dx, ny = y + dy, d = Math.hypot(dx, dy);
        if (d > 2 || nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        cost[ny * width + nx] = Math.max(cost[ny * width + nx]!, d < 1.5 ? NEAR_FACTOR : CLOSE_FACTOR);
      }
    }
    const walls = wrongSideCells(f.marks ?? [], f.cellM, x0, y0, width, height);
    for (const wall of walls) for (const i of wall) cost[i] = WRONG_SIDE_FACTOR;
    const snap = (c: Cell): { cell: Cell; movedM: number } | undefined => {
      const r = Math.floor(BOAT_SNAP_M / f.cellM);
      let best: { cell: Cell; movedM: number } | undefined;
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        const x = c.x - x0 + dx, y = c.y - y0 + dy, movedM = Math.hypot(dx, dy) * f.cellM;
        if (x < 0 || y < 0 || x >= width || y >= height || blocked[y * width + x] || movedM > BOAT_SNAP_M) continue;
        if (!best || movedM < best.movedM) best = { cell: { x, y }, movedM };
      }
      return best;
    };
    const start = snap(a);
    if (!start) return { found: false, reason: 'no-water-near-start' };
    const end = snap(b);
    if (!end) return { found: false, reason: 'no-water-near-end' };
    const route = planMarineRoute(grid, start.cell, end.cell, profile, { marginM: 0, costFactor: cost });
    if (!route) continue;
    const line = smoothLine(grid, blocked, cost, route.waypoints);
    const wrong = passedWrongSide(f.marks ?? [], f.cellM, line.map((p) => ({ x: p.x + x0, y: p.y + y0 }))).length;
    const inChannel = line.some((p) => (f.cells[(Math.round(p.y) + y0) * f.width + Math.round(p.x) + x0]! & (SHALLOW | CHANNEL)) === (SHALLOW | CHANNEL));
    const lengthOf = (points: readonly Cell[]) => points.slice(1).reduce((s, p, i) => s + Math.hypot(p.x - points[i]!.x, p.y - points[i]!.y) * f.cellM, 0);
    const metres = lengthOf(line);
    const warnings = [
      'Areas marked shallow (under about 2 m) are avoided outside marked channels. Depth everywhere else is unknown.',
      ...(inChannel ? ['Part of this route follows navigation marks through water mapped as shallow.'] : []),
      ...(wrong ? [`The line passes ${wrong} navigation mark${wrong === 1 ? '' : 's'} on what looks like the wrong side: check there.`] : []),
      ...route.warnings.filter((w) => !/unknown depth|tide height/.test(w)),
      'Tide is not counted. The side to pass each mark is worked out, not official. Moorings, bridge heights and ferries are not considered.',
      ...(boat.draughtM > 1.5 ? ['Your draught is close to the 2 m limit of the shallow water data: it cannot tell you where you will float.'] : []),
    ];
    return {
      found: true,
      path: line.map((c) => ({ lat: f.south + (c.y + y0 + 0.5) * f.dLat, lon: f.west + (c.x + x0 + 0.5) * f.dLon })),
      metres,
      minutes: (route.minutes * metres) / Math.max(1, route.metres),
      legs: marineLegs(simplify(line, 1.5), f.cellM),
      warnings,
      movedStartM: Math.round(start.movedM),
      movedEndM: Math.round(end.movedM),
      ...(boat.fuelLitresPerHour ? { litres: (metres / (boat.cruiseKnots * KNOTS_TO_MPS) / 3600) * boat.fuelLitresPerHour } : {}),
    };
  }
  return { found: false, reason: 'no-route' };
}

/** Rounds the turning points into a smooth line, moving no point onto a blocked square or a dearer one. */
function smoothLine(grid: WaterGrid, blocked: Uint8Array, cost: Float32Array, waypoints: readonly Cell[]): Cell[] {
  const line: Cell[] = [{ ...waypoints[0]! }];
  for (let i = 1; i < waypoints.length; i++) {
    const a = waypoints[i - 1]!, b = waypoints[i]!;
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y)));
    for (let s = 1; s <= steps; s++) line.push({ x: a.x + ((b.x - a.x) * s) / steps, y: a.y + ((b.y - a.y) * s) / steps });
  }
  const at = (x: number, y: number) => Math.round(y) * grid.width + Math.round(x);
  const limit = line.map((p) => cost[at(p.x, p.y)]!);
  for (let pass = 0; pass < 150; pass++) {
    for (let i = 1; i < line.length - 1; i++) {
      const p = line[i]!;
      const x = (line[i - 1]!.x + 2 * p.x + line[i + 1]!.x) / 4, y = (line[i - 1]!.y + 2 * p.y + line[i + 1]!.y) / 4;
      const k = at(x, y);
      if (!blocked[k] && cost[k]! <= limit[i]!) { p.x = x; p.y = y; }
    }
  }
  return line;
}

/** The fewest points that stay within `tolerance` cells of the line, for the list of headings. */
function simplify(line: readonly Cell[], tolerance: number): Cell[] {
  const keep = new Uint8Array(line.length);
  keep[0] = keep[line.length - 1] = 1;
  const stack: [number, number][] = [[0, line.length - 1]];
  while (stack.length) {
    const [from, to] = stack.pop()!;
    const a = line[from]!, b = line[to]!, dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy);
    let worst = tolerance, far = -1;
    for (let i = from + 1; i < to; i++) {
      const p = line[i]!;
      const d = length === 0 ? Math.hypot(p.x - a.x, p.y - a.y) : Math.abs(dx * (p.y - a.y) - dy * (p.x - a.x)) / length;
      if (d > worst) { worst = d; far = i; }
    }
    if (far >= 0) { keep[far] = 1; stack.push([from, far], [far, to]); }
  }
  return line.filter((_, i) => keep[i]);
}
