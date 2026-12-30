/**
 * Navigation marks for boating (v193). Red (port) and green (starboard) marks follow IALA region A: heading in from the sea,
 * red is kept on the left. Which way is "in" comes from the partner of the other colour where there is one close by, and
 * otherwise from which way the distance over water from the sea grows. Cardinal marks are passed on the side they name.
 * Each mark gets a short "wrong side" line that the search pays heavily to cross. Worked out by us: not an official channel.
 */
import { aidType } from './aidTypes';
import type { WaterFile } from './waterGrid';

export interface AidPoint { lat: number; lon: number; type: number }
/** [x, y, dx, dy]: the mark's cell, and the unit step (east, north) towards the side boats must not pass. */
export type WaterMark = [number, number, number, number];

export const CHANNEL = 128;
/** Proposed, all in metres: opened round a mark, joined between marks, partner distance, and length of the wrong-side line. */
const OPEN_M = 60, LINK_M = 400, PAIR_M = 150, WALL_M = 80;

export interface MarkSummary { marks: WaterMark[]; pairs: number; pairsChecked: number; pairsAgreeing: number; channelCells: number }

export function applyMarks(f: WaterFile, points: readonly AidPoint[]): MarkSummary {
  const { width: w, height: h, cellM } = f;
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h;
  const found = points.flatMap((p) => {
    const t = aidType(p.type);
    const x = Math.floor((p.lon - f.west) / f.dLon), y = Math.floor((p.lat - f.south) / f.dLat);
    const navigational = ['port', 'starboard', 'north', 'south', 'east', 'west'].includes(t.role);
    return navigational && !t.aquaculture && inside(x, y) ? [{ x, y, role: t.role }] : [];
  });
  const lateral = found.filter((m) => m.role === 'port' || m.role === 'starboard');

  // Metres over water from the eastern edge of the file, which is open sea; -1 where the sea cannot reach.
  const fromSea = new Int32Array(w * h).fill(-1);
  const queue = new Int32Array(w * h);
  let head = 0, tail = 0;
  for (let y = 0; y < h; y++) if (!(f.cells[y * w + w - 1]! & 1)) { fromSea[y * w + w - 1] = 0; queue[tail++] = y * w + w - 1; }
  while (head < tail) {
    const i = queue[head++]!, x = i % w, y = (i - x) / w;
    for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]] as const) {
      const j = ny * w + nx;
      if (inside(nx, ny) && fromSea[j] === -1 && !(f.cells[j]! & 1)) { fromSea[j] = fromSea[i]! + 1; queue[tail++] = j; }
    }
  }
  /** The unit step towards the head of the waterway: the slope of the distance from the sea around a point. */
  const inland = (mx: number, my: number): [number, number] | undefined => {
    const near: [number, number, number][] = [];
    for (let dy = -6; dy <= 6; dy++) for (let dx = -6; dx <= 6; dx++) {
      if (inside(mx + dx, my + dy) && fromSea[(my + dy) * w + mx + dx]! >= 0) near.push([dx, dy, fromSea[(my + dy) * w + mx + dx]!]);
    }
    if (near.length < 3) return undefined;
    const mean = [0, 1, 2].map((k) => near.reduce((s, p) => s + p[k]!, 0) / near.length);
    let gx = 0, gy = 0;
    for (const [x, y, d] of near) { gx += (x - mean[0]!) * (d - mean[2]!); gy += (y - mean[1]!) * (d - mean[2]!); }
    const length = Math.hypot(gx, gy);
    return length === 0 ? undefined : [gx / length, gy / length];
  };

  const marks: WaterMark[] = [];
  let pairs = 0, pairsChecked = 0, pairsAgreeing = 0;
  const cardinal: Record<string, [number, number]> = { north: [0, -1], south: [0, 1], east: [-1, 0], west: [1, 0] };
  for (const m of found) {
    // Red and green recorded on the same spot say nothing about sides: no line for either.
    if (!cardinal[m.role] && lateral.some((o) => o.role !== m.role && Math.hypot(o.x - m.x, o.y - m.y) < 1.5)) continue;
    let side: [number, number] | undefined = cardinal[m.role];
    if (!side) {
      const up = inland(m.x, m.y);
      // Heading in, a red mark is on the left, so the side not to pass is further left; green mirrors it.
      const slope: [number, number] | undefined = up && (m.role === 'port' ? [-up[1], up[0]] : [up[1], -up[0]]);
      let partner: { x: number; y: number } | undefined, best = PAIR_M / cellM;
      for (const o of lateral) {
        const d = Math.hypot(o.x - m.x, o.y - m.y);
        if (o.role !== m.role && d <= best) { best = d; partner = o; }
      }
      if (partner) {
        side = [(m.x - partner.x) / best, (m.y - partner.y) / best];
        pairs++;
        if (slope) { pairsChecked++; if (slope[0] * side[0] + slope[1] * side[1] > 0) pairsAgreeing++; }
      } else side = slope;
    }
    if (side) marks.push([m.x, m.y, Math.round(side[0] * 1000) / 1000, Math.round(side[1] * 1000) / 1000]);
  }

  // Marked channels are kept open through water mapped as shallow.
  let channelCells = 0;
  const open = (x: number, y: number) => {
    if (!inside(x, y)) return;
    const i = y * w + x, v = f.cells[i]!;
    if ((v & 3) === 2 && !(v & CHANNEL)) { f.cells[i] = v | CHANNEL; channelCells++; }
  };
  const r = Math.floor(OPEN_M / cellM);
  for (const a of lateral) {
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (dx * dx + dy * dy <= r * r) open(a.x + dx, a.y + dy);
    for (const b of lateral) {
      const d = Math.hypot(b.x - a.x, b.y - a.y);
      if (d === 0 || d > LINK_M / cellM) continue;
      const steps = Math.ceil(d * 2);
      const line = Array.from({ length: steps + 1 }, (_, k) => [Math.round(a.x + ((b.x - a.x) * k) / steps), Math.round(a.y + ((b.y - a.y) * k) / steps)] as const);
      if (line.some(([x, y]) => f.cells[y * w + x]! & 1)) continue;
      for (const [x, y] of line) for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]] as const) open(x + dx, y + dy);
    }
  }
  return { marks, pairs: pairs / 2, pairsChecked, pairsAgreeing, channelCells };
}

/** The cells on each mark's wrong side, inside a search window starting at (x0, y0). */
export function wrongSideCells(marks: readonly WaterMark[], cellM: number, x0: number, y0: number, width: number, height: number): Set<number>[] {
  return marks.flatMap(([mx, my, dx, dy]) => {
    const cells = new Set<number>();
    for (let s = 0; s <= WALL_M / cellM; s += 0.5) {
      // Three squares wide, so a diagonal step cannot slip through.
      for (const across of [-0.7, 0, 0.7]) {
        const x = Math.round(mx - x0 + dx * s - dy * across), y = Math.round(my - y0 + dy * s + dx * across);
        if (x >= 0 && y >= 0 && x < width && y < height) cells.add(y * width + x);
      }
    }
    return cells.size ? [cells] : [];
  });
}

/** The marks whose wrong-side line the route actually crosses. `line` is in the file's cells. */
export function passedWrongSide(marks: readonly WaterMark[], cellM: number, line: readonly { x: number; y: number }[]): WaterMark[] {
  const reach = WALL_M / cellM;
  return marks.filter(([mx, my, dx, dy]) => line.slice(1).some((b, i) => {
    const a = line[i]!;
    // Each end of the step, as a signed distance to the side of the mark's line.
    const sa = (a.x - mx) * dy - (a.y - my) * dx, sb = (b.x - mx) * dy - (b.y - my) * dx;
    if (sa > 0 === sb > 0) return false;
    const t = sa / (sa - sb), along = (a.x + (b.x - a.x) * t - mx) * dx + (a.y + (b.y - a.y) * t - my) * dy;
    return along > 0 && along <= reach;
  }));
}
