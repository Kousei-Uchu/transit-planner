import { describe, expect, it } from 'vitest';
import { buildWaterFile, planBoat } from '../src/waterGrid';
import { applyMarks, passedWrongSide, type AidPoint } from '../src/waterMarks';

const at = (x: number, y: number) => ({ lat: y / 111_320, lon: x / 111_320 });
const box = { south: 0, west: 0, north: at(0, 400).lat, east: at(1000, 0).lon };
const square = (x0: number, y0: number, x1: number, y1: number) => [[at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)]];
const channel = (shallow = false) => buildWaterFile({ coastlines: [], water: [square(0, 100, 1000, 300)], shallow: shallow ? [square(300, 100, 700, 300)] : [], zones: [] }, box);
/** The sea is to the east, so heading west is heading in: red on the left is to the south. */
const pair = (x: number): AidPoint[] => [{ ...at(x, 150), type: 311 }, { ...at(x, 250), type: 301 }];
const boat = { cruiseKnots: 10, draughtM: 0.5 };

describe('navigation marks', () => {
  it('works out the wrong side of each mark of a pair as the side away from its partner', () => {
    const marks = applyMarks(channel(), pair(500)).marks.sort((a, b) => a[1] - b[1]);
    expect(marks.map((m) => [m[2], m[3]])).toEqual([[0, -1], [0, 1]]);
  });

  it('uses the direction from the sea for a lone mark', () => {
    const [red] = applyMarks(channel(), [{ ...at(500, 200), type: 311 }]).marks;
    expect(red![3]).toBeLessThan(-0.9);
  });

  it('passes between the pair', () => {
    const f = channel();
    f.marks = applyMarks(f, pair(500)).marks;
    const r = planBoat(f, at(900, 130), at(100, 130), boat);
    expect(r.found).toBe(true);
    if (!r.found) return;
    const line = r.path.map((p) => ({ x: (p.lon - f.west) / f.dLon - 0.5, y: (p.lat - f.south) / f.dLat - 0.5 }));
    expect(passedWrongSide(f.marks, f.cellM, line)).toEqual([]);
  });

  it('opens a marked channel through water mapped as shallow', () => {
    const closed = channel(true);
    expect(planBoat(closed, at(900, 200), at(100, 200), boat).found).toBe(false);
    const open = channel(true);
    open.marks = applyMarks(open, [...pair(320), ...pair(500), ...pair(680)]).marks;
    const r = planBoat(open, at(900, 200), at(100, 200), boat);
    expect(r.found).toBe(true);
    if (r.found) expect(r.warnings.join(' ')).toContain('mapped as shallow');
  });
});
