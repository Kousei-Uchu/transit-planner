import { describe, expect, it } from 'vitest';
import {
  blockedCells, boatTrip, checkBoatProfile, describeLegs, formatDistance, marineLegs, MARINE_SAFETY_STATEMENT, planMarineRoute,
  shouldOfferNewRoute, turnPhrase, type BoatProfile, type WaterGrid,
} from '../src/marine';

const boat: BoatProfile = { type: 'runabout', lengthM: 6, powerKw: 75, cruiseKnots: 10, fuelLitresPerHour: 10, draughtM: 0.5 };

/** A 60 by 40 harbour of 10 m cells. `land` and `depth` are functions of the cell. */
const harbour = (land: (x: number, y: number) => boolean, depth?: (x: number, y: number) => number): WaterGrid => {
  const width = 60, height = 40;
  const l = new Uint8Array(width * height);
  const d = depth ? new Float32Array(width * height) : undefined;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { l[y * width + x] = land(x, y) ? 1 : 0; if (d) d[y * width + x] = depth!(x, y); }
  return { width, height, cellM: 10, land: l, ...(d ? { depthM: d } : {}) };
};
const island = (x: number, y: number) => x >= 25 && x <= 35 && y >= 12 && y <= 27;

describe('boat profile and trips', () => {
  it('names what is wrong with a profile', () => {
    expect(checkBoatProfile(boat)).toEqual([]);
    expect(checkBoatProfile({ ...boat, draughtM: 0 })).toEqual(['Enter a draught above zero.']);
    expect(checkBoatProfile({ ...boat, lengthM: 0.4, draughtM: 0.6 })).toEqual(['The draught is larger than the length; check both.']);
    expect(checkBoatProfile({ ...boat, fuelCapacityLitres: 0 })).toEqual(['Enter a fuel capacity above zero, or leave it blank.']);
  });

  it('works out time and fuel, and the one-way range by thirds', () => {
    const t = boatTrip(1852 * 10, boat);
    expect(t.minutes).toBeCloseTo(60);
    expect(t.fuelLitres).toBeCloseTo(10);
    const r = boatTrip(1852 * 30, { ...boat, fuelCapacityLitres: 90 });
    expect(r.oneWayRangeMetres).toBeCloseTo(1852 * 30);
    expect(r.withinRange).toBe(true);
    expect(boatTrip(1852 * 31, { ...boat, fuelCapacityLitres: 90 }).withinRange).toBe(false);
  });
});

describe('planning over water', () => {
  it('goes straight across open water with two waypoints and the safety statement', () => {
    const r = planMarineRoute(harbour(() => false), { x: 2, y: 20 }, { x: 57, y: 20 }, boat)!;
    expect(r.waypoints).toHaveLength(2);
    expect(r.metres).toBeCloseTo(550, 0);
    expect(r.warnings).toContain(MARINE_SAFETY_STATEMENT);
    expect(r.warnings[0]).toMatch(/No depth data/);
  });

  it('goes round an island, keeps the margin, and smoothing never clips the margin', () => {
    const g = harbour(island);
    const r = planMarineRoute(g, { x: 5, y: 20 }, { x: 55, y: 20 }, boat, { marginM: 50 })!;
    const blocked = blockedCells(g, boat, { marginM: 50 });
    expect(r.path.every((c) => blocked[c.y * g.width + c.x] === 0)).toBe(true);
    for (let i = 1; i < r.waypoints.length; i++) {
      const a = r.waypoints[i - 1]!, b = r.waypoints[i]!;
      for (let k = 0; k <= 40; k++) {
        const x = Math.round(a.x + ((b.x - a.x) * k) / 40), y = Math.round(a.y + ((b.y - a.y) * k) / 40);
        expect(blocked[y * g.width + x]).toBe(0);
      }
    }
    expect(r.waypoints.length).toBeLessThan(r.path.length);
    expect(r.metres).toBeGreaterThan(500);
    expect(r.metres).toBeLessThan(r.path.length * 10 * 1.5);
  });

  it('keeps further off land when the margin is larger, and can find no way through', () => {
    const g = harbour(island);
    const near = planMarineRoute(g, { x: 5, y: 20 }, { x: 55, y: 20 }, boat, { marginM: 0 })!;
    const far = planMarineRoute(g, { x: 5, y: 20 }, { x: 55, y: 20 }, boat, { marginM: 100 })!;
    expect(far.metres).toBeGreaterThan(near.metres);
    const wall = harbour((x) => x === 30);
    expect(planMarineRoute(wall, { x: 5, y: 20 }, { x: 55, y: 20 }, boat)).toBeUndefined();
    expect(planMarineRoute(g, { x: 30, y: 20 }, { x: 55, y: 20 }, boat)).toBeUndefined();
  });

  it('treats water shallower than the draught plus clearance as blocked', () => {
    // A shallow bar 1.0 m deep across the whole harbour except a deep gap at the top.
    const bar = (x: number, y: number) => (x >= 28 && x <= 32 && y < 36 ? 1 : 10);
    const g = harbour(() => false, bar);
    const deep = planMarineRoute(g, { x: 5, y: 10 }, { x: 55, y: 10 }, { ...boat, draughtM: 1.2 }, { marginM: 0 })!;
    const shallow = planMarineRoute(g, { x: 5, y: 10 }, { x: 55, y: 10 }, { ...boat, draughtM: 0.3 }, { marginM: 0 })!;
    expect(deep.metres).toBeGreaterThan(shallow.metres + 100);
    expect(shallow.warnings.join(' ')).not.toMatch(/unknown/);
  });

  it('warns when the route crosses water of unknown depth', () => {
    const g = harbour(() => false, (x) => (x === 30 ? NaN : 10));
    const r = planMarineRoute(g, { x: 5, y: 20 }, { x: 55, y: 20 }, boat, { marginM: 0 })!;
    expect(r.warnings[0]).toMatch(/unknown depth/);
  });
});

describe('squeezing between land', () => {
  it('does not slip diagonally between two land cells that touch at a corner', () => {
    const g = harbour((x, y) => (x === 30 && y === 20) || (x === 31 && y === 21));
    const r = planMarineRoute(g, { x: 30, y: 21 }, { x: 31, y: 20 }, boat, { marginM: 0 })!;
    expect(r.metres).toBeGreaterThan(Math.SQRT2 * 10 + 1);
  });
});

describe('re-routing and guidance', () => {
  it('offers a new route only when it clearly beats the current one', () => {
    expect(shouldOfferNewRoute(100, 95)).toBe(false);
    expect(shouldOfferNewRoute(100, 89)).toBe(true);
    expect(shouldOfferNewRoute(100, 100, 0)).toBe(false);
  });

  it('words legs in marine terms with the time to the next waypoint', () => {
    expect(turnPhrase(0, 90)).toBe('Turn to starboard 90 degrees');
    expect(turnPhrase(90, 0)).toBe('Turn to port 90 degrees');
    expect(turnPhrase(350, 10)).toBe('Turn to starboard 20 degrees');
    expect(turnPhrase(100, 104)).toBe('Keep your heading');
    const legs = marineLegs([{ x: 0, y: 0 }, { x: 0, y: 10 }, { x: 10, y: 10 }], 185.2);
    expect(legs.map((l) => l.bearingDeg)).toEqual([0, 90]);
    const lines = describeLegs(legs, boat);
    expect(lines[0]).toBe('Head 000 degrees for 1.0 nautical miles, about 6 min');
    expect(lines[1]).toBe('Turn to starboard 90 degrees, then head 090 degrees for 1.0 nautical miles, about 6 min');
    expect(describeLegs(legs, boat, 'metric')[0]).toBe('Head 000 degrees for 1.9 km, about 6 min');
    expect(formatDistance(450, 'metric')).toBe('450 m');
  });
});

import { pointInPolygon, type WaterArea } from '../src/marine';

const box = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const area = (kind: WaterArea['kind'], polygon = box(28, 10, 32, 30), limitKnots?: number): WaterArea => ({
  kind, polygon, name: 'Test zone', source: 'a test', asOf: '1 January 2026', ...(limitKnots === undefined ? {} : { limitKnots }),
});
const open = () => harbour(() => false);
const A = { x: 3, y: 20 }, B = { x: 57, y: 20 };
const legCellsOutside = (r: NonNullable<ReturnType<typeof planMarineRoute>>, poly: readonly { x: number; y: number }[]) => {
  for (let i = 1; i < r.waypoints.length; i++) {
    const a = r.waypoints[i - 1]!, b = r.waypoints[i]!;
    for (let k = 0; k <= 60; k++) if (pointInPolygon({ x: Math.round(a.x + ((b.x - a.x) * k) / 60), y: Math.round(a.y + ((b.y - a.y) * k) / 60) }, poly)) return false;
  }
  return true;
};

describe('areas, tide and traffic', () => {
  it('points inside and outside a polygon', () => {
    expect(pointInPolygon({ x: 30, y: 20 }, box(28, 10, 32, 30))).toBe(true);
    expect(pointInPolygon({ x: 33, y: 20 }, box(28, 10, 32, 30))).toBe(false);
  });

  it('never enters a no-go area, even when smoothing', () => {
    const a = area('no_go');
    const r = planMarineRoute(open(), A, B, boat, { marginM: 0, areas: [a] })!;
    expect(r.path.some((c) => pointInPolygon(c, a.polygon))).toBe(false);
    expect(legCellsOutside(r, a.polygon)).toBe(true);
    expect(r.metres).toBeGreaterThan(planMarineRoute(open(), A, B, boat, { marginM: 0 })!.metres);
  });

  it('goes round a speed zone when it is cheaper, and through one it cannot avoid, with a warning naming its source and date', () => {
    const z = area('slow', box(28, 10, 32, 30), 1);
    const round = planMarineRoute(open(), A, B, boat, { marginM: 0, areas: [z] })!;
    expect(round.path.some((c) => pointInPolygon(c, z.polygon))).toBe(false);
    const wall = area('slow', box(28, -1, 32, 41), 2);
    const through = planMarineRoute(open(), A, B, boat, { marginM: 0, areas: [wall] })!;
    const free = planMarineRoute(open(), A, B, boat, { marginM: 0 })!;
    expect(through.minutes).toBeGreaterThan(free.minutes * 1.15);
    expect(through.warnings.join(' ')).toContain('Speed limit 2 knots: Test zone (a test, as of 1 January 2026).');
    expect(free.warnings.join(' ')).not.toContain('Speed limit');
  });

  it('weighs a caution area, and smoothing does not cut through it', () => {
    const c = area('caution', box(26, 14, 34, 26));
    const r = planMarineRoute(open(), A, B, boat, { marginM: 0, areas: [c] })!;
    expect(legCellsOutside(r, c.polygon)).toBe(true);
    const wall = area('caution', box(28, -1, 32, 41));
    expect(planMarineRoute(open(), A, B, boat, { marginM: 0, areas: [wall] })!.warnings.join(' ')).toContain('Caution area: Test zone');
  });

  it('lets the tide open a shallow bar, and says the tide was entered by hand', () => {
    const g = harbour(() => false, (x, y) => (x >= 28 && x <= 32 && y < 36 ? 1 : 10));
    const draft = { ...boat, draughtM: 1.2 };
    const low = planMarineRoute(g, { x: 5, y: 10 }, { x: 55, y: 10 }, draft, { marginM: 0 })!;
    const high = planMarineRoute(g, { x: 5, y: 10 }, { x: 55, y: 10 }, draft, { marginM: 0, tideM: 1 })!;
    expect(high.metres).toBeLessThan(low.metres - 100);
    expect(high.warnings.join(' ')).toContain('Tide height 1 m was entered by hand');
    expect(low.warnings.join(' ')).toContain('No tide height was entered');
  });

  it('keeps clear of where a ferry will be a few minutes ahead', () => {
    const ferry = { x: 30, y: 12, headingDeg: 90, knots: 1, name: 'the F1 ferry' };
    const plain = planMarineRoute(open(), A, B, boat, { marginM: 0 })!;
    const clear = planMarineRoute(open(), A, B, boat, { marginM: 0, traffic: [ferry] })!;
    expect(clear.metres).toBeGreaterThan(plain.metres);
    expect(clear.warnings.join(' ')).not.toContain('Keep clear');
    const narrow = harbour((x, y) => x >= 25 && x <= 35 && (y < 17 || y > 23));
    const squeezed = planMarineRoute(narrow, A, B, boat, { marginM: 0, traffic: [{ ...ferry, y: 20 }] })!;
    expect(squeezed.warnings.join(' ')).toContain('Keep clear of the F1 ferry, predicted 3 minutes ahead.');
  });
});

import { crossTrackMetres, markerAdvice, roundTurns, routeStillValid, turnRadiusM, type Marker } from '../src/marine';

const mark = (kind: Marker['kind'], x: number, y: number, name = 'No. 2'): Marker => ({ kind, x, y, name, source: 'a test', asOf: '1 January 2026' });
const east = [{ x: 3, y: 20 }, { x: 57, y: 20 }]; // heading east: left is north, which is larger y

describe('markers', () => {
  it('keeps red to the left and green to the right going inbound, and the reverse outbound', () => {
    const a = markerAdvice(east, 10, [mark('port', 20, 23), mark('starboard', 30, 17, 'No. 3')]);
    expect(a.warnings).toEqual([]);
    expect(a.advice).toEqual(['Keep the red marker (No. 2) on your left.', 'Keep the green marker (No. 3) on your right.']);
    const out = markerAdvice(east, 10, [mark('port', 20, 17)], { inbound: false });
    expect(out.warnings).toEqual([]);
    expect(out.advice).toEqual(['Keep the red marker (No. 2) on your right.']);
  });

  it('warns when the route would pass a lateral mark on the wrong side, naming source and date, and ignores far marks', () => {
    const w = markerAdvice(east, 10, [mark('port', 20, 17)]);
    expect(w.advice).toEqual([]);
    expect(w.warnings).toEqual(['You would pass the red marker (No. 2) on the wrong side, going inbound (a test, as of 1 January 2026).']);
    expect(markerAdvice(east, 10, [mark('port', 20, 17), mark('starboard', 20, 40)]).warnings).toHaveLength(1);
    expect(markerAdvice(east, 10, [mark('safe_water', 20, 21)]).advice).toEqual([]);
  });

  it('treats an isolated danger mark as a no-go circle', () => {
    const d = mark('danger', 30, 20);
    const r = planMarineRoute(open(), A, B, boat, { marginM: 0, dangerClearM: 50, markers: [d] })!;
    expect(r.path.every((c) => Math.hypot(c.x - 30, c.y - 20) > 5)).toBe(true);
    expect(r.metres).toBeGreaterThan(planMarineRoute(open(), A, B, boat, { marginM: 0 })!.metres);
  });
});

describe('rounding turns and re-route checks', () => {
  const g = harbour(() => false);
  const none = new Uint8Array(g.width * g.height);
  const corner = [{ x: 5, y: 5 }, { x: 40, y: 5 }, { x: 40, y: 35 }];

  it('rounds a corner to the turning radius, staying inside the sharp corner', () => {
    expect(turnRadiusM(boat)).toBe(18);
    expect(turnRadiusM({ ...boat, lengthM: 2 })).toBe(10);
    const pts = roundTurns(corner, g, none, 40);
    expect(pts.length).toBeGreaterThan(5);
    expect(pts[0]).toEqual({ x: 5, y: 5 });
    expect(pts.at(-1)).toEqual({ x: 40, y: 35 });
    const mid = pts.reduce((best, p) => (Math.hypot(p.x - 40, p.y - 5) < Math.hypot(best.x - 40, best.y - 5) ? p : best));
    expect(Math.hypot(mid.x - 40, mid.y - 5)).toBeGreaterThan(1);
    expect(pts.every((p) => p.x <= 40.0001 && p.y >= 4.9999)).toBe(true);
  });

  it('shrinks the radius on short legs and keeps a corner sharp when the arc would touch blocked water', () => {
    const short = roundTurns([{ x: 5, y: 5 }, { x: 8, y: 5 }, { x: 8, y: 8 }], g, none, 400);
    expect(short.length).toBeGreaterThan(4);
    expect(short.every((p) => p.x >= 5 - 1e-9 && p.x <= 8 + 1e-9 && p.y >= 5 - 1e-9 && p.y <= 8 + 1e-9)).toBe(true);
    const blocked = none.slice();
    blocked[(5 + 1) * g.width + 39] = 1; // a rock where the arc would pass
    const sharp = roundTurns(corner, g, blocked, 40);
    expect(sharp).toEqual([{ x: 5, y: 5 }, { x: 40, y: 5 }, { x: 40, y: 35 }]);
  });

  it('measures how far the boat is off the current leg', () => {
    expect(crossTrackMetres({ x: 20, y: 23 }, { x: 3, y: 20 }, { x: 57, y: 20 }, 10)).toBeCloseTo(30);
    expect(crossTrackMetres({ x: 0, y: 20 }, { x: 3, y: 20 }, { x: 57, y: 20 }, 10)).toBeCloseTo(30);
    expect(crossTrackMetres({ x: 60, y: 20 }, { x: 3, y: 20 }, { x: 57, y: 20 }, 10)).toBeCloseTo(30);
  });

  it('says when the rest of the route is no longer fine', () => {
    const r = planMarineRoute(open(), A, B, boat, { marginM: 0 })!;
    expect(routeStillValid(open(), r.path, boat, { marginM: 0 }).valid).toBe(true);
    const closed = routeStillValid(open(), r.path, boat, { marginM: 0, areas: [area('no_go')] });
    expect(closed.valid).toBe(false);
    expect(closed.reasons[0]).toMatch(/now blocked/);
    const ferry = { x: 30, y: 20, headingDeg: 90, knots: 1, name: 'a ferry' };
    expect(routeStillValid(open(), r.path, boat, { marginM: 0, traffic: [ferry] }).reasons).toEqual(['Traffic is predicted on the route.']);
    const shallow = harbour(() => false, () => 1.5);
    const rr = planMarineRoute(shallow, A, B, { ...boat, draughtM: 0.5 }, { marginM: 0, tideM: 1 })!;
    expect(routeStillValid(shallow, rr.path, { ...boat, draughtM: 1.2 }, { marginM: 0, tideM: 0 }).valid).toBe(false);
  });
});
