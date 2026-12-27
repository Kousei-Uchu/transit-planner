import { haversineMeters, type LatLon, type WalkObservation } from '@transit/engine';
import type { PositionFix } from './navigation';

/**
 * Times one walk from position fixes, so personal calibration (docs/walking-prediction.md) can learn from it.
 * Pure functions, like the rest of the navigation core: the caller owns the GPS and storage, passes each fix in,
 * and gets back the new state and, when the walk ends, an observation or the reason there is none.
 *
 * It is deliberately careful. A walk is only used when it was seen from start to finish without gaps and with
 * decent accuracy, because a wrong observation teaches the model the wrong pace. Most walks that are not clean are
 * simply dropped, which costs a little data and nothing else.
 *
 * Timing begins from the last accurate fix inside the start area before the person leaves it, not the first, because
 * people often stand at the start (waiting, finishing a conversation) and that is not walking.
 *
 * The clock only has to be consistent from one fix to the next (`timeSec` of `PositionFix`).
 */

export interface WalkWatchOptions {
  /** A fix this close to the walk's start begins the timing. Default 40 m. */
  startRadiusM?: number;
  /** A fix this close to the walk's end finishes it. Default 40 m. */
  endRadiusM?: number;
  /** Fixes worse than this accuracy are ignored for starting and finishing. Default 50 m. */
  maxAccuracyM?: number;
  /** More seconds than this between two fixes means the walk was not followed, and the watch gives up. Default 90. */
  maxGapSec?: number;
  /** The walk must cover at least this share of the straight line between the start and the end, once the start and end zones are taken off. Default 0.6. */
  minCoveredShare?: number;
}

const DEFAULTS: Required<WalkWatchOptions> = { startRadiusM: 40, endRadiusM: 40, maxAccuracyM: 50, maxGapSec: 90, minCoveredShare: 0.6 };

export interface WalkWatch {
  from: LatLon;
  to: LatLon;
  /** What the baseline estimator expected for this walk, in seconds. Never a personalised figure (see walkmodel.ts). */
  baselineSec: number;
  straightM: number;
  options: Required<WalkWatchOptions>;
  /**
   * Set once a clean fix near the start was seen. While the person is still in the start area (`departed` false) this
   * follows their latest fix there, so time spent waiting or standing at the start is not counted as walking.
   */
  started?: { timeSec: number; offsetM: number; departed: boolean };
  lastFixSec?: number;
  /** Set when the watch is over, so later fixes change nothing. */
  finished: boolean;
}

export interface WatchOutcome {
  /** The walk to learn from. Present only when it was clean. */
  observation?: WalkObservation;
  /** Plain-language reason there is no observation. Present only when the walk ended without one. */
  reason?: string;
}

export interface WatchUpdate {
  watch: WalkWatch;
  /** Set once, on the fix that ends the watch. */
  outcome?: WatchOutcome;
}

export function startWalkWatch(from: LatLon, to: LatLon, baselineSec: number, options: WalkWatchOptions = {}): WalkWatch {
  return { from, to, baselineSec, straightM: haversineMeters(from, to), options: { ...DEFAULTS, ...options }, finished: false };
}

/** Feed the next fix. Returns the new state; the old one is not changed. */
export function updateWalkWatch(watch: WalkWatch, fix: PositionFix): WatchUpdate {
  if (watch.finished) return { watch };
  const o = watch.options;
  const end = (reason: string): WatchUpdate => ({ watch: { ...watch, finished: true }, outcome: { reason } });
  const stop = (outcome: WatchOutcome): WatchUpdate => ({ watch: { ...watch, lastFixSec: fix.timeSec, finished: true }, outcome });
  if (watch.lastFixSec !== undefined && fix.timeSec < watch.lastFixSec) return end('The clock went backwards, so the walk was not timed.');
  const goodFix = (fix.accuracyM ?? 30) <= o.maxAccuracyM;
  const next: WalkWatch = { ...watch, lastFixSec: fix.timeSec };

  if (!watch.started) {
    if (goodFix) {
      const offsetM = haversineMeters(fix, watch.from);
      if (offsetM <= o.startRadiusM) return { watch: { ...next, started: { timeSec: fix.timeSec, offsetM, departed: false } } };
    }
    return { watch: next };
  }

  let started = watch.started;
  if (!started.departed) {
    const leaving = goodFix && haversineMeters(fix, watch.from) > o.startRadiusM;
    if (!leaving) {
      // Still in the start area (or a poor fix): follow the latest good fix there. Standing still with no position
      // updates is normal (browsers only report a change), so a long gap here is not a problem.
      if (goodFix) return { watch: { ...next, started: { timeSec: fix.timeSec, offsetM: haversineMeters(fix, watch.from), departed: false } } };
      return { watch: next };
    }
    started = { ...started, departed: true };
  }
  // The person has left the start area. From here a long gap means the walk was not followed.
  if (watch.lastFixSec !== undefined && fix.timeSec - watch.lastFixSec > o.maxGapSec) {
    return end('Position was lost for too long during the walk, so it was not timed.');
  }
  const moved: WalkWatch = { ...next, started };

  if (goodFix) {
    const endOffsetM = haversineMeters(fix, watch.to);
    if (endOffsetM <= o.endRadiusM) {
      const elapsedSec = fix.timeSec - started.timeSec;
      // The timing began up to `startRadiusM` after the true start and stopped up to `endRadiusM` before the true end.
      // Scale it up to the whole straight line so a loose radius does not make every walk look quicker than it was.
      const covered = watch.straightM - started.offsetM - endOffsetM;
      if (elapsedSec <= 0) return stop({ reason: 'The walk took no time.' });
      if (covered < o.minCoveredShare * watch.straightM) {
        return stop({ reason: 'The walk was too short, compared with the start and end areas, to time.' });
      }
      const actualSec = Math.round(elapsedSec * (watch.straightM / covered));
      return { watch: { ...moved, finished: true }, outcome: { observation: { straightM: watch.straightM, plannedSec: watch.baselineSec, actualSec } } };
    }
  }
  return { watch: moved };
}
