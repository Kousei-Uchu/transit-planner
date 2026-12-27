import { describe, expect, it } from 'vitest';
import type { Journey } from '@transit/engine';
import {
  MAX_SAVED_TRIPS, addSavedTrip, defaultTripName, describeSavedTrip, emptySavedTrips, findSameRoute, loadSavedTrips, parseSavedTrips,
  persistSavedTrips, removeSavedTrip, renameSavedTrip, replanQuery, snapshotJourney, type SavedPlace, type SavedTripsState, type SavedTripsStore,
} from '../src/savedTrips';

const A: SavedPlace = { name: 'Central', lat: -33.883, lon: 151.206 };
const B: SavedPlace = { name: 'Parramatta', lat: -33.817, lon: 151.003 };
const pl = (name: string) => ({ name, lat: 0, lon: 0 });
const walk = (from: string, to: string) => ({ kind: 'walk', from: pl(from), to: pl(to) });
const ride = (route: string, from: string, to: string) => ({ kind: 'transit', routeId: `id-${route}`, routeShortName: route, from: pl(from), to: pl(to) });
const journey = (legs: unknown[], departSec = 29_520, arriveSec = 31_860, transfers = 0): Journey => ({ legs, departSec, arriveSec, transfers } as unknown as Journey);
const t1 = journey([walk('Central', 'Central Station'), ride('T1', 'Central Station', 'Parramatta Station'), walk('Parramatta Station', 'Parramatta')]);

const base = { id: 'a', origin: A, destination: B, plannedDate: '2026-12-10', plannedDepartAt: 29_400, journey: t1, now: new Date('2026-12-09T04:00:00Z') };

describe('saving trips', () => {
  it('keeps a snapshot of the chosen journey, newest first, with a default name', () => {
    const one = addSavedTrip(emptySavedTrips(), base);
    expect(one.saved).toBe(true);
    expect(one.trip!.name).toBe('Central to Parramatta');
    expect(one.trip!.savedAt).toBe('2026-12-09T04:00:00.000Z');
    expect(one.trip!.journey.legs.map((l) => l.kind)).toEqual(['walk', 'transit', 'walk']);
    expect(one.trip!.journey.legs[1]).toMatchObject({ route: 'T1', routeId: 'id-T1' });
    const two = addSavedTrip(one.state, { ...base, id: 'b', name: '  Work  ' });
    expect(two.state.trips.map((t) => [t.id, t.name])).toEqual([['b', 'Work'], ['a', 'Central to Parramatta']]);
  });

  it('refuses a duplicate, bad places, a bad date, and a full list, saying why', () => {
    const one = addSavedTrip(emptySavedTrips(), base).state;
    expect(addSavedTrip(one, base)).toMatchObject({ saved: false, reason: expect.stringContaining('already saved') });
    expect(addSavedTrip(emptySavedTrips(), { ...base, origin: { name: 'x', lat: 999, lon: 0 } }).saved).toBe(false);
    expect(addSavedTrip(emptySavedTrips(), { ...base, plannedDate: '10/12/2026' }).saved).toBe(false);
    let full: SavedTripsState = emptySavedTrips();
    for (let i = 0; i < MAX_SAVED_TRIPS; i++) full = addSavedTrip(full, { ...base, id: `t${i}` }).state;
    const over = addSavedTrip(full, { ...base, id: 'extra' });
    expect(over.saved).toBe(false);
    expect(over.state.trips).toHaveLength(MAX_SAVED_TRIPS);
    expect(over.reason).toContain('Delete one');
  });

  it('renames and deletes, and ignores an empty name', () => {
    const s = addSavedTrip(emptySavedTrips(), base).state;
    expect(renameSavedTrip(s, 'a', 'Home run').trips[0]!.name).toBe('Home run');
    expect(renameSavedTrip(s, 'a', '   ')).toBe(s);
    expect(removeSavedTrip(s, 'a').trips).toEqual([]);
    expect(removeSavedTrip(s, 'nope').trips).toHaveLength(1);
  });

  it('does not keep live times, only the scheduled snapshot', () => {
    const live = { ...t1, live: { arriveSec: 99_999 } } as unknown as Journey;
    expect(JSON.stringify(snapshotJourney(live))).not.toContain('99999');
  });
});

describe('reading saved trips back', () => {
  const good = addSavedTrip(addSavedTrip(emptySavedTrips(), base).state, { ...base, id: 'b' }).state;
  it('round-trips through JSON', () => {
    expect(parseSavedTrips(JSON.parse(JSON.stringify(good)))).toEqual(good);
  });
  it('drops a damaged trip without losing the others, and gives an empty list for junk', () => {
    const damaged = JSON.parse(JSON.stringify(good));
    damaged.trips[0].origin.lat = 'north';
    damaged.trips.push(null, { id: 'c' }, JSON.parse(JSON.stringify(good.trips[1])));
    expect(parseSavedTrips(damaged).trips.map((t) => t.id)).toEqual(['a']); // the duplicate id keeps the first
    for (const bad of [undefined, null, 'x', 5, [], {}, { version: 2, trips: [] }, { version: 1, trips: 'no' }]) expect(parseSavedTrips(bad)).toEqual(emptySavedTrips());
  });
  it('caps the list and truncates long text', () => {
    const many = { version: 1, trips: Array.from({ length: 80 }, (_, i) => ({ ...JSON.parse(JSON.stringify(good.trips[0])), id: `t${i}`, name: 'n'.repeat(500) })) };
    const parsed = parseSavedTrips(many);
    expect(parsed.trips).toHaveLength(MAX_SAVED_TRIPS);
    expect(parsed.trips[0]!.name).toHaveLength(80);
  });
});

describe('planning a saved trip again', () => {
  const trip = addSavedTrip(emptySavedTrips(), base).trip!;
  // 10 Dec 2026 11:03 Sydney (UTC+11) is 00:03 UTC.
  const now = new Date('2026-12-10T00:03:00Z');
  it('plans for now, rounded up to 5 minutes, on today in Sydney', () => {
    expect(replanQuery(trip, { kind: 'now' }, now)).toEqual({ origin: { lat: A.lat, lon: A.lon, name: 'Central' }, destination: { lat: B.lat, lon: B.lon, name: 'Parramatta' }, date: '2026-12-10', departAt: 11 * 3600 + 5 * 60 });
  });
  it('plans for the saved time of day on today, or for a chosen date and time', () => {
    expect(replanQuery(trip, { kind: 'same-time' }, now)).toMatchObject({ date: '2026-12-10', departAt: 29_400 });
    expect(replanQuery(trip, { kind: 'at', date: '2026-12-14', departAt: 3600 }, now)).toMatchObject({ date: '2026-12-14', departAt: 3600 });
  });
  it('keeps a trip saved for after midnight on the same clock', () => {
    const late = addSavedTrip(emptySavedTrips(), { ...base, plannedDepartAt: 86_400 + 600 }).trip!;
    expect(replanQuery(late, { kind: 'same-time' }, now).departAt).toBe(600);
  });
});

describe('recognising the saved route in a new plan', () => {
  const trip = addSavedTrip(emptySavedTrips(), base).trip!;
  const bus = journey([walk('a', 'b'), ride('333', 'b', 'c')]);
  const sameLater = journey([walk('Central', 'Central Station'), ride('T1', 'Central Station', 'Parramatta Station')], 30_000, 32_000);
  it('finds the first journey on the same routes in the same order, ignoring walks', () => {
    expect(findSameRoute(trip, [bus, sameLater, t1])).toBe(1);
    expect(findSameRoute(trip, [bus])).toBeUndefined();
    expect(findSameRoute(trip, [])).toBeUndefined();
  });
  it('tells transfers in order apart', () => {
    const two = addSavedTrip(emptySavedTrips(), { ...base, journey: journey([ride('T1', 'a', 'b'), ride('333', 'b', 'c')], 0, 100, 1) }).trip!;
    expect(findSameRoute(two, [journey([ride('333', 'a', 'b'), ride('T1', 'b', 'c')])])).toBeUndefined();
    expect(findSameRoute(two, [journey([ride('T1', 'a', 'b'), walk('b', 'c'), ride('333', 'c', 'd')])])).toBe(0);
  });
  it('describes a trip for a list', () => {
    const clock = (s: number) => `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}`;
    expect(describeSavedTrip(trip, clock)).toBe('08:12 to 08:51, direct: T1');
    const two = addSavedTrip(emptySavedTrips(), { ...base, journey: journey([ride('T1', 'a', 'b'), ride('333', 'b', 'c')], 0, 3600, 1) }).trip!;
    expect(describeSavedTrip(two, clock)).toBe('00:00 to 01:00, 1 change: T1, then 333');
    expect(describeSavedTrip(addSavedTrip(emptySavedTrips(), { ...base, journey: journey([walk('a', 'b')], 0, 600) }).trip!, clock)).toContain('walk only');
    expect(defaultTripName(A, B)).toBe('Central to Parramatta');
  });
});

describe('storage', () => {
  const memory = (initial?: unknown, failWrite = false): SavedTripsStore & { value: unknown } => {
    const m = { value: initial, read: async () => m.value, write: async (v: SavedTripsState) => { if (failWrite) throw new Error('full'); m.value = v; } };
    return m;
  };
  it('loads an empty list from nothing or a failed read, and saves and reloads', async () => {
    expect((await loadSavedTrips(memory())).trips).toEqual([]);
    expect((await loadSavedTrips({ read: async () => { throw new Error('x'); }, write: async () => {} })).trips).toEqual([]);
    const store = memory();
    const s = addSavedTrip(emptySavedTrips(), base).state;
    expect((await persistSavedTrips(store, s)).saved).toBe(true);
    expect((await loadSavedTrips(store)).trips).toHaveLength(1);
  });
  it('says so when the device refuses, and still returns the state', async () => {
    const s = addSavedTrip(emptySavedTrips(), base).state;
    const r = await persistSavedTrips(memory(undefined, true), s);
    expect(r).toMatchObject({ saved: false, state: s });
    expect(r.reason).toContain('could not be saved');
  });
});
