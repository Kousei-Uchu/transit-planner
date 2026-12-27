import { createBridge, type Bridge } from '../src/index';
import { fixtureBytes, hm, near } from './fixtureNetwork';

/**
 * Golden cases (docs/ios-native-swiftui.md section 5.2): calls to the bridge on the fixture timetable, with the
 * replies the TypeScript engine gives. The Swift app's tests replay them through JavaScriptCore and decode every
 * reply into its Swift types; a later Swift port of the engine must give the same replies.
 * Timings (`ms`, `loadMs`) are set to 0, because they differ on every run.
 */
export interface GoldenCase { name: string; method: string; args: unknown; reply: unknown }
export const GOLDEN_VERSION = 1;

export function zeroTimings(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(zeroTimings);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = k === 'ms' || k === 'loadMs' ? 0 : zeroTimings(v);
    return out;
  }
  return value;
}

const CASES: Omit<GoldenCase, 'reply'>[] = [
  { name: 'info', method: 'info', args: {} },
  { name: 'search by prefix', method: 'searchPlaces', args: { query: 'gam' } },
  { name: 'search, no match', method: 'searchPlaces', args: { query: 'zzz' } },
  { name: 'plan, train', method: 'plan', args: { origin: near(0), destination: near(3), date: '2026-12-08', departAt: hm(8, 30), maxDirectWalkM: 0 } },
  { name: 'plan, walk or train', method: 'plan', args: { origin: near(0), destination: near(1), date: '2026-12-08', departAt: hm(9, 2) } },
  { name: 'plan, no service at night', method: 'plan', args: { origin: near(0), destination: near(3), date: '2026-12-08', departAt: hm(23, 50), maxDirectWalkM: 0 } },
  {
    name: 'multi-stop, fixed, back home', method: 'planMultiStop',
    args: { origin: near(0), date: '2026-12-08', departAt: hm(8, 30), stops: [{ ...near(3), dwellSec: 600 }, { ...near(1), dwellSec: 300 }], end: 'origin' },
  },
  {
    name: 'multi-stop, free', method: 'planMultiStop',
    args: { origin: near(0), date: '2026-12-08', departAt: hm(8, 30), order: 'free', stops: [{ ...near(3), dwellSec: 600 }, { ...near(1), dwellSec: 300 }] },
  },
  { name: 'multi-stop, deadline missed', method: 'planMultiStop', args: { origin: near(0), date: '2026-12-08', departAt: hm(8, 30), stops: [{ ...near(3), arriveBySec: hm(8, 31) }] } },
  { name: 'multi-stop form, builds a request', method: 'multiStopBuild', args: { origin: { ...near(0), modes: ['rail'], stopCount: 1 }, date: '2026-12-08', leaveAt: '08:30', stops: [{ id: 'a', place: { ...near(3), modes: ['rail'], stopCount: 1 }, stayMin: '10', arriveBy: '', openFrom: '' }], end: 'origin', bestOrder: false } },
  { name: 'multi-stop form, says what is wrong', method: 'multiStopBuild', args: { origin: null, date: '2026-12-08', leaveAt: '25:99', stops: [{ id: 'a', place: null, stayMin: 'x', arriveBy: '', openFrom: '' }], end: 'last', bestOrder: false } },
  { name: 'error: bad date', method: 'plan', args: { origin: near(0), destination: near(1), date: '8/12/2026', departAt: 0 } },
  { name: 'error: unknown method', method: 'nope', args: {} },
];

export function makeGolden(bridge: Bridge = createBridge()): GoldenCase[] {
  bridge.loadTimetable(fixtureBytes());
  return CASES.map((c) => ({ ...c, reply: zeroTimings(JSON.parse(bridge.call(c.method, JSON.stringify(c.args)))) }));
}
