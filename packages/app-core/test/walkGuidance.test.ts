import { describe, expect, it } from 'vitest';
import { progressAlongPath } from '../src/pathProgress';
import { buildWalkGraph, WalkRouter, haversineMeters, type LatLon, type OsmElement } from '@transit/engine';
import { INITIAL_GUIDE_STATE, guidableWalks, nextGuidableWalk, rerouteWalk, testFix, startWalkGuide, stepWalkGuide, type GuideFix, type GuideState, type GuideView } from '../src';

// An L-shaped walk: 45 nodes about 9 m apart going west along Row Street, then 45 going north up Col Street (a right turn
// at the corner, 407 m + 407 m), with a zebra crossing on Row Street 100 m before the corner. Nothing else is around, so the
// route is the same every time.
const LAT0 = -33.884, LON0 = 151.206, D = 0.0001;
const rowId = (i: number): number => 1 + i;       // i = 0 (east end) to 44 (the corner)
const colId = (i: number): number => 100 + i;     // i = 0 (the corner) to 44 (the north end)
function map(): OsmElement[] {
  const els: OsmElement[] = [];
  const cornerLon = LON0;
  for (let i = 0; i < 45; i++) {
    els.push({ type: 'node', id: rowId(i), lat: LAT0, lon: cornerLon + (44 - i) * D, ...(i === 33 ? { tags: { highway: 'crossing', crossing: 'zebra' } } : {}) });
  }
  for (let i = 1; i < 45; i++) els.push({ type: 'node', id: colId(i), lat: LAT0 + i * D, lon: cornerLon });
  // A lane 89 m north of Row Street that meets Col Street 89 m up (a street the walker could wander onto): the way back runs along it.
  for (let i = 0; i < 44; i++) els.push({ type: 'node', id: 200 + i, lat: LAT0 + 8 * D, lon: cornerLon + (44 - i) * D });
  els.push({ type: 'way', id: 3, nodes: [...Array.from({ length: 44 }, (_, i) => 200 + i), colId(8)], tags: { highway: 'residential', name: 'North Lane' } });
  els.push({ type: 'way', id: 1, nodes: Array.from({ length: 45 }, (_, i) => rowId(i)), tags: { highway: 'residential', name: 'Row Street' } });
  els.push({ type: 'way', id: 2, nodes: [rowId(44), ...Array.from({ length: 44 }, (_, i) => colId(i + 1))], tags: { highway: 'residential', name: 'Col Street' } });
  return els;
}
const walkIt = () => {
  const router = new WalkRouter(buildWalkGraph(map()).graph);
  return router.walk({ lat: LAT0, lon: LON0 + 44 * D }, { lat: LAT0 + 44 * D, lon: LON0 })!;
};

/** Fixes every `stepM` metres along a path, as a walker would give them, one every `stepM / 1.25` seconds. */
function replay(path: readonly LatLon[], stepM: number, accuracyM: number): GuideFix[] {
  const fixes: GuideFix[] = [];
  let carried = 0, t = 0;
  fixes.push({ ...path[0]!, accuracyM, tSec: t });
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!, b = path[i]!;
    const d = haversineMeters(a, b);
    let at = stepM - carried;
    while (at <= d) {
      const f = at / d;
      t += stepM / 1.25;
      fixes.push({ lat: a.lat + (b.lat - a.lat) * f, lon: a.lon + (b.lon - a.lon) * f, accuracyM, tSec: t });
      at += stepM;
    }
    carried = d - (at - stepM);
  }
  fixes.push({ ...path[path.length - 1]!, accuracyM, tSec: t + 5 });
  return fixes;
}

function run(fixes: readonly GuideFix[], guide = startWalkGuide(walkIt())) {
  let state: GuideState = INITIAL_GUIDE_STATE;
  const views: GuideView[] = [];
  for (const f of fixes) { const r = stepWalkGuide(guide, state, f); state = r.state; views.push(r.view); }
  return { views, state, guide };
}

describe('the walking guidance session (v88)', () => {
  it('guides a whole walk: each cue once, the crossing once before it, arrival last', () => {
    const walk = walkIt();
    const { views } = run(replay(walk.path, 5, 8));
    const spoken = views.map((v) => v.speech).filter((s): s is string => s !== null);
    expect(spoken.filter((s) => /^Crossing ahead/.test(s)).length).toBe(1);
    expect(spoken.findIndex((s) => /^Crossing ahead/.test(s))).toBeLessThan(spoken.findIndex((s) => /^Turn right onto Col Street now/.test(s)));
    expect(spoken.filter((s) => /^Turn right onto Col Street now/.test(s)).length).toBe(1); // early, prepare and now are three different cues
    expect(spoken.filter((s) => /turn right/i.test(s)).length).toBe(3);
    expect(new Set(spoken).size).toBe(spoken.length); // nothing said twice
    expect(views[views.length - 1]!.status).toBe('arrived');
    expect(views.filter((v) => v.status === 'arrived').length).toBeGreaterThan(0);
    expect(spoken[spoken.length - 1]).toBe('You have arrived.');
    expect(views.every((v) => v.status !== 'off_route' && v.status !== 'poor_signal')).toBe(true);
  });

  it('shows the next turn and the metres to it, counting down, and the metres left', () => {
    const walk = walkIt();
    const { views } = run(replay(walk.path, 5, 8));
    const turnViews = views.filter((v) => v.next && /turn right/i.test(v.next.text));
    expect(turnViews.length).toBeGreaterThan(50);
    for (let i = 1; i < turnViews.length; i++) expect(turnViews[i]!.next!.distanceM).toBeLessThanOrEqual(turnViews[i - 1]!.next!.distanceM + 1);
    expect(views[0]!.leftM).toBeGreaterThan(850);
    for (let i = 1; i < views.length; i++) expect(views[i]!.leftM).toBeLessThanOrEqual(views[i - 1]!.leftM + 1);
    expect(views[0]!.fraction).toBe(0);
    expect(views[views.length - 1]!.fraction).toBeGreaterThan(0.95);
  });

  it('says nothing about turns on a poor position, but still warns about the crossing, early', () => {
    const walk = walkIt();
    const { views } = run(replay(walk.path, 5, 90));
    expect(views.filter((v) => v.status === 'poor_signal').length).toBeGreaterThan(10);
    const turnWords = views.map((v) => v.speech).filter((s): s is string => s !== null && /turn|left|right/i.test(s) && !/crossing/i.test(s));
    expect(turnWords).toEqual([]);
    expect(views.find((v) => v.status === 'poor_signal')!.note).toMatch(/not accurate/);
    expect(views.some((v) => v.prompt !== null && v.prompt.kinds.includes('zebra'))).toBe(true);
  });

  it('calls two fixes well off the path "off route", never one, and recovers when back on it', () => {
    const walk = walkIt();
    const fixes = replay(walk.path, 5, 8);
    const mid = fixes[20]!;
    const away = { ...mid, lat: mid.lat + 0.0008 }; // about 90 m north of the walk
    const seq = [...fixes.slice(0, 20), { ...away, tSec: mid.tSec }, { ...away, tSec: mid.tSec + 4 }, { ...away, tSec: mid.tSec + 8 }, ...fixes.slice(21).map((f) => ({ ...f, tSec: f.tSec + 8 }))];
    const { views } = run(seq);
    expect(views[20]!.status).toBe('on_route'); // one stray fix is not enough
    expect(views[21]!.status).toBe('off_route');
    expect(views[21]!.speech).toBeNull();
    expect(views[21]!.next).toBeNull();
    expect(views[21]!.note).toMatch(/away from the walk/);
    expect(views[23]!.status).toBe('on_route');
  });

  it('is arrived once, and stays arrived', () => {
    const walk = walkIt();
    const fixes = replay(walk.path, 5, 8);
    const end = fixes[fixes.length - 1]!;
    const { views } = run([...fixes, { ...end, tSec: end.tSec + 10 }, { ...end, tSec: end.tSec + 20 }]);
    const arrivals = views.filter((v) => v.speech === 'You have arrived.');
    expect(arrivals.length).toBe(1);
    expect(views[views.length - 1]!.status).toBe('arrived');
  });

  it('notes a stale position after a long silence', () => {
    const walk = walkIt();
    const fixes = replay(walk.path, 5, 8);
    const { views } = run([fixes[3]!, { ...fixes[4]!, tSec: fixes[3]!.tSec + 90 }]);
    expect(views[1]!.note).toMatch(/old/);
  });

  it('offers a new walk only after 10 s off the path, and the new walk gets the traveller to the end', () => {
    const walk = walkIt();
    const guide = startWalkGuide(walk);
    const fixes = replay(walk.path, 5, 8);
    const base = fixes[20]!;
    const away = (k: number): GuideFix => ({ lat: base.lat + 0.0008, lon: base.lon, accuracyM: 8, tSec: base.tSec + k * 4 }); // on North Lane
    const { views, state } = run([...fixes.slice(0, 20), base, away(1), away(2), away(3), away(4), away(5), away(6)], guide);
    const offered = views.map((v) => v.offerReroute);
    expect(offered.slice(0, 21).some(Boolean)).toBe(false);
    expect(views[22]!.status).toBe('off_route');
    expect(offered[22]).toBe(false);                       // second off fix: off route, but only 4 s
    expect(offered[23]).toBe(false);                       // 8 s
    expect(offered[24]).toBe(true);                        // 12 s
    expect(offered[26]).toBe(true);

    const router = new WalkRouter(buildWalkGraph(map()).graph);
    const lastFix = away(6);
    const again = rerouteWalk(router, guide, lastFix)!;
    expect(again).not.toBeNull();
    const end = walk.path[walk.path.length - 1]!;
    expect(haversineMeters(again.path[again.path.length - 1]!, end)).toBeLessThan(2);
    expect(again.distanceM).toBeGreaterThan(650); expect(again.distanceM).toBeLessThan(750); // about 310 m west along the lane, then 330 m up Col Street

    // Guiding the new walk starts clean and finishes.
    const fresh = run(replay(again.path, 5, 8).map((f) => ({ ...f, tSec: f.tSec + lastFix.tSec })), startWalkGuide(again));
    expect(fresh.views.every((v) => v.status === 'on_route' || v.status === 'arrived')).toBe(true);
    expect(fresh.views[fresh.views.length - 1]!.status).toBe('arrived');
    expect(state.offSinceSec).toBe(away(1).tSec);
  });

  it('does not offer one for a short stray, and the clock restarts after getting back on the path', () => {
    const walk = walkIt();
    const fixes = replay(walk.path, 5, 8);
    const base = fixes[20]!;
    const away = (k: number): GuideFix => ({ lat: base.lat + 0.0008, lon: base.lon, accuracyM: 8, tSec: base.tSec + k * 3 });
    const seq: GuideFix[] = [...fixes.slice(0, 20), base, away(1), away(2), away(3), { ...fixes[21]!, tSec: base.tSec + 12 }, { ...fixes[22]!, tSec: base.tSec + 16 }, away(7), away(8)];
    const { views, state } = run(seq);
    expect(views.some((v) => v.offerReroute)).toBe(false);
    expect(views[24]!.status).toBe('on_route');
    expect(state.offSinceSec).toBe(away(7).tSec);          // restarted, not carried over
    expect(rerouteWalk(new WalkRouter(buildWalkGraph(map()).graph), startWalkGuide(walk), { lat: 10, lon: 10 })).toBeNull(); // nowhere near a path
  });
});

describe('the next walk of a journey (v90)', () => {
  const place = { name: 'x', lat: -33.9, lon: 151.2 };
  const walk = (distanceM: number) => ({ kind: 'walk', from: place, to: place, distanceM }) as never;
  const ride = () => ({ kind: 'transit' }) as never;
  const journey = { legs: [walk(300), ride(), walk(20), ride(), walk(450)] };

  it('lists the walks of 60 m or more with their leg index, and skips the few-steps ones', () => {
    expect(guidableWalks(journey).map((w) => [w.index, w.leg.distanceM])).toEqual([[0, 300], [4, 450]]);
    expect(guidableWalks(journey, 10).map((w) => w.index)).toEqual([0, 2, 4]);
  });

  it('gives the next walk after the one just done, past the rides, and null after the last', () => {
    expect(nextGuidableWalk(journey, 0)!.index).toBe(4);
    expect(nextGuidableWalk(journey, 4)).toBeNull();
    expect(nextGuidableWalk(journey, 2)!.index).toBe(4);
    expect(nextGuidableWalk({ legs: [ride()] }, 0)).toBeNull();
    expect(nextGuidableWalk({ legs: [] }, -1)).toBeNull();
  });
});

describe('a made-up position for desk testing (v91)', () => {
  const walk = walkIt();
  it('is on the path with no offset, and that far to the left or right of it with one', () => {
    const on = testFix(walk.path, 100, 0, 8, 5)!;
    expect(progressAlongPath(walk.path, on)).toMatchObject({ alongM: expect.closeTo(100, 0), crossTrackM: expect.closeTo(0, 0) });
    const left = testFix(walk.path, 100, 60, 8, 5)!;   // the first leg runs west, so left is south
    expect(progressAlongPath(walk.path, left).crossTrackM).toBeCloseTo(60, 0);
    expect(left.lat).toBeLessThan(on.lat);
    const right = testFix(walk.path, 100, -60, 8, 5)!;
    expect(right.lat).toBeGreaterThan(on.lat);
    // On the second leg (north), left is west.
    const north = testFix(walk.path, 600, 40, 8, 5)!, northOn = testFix(walk.path, 600, 0, 8, 5)!;
    expect(north.lon).toBeLessThan(northOn.lon);
    expect(progressAlongPath(walk.path, north).crossTrackM).toBeCloseTo(40, 0);
    expect(testFix([], 5, 0, 8, 5)).toBeNull();
  });

  it('drives the guide: 90 m off for over 10 s offers the way back, and an accuracy of 90 m gives a weak position instead', () => {
    const guide = startWalkGuide(walk);
    const fixes = [0, 4, 8, 12, 16].map((k) => testFix(walk.path, 120, 90, 8, 100 + k)!);
    const { views } = run(fixes, guide);
    expect(views.map((v) => v.status)).toEqual(['on_route', 'off_route', 'off_route', 'off_route', 'off_route']);
    expect(views.map((v) => v.offerReroute)).toEqual([false, false, false, true, true]);
    const weak = run([0, 4, 8].map((k) => testFix(walk.path, 120, 90, 90, 100 + k)!), guide);
    expect(weak.views.every((v) => v.status === 'poor_signal' && !v.offerReroute)).toBe(true);
  });
});

describe('a walk that ends close to where it starts', () => {
  // Out 100 m east, across 20 m, and back: the end is 20 m north of the start.
  const at = (eastM: number, northM: number) => ({ lat: LAT0 + northM / 111_320, lon: LON0 + eastM / (111_320 * Math.cos((LAT0 * Math.PI) / 180)) });
  const loop = { path: [at(0, 0), at(100, 0), at(100, 20), at(0, 20)], manoeuvres: [], situations: [], settings: walkIt() && startWalkGuide(walkIt()).settings, speedMps: 1.25 };

  it('has not arrived on a first fix that is nearer the end than the start', () => {
    const { view } = stepWalkGuide(loop, INITIAL_GUIDE_STATE, { ...at(3, 14), accuracyM: 10, tSec: 0 });
    expect(view.status).not.toBe('arrived');
    expect(view.leftM).toBeGreaterThan(180);
  });

  it('arrives once it has been walked', () => {
    let state = INITIAL_GUIDE_STATE;
    let status = '';
    for (const [i, [e, n]] of [[0, 0], [50, 0], [100, 0], [100, 20], [50, 20], [2, 20]].entries()) {
      const out = stepWalkGuide(loop, state, { ...at(e!, n!), accuracyM: 10, tSec: i * 40 });
      state = out.state; status = out.view.status;
    }
    expect(status).toBe('arrived');
  });
});

describe('a first position far from the walk (v218)', () => {
  it('is off route at once, with no turn said', () => {
    const guide = startWalkGuide(walkIt());
    const { view } = stepWalkGuide(guide, INITIAL_GUIDE_STATE, { lat: LAT0 - 0.2, lon: LON0, accuracyM: 5, tSec: 0 });
    expect(view.status).toBe('off_route');
    expect(view.speech).toBeNull();
    expect(view.next).toBeNull();
  });
});
