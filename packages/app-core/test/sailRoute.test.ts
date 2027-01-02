import { describe, expect, it } from 'vitest';
import { planSailTrip } from '../src/sailRoute';
import type { WaterFile } from '../src/waterGrid';

const W = 100, H = 100, CELL = 20;
function water(land: (x: number, y: number) => boolean = () => false): WaterFile {
  const cells = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (land(x, y)) cells[y * W + x] = 1;
  return { south: -34, west: 151, dLat: 0.00018, dLon: 0.000216, cellM: CELL, width: W, height: H, made: 'test', cells };
}
const at = (f: WaterFile, x: number, y: number) => ({ lat: f.south + (y + 0.5) * f.dLat, lon: f.west + (x + 0.5) * f.dLon });
const ask = { windFromDeg: 0, windKnots: 15, lwlM: 8, draughtM: 1.5 };

describe('planSailTrip', () => {
  it('keeps to the right side of a navigation mark, and says when there are none', () => {
    const plain = water();
    // A mark just west of the direct line, whose wrong side runs east across it.
    const marked: WaterFile = { ...plain, marks: [[48, 40, 1, 0]] };
    const beam = { ...ask, windFromDeg: 270 };
    const straight = planSailTrip(plain, at(plain, 50, 20), at(plain, 50, 60), beam);
    const round = planSailTrip(marked, at(marked, 50, 20), at(marked, 50, 60), beam);
    expect(straight.found && round.found).toBe(true);
    if (!straight.found || !round.found) return;
    expect(round.metres).toBeGreaterThan(straight.metres);
    expect(round.warnings.join(' ')).not.toContain('wrong side');
    expect(straight.warnings.join(' ')).toContain('has no navigation marks');
  });
  it('tacks to reach a mark that is straight upwind', () => {
    const f = water();
    const r = planSailTrip(f, at(f, 50, 20), at(f, 50, 60), ask);
    expect(r.found).toBe(true);
    if (!r.found) return;
    expect(r.turns).toBe(1);
    expect(r.metres).toBeGreaterThan(40 * CELL);
  });
  it('goes round land in the way', () => {
    const f = water((x, y) => y >= 45 && y <= 50 && x < 75);
    const r = planSailTrip(f, at(f, 40, 20), at(f, 40, 75), ask);
    expect(r.found).toBe(true);
    if (!r.found) return;
    expect(Math.max(...r.path.map((p) => p.lon))).toBeGreaterThan(at(f, 74, 0).lon);
  });
  it('says why it cannot plan', () => {
    const f = water();
    expect(planSailTrip(f, at(f, 50, 20), at(f, 50, 60), { ...ask, windKnots: 0 })).toEqual({ found: false, reason: 'no-wind' });
    expect(planSailTrip(f, at(f, 50, 20), { lat: 0, lon: 0 }, ask)).toEqual({ found: false, reason: 'outside-area' });
  });
});
