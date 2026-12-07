import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MAX_DESCRIPTION_CHARS, MAX_HEADER_CHARS, decodeAlerts } from '../src/decode-alerts';

// Written with Google's official gtfs-realtime-bindings (see fixtures/make-alerts-fixture.py), so this checks our schema's field numbers.
const sample = new Uint8Array(readFileSync(new URL('./fixtures/sample-alerts.pb', import.meta.url)));
const T0 = 1796601600;

describe('decodeAlerts', () => {
  const decoded = decodeAlerts(sample);
  const byId = (id: string) => decoded.alerts.find((a) => a.id === id);

  it('reads the header time', () => {
    expect(decoded.feedTimeMs).toBe(T0 * 1000);
  });

  it('keeps matchable alerts in feed order and counts what it dropped', () => {
    expect(decoded.alerts.map((a) => a.id)).toEqual(['a1', 'a2', 'a3', 'a4', 'a5', 'a7']);
    expect(decoded.stats).toEqual({ entities: 9, alerts: 6, unmatchable: 2 }); // a6 (agency only) and a9 (no selector); a8 is deleted
  });

  it('prefers English text over an earlier translation and keeps description and link', () => {
    expect(byId('a1')).toEqual({
      id: 'a1',
      effect: 'detour',
      header: 'Detour on R1',
      description: 'Buses detour via Main St.',
      url: 'https://transport.example/a1',
      periods: [[T0 - 3600, T0 + 7200]],
      entities: [{ route: 'R1' }],
    });
  });

  it('keeps open-ended and empty periods', () => {
    expect(byId('a4')?.periods).toEqual([[T0 - 100, null]]);
    expect(byId('a2')?.periods).toEqual([]);
  });

  it('reads each kind of selector', () => {
    expect(byId('a2')?.entities).toEqual([{ route: 'R2', stop: 'S9' }]);
    expect(byId('a3')?.entities).toEqual([{ stop: 'S2' }]);
    expect(byId('a4')?.entities).toEqual([{ routeType: 2 }]);
    expect(byId('a7')?.entities).toEqual([{ trip: 'T1', tripStart: '20261207' }]);
  });

  it('maps effects', () => {
    expect(byId('a2')?.effect).toBe('no_service');
    expect(byId('a3')?.effect).toBe('accessibility_issue');
    expect(byId('a4')?.effect).toBe('significant_delays');
    expect(byId('a7')?.effect).toBe('reduced_service');
  });

  it('cuts long text and drops links that are not web addresses', () => {
    const long = byId('a7');
    expect(long?.header.length).toBe(MAX_HEADER_CHARS);
    expect(long?.header.endsWith('…')).toBe(true);
    expect(long?.description?.length).toBe(MAX_DESCRIPTION_CHARS);
    expect(long?.url).toBeUndefined(); // javascript:alert(1)
  });

  it('rejects garbage', () => {
    expect(() => decodeAlerts(new Uint8Array([1, 2, 3, 4, 5]))).toThrow();
  });
});
