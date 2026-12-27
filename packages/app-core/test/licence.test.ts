import { describe, expect, it } from 'vitest';
import { licenceDisclaimer, licenceReminders, licenceSpeedKmh } from '../src/licence';

const night = (list: string[]) => list.some((t) => t.startsWith('Between 11 pm'));

describe('licence profiles', () => {
  it('caps the planning speed, never raising it', () => {
    expect([licenceSpeedKmh(110, 'L'), licenceSpeedKmh(110, 'P1'), licenceSpeedKmh(110, 'P2'), licenceSpeedKmh(110, 'full')]).toEqual([90, 90, 100, 110]);
    expect(licenceSpeedKmh(50, 'P1')).toBe(50);
  });

  it('reminds red P drivers about night passengers, including a trip that runs into the night', () => {
    expect(night(licenceReminders('P1', { departMin: 22 * 60 + 50, durationMin: 20 }))).toBe(true);
    expect(night(licenceReminders('P1', { departMin: 2 * 60, durationMin: 10 }))).toBe(true);
    expect(night(licenceReminders('P1', { departMin: 12 * 60, durationMin: 60 }))).toBe(false);
    expect(night(licenceReminders('P1', { departMin: 0, durationMin: 10, driverAge: 30 }))).toBe(false);
    expect(night(licenceReminders('P1', { departMin: 0, durationMin: 10, passengersUnder21: 1 }))).toBe(false);
    expect(night(licenceReminders('P2', { departMin: 0, durationMin: 10 }))).toBe(false);
  });

  it('shows the disclaimer to L and P only, and nothing to a full licence', () => {
    expect(['L', 'P1', 'P2'].every((l) => licenceDisclaimer(l as 'L') !== undefined)).toBe(true);
    expect(licenceDisclaimer('full')).toBeUndefined();
    expect(licenceReminders('full', { departMin: 0, durationMin: 10 })).toEqual([]);
  });
});
