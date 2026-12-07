import { haversineMeters } from './geo';
import type { LatLon, WalkEstimate } from './types';

/**
 * The engine asks a WalkEstimator for every walking segment (access, transfer, egress).
 * The baseline below is a simple rule. The personalised ML model will implement
 * the same interface later, so the search code never needs to change.
 */
export interface WalkEstimator {
  estimate(from: LatLon, to: LatLon): WalkEstimate;
}

export interface BaselineWalkOptions {
  /** Typical adult walking speed in metres per second. 1.3 m/s is about 4.7 km/h. */
  speedMps?: number;
  /** Multiplier from straight-line distance to a realistic path length. */
  circuity?: number;
  /** Multiplier applied to the expected time for the optimistic estimate. */
  optimisticFactor?: number;
  /** Multiplier applied to the expected time for the conservative estimate. */
  conservativeFactor?: number;
  /**
   * Extra seconds added to every walk of at least `fixedMinDistanceM`: crossings, stairs, lifts, finding
   * the platform. Default 0. Not added to a walk that is effectively zero (standing at the stop).
   */
  fixedSec?: number;
  /** Straight-line distance below which no fixed time is added. Default 15 m. */
  fixedMinDistanceM?: number;
}

/**
 * Walking settings tuned against the TfNSW Trip Planner (45 journeys, 3 Dec 2026): its walk times were
 * about 1.25 x our baseline plus about 2 minutes. 1.04 m/s with a 100 s fixed extra reproduced that and
 * gave the best arrival-time agreement. Used by TransitEngine unless it is given another estimator.
 */
export const TUNED_WALK_OPTIONS: BaselineWalkOptions = { speedMps: 1.04, fixedSec: 100 };

/**
 * Walking between stops when changing vehicle: same speed, half the fixed extra (second tuning round, 45
 * journeys: 36 within 5 min against 33 with the full extra). TfNSW catches 3 to 4 minute changes over 40 to
 * 100 m that the full extra rejected.
 */
export const TUNED_TRANSFER_WALK_OPTIONS: BaselineWalkOptions = { speedMps: 1.04, fixedSec: 50 };

/**
 * Straight-line distance, inflated by a circuity factor, divided by a constant speed.
 * Deliberately simple. It reports low confidence because it ignores terrain,
 * crossings, stairs and the individual user.
 */
export class BaselineWalkEstimator implements WalkEstimator {
  private readonly speedMps: number;
  private readonly circuity: number;
  private readonly optimisticFactor: number;
  private readonly conservativeFactor: number;
  private readonly fixedSec: number;
  private readonly fixedMinDistanceM: number;

  constructor(options: BaselineWalkOptions = {}) {
    this.speedMps = options.speedMps ?? 1.3;
    this.circuity = options.circuity ?? 1.3;
    this.optimisticFactor = options.optimisticFactor ?? 0.9;
    this.conservativeFactor = options.conservativeFactor ?? 1.3;
    this.fixedSec = options.fixedSec ?? 0;
    this.fixedMinDistanceM = options.fixedMinDistanceM ?? 15;
  }

  estimate(from: LatLon, to: LatLon): WalkEstimate {
    const straightM = haversineMeters(from, to);
    const pathM = straightM * this.circuity;
    const extra = straightM >= this.fixedMinDistanceM ? this.fixedSec : 0;
    const expectedSec = Math.round(pathM / this.speedMps) + extra;
    return {
      distanceM: Math.round(pathM),
      optimisticSec: Math.round(expectedSec * this.optimisticFactor),
      expectedSec,
      conservativeSec: Math.round(expectedSec * this.conservativeFactor),
      confidence: 0.3,
    };
  }
}
