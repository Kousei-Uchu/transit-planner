import { haversineMeters, type CalibrationSummary, type Journey, type WalkEstimator } from '@transit/engine';
import type { PositionFix } from './navigation';
import { startWalkWatch, updateWalkWatch, type WalkWatch, type WatchOutcome } from './walkRecorder';

/**
 * The parts of M7 that sit between the screen and the maths (docs/walking-prediction.md sections 3 and 5): the switch,
 * a plain description of the learned pace, and watching the walking legs of a journey that is being followed.
 * Pure TypeScript. The screen owns the GPS, the storage and the switch's place on the page.
 */

export interface WalkLearningSettings {
  /** Whether walks are timed and learned from while a journey is followed. Off until the traveller turns it on. */
  learn: boolean;
}

export const DEFAULT_WALK_LEARNING: WalkLearningSettings = { learn: false };

/** Reads settings back from storage. Anything unusable gives the default (learning off). */
export function parseWalkLearningSettings(value: unknown): WalkLearningSettings {
  if (typeof value === 'object' && value !== null && (value as { learn?: unknown }).learn === true) return { learn: true };
  return { ...DEFAULT_WALK_LEARNING };
}

/** One plain sentence about the learned pace, for the screen. */
export function describePace(summary: CalibrationSummary): string {
  if (summary.n === 0) return 'No walks learned yet, so walking times are the standard estimate.';
  const walks = `${summary.n} walk${summary.n === 1 ? '' : 's'}`;
  const pct = Math.round(Math.abs(summary.factor - 1) * 100);
  if (pct < 3) return `Your pace matches the standard estimate (from ${walks}).`;
  return `You walk about ${pct}% ${summary.factor > 1 ? 'slower' : 'faster'} than the standard estimate (from ${walks}).`;
}

/** The two estimators a walk's planned time is taken from: the ones directly under the personal pace (see `personalisedWalking`). */
export interface ReferenceWalking {
  referenceWalk: WalkEstimator;
  referenceTransferWalk: WalkEstimator;
}

/** Walks shorter than this (straight line, metres) are not watched: the start and end areas would swallow them. */
export const MIN_WATCHED_WALK_M = 100;

/**
 * One watch per walking leg worth timing. A walk at the start or end of the journey is an access or egress walk and a
 * walk between two vehicles is a transfer, the same split the engine uses, so the planned time comes from the matching
 * reference estimator. Never from the leg's own times, which already include the personal pace.
 */
export function startJourneyWatches(journey: Journey, reference: ReferenceWalking): WalkWatch[] {
  const watches: WalkWatch[] = [];
  const last = journey.legs.length - 1;
  journey.legs.forEach((leg, i) => {
    if (leg.kind !== 'walk') return;
    if (haversineMeters(leg.from, leg.to) < MIN_WATCHED_WALK_M) return;
    const estimator = i === 0 || i === last ? reference.referenceWalk : reference.referenceTransferWalk;
    watches.push(startWalkWatch(leg.from, leg.to, estimator.estimate(leg.from, leg.to).expectedSec));
  });
  return watches;
}

export interface WatchesUpdate {
  watches: WalkWatch[];
  /** Outcomes that ended on this fix, in leg order. */
  outcomes: WatchOutcome[];
}

/** Gives one fix to every watch that is still running. Finished watches are kept so they are not started again. */
export function feedJourneyWatches(watches: readonly WalkWatch[], fix: PositionFix): WatchesUpdate {
  const outcomes: WatchOutcome[] = [];
  const next = watches.map((w) => {
    const u = updateWalkWatch(w, fix);
    if (u.outcome) outcomes.push(u.outcome);
    return u.watch;
  });
  return { watches: next, outcomes };
}
