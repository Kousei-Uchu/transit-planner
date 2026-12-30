import { describe, expect, it } from 'vitest';
import { build } from 'esbuild';
import { createContext, runInContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { buildCompactRoadGraph, encodeRoadGraph } from '@transit/app-core/src/compactRoad';
import { createBridge, type Bridge } from '../src/index';
import { fixtureBytes } from './fixtureNetwork';

// Two ways from node 1 to node 3: a short toll motorway and a longer free street.
const road = encodeRoadGraph(buildCompactRoadGraph({
  nodes: [{ id: 1, lat: 0, lon: 0 }, { id: 2, lat: 0, lon: 0.01 }, { id: 3, lat: 0, lon: 0.02 }, { id: 4, lat: 0.005, lon: 0.01 }],
  ways: [
    { id: 10, nodes: [1, 2, 3], tags: { highway: 'motorway', toll: 'yes', oneway: 'no' } },
    { id: 20, nodes: [1, 4, 3], tags: { highway: 'residential', name: 'Café Road' } },
  ],
}));
const from = { lat: 0, lon: 0 }, to = { lat: 0, lon: 0.02 };
const ask = (b: Bridge, args: object) => JSON.parse(b.call('routeDrive', JSON.stringify(args)));

describe('bridge: driving', () => {
  const ready = (b: Bridge = createBridge()): Bridge => {
    b.loadTimetable(fixtureBytes());
    b.loadRoadGraph(road);
    return b;
  };

  it('plans a drive, and a changed preference takes another road without reloading', () => {
    const b = ready();
    expect(JSON.parse(b.call('info', '')).result.roadGraph).toBe(true);
    const fast = ask(b, { from, to }).result;
    expect(fast.found).toBe(true);
    expect(fast.path).toHaveLength(3);
    expect(fast.tolledMetres).toBeCloseTo(fast.metres);
    const free = ask(b, { from, to, avoid: { toll: 'never' } }).result;
    expect(free.tolledMetres).toBe(0);
    expect(free.metres).toBeGreaterThan(fast.metres);
    expect(ask(b, { from, to, trafficFactor: 1 }).result.seconds).toBeLessThan(fast.seconds);
  });

  it('guides the last drive planned', () => {
    const b = ready();
    expect(JSON.parse(b.call('driveGuideStart', '')).error.code).toBe('bad-args');
    ask(b, { from, to });
    expect(JSON.parse(b.call('driveGuideStart', '')).ok).toBe(true);
    const step = JSON.parse(b.call('driveGuideStep', JSON.stringify({ ...from, tSec: 0 }))).result;
    expect(step).toMatchObject({ status: 'on_route', reroute: false });
    b.call('driveGuideStop', '');
    expect(JSON.parse(b.call('driveGuideStep', JSON.stringify({ ...from, tSec: 1 }))).error.code).toBe('bad-args');
  });

  it('plans a route to compare without replacing the one guidance follows', () => {
    const b = ready();
    const free = ask(b, { from, to, avoid: { toll: 'never' }, alternative: true }).result;
    expect(free.found).toBe(true);
    expect(JSON.parse(b.call('driveGuideStart', '')).error.code).toBe('bad-args'); // nothing to follow yet
    ask(b, { from, to });
    ask(b, { from, to, avoid: { toll: 'never' }, alternative: true });
    b.call('driveGuideStart', '');
    // The middle of the motorway is on the first route and about 550 m from the toll-free one.
    const at = JSON.stringify({ lat: 0, lon: 0.01, tSec: 0 });
    expect(JSON.parse(b.call('driveGuideStep', at)).result.status).toBe('on_route');
  });

  it('prices a route with no toll road without a reply, and words the trade', () => {
    const b = ready();
    const points = [from, to];
    const none = JSON.parse(b.call('tollRead', JSON.stringify({ points, date: '2026-12-29', minutes: 600 }))).result;
    expect(none).toEqual({ found: true, minCents: 0, maxCents: 0, harbour: 'none', unsure: false });
    const shown = { minCents: 920, maxCents: 920, harbour: 'none', unsure: false, seconds: 1200 };
    const out = JSON.parse(b.call('tollCompare', JSON.stringify({ shown, avoiding: { ...none, seconds: 1560 } }))).result;
    expect(out.text).toBe('Avoiding tolls saves $9.20, adds 6 min');
    expect(JSON.parse(b.call('tollCompare', JSON.stringify({ shown }))).error.code).toBe('bad-args');
  });

  it('plans at the licence speed cap, and gives the rules for the licence', () => {
    const b = ready();
    const full = ask(b, { from, to, licence: 'full' }).result;
    expect(ask(b, { from, to, licence: 'P1' }).result.seconds).toBeGreaterThan(full.seconds);
    const info = (licence: string, departMin: number) => JSON.parse(b.call('licenceInfo', JSON.stringify({ licence, departMin, durationMin: 30 }))).result;
    expect(info('full', 600)).toEqual({ reminders: [], bannedAreas: [], checkedOn: '2026-12-08' });
    expect(info('L', 600).bannedAreas).toContain('Centennial Park');
    expect(info('P1', 23 * 60 + 30).reminders[0]).toMatch(/11 pm and 5 am/);
    expect(info('P1', 600).disclaimer).toMatch(/passenger/);
    expect(JSON.parse(b.call('licenceInfo', JSON.stringify({ licence: 'toString', departMin: 0, durationMin: 1 }))).error.code).toBe('bad-args');
  });

  it('reads hazard files against a route, and refuses one that is not a list', () => {
    const b = ready();
    const file = JSON.stringify({ features: [{ type: 'Feature', id: 1, geometry: { type: 'Point', coordinates: [0.01, 0] }, properties: { headline: 'Crash', expectedDelay: 5, ended: false } }] });
    const read = (files: string[]) => JSON.parse(b.call('hazardsRead', JSON.stringify({ files, points: [from, to], seconds: 600, nowMs: 0 })));
    expect(read([file]).result).toMatchObject({ seconds: 900, hazards: [{ id: 1, title: 'Crash', delayMin: 5, closed: false }] });
    expect(read(['{"message":"error"}']).error.code).toBe('bad-args');
  });

  it('reads car park replies, lists those near the destination and counts what it cannot read', () => {
    const b = ready();
    const park = (id: string, lon: string) => JSON.stringify({ facility_id: id, facility_name: `P${id}`, spots: '10', occupancy: { total: '4' }, location: { latitude: '0.0001', longitude: lon } });
    const out = JSON.parse(b.call('parkingRead', JSON.stringify({ replies: [park('1', '0.001'), park('2', '1'), '{}', 'no'], to: { lat: 0, lon: 0 } }))).result;
    expect(out.options.map((o: { id: string; status: string }) => [o.id, o.status])).toEqual([['1', '6 spaces free']]);
    expect(out.places.map((p: { id: string }) => p.id)).toEqual(['1', '2']);
    expect(out.unreadable).toBe(2);
  });

  it('plans a ride from its own file, which must be loaded first', () => {
    const b = ready();
    expect(JSON.parse(b.call('routeCycle', JSON.stringify({ from, to }))).error).toBeDefined();
    const bytes = encodeRoadGraph(buildCompactRoadGraph({
      nodes: [{ id: 1, lat: 0, lon: 0 }, { id: 2, lat: 0, lon: 0.02 }],
      ways: [{ id: 1, nodes: [1, 2], tags: { highway: 'cycleway', name: 'River Path' } }],
    }, 'cycle'));
    JSON.parse(b.loadCycleGraph(bytes));
    const out = JSON.parse(b.call('routeCycle', JSON.stringify({ from: { lat: 0, lon: 0 }, to: { lat: 0, lon: 0.02 } }))).result;
    expect(out).toMatchObject({ found: true, walkingMetres: 0, walking: [] });
    expect(out.steps[0].text).toMatch(/River Path/);
  });

  it('says why there is no drive, and refuses bad arguments', () => {
    const b = ready();
    expect(ask(b, { from: { lat: 1, lon: 1 }, to }).result).toEqual({ found: false, reason: 'no-road-near-start' });
    expect(ask(b, { from, to: { lat: 1, lon: 1 } }).result).toEqual({ found: false, reason: 'no-road-near-end' });
    for (const bad of [{ from }, { from, to, licence: 'toString' }, { from, to, avoid: { ferry: 'never' } }, { from, to, avoid: { toll: 'yes' } }, { from, to, trafficFactor: 0 }]) {
      expect(ask(b, bad).error.code).toBe('bad-args');
    }
    const none = createBridge();
    none.loadTimetable(fixtureBytes());
    expect(ask(none, { from, to }).error.code).toBe('bad-args');
    expect(JSON.parse(none.loadRoadGraph(new Uint8Array([1, 2, 3]))).ok).toBe(false);
  });

  it('works in the bundled script, with none of Node or the browser there, as in the app', async () => {
    const out = await build({ entryPoints: [fileURLToPath(new URL('../src/global.ts', import.meta.url))], bundle: true, format: 'iife', platform: 'neutral', mainFields: ['main'], target: 'es2020', write: false, logLevel: 'error' });
    const context = createContext({});
    runInContext(out.outputFiles[0]!.text, context);
    const b = ready(runInContext('TransitBridge.createBridge()', context) as Bridge);
    expect(ask(b, { from, to }).result.found).toBe(true);
  });
});
