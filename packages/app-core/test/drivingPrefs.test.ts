import { describe, expect, it } from 'vitest';
import { AVOID_FACTOR, AVOID_ROUNDABOUT_SEC, driveCost, junctionComplexity, NO_DRIVE_PREFS, type DrivePrefs, type RoadPiece } from '../src/drivingPrefs';

const prefs = (p: Partial<DrivePrefs>): DrivePrefs => ({ ...NO_DRIVE_PREFS, ...p });
const toll: RoadPiece = { tags: { highway: 'motorway', toll: 'yes', name: 'Hills Motorway' } };
const round: RoadPiece = { tags: { junction: 'roundabout', lanes: '2' }, roundabout: { exits: 5, signals: false } };

describe('driving preferences', () => {
  it('costs only the time when every preference is off', () => {
    expect(driveCost(toll, 100, NO_DRIVE_PREFS)).toBe(100);
    expect(driveCost(round, 5, NO_DRIVE_PREFS)).toBe(5);
  });

  it('weighs an avoided road once however many preferences it matches, and never wins over avoid', () => {
    expect(driveCost(toll, 100, prefs({ set: { toll: 'avoid', motorway: 'avoid' } }))).toBe(100 * AVOID_FACTOR);
    expect(driveCost(toll, 100, prefs({ set: { toll: 'avoid', motorway: 'never' } }))).toBe(Infinity);
  });

  it('adds a fixed cost for an avoided roundabout of each sort', () => {
    for (const id of ['roundabout', 'bigRoundabout', 'multiLaneRoundabout', 'unsignalledRoundabout'] as const) {
      expect(driveCost(round, 5, prefs({ set: { [id]: 'avoid' } }))).toBe(5 + AVOID_ROUNDABOUT_SEC);
    }
    expect(driveCost(round, 5, prefs({ set: { bigRoundabout: 'never' }, maxRoundaboutExits: 5 }))).toBe(5);
  });

  it('scores a junction from its shape and avoids only complicated ones', () => {
    const leg = (bearingDeg: number, lanes = 2) => ({ bearingDeg, lanes });
    const tee = { legs: [leg(0), leg(90), leg(180)], signals: false, merges: 0 };
    const big = { legs: [leg(0, 4), leg(40), leg(120, 4), leg(200), leg(290)], signals: true, merges: 1 };
    expect(junctionComplexity(tee)).toBe(0);
    expect(junctionComplexity(big)).toBe(8.5);
    const avoid = prefs({ set: { complicated: 'avoid' } });
    expect(driveCost({ tags: {}, junction: tee }, 10, avoid)).toBe(10);
    expect(driveCost({ tags: {}, junction: big }, 10, avoid)).toBe(40);
    expect(driveCost({ tags: {}, junction: big }, 10, prefs({ set: { complicated: 'never' } }))).toBe(Infinity);
  });

  it('applies named roads and tag rules, and does not guess a missing surface', () => {
    expect(driveCost(toll, 100, prefs({ roads: [{ name: 'hills motorway', strength: 'never' }] }))).toBe(Infinity);
    expect(driveCost({ tags: { tunnel: 'yes' } }, 10, prefs({ rules: [{ key: 'tunnel', strength: 'avoid' }] }))).toBe(30);
    expect(driveCost({ tags: { highway: 'track' } }, 10, prefs({ set: { unsealed: 'never' } }))).toBe(10);
  });
});
