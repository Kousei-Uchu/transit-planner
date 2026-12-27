import { describe, expect, it } from 'vitest';
import {
  BaselineWalkEstimator, calibrationSummary, emptyCalibration, addObservation, type Journey, type LatLon, type WalkLeg, type TransitLeg,
} from '@transit/engine';
import type { PositionFix } from '../src/navigation';
import {
  DEFAULT_WALK_LEARNING, MIN_WATCHED_WALK_M, describePace, feedJourneyWatches, parseWalkLearningSettings, startJourneyWatches,
} from '../src/walkLearning';

const LAT = -33.884;
const M_PER_DEG_LON = 111_320 * Math.cos((LAT * Math.PI) / 180);
const east = (m: number): LatLon => ({ lat: LAT, lon: 151.206 + m / M_PER_DEG_LON });
const place = (m: number) => ({ name: `p${m}`, ...east(m) });

function walkLeg(fromM: number, toM: number): WalkLeg {
  return { kind: 'walk', from: place(fromM), to: place(toM), departSec: 0, arriveSec: 1, distanceM: Math.abs(toM - fromM), estimate: { distanceM: 0, optimisticSec: 1, expectedSec: 1, conservativeSec: 1, confidence: 0.3 }, status: 'scheduled' } as unknown as WalkLeg;
}
const transitLeg = { kind: 'transit' } as unknown as TransitLeg;
const journey = (legs: (WalkLeg | TransitLeg)[]): Journey => ({ legs } as unknown as Journey);

// Access walks are planned at 1 m/s with no extra, transfers at 1 m/s with 100 s extra, so the two are told apart by the planned time.
const reference = {
  referenceWalk: new BaselineWalkEstimator({ speedMps: 1, circuity: 1, fixedSec: 0 }),
  referenceTransferWalk: new BaselineWalkEstimator({ speedMps: 1, circuity: 1, fixedSec: 100 }),
};

describe('walk learning settings', () => {
  it('is off by default and for anything unusable', () => {
    expect(DEFAULT_WALK_LEARNING).toEqual({ learn: false });
    for (const bad of [undefined, null, 'yes', {}, { learn: 'true' }, { learn: 1 }, { learn: false }]) {
      expect(parseWalkLearningSettings(bad)).toEqual({ learn: false });
    }
    expect(parseWalkLearningSettings({ learn: true })).toEqual({ learn: true });
  });
});

describe('describePace', () => {
  const log = (ratios: number[]) => calibrationSummary(ratios.reduce((s, r) => addObservation(s, { straightM: 700, plannedSec: 600, actualSec: 600 * r }).state, emptyCalibration()));
  it('says plainly what has been learned', () => {
    expect(describePace(calibrationSummary(emptyCalibration()))).toContain('No walks learned yet');
    expect(describePace(log(Array(40).fill(1.3)))).toMatch(/about \d+% slower .* 40 walks/);
    expect(describePace(log(Array(40).fill(0.8)))).toMatch(/faster/);
    expect(describePace(log(Array(40).fill(1.0)))).toContain('matches');
    expect(describePace(log([1.2]))).toContain('1 walk)');
  });
});

describe('startJourneyWatches', () => {
  it('watches long walks only, taking the planned time from the matching reference estimator', () => {
    const j = journey([walkLeg(0, 500), transitLeg, walkLeg(2000, 2300), transitLeg, walkLeg(5000, 5050), transitLeg, walkLeg(6000, 6400)]);
    const watches = startJourneyWatches(j, reference);
    expect(watches).toHaveLength(3); // the 50 m walk is left out
    // The test's metre-to-degree conversion and the code's haversine differ by about a metre, so allow 2 s.
    [500, 300 + 100, 400].forEach((want, i) => expect(Math.abs(watches[i]!.baselineSec - want)).toBeLessThanOrEqual(2));
    expect(MIN_WATCHED_WALK_M).toBe(100);
  });

  it('does not use the leg\'s own (possibly personalised) times', () => {
    const watches = startJourneyWatches(journey([walkLeg(0, 500)]), reference);
    expect(Math.abs(watches[0]!.baselineSec - 500)).toBeLessThanOrEqual(2);
  });
});

describe('feedJourneyWatches', () => {
  it('turns a walked leg into an observation and keeps finished watches finished', () => {
    let watches = startJourneyWatches(journey([walkLeg(0, 1000)]), reference);
    const outcomes = [];
    for (let i = 0; i < 140; i++) {
      const fix: PositionFix = { ...east(Math.min(1000, 1.25 * i * 10)), timeSec: i * 10, accuracyM: 8 };
      const u = feedJourneyWatches(watches, fix);
      watches = u.watches;
      outcomes.push(...u.outcomes);
    }
    expect(outcomes).toHaveLength(1);
    expect(Math.abs(outcomes[0]!.observation!.plannedSec - 1000)).toBeLessThanOrEqual(2);
    expect(Math.abs(outcomes[0]!.observation!.actualSec - 800)).toBeLessThanOrEqual(25);
    expect(watches[0]!.finished).toBe(true);
  });
});
