import { describe, expect, it } from 'vitest';
import { encodeWaterFile } from '@transit/app-core/src/waterGrid';
import { createBridge } from '../src/index';
import { fixtureBytes } from './fixtureNetwork';

const ready = () => {
  const b = createBridge();
  b.loadTimetable(fixtureBytes());
  return b;
};

const call = (b: ReturnType<typeof createBridge>, name: string, args: unknown) => JSON.parse(b.call(name, JSON.stringify(args)));
const water = encodeWaterFile({ south: -34, west: 151, dLat: 0.00018, dLon: 0.000216, cellM: 20, width: 100, height: 100, made: 'test', cells: new Uint8Array(10_000) });
const at = (x: number, y: number) => ({ lat: -34 + (y + 0.5) * 0.00018, lon: 151 + (x + 0.5) * 0.000216 });

describe('bridge: sailing and Opal against driving', () => {
  it('plans a sail with the motoring time beside it', () => {
    const b = ready();
    b.loadWaterGrid(water);
    const r = call(b, 'routeSail', { from: at(50, 20), to: at(50, 60), windFromDeg: 0, windKnots: 15, lwlM: 8, draughtM: 1.5, motorKnots: 5 });
    expect(r).toMatchObject({ ok: true });
    expect(r.result.found).toBe(true);
    expect(r.result.motorMinutes).toBeGreaterThan(0);
    expect(r.result.made).toBe('test');
  });
  it('compares a fare with a drive', () => {
    const r = call(ready(), 'compareDrive', { opalCents: 1000, km: 20, litresPer100km: 8, fuelCentsPerLitre: 200, tollsCents: 400 });
    expect(r).toMatchObject({ ok: true });
    expect(r.result.headline).toBe('Driving is cheaper by $2.80. Opal $10.00, car $7.20.');
  });
});
