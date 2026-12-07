import { describe, expect, it } from 'vitest';
import { decodeTimetable, encodeTimetable, type Timetable } from '../src';

function sample(): Timetable {
  let seed = 3;
  const r = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const stops = Array.from({ length: 300 }, (_, i) => ({
    id: `f:${i}`, name: `Stop ${i}, Platform ${i % 3}`, lat: Math.round((-34 + r() * 0.5) * 1e6) / 1e6, lon: Math.round((151 + r() * 0.5) * 1e6) / 1e6,
    ...(i % 7 === 0 ? { wheelchair: 1 as const } : {}),
    ...(i % 5 === 0 ? { parent: `f:station${i % 10}` } : {}), // some stops have a parent station, most do not
  }));
  const patterns = Array.from({ length: 40 }, (_, p) => {
    const stopIdx = Array.from({ length: 12 }, (_, k) => (p * 7 + k * 13) % 300);
    const trips = Array.from({ length: 25 }, (_, t) => {
      let time = 18000 + t * 900 + Math.floor(r() * 60);
      const arr: number[] = [], dep: number[] = [];
      stopIdx.forEach((_, i) => { time += i === 0 ? 0 : 60 + Math.floor(r() * 240); arr.push(time); time += Math.floor(r() * 30); dep.push(time); });
      return { tripId: `t${p}_${t}`, serviceIndex: t % 2, arr, dep };
    });
    return { routeIndex: p % 5, stops: stopIdx, trips };
  });
  patterns.push({ routeIndex: 0, stops: [5, 9], trips: [{ tripId: 'late', serviceIndex: 0, arr: [90000, 91000], dep: [90010, 91000] }] });
  return {
    formatVersion: 1, generatedAt: 'x', stops,
    routes: Array.from({ length: 5 }, (_, i) => ({ id: `r${i}`, shortName: `${i}`, longName: `Route ${i}`, mode: 'bus' as const })),
    patterns,
    services: [{ id: 's0', weekdays: [false, true, true, true, true, true, false], startDate: 20260101, endDate: 20261231, added: [20261225], removed: [] },
               { id: 's1', weekdays: [true, false, false, false, false, false, true], startDate: 20260101, endDate: 20261231, added: [], removed: [20261227] }],
  };
}

describe('binary timetable', () => {
  it('round-trips exactly, including after-midnight times', () => {
    const tt = sample();
    expect(decodeTimetable(encodeTimetable(tt))).toEqual(tt);
  });
  it('keeps parent stations, and stops without one stay without the field', () => {
    const back = decodeTimetable(encodeTimetable(sample()));
    expect(back.stops[0]?.parent).toBe('f:station0');
    expect(back.stops[5]?.parent).toBe('f:station5');
    expect(back.stops[1]?.parent).toBeUndefined();
    expect('parent' in (back.stops[1] as object)).toBe(false);
  });

  it('still loads a file written before parent stations existed', () => {
    const tt = sample();
    const old: Timetable = { ...tt, stops: tt.stops.map(({ parent: _p, ...rest }) => rest) };
    const back = decodeTimetable(encodeTimetable(old));
    expect(back).toEqual(old);
    expect(back.stops.some((s) => s.parent !== undefined)).toBe(false);
  });

  it('is much smaller than JSON', () => {
    const tt = sample();
    expect(encodeTimetable(tt).length).toBeLessThan(JSON.stringify(tt).length / 3);
  });
  it('decodes without TextDecoder and with non-ASCII names', () => {
    const tt = sample();
    tt.stops[0]!.name = 'Café Ūnicode 駅 😀';
    const bytes = encodeTimetable(tt);
    const original = globalThis.TextDecoder;
    // @ts-expect-error simulate a runtime without TextDecoder
    globalThis.TextDecoder = undefined;
    try {
      expect(decodeTimetable(bytes).stops[0]!.name).toBe('Café Ūnicode 駅 😀');
    } finally {
      globalThis.TextDecoder = original;
    }
  });
  it('rejects other files', () => {
    expect(() => decodeTimetable(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]))).toThrow();
  });
});
