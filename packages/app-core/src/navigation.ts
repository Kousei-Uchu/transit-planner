import { haversineMeters, type Journey, type LatLon, type Leg, type Place, type TransitLeg, type WalkLeg } from '@transit/engine';
import { formatClock, formatDuration } from './time';

/**
 * Live navigation core (M5). Pure functions only: no GPS, timers or UI here, so the web app and the iPhone app can share
 * it and every decision can be unit tested. The caller passes the current journey (with live data applied when there
 * is any), the latest position fix and the time, and gets back where the traveller is in the journey, what to do next,
 * whether a connection is at risk, and whether it is time to plan again.
 *
 * All times are seconds since the service-day midnight, the same clock the planner uses.
 */

/** One position reading. `timeSec` is the service-day clock, so the caller converts the device time once. */
export interface PositionFix extends LatLon {
  /** Horizontal accuracy in metres as reported by the device. Missing means "unknown", treated as a typical 30 m. */
  accuracyM?: number;
  timeSec: number;
}

export interface NavOptions {
  /** Walking speed used to project arrival at the next boarding stop when the leg gives no usable speed (m/s). Default 1.2. */
  walkSpeedMps?: number;
  /** Seconds before a departure that the traveller must be at the stop. Default 30. */
  boardBufferSec?: number;
  /** Slack under this many seconds counts as a tight connection. Default 120. */
  tightSlackSec?: number;
  /** Seconds after a live departure at which still standing at the stop means the vehicle was missed. Default 90. */
  missedGraceSec?: number;
  /** How much farther from a walk's end than its start counts as off route (metres). Default 300. */
  offRouteM?: number;
}

export type NavRisk = 'ok' | 'tight' | 'missed';

/** What the traveller is doing right now. */
export type NavStage =
  | { kind: 'before'; secondsToDeparture: number }
  | { kind: 'walking'; legIndex: number; remainingM: number; target: Place }
  | { kind: 'waiting'; legIndex: number; stop: Place; distanceM: number; departSec: number; missedVehicle: boolean }
  | { kind: 'onboard'; legIndex: number; nextStop: Place; atStop: boolean; stopsRemaining: number; alightSec: number; alightingSkipped: boolean }
  | { kind: 'arrived' }
  | { kind: 'off-route'; legIndex: number; distanceToTargetM: number };

export type ReplanReason = 'cancelled' | 'disrupted' | 'missed-vehicle' | 'will-miss-connection' | 'off-route';

/** Where and when to plan the rest of the journey again. */
export interface NavReplan {
  reason: ReplanReason;
  from: LatLon & { name?: string };
  /** Earliest time the traveller can leave `from`, seconds since the service-day midnight. */
  readyAtSec: number;
}

export interface NavState {
  stage: NavStage;
  /** Connection to the next vehicle under the traveller's real position. Absent when there is no next vehicle to catch. */
  risk?: { level: NavRisk; slackSec: number; legIndex: number };
  /** Projected arrival at the destination from the live timetable (the last leg's end). */
  etaSec: number;
  /** Set when the journey as planned can no longer be followed. */
  replan?: NavReplan;
}

interface Slot {
  start: number;
  end: number;
}

const DEFAULTS: Required<NavOptions> = { walkSpeedMps: 1.2, boardBufferSec: 30, tightSlackSec: 120, missedGraceSec: 90, offRouteM: 300 };

/** Live times when present, else scheduled. */
function transitTimes(leg: TransitLeg): Slot {
  return { start: leg.live?.departSec ?? leg.departSec, end: leg.live?.arriveSec ?? leg.arriveSec };
}

/**
 * When each leg really happens. A transit leg uses its live times. A walk keeps its planned duration but cannot begin
 * before the previous leg ends, so a late train pushes the walk after it later too.
 */
export function legTimeline(journey: Journey): Slot[] {
  const slots: Slot[] = [];
  let prevEnd = -Infinity;
  for (const leg of journey.legs) {
    if (leg.kind === 'transit') {
      slots.push(transitTimes(leg));
    } else {
      const duration = Math.max(0, leg.arriveSec - leg.departSec);
      const start = Math.max(leg.departSec, prevEnd);
      slots.push({ start, end: start + duration });
    }
    prevEnd = slots[slots.length - 1]!.end;
  }
  return slots;
}

/** How close counts as "at" a place: the reported accuracy (limited to 30..200 m) plus a margin for the stop's size. */
function nearRadius(fix: PositionFix): number {
  return Math.min(200, Math.max(30, fix.accuracyM ?? 30)) + 60;
}

/** Walking speed for the rest of a walk leg, from its own plan when sensible. */
function legSpeed(leg: WalkLeg, fallback: number): number {
  const duration = leg.arriveSec - leg.departSec;
  if (duration <= 0 || leg.distanceM <= 0) return fallback;
  return Math.min(2.0, Math.max(0.8, leg.distanceM / duration));
}

function riskLevel(slackSec: number, tightSlackSec: number): NavRisk {
  return slackSec < 0 ? 'missed' : slackSec < tightSlackSec ? 'tight' : 'ok';
}

/** Index of the stop the vehicle is at or heading for, from the position and how far through the leg the time says it is. */
function locateOnboard(leg: TransitLeg, slot: Slot, fix: PositionFix, radius: number): { nextIndex: number; atStop: boolean } {
  const n = leg.stops.length;
  const span = Math.max(1, slot.end - slot.start);
  const fraction = Math.min(1, Math.max(0, (fix.timeSec - slot.start) / span));
  const byTime = Math.round(fraction * (n - 1));
  // Only look near the time estimate, because lines can loop back past the same area.
  let best = Math.min(n - 1, Math.max(0, byTime));
  let bestDist = Infinity;
  for (let i = Math.max(0, byTime - 2); i <= Math.min(n - 1, byTime + 2); i++) {
    const d = haversineMeters(fix, leg.stops[i]!);
    if (d < bestDist) { best = i; bestDist = d; }
  }
  if (bestDist <= radius) return { nextIndex: best, atStop: true };
  // Between stops: heading for the nearest one unless the clock says the vehicle is already past it.
  return { nextIndex: Math.min(n - 1, byTime > best ? best + 1 : best), atStop: false };
}

/**
 * Works out where the traveller is in the journey and what needs attention.
 *
 * Decisions, in order:
 *  1. A cancelled or disrupted journey (live data) asks for a re-plan from the disruption point.
 *  2. The leg in progress is chosen by the live clock, then the position refines it.
 *  3. Standing at the boarding stop well after the live departure means the vehicle was missed.
 *  4. Walking toward a boarding stop projects the arrival and compares it with the departure.
 *  5. Walking away from where the walk ends asks for a re-plan from here.
 */
export function trackJourney(journey: Journey, fix: PositionFix, options: NavOptions = {}): NavState {
  const opt = { ...DEFAULTS, ...options };
  const legs = journey.legs;
  const slots = legTimeline(journey);
  const now = fix.timeSec;
  const radius = nearRadius(fix);
  const last = slots[slots.length - 1];
  const etaSec = last ? last.end : journey.arriveSec;
  const fromHere = (name?: string): LatLon & { name?: string } => ({ lat: fix.lat, lon: fix.lon, ...(name ? { name } : {}) });

  if (legs.length === 0 || !last) return { stage: { kind: 'arrived' }, etaSec };

  // 1. What live data already says about the journey as a whole.
  const disruption = journey.live?.disruption;
  const liveReplan: NavReplan | undefined = disruption
    ? { reason: disruption.kind === 'cancelled' ? 'cancelled' : 'disrupted', from: { lat: disruption.from.lat, lon: disruption.from.lon, name: disruption.from.name }, readyAtSec: disruption.readyAtSec }
    : undefined;

  // 2. Which leg is in progress by the clock: the last one that has started.
  let current = -1;
  for (let i = 0; i < slots.length; i++) if (slots[i]!.start <= now) current = i;

  // A replan found here wins over the one live data asked for, because it reflects where the traveller actually is.
  const finish = (state: Omit<NavState, 'etaSec'>): NavState => {
    const replan = state.replan ?? liveReplan;
    return { ...state, etaSec, ...(replan ? { replan } : {}) };
  };

  // Heading for (or standing at) the stop where transit leg `index` starts.
  const toBoarding = (index: number): NavState => {
    const next = legs[index] as TransitLeg;
    const slot = slots[index]!;
    const distanceM = haversineMeters(fix, next.from);
    const arriveSec = now + distanceM / opt.walkSpeedMps;
    const slackSec = Math.round(slot.start - opt.boardBufferSec - arriveSec);
    const level = riskLevel(slackSec, opt.tightSlackSec);
    return finish({
      stage: { kind: 'waiting', legIndex: index, stop: next.from, distanceM, departSec: slot.start, missedVehicle: false },
      risk: { level, slackSec, legIndex: index },
      ...(level === 'missed'
        ? { replan: { reason: 'will-miss-connection' as const, from: { lat: next.from.lat, lon: next.from.lon, name: next.from.name }, readyAtSec: Math.ceil(arriveSec) } }
        : {}),
    });
  };

  // Before the first leg starts.
  if (current === -1) {
    const first = legs[0]!;
    if (first.kind === 'transit') return toBoarding(0);
    return finish({ stage: { kind: 'before', secondsToDeparture: slots[0]!.start - now } });
  }

  const leg: Leg = legs[current]!;
  const slot = slots[current]!;
  const isLast = current === legs.length - 1;
  const inProgress = now < slot.end;

  // The leg has finished by the clock.
  if (!inProgress) {
    if (isLast) {
      const distanceToTargetM = haversineMeters(fix, leg.to);
      return distanceToTargetM <= Math.max(radius, 400)
        ? finish({ stage: { kind: 'arrived' } })
        : finish({ stage: { kind: 'off-route', legIndex: current, distanceToTargetM }, replan: { reason: 'off-route', from: fromHere(), readyAtSec: now } });
    }
    // Between legs: the next one has not started, so the traveller should be heading to or waiting at its start.
    const next = legs[current + 1]!;
    if (next.kind === 'transit') return toBoarding(current + 1);
    return finish({ stage: { kind: 'walking', legIndex: current + 1, remainingM: next.distanceM, target: next.to } });
  }

  // The leg is in progress.
  if (leg.kind === 'walk') {
    const remainingM = haversineMeters(fix, leg.to);
    const startToEndM = haversineMeters(leg.from, leg.to);
    // 5. Much farther from the end than the walk's own start: wrong way.
    if (remainingM > startToEndM + opt.offRouteM && remainingM > radius) {
      return finish({ stage: { kind: 'off-route', legIndex: current, distanceToTargetM: remainingM }, replan: { reason: 'off-route', from: fromHere(), readyAtSec: now } });
    }
    const stage: NavStage = { kind: 'walking', legIndex: current, remainingM, target: leg.to };
    const next = legs[current + 1];
    if (next && next.kind === 'transit') {
      // 4. Project the walk's end against the next departure.
      const arriveSec = now + remainingM / legSpeed(leg, opt.walkSpeedMps);
      const slackSec = Math.round(slots[current + 1]!.start - opt.boardBufferSec - arriveSec);
      const level = riskLevel(slackSec, opt.tightSlackSec);
      const risk = { level, slackSec, legIndex: current + 1 };
      return finish(level === 'missed'
        ? { stage, risk, replan: { reason: 'will-miss-connection', from: { lat: next.from.lat, lon: next.from.lon, name: next.from.name }, readyAtSec: Math.ceil(arriveSec) } }
        : { stage, risk });
    }
    return finish({ stage });
  }

  // Transit leg in progress.
  const distanceToBoardM = haversineMeters(fix, leg.from);
  // 3. Still at the boarding stop after the vehicle left: it was missed.
  if (now > slot.start + opt.missedGraceSec && distanceToBoardM <= radius && !leg.live?.cancelled) {
    return finish({
      stage: { kind: 'waiting', legIndex: current, stop: leg.from, distanceM: distanceToBoardM, departSec: slot.start, missedVehicle: true },
      replan: { reason: 'missed-vehicle', from: fromHere(leg.from.name), readyAtSec: now },
    });
  }
  const { nextIndex, atStop } = locateOnboard(leg, slot, fix, radius);
  // The next change, judged on live times: the vehicle's live arrival plus any walk between, against the next live departure.
  const changeIndex = legs[current + 1]?.kind === 'transit' ? current + 1 : legs[current + 2]?.kind === 'transit' ? current + 2 : -1;
  let risk: NavState['risk'];
  if (changeIndex !== -1) {
    const readySec = changeIndex === current + 2 ? slots[current + 1]!.end : slot.end;
    const slackSec = Math.round(slots[changeIndex]!.start - opt.boardBufferSec - readySec);
    risk = { level: riskLevel(slackSec, opt.tightSlackSec), slackSec, legIndex: changeIndex };
  }
  const changeFrom = changeIndex === -1 ? undefined : (legs[changeIndex] as TransitLeg).from;
  return finish({
    stage: {
      kind: 'onboard',
      legIndex: current,
      nextStop: leg.stops[nextIndex] ?? leg.to,
      atStop,
      stopsRemaining: Math.max(0, leg.stops.length - 1 - nextIndex),
      alightSec: slot.end,
      alightingSkipped: !!leg.live?.alightingSkipped,
    },
    ...(risk ? { risk } : {}),
    // Plan again from the stop where the missed vehicle would have been boarded, at the time the traveller can be there.
    ...(risk && risk.level === 'missed' && changeFrom
      ? { replan: { reason: 'will-miss-connection' as const, from: { lat: changeFrom.lat, lon: changeFrom.lon, name: changeFrom.name }, readyAtSec: Math.ceil(slots[risk.legIndex]!.start - opt.boardBufferSec - risk.slackSec) } }
      : {}),
  });
}

/** One plain-language line for the current state, for a banner or a spoken prompt. */
export function describeNav(state: NavState, journey: Journey): string {
  const { stage, risk } = state;
  const route = (i: number): string => {
    const leg = journey.legs[i];
    return leg && leg.kind === 'transit' ? leg.routeShortName : '';
  };
  const warn = risk?.level === 'missed' ? ' You are likely to miss it.' : risk?.level === 'tight' ? ' It is a tight connection.' : '';
  switch (stage.kind) {
    case 'before':
      return `Leave in ${formatDuration(stage.secondsToDeparture)}.`;
    case 'walking':
      return `Walk ${Math.round(stage.remainingM / 10) * 10} m to ${stage.target.name}.${warn}`;
    case 'waiting':
      return stage.missedVehicle
        ? `The ${route(stage.legIndex)} from ${stage.stop.name} has left. Planning another way.`
        : `Board the ${route(stage.legIndex)} at ${stage.stop.name} at ${formatClock(stage.departSec)}.${warn}`;
    case 'onboard':
      return stage.alightingSkipped
        ? `This service does not stop at the planned stop. Next stop: ${stage.nextStop.name}.`
        : `${stage.atStop ? 'At' : 'Next stop:'} ${stage.nextStop.name}. ${stage.stopsRemaining === 0 ? 'Get off here' : `${stage.stopsRemaining} more stop${stage.stopsRemaining === 1 ? '' : 's'} after`}, due ${formatClock(stage.alightSec)}.${warn}`;
    case 'arrived':
      return 'You have arrived.';
    case 'off-route':
      return `You are ${Math.round(stage.distanceToTargetM / 10) * 10} m from where this leg ends. Planning another way.`;
  }
}
