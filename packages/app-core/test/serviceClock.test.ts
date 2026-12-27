import { describe, expect, it } from 'vitest';
import { serviceClockSec } from '../src/time';

// 2026-12-08 is in daylight saving (UTC+11), so 08:30:15 Sydney is 21:30:15 UTC the day before.
const at = (iso: string): Date => new Date(iso);

describe('serviceClockSec', () => {
  it('gives seconds since Sydney midnight on the plan date', () => {
    expect(serviceClockSec('2026-12-08', at('2026-12-07T21:30:15Z'))).toBe(8 * 3600 + 30 * 60 + 15);
  });

  it('accepts the compact date form', () => {
    expect(serviceClockSec('20261208', at('2026-12-07T21:30:15Z'))).toBe(8 * 3600 + 30 * 60 + 15);
  });

  it('counts past 86400 for a journey planned for the previous day (after midnight)', () => {
    // 00:20 on the 9th in Sydney, journey planned on the 8th: 24:20.
    expect(serviceClockSec('2026-12-08', at('2026-12-08T13:20:00Z'))).toBe(86400 + 20 * 60);
  });

  it('is negative for a journey planned for tomorrow', () => {
    expect(serviceClockSec('2026-12-09', at('2026-12-07T21:30:00Z'))).toBe(-86400 + 8 * 3600 + 30 * 60);
  });

  it('does not depend on the device time zone or on the date changing clocks', () => {
    // 2027-04-04 is the end of daylight saving: 02:59 AEDT then 02:00 AEST. Noon that day is unambiguous.
    expect(serviceClockSec('2027-04-04', at('2027-04-04T02:00:00Z'))).toBe(12 * 3600);
  });

  it('rejects a malformed date', () => {
    expect(serviceClockSec('soon')).toBeUndefined();
  });
});
