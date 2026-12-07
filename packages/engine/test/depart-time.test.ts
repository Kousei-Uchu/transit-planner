import { expect, it } from 'vitest';
import { TransitEngine, type Timetable } from '../src/index';

// Random small networks: every journey must start no earlier than the requested time.
function rng(seed: number) { let a = seed; return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

it('no journey starts before the requested time (random small networks)', () => {
  let bad = 0, total = 0; let sample = '';
  for (let seed = 1; seed <= 300; seed++) {
    const r = rng(seed);
    const n = 8;
    const stops = Array.from({ length: n }, (_, i) => ({ id: `S${i}`, name: `S${i}`, lat: -33.8 + r() * 0.01, lon: 151 + r() * 0.01 }));
    const patterns: any[] = [];
    for (let p = 0; p < 4; p++) {
      const order = [...Array(n).keys()].sort(() => r() - 0.5).slice(0, 3 + Math.floor(r() * 3));
      const offs = order.map((_, i) => i * 240);
      const trips = Array.from({ length: 40 }, (_, k) => { const f = 10 * 3600 + k * 180 + Math.floor(r() * 60); const t = offs.map((o) => f + o); return { tripId: `P${p}-${k}`, serviceIndex: 0, arr: t, dep: t }; });
      patterns.push({ routeIndex: p, stops: order, trips });
    }
    const tt: Timetable = { stops, routes: [0,1,2,3].map((i) => ({ id: `R${i}`, shortName: `R${i}`, mode: 'bus' })), patterns, services: [{ id: 'WK', weekdays: [true,true,true,true,true,true,true], startDate: 20260101, endDate: 20261231, added: [], removed: [] }] } as any;
    let engine: TransitEngine;
    try { engine = new TransitEngine(tt); } catch (e) { throw e; }
    const departAt = 10 * 3600 + 55 * 60;
    const js = engine.plan({ origin: { lat: -33.8 + r() * 0.01, lon: 151 + r() * 0.01 }, destination: { lat: -33.8 + r() * 0.01, lon: 151 + r() * 0.01 }, date: '2026-12-08', departAt, maxAccessWalkM: 1200 });
    for (const j of js) { total++; if (j.departSec < departAt) { bad++; sample ||= `seed ${seed}: depart ${j.departSec - departAt}s vs requested`; } }
  }
  expect(total).toBeGreaterThan(100);
  if (bad > 0) throw new Error(sample);
  expect(bad).toBe(0);
});
