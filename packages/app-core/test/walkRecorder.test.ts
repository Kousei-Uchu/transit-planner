import { describe, expect, it } from 'vitest';
import { addObservation, calibrationSummary, emptyCalibration, haversineMeters, type LatLon } from '@transit/engine';
import type { PositionFix } from '../src/navigation';
import { startWalkWatch, updateWalkWatch, type WalkWatch, type WatchOutcome } from '../src/walkRecorder';

const LAT = -33.884;
const M_PER_DEG_LON = 111_320 * Math.cos((LAT * Math.PI) / 180);
/** A point `m` metres east of the start. */
const east = (m: number): LatLon => ({ lat: LAT, lon: 151.206 + m / M_PER_DEG_LON });
const FROM = east(0);
const TO = east(1000);

/** Fixes of someone walking east at `speed` m/s from `t0`, one every `every` seconds, `n` of them. */
function fixes(speed: number, every = 10, n = 140, t0 = 0, extra: Partial<PositionFix> = {}): PositionFix[] {
  return Array.from({ length: n }, (_, i) => ({ ...east(Math.min(1000, speed * i * every)), timeSec: t0 + i * every, accuracyM: 8, ...extra }));
}

function run(watch: WalkWatch, list: PositionFix[]): { watch: WalkWatch; outcome?: WatchOutcome } {
  let w = watch;
  for (const f of list) {
    const u = updateWalkWatch(w, f);
    w = u.watch;
    if (u.outcome) return { watch: w, outcome: u.outcome };
  }
  return { watch: w };
}

describe('walkRecorder', () => {
  it('times a clean walk from start to finish, correcting for the start and end areas', () => {
    const speed = 1.25; // 1000 m takes 800 s
    const { outcome } = run(startWalkWatch(FROM, TO, 900), fixes(speed));
    expect(outcome?.reason).toBeUndefined();
    const obs = outcome!.observation!;
    expect(obs.plannedSec).toBe(900);
    expect(haversineMeters(FROM, TO)).toBeCloseTo(obs.straightM, 5);
    expect(Math.abs(obs.actualSec - 800)).toBeLessThanOrEqual(25);
  });

  it('does not start until a fix is near the start, and does nothing if one never is', () => {
    const away = fixes(1.25, 10, 140, 0).map((f) => ({ ...east(300 + (f.lon - FROM.lon) * M_PER_DEG_LON), timeSec: f.timeSec, accuracyM: 8 }));
    const r = run(startWalkWatch(FROM, TO, 900), away.filter((f) => haversineMeters(f, FROM) > 100));
    expect(r.watch.started).toBeUndefined();
    expect(r.outcome).toBeUndefined();
  });

  it('gives up with a reason when position is lost for too long mid-walk', () => {
    const list = fixes(1.25).slice(0, 20);
    const later = { ...list[19]!, timeSec: list[19]!.timeSec + 200 };
    const { outcome } = run(startWalkWatch(FROM, TO, 900), [...list, later]);
    expect(outcome?.observation).toBeUndefined();
    expect(outcome?.reason).toContain('lost');
  });

  it('ignores inaccurate fixes when starting and finishing', () => {
    const w0 = startWalkWatch(FROM, TO, 900);
    const sloppyStart = updateWalkWatch(w0, { ...FROM, timeSec: 0, accuracyM: 120 });
    expect(sloppyStart.watch.started).toBeUndefined();
    const started = updateWalkWatch(w0, { ...FROM, timeSec: 5, accuracyM: 10 }).watch;
    const sloppyEnd = updateWalkWatch(started, { ...TO, timeSec: 60, accuracyM: 120 });
    expect(sloppyEnd.outcome).toBeUndefined();
  });

  it('stops watching after the walk ends', () => {
    const { watch, outcome } = run(startWalkWatch(FROM, TO, 900), fixes(1.25));
    expect(outcome).toBeDefined();
    const after = updateWalkWatch(watch, { ...TO, timeSec: 5000, accuracyM: 5 });
    expect(after.outcome).toBeUndefined();
    expect(after.watch).toBe(watch);
  });

  it('refuses a walk whose clock goes backwards', () => {
    const w = updateWalkWatch(startWalkWatch(FROM, TO, 900), { ...FROM, timeSec: 100, accuracyM: 5 }).watch;
    const { outcome } = updateWalkWatch(w, { ...east(50), timeSec: 90, accuracyM: 5 });
    expect(outcome?.reason).toContain('backwards');
  });

  it('refuses a walk too short to time inside the start and end areas', () => {
    const near = east(80);
    const w = updateWalkWatch(startWalkWatch(FROM, near, 80), { ...east(38), timeSec: 10, accuracyM: 5 }).watch;
    const { outcome } = updateWalkWatch(w, { ...east(45), timeSec: 20, accuracyM: 5 });
    expect(outcome?.observation).toBeUndefined();
    expect(outcome?.reason).toContain('too short');
  });

  it('does not count time spent standing at the start as walking', () => {
    const standing = Array.from({ length: 31 }, (_, i) => ({ ...FROM, timeSec: i * 10, accuracyM: 8 })); // 300 s at the start
    const walking = fixes(1.25, 10, 140, 310); // then 800 s of walking
    const { outcome } = run(startWalkWatch(FROM, TO, 900), [...standing, ...walking]);
    expect(outcome?.reason).toBeUndefined();
    expect(Math.abs(outcome!.observation!.actualSec - 800)).toBeLessThanOrEqual(25);
  });

  it('is not given up on by a long quiet spell at the start, but is by one right after leaving it', () => {
    const w0 = updateWalkWatch(startWalkWatch(FROM, TO, 900), { ...FROM, timeSec: 0, accuracyM: 8 }).watch;
    const quiet = updateWalkWatch(w0, { ...FROM, timeSec: 600, accuracyM: 8 });
    expect(quiet.outcome).toBeUndefined();
    const left = updateWalkWatch(quiet.watch, { ...east(100), timeSec: 800, accuracyM: 8 });
    expect(left.outcome?.reason).toContain('lost');
  });

  it('feeds calibration: a slower pace than planned raises the personal factor, step by step', () => {
    let state = emptyCalibration();
    for (let day = 0; day < 15; day++) {
      const { outcome } = run(startWalkWatch(FROM, TO, 700), fixes(1000 / 910)); // really takes about 910 s against 700 planned
      const added = addObservation(state, outcome!.observation!);
      expect(added.accepted).toBe(true);
      state = added.state;
    }
    const s = calibrationSummary(state);
    expect(s.n).toBe(15);
    expect(s.factor).toBeGreaterThan(1.1);
    expect(s.factor).toBeLessThan(1.35);
  });
});
