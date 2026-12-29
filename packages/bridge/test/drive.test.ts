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
