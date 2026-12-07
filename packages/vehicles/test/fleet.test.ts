import { describe, expect, it } from 'vitest';
import { CAR_NUMBERS, FLEET, NO_FLEET_DETAILS, lookupByCarNumber, lookupBySetType, lookupFleet, validateFleet } from '../src';
import type { FleetClass } from '../src';

describe('fleet reference data', () => {
  it('has no sourcing or formation errors', () => {
    expect(validateFleet()).toEqual([]);
  });

  it('covers the Sydney Trains, intercity and Metro classes read so far', () => {
    expect(FLEET.map(f => f.id).sort()).toEqual(['endeavour', 'hunter', 'k-set', 'mariyung', 'millennium', 'oscar', 'sydney-metro-metropolis', 'tangara', 'v-set', 'waratah-a', 'waratah-b-series-2']);
  });

  it('marks the Waratah A formation as wiki only and gives eight cars with a driving car at each end', () => {
    const a = FLEET.find(f => f.id === 'waratah-a')!;
    expect(a.formation!.evidence).toBe('wiki-only');
    expect(a.formation!.cars).toHaveLength(8);
    expect(a.formation!.cars[0]).toBe('driving-trailer');
    expect(a.formation!.cars[7]).toBe('driving-trailer');
  });

  it('A set fleet counts agree with the formation (the basis for mapping D, N, T to TfNSW names)', () => {
    const a = FLEET.find(f => f.id === 'waratah-a')!;
    const per = (id: string) => a.formation!.cars.filter(c => c === id).length;
    expect([per('driving-trailer'), per('motor'), per('trailer')]).toEqual([2, 4, 2]);
    // 78 sets: 156 driving, 312 motor, 156 trailer (TfNSW page: 158, 312, 156; the page counts two extra driving cars)
    expect(78 * per('motor')).toBe(312);
    expect(78 * per('trailer')).toBe(156);
  });

  it('records no formation where no source gives one', () => {
    for (const id of ['waratah-b-series-2', 'millennium', 'tangara', 'k-set', 'oscar', 'hunter', 'v-set', 'endeavour', 'mariyung']) expect(FLEET.find(f => f.id === id)!.formation).toBeUndefined();
  });

  it('the Metro formation is wiki only', () => {
    const m = FLEET.find(f => f.id === 'sydney-metro-metropolis')!;
    expect(m.formation!.evidence).toBe('wiki-only');
    expect(m.formation!.cars).toEqual(['tc', 'mpc', 'mc', 'mc', 'mpc', 'tc']);
  });

  it('records no per-car facilities for the suburban sets and Metro (no page read states any)', () => {
    for (const id of ['waratah-a', 'waratah-b-series-2', 'millennium', 'tangara', 'k-set', 'sydney-metro-metropolis']) {
      const f = FLEET.find(x => x.id === id)!;
      for (const c of f.carTypes) expect(c.facilities).toBeUndefined();
      if (id !== 'sydney-metro-metropolis') expect(JSON.stringify(f.features).toLowerCase()).not.toMatch(/toilet|quiet|luggage/);
    }
  });

  it('Mariyung car types carry the per-car facts TfNSW states, and add up to the 610 carriages', () => {
    const m = FLEET.find(f => f.id === 'mariyung')!;
    const by = Object.fromEntries(m.carTypes.map(c => [c.id, c]));
    expect(m.carTypes.reduce((n, c) => n + Number(c.fleetCount), 0)).toBe(610);
    expect(by['a-car']!.facilities).toEqual({ toilet: 'none', quiet: true });
    expect(by['b-car']!.facilities).toEqual({ toilet: 'accessible', quiet: false, bikeRack: 3 });
    expect(by['d-car']!.facilities).toEqual({ toilet: 'none', quiet: false, luggageRack: 1 });
    expect(by['c-car']!.facilities!.luggageRack).toBeUndefined();
  });

  it('a toilet is recorded only on the car TfNSW names as having one', () => {
    for (const f of FLEET) for (const c of f.carTypes) if (c.facilities?.toilet === 'present') expect(c.name).toMatch(/toilet/i);
    expect(FLEET.find(f => f.id === 'oscar')!.carTypes.find(c => c.id === 'motor')!.facilities).toBeUndefined();
  });

  it('seat and weight ranges are kept as ranges (V-set)', () => {
    const v = FLEET.find(f => f.id === 'v-set')!;
    expect(v.carTypes[0]!.seats).toEqual({ min: 88, max: 96 });
  });

  it('Oscar counts match Wikipedia: 55 four-car sets', () => {
    const o = FLEET.find(f => f.id === 'oscar')!;
    expect(o.carTypes.map(c => c.fleetCount)).toEqual([110, 55, 55]);
  });

  it('every set type letter is unique and maps to one class', () => {
    const seen = new Map<string, string>();
    for (const f of FLEET) for (const k of f.keys.filter(k => k.kind === 'trip-id-set-type')) {
      expect(seen.has(k.value)).toBe(false);
      seen.set(k.value, f.id);
    }
    expect([...seen.keys()].sort()).toEqual(['A', 'B', 'D', 'G', 'H', 'J', 'K', 'M', 'T']);
  });

  it('every car type with a cab is named as a driving or control car by TfNSW', () => {
    // Metro uses Wikipedia's abbreviations (TC), not TfNSW names, so it is checked by its own test.
    for (const f of FLEET.filter(f => f.id !== 'sydney-metro-metropolis')) for (const c of f.carTypes.filter(c => c.cab)) expect(c.name).toMatch(/driving|control/i);
  });
});

describe('lookup', () => {
  it('finds a class by exact id or name, ignoring case and spacing', () => {
    expect(lookupFleet('  TANGARA ')).toMatchObject({ found: true });
    expect(lookupFleet('k-set')).toMatchObject({ found: true });
    expect(lookupFleet('Waratah (A set)')).toMatchObject({ found: true });
  });

  it('gives "no fleet details" for unknown, empty or near-miss text, never a guess', () => {
    for (const t of ['Tangaras', 'T set', 'Oscars', 'XPT', '', '   ', undefined, null]) {
      const r = lookupFleet(t as string);
      expect(r.found).toBe(false);
      if (!r.found) expect(r.message).toBe(NO_FLEET_DETAILS);
    }
  });

  it('maps only the trip id set type letters that have a class (A, B, D, G, H, J, K, M, T)', () => {
    const a = lookupBySetType('a');
    expect(a.found && a.fleet.id).toBe('waratah-a');
    const b = lookupBySetType('B');
    expect(b.found && b.fleet.id).toBe('waratah-b-series-2');
    for (const [l, id] of [['D', 'mariyung'], ['h', 'oscar'], ['J', 'hunter']] as const) {
      const r = lookupBySetType(l);
      expect(r.found && r.fleet.id).toBe(id);
    }
    for (const [l, id] of [['M', 'millennium'], ['t', 'tangara'], ['G', 'tangara'], ['K', 'k-set']] as const) {
      const r = lookupBySetType(l);
      expect(r.found && r.fleet.id).toBe(id);
    }
    // C is a C set in the technical document but has no entry yet; V-set letters are not recorded (blocks do not reconcile)
    for (const l of ['C', 'S', 'V', 'Z', '', undefined]) expect(lookupBySetType(l as string).found).toBe(false);
  });

  it('records which letters were seen in the live feed (check-vehicles, 7 Dec 2026): A, D, M, T', () => {
    const seen = FLEET.flatMap(f => f.keys.filter(k => k.confirmedInFeed).map(k => k.value)).sort();
    expect(seen).toEqual(['A', 'D', 'M', 'T']);
  });
});

describe('car number lookup (third-party blocks)', () => {
  it('finds class and car type for numbers inside a block, for numbers or digit strings', () => {
    const w = lookupByCarNumber(6301);
    expect(w.found && [w.fleet.id, w.carType.id, w.evidence]).toEqual(['waratah-a', 'driving-trailer', 'third-party']);
    const o = lookupByCarNumber('5955');
    expect(o.found && [o.fleet.id, o.carType.id]).toEqual(['oscar', 'motor-with-toilet']);
    const e = lookupByCarNumber(2851);
    expect(e.found && [e.fleet.id, e.carType.id, e.evidence]).toEqual(['endeavour', 'le', 'third-party-corroborated']);
  });

  it('gives "no fleet details" for gaps, set numbers, empty input and the unimported classes', () => {
    for (const v of [1, 99999, 6290, 8001, 9701, 'T 45', 'T45', '', undefined, null, '12.5', -6301]) {
      const r = lookupByCarNumber(v as number);
      expect(r.found).toBe(false);
      if (!r.found) expect(r.message).toBe(NO_FLEET_DETAILS);
    }
  });

  it('the list is never marked official, carries its licence caution, and has no overlapping blocks', () => {
    expect(CAR_NUMBERS.source.publisher).toBe('Other');
    expect(CAR_NUMBERS.source.licenseNote).toMatch(/No licence/);
    expect(validateFleet().filter(e => e.startsWith('car numbers'))).toEqual([]);
  });

  it('block sizes sit near the official car counts (allocations, not builds)', () => {
    const total = (cls: string, ct: string) => CAR_NUMBERS.ranges.filter(r => r.classId === cls && r.carTypeId === ct).reduce((n, r) => n + r.end - r.start + 1, 0);
    expect(total('oscar', 'motor')).toBe(55);
    expect(total('oscar', 'motor-with-toilet')).toBe(55);
    expect(total('k-set', 'control-motor')).toBe(80);
    expect(total('k-set', 'trailer')).toBe(80);
    expect(total('waratah-b-series-2', 'driving-trailer')).toBe(48);
    expect(total('waratah-b-series-2', 'motor')).toBe(96);
    expect(total('waratah-b-series-2', 'trailer')).toBe(48);
  });

  it('records what was left out and why', () => {
    expect(CAR_NUMBERS.notImported.join(' ')).toMatch(/V-set/);
    expect(CAR_NUMBERS.notImported.join(' ')).toMatch(/Mariyung/);
  });
});

describe('validateFleet catches bad data', () => {
  const base = FLEET[0]!;
  const clone = (patch: Partial<FleetClass>): FleetClass => ({ ...structuredClone(base), ...patch });

  it('rejects an entry without a source', () => {
    expect(validateFleet([clone({ sources: [] })])).toContain('waratah-a: no source');
  });
  it('rejects a formation that uses an unknown car type', () => {
    const bad = clone({ formation: { ...base.formation!, cars: ['pantograph'] } });
    expect(validateFleet([bad]).join()).toMatch(/unknown car type pantograph/);
  });
  it('rejects wiki-only marking next to an official source, and official marking with a wiki source only', () => {
    expect(validateFleet([clone({ evidence: 'wiki-only' })]).join()).toMatch(/wiki-only but has an official source/);
    const wikiOnly = clone({ evidence: 'official', sources: base.sources.filter(s => s.publisher === 'Wikipedia') });
    expect(validateFleet([wikiOnly]).join()).toMatch(/official without a Transport for NSW source/);
  });
  it('rejects facilities on a class without official evidence', () => {
    const bad = clone({ evidence: 'wiki-only', sources: base.sources.filter(s => s.publisher === 'Wikipedia') });
    bad.carTypes[0]!.facilities = { toilet: 'present' };
    expect(validateFleet([bad]).join()).toMatch(/facilities recorded on a class without official evidence/);
  });
  it('rejects overlapping or unknown car number blocks', () => {
    const f = structuredClone(CAR_NUMBERS);
    f.ranges.push({ ...f.ranges[0]!, start: f.ranges[0]!.start + 1, end: f.ranges[0]!.start + 2 });
    f.ranges.push({ classId: 'nope', carTypeId: 'x', start: 1, end: 2, listCode: 'x', confirmed: true });
    const errs = validateFleet(FLEET, f).join();
    expect(errs).toMatch(/overlaps/);
    expect(errs).toMatch(/unknown class nope/);
  });
  it('rejects duplicate ids', () => {
    expect(validateFleet([base, clone({})]).join()).toMatch(/duplicate id/);
  });
});
