import { describe, expect, it } from 'vitest';
import { readDriveToll, tollMatchBody } from '../src/driveToll';

const south = [{ lat: -33.84, lon: 151.211 }, { lat: -33.865, lon: 151.211 }];
const reply = (cents: number, confidence = 0.97, tollsCharged: unknown[] = []) =>
  JSON.stringify({ match: { minChargeInCents: cents, maxChargeInCents: cents, confidence, tollsCharged } });

describe('drive tolls', () => {
  it('adds the harbour toll TfNSW leaves out, going south only', () => {
    expect(readDriveToll(reply(751), south, '2026-12-29', 17 * 60)).toEqual({ minCents: 1206, maxCents: 1206, harbour: 'added', unsure: false });
    expect(readDriveToll(reply(0), [...south].reverse(), '2026-12-29', 17 * 60)!.maxCents).toBe(0);
    expect(readDriveToll(reply(0), south, '2027-01-01', 8 * 60)!.maxCents).toBe(341); // public holiday
  });

  it('does not add it twice, or guess outside its dates', () => {
    const listed = [{ gantryVisits: [{ gantry: { motorwayName: 'Sydney Harbour Bridge' } }] }];
    expect(readDriveToll(reply(455, 0.97, listed), south, '2026-12-29', 1020)!.maxCents).toBe(455);
    expect(readDriveToll(reply(0), south, '2027-07-01', 1020)!.harbour).toBe('unknown');
  });

  it('flags a poor match and refuses a reply without a price', () => {
    expect(readDriveToll(reply(100, 0.71), [], '2026-12-29', 0)!.unsure).toBe(true);
    expect(readDriveToll('<html>', [], '2026-12-29', 0)).toBeUndefined();
  });

  it('asks as a car', () => {
    expect(JSON.parse(tollMatchBody(south, '2026-12-29T06:00:00Z'))).toMatchObject({ vehicleClass: 'A', departureTime: '2026-12-29T06:00:00Z' });
  });
});
