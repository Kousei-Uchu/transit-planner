/**
 * A sailing trip on the Sydney water file (v199). First the direct line or one tack, kept if it stays in clear water;
 * otherwise a search round the land on a coarser grid. Wind is typed in and taken as steady everywhere.
 * Navigation marks are kept to their right side where the water file has them (v204). Tide and current are not considered. A planning aid only; every figure is proposed and untried.
 */
import { blockedCells, marineLegs, type BoatProfile, type Cell, type WaterGrid } from './marine';
import { planSail, planSailOnGrid, sailPlanClear, type SailLeg, type SailProfile } from './sailing';
import { waterWindow, WRONG_SIDE_FACTOR, type LatLon, type WaterFile } from './waterGrid';
import { CHANNEL, passedWrongSide, wrongSideCells } from './waterMarks';

export interface SailAsk {
  windFromDeg: number;
  windKnots: number;
  lwlM: number;
  draughtM: number;
}

export type SailTrip =
  | { found: false; reason: 'outside-area' | 'too-far' | 'no-wind' | 'no-water-near-start' | 'no-water-near-end' | 'no-route' }
  | { found: true; path: LatLon[]; metres: number; minutes: number; turns: number; legs: SailLeg[]; warnings: string[] };

/** How far a start or destination may be moved to reach clear water. */
const SNAP_M = 200;
/** The search uses squares this many cells wide, closed if any part is closed, which also keeps it off the shore. */
const COARSE = 2;
const MAX_COARSE_CELLS = 120_000;

function nearestClear(blocked: Uint8Array, grid: WaterGrid, c: Cell): Cell | undefined {
  const r = Math.floor(SNAP_M / grid.cellM);
  let best: Cell | undefined, bestD = Infinity;
  for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    const x = c.x + dx, y = c.y + dy, d = Math.hypot(dx, dy);
    if (x < 0 || y < 0 || x >= grid.width || y >= grid.height || d > r || d >= bestD || blocked[y * grid.width + x]) continue;
    best = { x, y };
    bestD = d;
  }
  return best;
}

function coarsen(grid: WaterGrid, blocked: Uint8Array): WaterGrid {
  const width = Math.ceil(grid.width / COARSE), height = Math.ceil(grid.height / COARSE);
  const land = new Uint8Array(width * height);
  for (let y = 0; y < grid.height; y++) for (let x = 0; x < grid.width; x++) {
    if (blocked[y * grid.width + x]) land[Math.floor(y / COARSE) * width + Math.floor(x / COARSE)] = 1;
  }
  return { width, height, cellM: grid.cellM * COARSE, land };
}

/** A narrow window first; if the way round a headland leaves it, a wider one (v199). */
export function planSailTrip(f: WaterFile, from: LatLon, to: LatLon, ask: SailAsk): SailTrip {
  const near = searchSail(f, from, to, ask, 1000, 0.6);
  if (near.found || near.reason !== 'no-route') return near;
  const wide = searchSail(f, from, to, ask, 5000, 1.5);
  return !wide.found && wide.reason === 'too-far' ? near : wide;
}

function searchSail(f: WaterFile, from: LatLon, to: LatLon, ask: SailAsk, minPadM: number, padShare: number): SailTrip {
  const cell = (p: LatLon): Cell => ({ x: Math.floor((p.lon - f.west) / f.dLon), y: Math.floor((p.lat - f.south) / f.dLat) });
  const a = cell(from), b = cell(to);
  const out = (c: Cell) => c.x < 0 || c.y < 0 || c.x >= f.width || c.y >= f.height;
  if (out(a) || out(b)) return { found: false, reason: 'outside-area' };
  if (ask.windKnots <= 0) return { found: false, reason: 'no-wind' };

  // Room either side of the straight line, for tacks and headlands.
  const pad = Math.ceil(Math.max(minPadM, Math.hypot(b.x - a.x, b.y - a.y) * f.cellM * padShare) / f.cellM);
  const x0 = Math.max(0, Math.min(a.x, b.x) - pad), y0 = Math.max(0, Math.min(a.y, b.y) - pad);
  const width = Math.min(f.width, Math.max(a.x, b.x) + pad + 1) - x0, height = Math.min(f.height, Math.max(a.y, b.y) + pad + 1) - y0;
  if (width * height > MAX_COARSE_CELLS * COARSE * COARSE) return { found: false, reason: 'too-far' };

  const grid = waterWindow(f, x0, y0, width, height);
  const boat: BoatProfile = { type: 'runabout', lengthM: ask.lwlM, powerKw: 1, cruiseKnots: 5, fuelLitresPerHour: 1, draughtM: ask.draughtM };
  const profile: SailProfile = { lwlM: ask.lwlM, draughtM: ask.draughtM };
  const blocked = blockedCells(grid, boat, { marginM: 0 });
  const start = nearestClear(blocked, grid, { x: a.x - x0, y: a.y - y0 });
  if (!start) return { found: false, reason: 'no-water-near-start' };
  const end = nearestClear(blocked, grid, { x: b.x - x0, y: b.y - y0 });
  if (!end) return { found: false, reason: 'no-water-near-end' };

  const latLon = (x: number, y: number): LatLon => ({ lat: f.south + (y + y0 + 0.5) * f.dLat, lon: f.west + (x + x0 + 0.5) * f.dLon });
  const warnings = [
    'The wind is taken as the same everywhere, with no gusts or shifts. Speeds are estimates from hull length, not from your boat.',
    'Tide, current, bridge heights, moorings and ferries are not considered.',
    f.marks?.length ? 'Navigation marks are read from our own working of their sides, not an official channel.' : 'This water file has no navigation marks, so none are considered.',
  ];

  // A path in the file's own cells, to check it against the marks and the marked channels (v204).
  const cells = (path: LatLon[]) => path.map((p) => ({ x: (p.lon - f.west) / f.dLon - 0.5, y: (p.lat - f.south) / f.dLat - 0.5 }));
  const wrongSides = (path: LatLon[]) => passedWrongSide(f.marks ?? [], f.cellM, cells(path)).length;
  const markWarnings = (path: LatLon[]): string[] => {
    const wrong = wrongSides(path);
    const line = cells(path);
    const inChannel = line.slice(1).some((q, i) => {
      const p = line[i]!, steps = Math.max(1, Math.ceil(Math.hypot(q.x - p.x, q.y - p.y) * 2));
      return Array.from({ length: steps + 1 }, (_, k) => f.cells[Math.round(p.y + ((q.y - p.y) * k) / steps) * f.width + Math.round(p.x + ((q.x - p.x) * k) / steps)] ?? 0).some((v) => (v & CHANNEL) !== 0);
    });
    return [
      ...(wrong ? [`This route passes ${wrong} navigation ${wrong === 1 ? 'mark' : 'marks'} on the wrong side. Check the marks as you go.`] : []),
      ...(inChannel ? ['Part of this route follows navigation marks through water mapped as shallow.'] : []),
    ];
  };

  const bearing = marineLegs([start, end], grid.cellM)[0]!;
  const open = planSail(bearing.bearingDeg, bearing.metres, ask.windFromDeg, ask.windKnots, profile);
  if (open && sailPlanClear(grid, start, open, boat, { marginM: grid.cellM })) {
    let x = start.x, y = start.y;
    const path = [latLon(x, y)];
    for (const leg of open.legs) {
      const rad = (leg.headingDeg * Math.PI) / 180, cells = leg.metres / grid.cellM;
      x += Math.sin(rad) * cells;
      y += Math.cos(rad) * cells;
      path.push(latLon(x, y));
    }
    // A direct course or single tack that crosses a mark's wrong side is left for the search to better.
    if (!wrongSides(path)) return { found: true, path, metres: open.metres, minutes: open.seconds / 60, turns: open.turns, legs: open.legs, warnings: [...warnings, ...markWarnings(path)] };
  }

  const coarse = coarsen(grid, blocked);
  if (coarse.width * coarse.height > MAX_COARSE_CELLS) return { found: false, reason: 'too-far' };
  const coarseBlocked = blockedCells(coarse, boat, { marginM: 0 });
  const small = (c: Cell) => nearestClear(coarseBlocked, coarse, { x: Math.floor(c.x / COARSE), y: Math.floor(c.y / COARSE) });
  const s = small(start), e = small(end);
  const walls = wrongSideCells(f.marks ?? [], f.cellM, x0, y0, width, height);
  let slowCells: Float32Array | undefined;
  if (walls.length) {
    slowCells = new Float32Array(coarse.width * coarse.height).fill(1);
    for (const wall of walls) for (const i of wall) slowCells[Math.floor(Math.floor(i / width) / COARSE) * coarse.width + Math.floor((i % width) / COARSE)] = WRONG_SIDE_FACTOR;
  }
  const route = s && e ? planSailOnGrid(coarse, s, e, boat, profile, ask.windFromDeg, ask.windKnots, { marginM: 0, ...(slowCells ? { slowCells } : {}) }) : undefined;
  if (!route) return { found: false, reason: 'no-route' };
  // The centre of a coarse square, in fine cells.
  const mid = (COARSE - 1) / 2;
  const path = route.path.map((c) => latLon(c.x * COARSE + mid, c.y * COARSE + mid));
  return {
    found: true,
    path,
    metres: route.metres,
    minutes: route.seconds / 60,
    turns: route.turns,
    legs: route.legs,
    warnings: [...warnings, ...markWarnings(path), 'Narrow channels can be missed, because the way round land is searched on a coarser map.'],
  };
}
