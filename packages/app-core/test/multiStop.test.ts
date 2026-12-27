import { describe, expect, it } from 'vitest';
import { haversineMeters, planMultiStop, type Journey, type JourneyPlanner, type JourneyQuery } from '@transit/engine';
import {
  EXACT_UP_TO_DEFAULT, MAX_FORM_STOPS, buildMultiStopRequest, describeProblem, hopText, newStopDraft, parseStayMin, viewPlan,
  type StopDraft, type TripDraft,
} from '../src/multiStop';
import type { PlaceHit } from '../src/places';

const hm = (h: number, m = 0): number => h * 3600 + m * 60;
const KM_LON = 1000 / (111_320 * Math.cos((33.8 * Math.PI) / 180));
const place = (name: string, xKm: number): PlaceHit => ({ name, lat: -33.8, lon: 151 + xKm * KM_LON, modes: ['rail'], stopCount: 1 });

/** A hop takes 10 minutes per km, leaving on the next 15 minute slot. Enough to check the screen's logic end to end. */
const planner: JourneyPlanner = {
  plan(q: JourneyQuery): Journey[] {
    const km = haversineMeters(q.origin, q.destination) / 1000;
    const slot = Math.ceil(q.departAt / 900) * 900;
    const arrive = slot + Math.round(km * 60) * 10;
    const from = { name: q.origin.name ?? 'o', lat: q.origin.lat, lon: q.origin.lon };
    const to = { name: q.destination.name ?? 'd', lat: q.destination.lat, lon: q.destination.lon };
    return [{
      legs: [{
        kind: 'walk', from, to, departSec: slot, arriveSec: arrive, distanceM: km * 1000, status: 'predicted',
        estimate: { distanceM: km * 1000, optimisticSec: arrive - slot, expectedSec: arrive - slot, conservativeSec: arrive - slot, confidence: 1 },
      }],
      departSec: slot, arriveSec: arrive, durationSec: arrive - slot, transfers: 0, walkSec: arrive - slot, walkM: km * 1000,
      arrivalRange: { optimisticSec: arrive, expectedSec: arrive, conservativeSec: arrive }, status: 'predicted',
    }];
  },
};

const stop = (id: string, p: PlaceHit | null, extra: Partial<StopDraft> = {}): StopDraft => ({ ...newStopDraft(id), place: p, ...extra });
const draft = (stops: StopDraft[], extra: Partial<TripDraft> = {}): TripDraft => ({
  origin: place('Start', 0), date: '2026-12-08', leaveAt: '09:00', stops, end: 'last', bestOrder: false, ...extra,
});

describe('parseStayMin', () => {
  it('treats blank as 0 and accepts whole minutes', () => {
    expect(parseStayMin('')).toBe(0);
    expect(parseStayMin(' 30 ')).toBe(30);
    expect(parseStayMin('1440')).toBe(1440);
  });
  it('rejects anything else', () => {
    for (const bad of ['1.5', '-5', 'abc', '1441', '12345']) expect(parseStayMin(bad)).toBeUndefined();
  });
});

describe('buildMultiStopRequest', () => {
  it('builds a fixed-order request by default, with stay in seconds and times as clock seconds', () => {
    const r = buildMultiStopRequest(draft([
      stop('a', place('Library', 2), { stayMin: '30', arriveBy: '09:45' }),
      stop('b', place('Clinic', 5), { openFrom: '10:00' }),
    ]));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.request.order).toBe('fixed');
    expect(r.request.exactUpTo).toBeUndefined();
    expect(r.request.departAt).toBe(hm(9));
    expect(r.request.end).toBe('last');
    expect(r.request.stops[0]).toMatchObject({ name: 'Library', dwellSec: 1800, arriveBySec: hm(9, 45) });
    expect(r.request.stops[0]!.notBeforeSec).toBeUndefined();
    expect(r.request.stops[1]).toMatchObject({ name: 'Clinic', dwellSec: 0, notBeforeSec: hm(10) });
    expect(r.request.stops[1]!.arriveBySec).toBeUndefined();
  });

  it('switches to free order, with the phone-safe exact limit, only when asked', () => {
    const r = buildMultiStopRequest(draft([stop('a', place('A', 1)), stop('b', place('B', 2))], { bestOrder: true, end: 'origin' }));
    expect(r.ok && r.request.order).toBe('free');
    expect(r.ok && r.request.exactUpTo).toBe(EXACT_UP_TO_DEFAULT);
    expect(r.ok && r.request.end).toBe('origin');
  });

  it('lists every problem in form order and builds nothing', () => {
    const r = buildMultiStopRequest(draft([
      stop('a', null),
      stop('b', place('Clinic', 5), { stayMin: 'x', arriveBy: '25:00', openFrom: '9am' }),
    ], { origin: null, leaveAt: '' }));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors).toEqual([
      'Choose where you start.',
      'Enter the time you leave as HH:MM.',
      'Choose a place for stop 1.',
      'The stay at Clinic must be a whole number of minutes, 0 to 1440.',
      'The arrive-by time for Clinic must be HH:MM.',
      'The "not before" time for Clinic must be HH:MM.',
    ]);
  });

  it('refuses a deadline before the leave time instead of guessing tomorrow', () => {
    const r = buildMultiStopRequest(draft([stop('a', place('Library', 2), { arriveBy: '08:30' })]));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors).toEqual(['Library: arrive-by 08:30 is before you leave at 09:00.']);
  });

  it('refuses a deadline before the stop opens', () => {
    const r = buildMultiStopRequest(draft([stop('a', place('Library', 2), { arriveBy: '10:00', openFrom: '11:00' })]));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0]).toContain('can never be met');
  });

  it('needs at least one stop and caps the count', () => {
    const none = buildMultiStopRequest(draft([]));
    expect(!none.ok && none.errors).toEqual(['Add at least one stop.']);
    const many = Array.from({ length: MAX_FORM_STOPS + 1 }, (_, i) => stop(String(i), place(`P${i}`, i)));
    const over = buildMultiStopRequest(draft(many));
    expect(!over.ok && over.errors).toContain(`Use at most ${MAX_FORM_STOPS} stops.`);
  });

  it('accepts a single-digit hour', () => {
    const r = buildMultiStopRequest(draft([stop('a', place('A', 1), { arriveBy: '9:30' })]));
    expect(r.ok && r.request.stops[0]!.arriveBySec).toBe(hm(9, 30));
  });
});

describe('the described case: be at X by a time, stay N minutes, then get to Y as soon as possible', () => {
  it('plans X then Y in that order, and shows the stay, the deadline and the finish', () => {
    const built = buildMultiStopRequest(draft([
      stop('x', place('Library', 3), { stayMin: '30', arriveBy: '09:45' }),
      stop('y', place('Home', 8)),
    ]));
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const result = planMultiStop(planner, built.request);
    expect(result.ok).toBe(true);
    const view = viewPlan(result, built.request)!;
    expect(view.rows.map((r) => r.title)).toEqual(['Library', 'Home']);
    expect(view.rows[0]!.arrive).toBe('Arrive 09:30');
    expect(view.rows[0]!.stay).toBe('Stay 30 min, leave 10:00');
    expect(view.rows[0]!.deadline).toBe('Arrive-by 09:45 met');
    expect(view.rows[1]!.arrive).toBe('Arrive 10:50');
    expect(view.rows[1]!.stay).toBe('Leave 10:50');
    expect(view.finish).toBe('Done at 10:50 (1 h 50 min from 09:00)');
    expect(view.orderNote).toBe('Visiting the stops in your order.');
    expect(view.saving).toBe('');
  });

  it('turns a missed deadline into a sentence that names the stop', () => {
    const built = buildMultiStopRequest(draft([stop('x', place('Library', 8), { arriveBy: '09:20' })]));
    if (!built.ok) throw new Error('expected a request');
    const result = planMultiStop(planner, built.request);
    expect(result.ok).toBe(false);
    expect(describeProblem(result.problem!, built.request.stops)).toBe(
      'You would reach Library at 10:20, which is after your arrive-by time of 09:20. Leave earlier, or change the deadline or the stops before it.',
    );
    expect(viewPlan(result, built.request)).toBeUndefined();
  });
});

describe('best order', () => {
  it('moves stops only when asked, and says how much sooner it is', () => {
    const stops = [stop('far', place('Far', 9)), stop('near', place('Near', 1)), stop('mid', place('Mid', 5))];
    const built = buildMultiStopRequest(draft(stops, { bestOrder: true }));
    if (!built.ok) throw new Error('expected a request');
    const result = planMultiStop(planner, built.request);
    const view = viewPlan(result, built.request)!;
    expect(view.rows.map((r) => r.title)).toEqual(['Near', 'Mid', 'Far']);
    expect(view.orderNote).toBe('Best order (checked every order): Near, then Mid, then Far.');
    // Your order is 9 + 8 + 4 = 21 km, the best is 1 + 4 + 4 = 9 km: 12 km less at 10 minutes per km.
    expect(view.saving).toBe('This order finishes 2 h 00 min sooner than your order.');
  });

  it('says so when the typed order is already the quickest', () => {
    const built = buildMultiStopRequest(draft([stop('a', place('A', 1)), stop('b', place('B', 2))], { bestOrder: true }));
    if (!built.ok) throw new Error('expected a request');
    const view = viewPlan(planMultiStop(planner, built.request), built.request)!;
    expect(view.saving).toBe('Your order is already the quickest found, so nothing was moved.');
  });

  it('adds a final row when the trip returns to the start', () => {
    const built = buildMultiStopRequest(draft([stop('a', place('A', 2))], { end: 'origin' }));
    if (!built.ok) throw new Error('expected a request');
    const view = viewPlan(planMultiStop(planner, built.request), built.request)!;
    expect(view.rows.map((r) => r.title)).toEqual(['A', 'Start']);
    expect(view.rows[1]!.visitIndex).toBeUndefined();
  });
});

describe('describeProblem and hopText', () => {
  it('has a sentence for every problem kind', () => {
    const stops = [{ name: 'Library' }, { name: 'Clinic' }];
    expect(describeProblem({ kind: 'unreachable', stopIndex: 1 }, stops)).toContain('Clinic');
    expect(describeProblem({ kind: 'too-many-stops', max: 25 }, stops)).toContain('25');
    for (const kind of ['no-stops', 'bad-pins', 'end-unreachable', 'no-order-works', 'budget'] as const) {
      expect(describeProblem({ kind }, stops).length).toBeGreaterThan(10);
    }
  });
  it('describes hops with no legs, walking only, and transit', () => {
    const base = { departSec: hm(8, 12), arriveSec: hm(8, 36), durationSec: 1440, transfers: 1, walkSec: 0, walkM: 0, status: 'scheduled' as const, arrivalRange: { optimisticSec: 0, expectedSec: 0, conservativeSec: 0 } };
    expect(hopText({ ...base, legs: [] })).toBe('Already there');
    const walk = { kind: 'walk' } as Journey['legs'][number];
    const ride = { kind: 'transit' } as Journey['legs'][number];
    expect(hopText({ ...base, legs: [walk] })).toBe('Walk 24 min');
    expect(hopText({ ...base, legs: [walk, ride] })).toBe('Leave 08:12, 24 min, 1 change');
    expect(hopText({ ...base, transfers: 0, legs: [ride] })).toBe('Leave 08:12, 24 min, no changes');
  });
});
