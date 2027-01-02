/**
 * Sailing, first slice (X9; docs/marine-navigation.md section 4b: "sailing is an extras feature"). Pure logic: how fast a
 * sailing boat goes at an angle to the wind, and the fastest way to a mark, sailing direct or in two legs (a tack or a
 * gybe). Wind is typed in or supplied by a later source; nothing here reads a forecast. Every figure below is proposed and
 * untried. Not built: a polar from a real boat, gusts and shifts, current, tacking around land on the grid, any screen.
 * A planning aid, not a certified navigation system (see MARINE_SAFETY_STATEMENT).
 */
import { blockedCells, type BoatProfile, type Cell, type MarineOptions, type WaterGrid } from './marine';

export interface SailProfile {
  /** Waterline length in metres; sets the hull speed. */
  lwlM: number;
  draughtM: number;
  /** Closest angle to the wind the boat sails. Proposed 45 degrees. */
  closeHauledDeg?: number;
  /** The angle off the wind that is fastest downwind, instead of dead downwind. Proposed 150 degrees. */
  bestRunDeg?: number;
  /** Time lost in each tack or gybe. Proposed 10 seconds. */
  turnPenaltySec?: number;
  /** For sail or motor: the engine's cruising speed. */
  motorKnots?: number;
}

/** Hull speed in knots, 1.34 times the square root of the waterline length in feet. */
export const hullSpeedKnots = (lwlM: number): number => 1.34 * Math.sqrt(lwlM * 3.28084);

/** Fraction of hull speed by true wind angle (0 into the wind, 180 dead downwind), at the reference wind, for a boat that closes at 45. */
const POLAR: readonly [number, number][] = [[0, 0], [30, 0], [45, 0.55], [60, 0.7], [90, 0.8], [120, 0.85], [150, 0.78], [180, 0.62]];
const REFERENCE_WIND_KNOTS = 15;

/** Boat speed through the water in knots at this true wind angle and wind speed; zero inside the no-go angle. */
export function sailSpeedKnots(profile: SailProfile, twaDeg: number, windKnots: number): number {
  const a = Math.abs(((twaDeg % 360) + 540) % 360 - 180); // 0..180
  const close = profile.closeHauledDeg ?? 45;
  if (a < close) return 0;
  // Stretch the table so that its 45 degree entry sits at this boat's close-hauled angle.
  const scaled = a < 90 ? 45 + ((a - close) * 45) / (90 - close) : a;
  let f = 0;
  for (let i = 1; i < POLAR.length; i++) {
    const [a0, f0] = POLAR[i - 1]!, [a1, f1] = POLAR[i]!;
    if (scaled <= a1) { f = f0 + ((f1 - f0) * (scaled - a0)) / (a1 - a0); break; }
  }
  return hullSpeedKnots(profile.lwlM) * f * Math.min(1, Math.max(0, windKnots) / REFERENCE_WIND_KNOTS);
}

export interface SailLeg { headingDeg: number; metres: number; knots: number }
export interface SailPlan {
  legs: SailLeg[];
  turns: number;
  seconds: number;
  metres: number;
}

const rad = (d: number) => (d * Math.PI) / 180;
const norm = (d: number) => ((d % 360) + 360) % 360;
const unit = (deg: number) => ({ x: Math.sin(rad(deg)), y: Math.cos(rad(deg)) });

/**
 * The fastest plan to a mark `distanceM` away on `bearingDeg`, with the wind blowing from `windFromDeg`. Tries the direct
 * heading, then every pair of the useful headings (both close-hauled angles and both best-run angles) that together reach the mark.
 * Undefined when there is no wind to sail in.
 */
export function planSail(bearingDeg: number, distanceM: number, windFromDeg: number, windKnots: number, profile: SailProfile): SailPlan | undefined {
  const penalty = profile.turnPenaltySec ?? 10;
  const close = profile.closeHauledDeg ?? 45, run = profile.bestRunDeg ?? 150;
  const speedAt = (h: number) => sailSpeedKnots(profile, norm(h - windFromDeg), windKnots) * (1852 / 3600);
  let best: SailPlan | undefined;
  const consider = (p: SailPlan) => { if (!best || p.seconds < best.seconds) best = p; };
  const direct = speedAt(bearingDeg);
  if (direct > 0) consider({ legs: [{ headingDeg: norm(bearingDeg), metres: distanceM, knots: direct / (1852 / 3600) }], turns: 0, seconds: distanceM / direct, metres: distanceM });
  const headings = [windFromDeg + close, windFromDeg - close, windFromDeg + run, windFromDeg - run].map(norm);
  const target = { x: unit(bearingDeg).x * distanceM, y: unit(bearingDeg).y * distanceM };
  for (let i = 0; i < headings.length; i++) for (let j = i + 1; j < headings.length; j++) {
    const u = unit(headings[i]!), v = unit(headings[j]!);
    const det = u.x * v.y - u.y * v.x;
    if (Math.abs(det) < 1e-6) continue;
    const a = (target.x * v.y - target.y * v.x) / det, b = (u.x * target.y - u.y * target.x) / det;
    const si = speedAt(headings[i]!), sj = speedAt(headings[j]!);
    if (a <= 0 || b <= 0 || si <= 0 || sj <= 0) continue;
    consider({
      legs: [{ headingDeg: headings[i]!, metres: a, knots: si / (1852 / 3600) }, { headingDeg: headings[j]!, metres: b, knots: sj / (1852 / 3600) }],
      turns: 1, seconds: a / si + b / sj + penalty, metres: a + b,
    });
  }
  return best;
}

/** Sail or motor: the faster of the two, with both times, when a motor speed is known. */
export function sailOrMotor(plan: SailPlan | undefined, distanceM: number, profile: SailProfile): { choice: 'sail' | 'motor'; sailMinutes?: number; motorMinutes?: number } {
  const motorMinutes = profile.motorKnots ? distanceM / (profile.motorKnots * (1852 / 3600)) / 60 : undefined;
  const sailMinutes = plan ? plan.seconds / 60 : undefined;
  const choice = sailMinutes !== undefined && (motorMinutes === undefined || sailMinutes <= motorMinutes) ? 'sail' : 'motor';
  return { choice, ...(sailMinutes === undefined ? {} : { sailMinutes }), ...(motorMinutes === undefined ? {} : { motorMinutes }) };
}

/**
 * Whether a plan starting at `start` stays in clear water, with the same margin, shallows and no-go rules as the motor planner.
 * Legs are laid out in order from the start. False means: do not offer this tacking plan, plan with the motor planner instead.
 */
export function sailPlanClear(grid: WaterGrid, start: Cell, plan: SailPlan, boat: BoatProfile, options: MarineOptions = {}): boolean {
  const blocked = blockedCells(grid, boat, options);
  let x = start.x, y = start.y;
  for (const leg of plan.legs) {
    const u = unit(leg.headingDeg), cells = leg.metres / grid.cellM, steps = Math.max(1, Math.ceil(cells * 4));
    for (let k = 0; k <= steps; k++) {
      const cx = Math.round(x + (u.x * cells * k) / steps), cy = Math.round(y + (u.y * cells * k) / steps);
      if (cx < 0 || cy < 0 || cx >= grid.width || cy >= grid.height || blocked[cy * grid.width + cx] === 1) return false;
    }
    x += u.x * cells; y += u.y * cells;
  }
  return true;
}

export interface SailGridRoute {
  path: Cell[];
  /** The path as legs of constant heading. */
  legs: SailLeg[];
  turns: number;
  seconds: number;
  metres: number;
}

/** Sixteen headings by cell offsets; the long ones step two cells one way and one the other. */
const MOVES: readonly (readonly [number, number])[] = [
  [0, 1], [1, 2], [1, 1], [2, 1], [1, 0], [2, -1], [1, -1], [1, -2], [0, -1], [-1, -2], [-1, -1], [-2, -1], [-1, 0], [-2, 1], [-1, 1], [-1, 2],
];

/**
 * Plans a sailing route on a water grid, so tacks can go round land. Moves are in sixteen headings, speed comes from the
 * polar at each heading, and a tack or gybe (the wind changing sides) costs the turn penalty. Undefined when there is no
 * wind, no route, or the start or goal is not navigable.
 */
export function planSailOnGrid(grid: WaterGrid, from: Cell, to: Cell, boat: BoatProfile, profile: SailProfile, windFromDeg: number, windKnots: number, options: MarineOptions = {}): SailGridRoute | undefined {
  const blocked = blockedCells(grid, { ...boat, draughtM: profile.draughtM }, options);
  const inGrid = (x: number, y: number) => x >= 0 && y >= 0 && x < grid.width && y < grid.height;
  if (!inGrid(from.x, from.y) || !inGrid(to.x, to.y) || blocked[from.y * grid.width + from.x] === 1 || blocked[to.y * grid.width + to.x] === 1) return undefined;
  const KT = 1852 / 3600, penalty = profile.turnPenaltySec ?? 10;
  const headingOf = ([dx, dy]: readonly [number, number]) => norm((Math.atan2(dx, dy) * 180) / Math.PI);
  const speed = MOVES.map((m) => sailSpeedKnots(profile, norm(headingOf(m) - windFromDeg), windKnots) * KT);
  const side = MOVES.map((m) => Math.sign(Math.sin(rad(headingOf(m) - windFromDeg))) || 1);
  const best = Math.max(...speed);
  if (best <= 0) return undefined;
  const cellsN = grid.width * grid.height, stateN = cellsN * 16;
  const g = new Float64Array(stateN).fill(Infinity), prev = new Int32Array(stateN).fill(-1);
  // A binary heap of [estimate, state]. A sorted list was far too slow on a real harbour (v199).
  const open: [number, number][] = [];
  const push = (f: number, s: number) => {
    let i = open.length;
    while (i > 0 && open[(i - 1) >> 1]![0] > f) { open[i] = open[(i - 1) >> 1]!; i = (i - 1) >> 1; }
    open[i] = [f, s];
  };
  const pop = (): [number, number] => {
    const top = open[0]!, last = open.pop()!;
    if (open.length > 0) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= open.length) break;
        if (c + 1 < open.length && open[c + 1]![0] < open[c]![0]) c++;
        if (open[c]![0] >= last[0]) break;
        open[i] = open[c]!;
        i = c;
      }
      open[i] = last;
    }
    return top;
  };
  const done = new Uint8Array(stateN);
  const h = (x: number, y: number) => (Math.hypot(to.x - x, to.y - y) * grid.cellM) / best;
  // The largest factor on the last move checked (marks passed on the wrong side).
  let slow = 1;
  const clear = (ax: number, ay: number, bx: number, by: number) => {
    slow = 1;
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) * 4));
    for (let i = 0; i <= steps; i++) {
      const x = Math.round(ax + ((bx - ax) * i) / steps), y = Math.round(ay + ((by - ay) * i) / steps);
      if (!inGrid(x, y) || blocked[y * grid.width + x] === 1) return false;
      slow = Math.max(slow, options.slowCells?.[y * grid.width + x] ?? 1);
    }
    return true;
  };
  // The start has no heading yet, so every first move is free of a turn penalty: seed one state per heading.
  for (let d = 0; d < 16; d++) { const s = (from.y * grid.width + from.x) * 16 + d; g[s] = 0; push(h(from.x, from.y), s); }
  let end = -1;
  while (open.length > 0) {
    const [, s] = pop();
    if (done[s]) continue;
    done[s] = 1;
    const cell = Math.floor(s / 16), d0 = s % 16, x = cell % grid.width, y = (cell - x) / grid.width;
    if (x === to.x && y === to.y) { end = s; break; }
    for (let d = 0; d < 16; d++) {
      if (speed[d]! <= 0) continue;
      const nx = x + MOVES[d]![0], ny = y + MOVES[d]![1];
      if (!inGrid(nx, ny) || blocked[ny * grid.width + nx] === 1 || !clear(x, y, nx, ny)) continue;
      const turned = cell !== from.y * grid.width + from.x && side[d] !== side[d0] ? penalty : 0;
      const ns = (ny * grid.width + nx) * 16 + d, cost = g[s]! + (slow * Math.hypot(MOVES[d]![0], MOVES[d]![1]) * grid.cellM) / speed[d]! + turned;
      if (cost < g[ns]!) { g[ns] = cost; prev[ns] = s; push(cost + h(nx, ny), ns); }
    }
  }
  if (end < 0) return undefined;
  const states: number[] = [];
  for (let s = end; s !== -1; s = prev[s]!) states.push(s);
  states.reverse();
  const path = states.map((s) => { const c = Math.floor(s / 16); return { x: c % grid.width, y: Math.floor(c / grid.width) }; });
  const legs: SailLeg[] = [];
  let turns = 0, metres = 0, lastSide = 0;
  for (let i = 1; i < states.length; i++) {
    const d = states[i]! % 16, m = Math.hypot(MOVES[d]![0], MOVES[d]![1]) * grid.cellM;
    metres += m;
    if (lastSide !== 0 && side[d] !== lastSide) turns++;
    lastSide = side[d]!;
    const last = legs[legs.length - 1], hd = headingOf(MOVES[d]!);
    if (last && Math.abs(last.headingDeg - hd) < 1e-6) last.metres += m;
    else legs.push({ headingDeg: hd, metres: m, knots: speed[d]! / KT });
  }
  const seconds = legs.reduce((t, l) => t + l.metres / (l.knots * KT), turns * penalty);
  return { path, legs, turns, seconds: options.slowCells ? seconds : g[end]!, metres };
}
