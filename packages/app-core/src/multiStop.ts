import type { Journey, MultiStopPlan, MultiStopProblem, MultiStopRequest, MultiStopResult, StopRequest } from '@transit/engine';
import type { PlaceHit } from './places';
import { formatClock, formatDuration, parseClock } from './time';

/**
 * Form logic for the multi-stop screen (M8, docs/multi-stop.md). Pure functions, shared by the web and iPhone apps:
 * turn what the person typed into a `MultiStopRequest`, and turn a `MultiStopResult` into plain rows to show.
 * Nothing here plans anything; `planMultiStop` in the engine does that.
 *
 * Decisions this follows (docs/open-questions.md, Q29 to Q31):
 * - The order is as typed unless the person switches on "best order" (Q29, answered "as typed").
 * - A stop can have a stay time and a "must arrive by" time, so "be at X by 9:00, stay 30 minutes, then get to Y
 *   as soon as possible" is one list of two stops.
 * - Exact best-order search is limited to a few stops until it has been timed on an iPhone 11 (Q31).
 */

/** Exact best-order search is limited to this many stops until measured on the iPhone 11 (Q31; 4 stops took 1.8 s, 5 took 5.8 s). */
export const EXACT_UP_TO_DEFAULT = 4;
/** The most stops the form accepts. The engine's own limit is 25 (`MAX_STOPS`). */
export const MAX_FORM_STOPS = 25;
/** The longest stay the form accepts, in minutes (one day). */
export const MAX_STAY_MIN = 1440;

/** One row of the form. Times are typed as HH:MM and the stay as whole minutes; blank means "not set". */
export interface StopDraft {
  /** Stable key for lists; not sent to the planner. */
  id: string;
  place: PlaceHit | null;
  /** Minutes to spend there. Blank means 0. */
  stayMin: string;
  /** Must be reached by this clock time (HH:MM). Blank means no deadline. */
  arriveBy: string;
  /** Not ready, or not open, before this clock time (HH:MM). Blank means no limit. */
  openFrom: string;
}

export interface TripDraft {
  origin: PlaceHit | null;
  /** YYYY-MM-DD, Sydney local date. */
  date: string;
  /** HH:MM leave time. */
  leaveAt: string;
  stops: StopDraft[];
  /** Where it ends: at the last stop, or back where it started. */
  end: 'last' | 'origin';
  /** Off by default: stops never move unless the person asks (Q29). */
  bestOrder: boolean;
}

export function newStopDraft(id: string): StopDraft {
  return { id, place: null, stayMin: '', arriveBy: '', openFrom: '' };
}

export type BuildResult = { ok: true; request: MultiStopRequest } | { ok: false; errors: string[] };

const CLOCK = /^([01]?\d|2[0-3]):([0-5]\d)$/;

/** Whole minutes from a typed value. Blank is 0. Returns undefined for anything that is not a whole number in range. */
export function parseStayMin(text: string): number | undefined {
  const t = text.trim();
  if (t === '') return 0;
  if (!/^\d{1,4}$/.test(t)) return undefined;
  const n = Number(t);
  return n <= MAX_STAY_MIN ? n : undefined;
}

/** Seconds since midnight from a typed HH:MM, or undefined when blank. Returns NaN when it is not a valid time. */
function optionalClock(text: string): number | undefined {
  const t = text.trim();
  if (t === '') return undefined;
  return CLOCK.test(t) ? parseClock(t) : Number.NaN;
}

/** Name used in messages for the stop at `index` (0-based): its place name, or "stop 3". */
export function stopLabel(draft: Pick<TripDraft, 'stops'>, index: number): string {
  return draft.stops[index]?.place?.name ?? `stop ${index + 1}`;
}

/**
 * Check the form and build the planner's request. Every problem found is listed, in the order the person sees the
 * form, so they can fix them in one go. Nothing is guessed: a deadline earlier than the leave time is an error,
 * not "tomorrow".
 */
export function buildMultiStopRequest(draft: TripDraft): BuildResult {
  const errors: string[] = [];
  if (!draft.origin) errors.push('Choose where you start.');
  const leave = optionalClock(draft.leaveAt);
  if (leave === undefined || Number.isNaN(leave)) errors.push('Enter the time you leave as HH:MM.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.date)) errors.push('Choose a date.');
  if (draft.stops.length === 0) errors.push('Add at least one stop.');
  if (draft.stops.length > MAX_FORM_STOPS) errors.push(`Use at most ${MAX_FORM_STOPS} stops.`);

  const stops: StopRequest[] = [];
  draft.stops.forEach((s, i) => {
    const label = stopLabel(draft, i);
    if (!s.place) { errors.push(`Choose a place for stop ${i + 1}.`); return; }
    const stay = parseStayMin(s.stayMin);
    if (stay === undefined) errors.push(`The stay at ${label} must be a whole number of minutes, 0 to ${MAX_STAY_MIN}.`);
    const by = optionalClock(s.arriveBy);
    if (by !== undefined && Number.isNaN(by)) errors.push(`The arrive-by time for ${label} must be HH:MM.`);
    const from = optionalClock(s.openFrom);
    if (from !== undefined && Number.isNaN(from)) errors.push(`The "not before" time for ${label} must be HH:MM.`);
    if (leave !== undefined && !Number.isNaN(leave) && by !== undefined && !Number.isNaN(by) && by < leave) {
      errors.push(`${label}: arrive-by ${s.arriveBy.trim()} is before you leave at ${draft.leaveAt.trim()}.`);
    }
    if (by !== undefined && !Number.isNaN(by) && from !== undefined && !Number.isNaN(from) && by < from) {
      errors.push(`${label}: arrive-by ${s.arriveBy.trim()} is before "not before" ${s.openFrom.trim()}, so it can never be met.`);
    }
    const stop: StopRequest = { name: s.place.name, lat: s.place.lat, lon: s.place.lon, dwellSec: (stay ?? 0) * 60 };
    if (by !== undefined && !Number.isNaN(by)) stop.arriveBySec = by;
    if (from !== undefined && !Number.isNaN(from)) stop.notBeforeSec = from;
    stops.push(stop);
  });

  if (errors.length > 0 || !draft.origin || leave === undefined || Number.isNaN(leave)) return { ok: false, errors };
  const request: MultiStopRequest = {
    origin: { lat: draft.origin.lat, lon: draft.origin.lon, name: draft.origin.name },
    date: draft.date,
    departAt: leave,
    stops,
    order: draft.bestOrder ? 'free' : 'fixed',
    end: draft.end,
  };
  if (draft.bestOrder) request.exactUpTo = EXACT_UP_TO_DEFAULT;
  return { ok: true, request };
}

/** A plain sentence for a planner problem, naming the stop by its place name. */
export function describeProblem(problem: MultiStopProblem, stops: readonly Pick<StopRequest, 'name'>[]): string {
  const name = (i: number): string => stops[i]?.name ?? `stop ${i + 1}`;
  switch (problem.kind) {
    case 'no-stops': return 'Add at least one stop.';
    case 'too-many-stops': return `That is too many stops. The most is ${problem.max}.`;
    case 'bad-pins': return 'Only one stop can be first and only one can be last.';
    case 'unreachable': return `No way was found to get to ${name(problem.stopIndex)} from the previous place.`;
    case 'end-unreachable': return 'No way was found to get to the end of the trip from the last stop.';
    case 'deadline':
      return `You would reach ${name(problem.stopIndex)} at ${formatClock(problem.arriveSec)}, which is after your arrive-by time of ${formatClock(problem.arriveBySec)}. Leave earlier, or change the deadline or the stops before it.`;
    case 'no-order-works': return 'No order of these stops meets every arrive-by time. Leave earlier or relax a deadline.';
    case 'budget': return 'The search was stopped for taking too long before it found a complete plan. Try fewer stops.';
  }
}

/** "Already there", "Walk 6 min", or "Leave 08:12, 24 min, 1 change". */
export function hopText(journey: Journey): string {
  if (journey.legs.length === 0) return 'Already there';
  const hasTransit = journey.legs.some((l) => l.kind === 'transit');
  if (!hasTransit) return `Walk ${formatDuration(journey.durationSec)}`;
  const changes = journey.transfers === 0 ? 'no changes' : `${journey.transfers} change${journey.transfers === 1 ? '' : 's'}`;
  return `Leave ${formatClock(journey.departSec)}, ${formatDuration(journey.durationSec)}, ${changes}`;
}

/** One line of the result: a stop, or the final hop to the end place. */
export interface PlanRow {
  /** Index into the plan's visits, or undefined for the final hop to an end place. */
  visitIndex?: number;
  title: string;
  hop: string;
  /** "Arrive 08:40". */
  arrive: string;
  /** "Wait 12 min until 09:00" when the stop was not ready; empty otherwise. */
  wait: string;
  /** "Stay 30 min, leave 09:30" or "Leave 08:40" for no stay. */
  stay: string;
  /** "Deadline 09:00 met" when there was an arrive-by time. */
  deadline: string;
  /** The journey for this row, to show on the map. */
  journey: Journey;
}

export interface PlanView {
  /** "Done at 11:05 (2 h 20 min)". */
  finish: string;
  /** The stops in the order they are visited. */
  rows: PlanRow[];
  /** "Visiting in your order." or "Best order: ...". */
  orderNote: string;
  /** "This order is 12 min faster than yours." when best order beat the typed order; empty otherwise. */
  saving: string;
}

function rowsOf(plan: MultiStopPlan, endName: string | undefined): PlanRow[] {
  const rows: PlanRow[] = plan.visits.map((v, i) => ({
    visitIndex: i,
    title: v.stop.name ?? `Stop ${v.stopIndex + 1}`,
    hop: hopText(v.journey),
    arrive: `Arrive ${formatClock(v.arriveSec)}`,
    wait: v.waitSec > 0 ? `Wait ${formatDuration(v.waitSec)} until ${formatClock(v.arriveSec + v.waitSec)}` : '',
    stay: v.dwellSec > 0 ? `Stay ${formatDuration(v.dwellSec)}, leave ${formatClock(v.departSec)}` : `Leave ${formatClock(v.departSec)}`,
    deadline: v.stop.arriveBySec !== undefined ? `Arrive-by ${formatClock(v.stop.arriveBySec)} met` : '',
    journey: v.journey,
  }));
  if (plan.endJourney) {
    rows.push({
      title: endName ?? 'End',
      hop: hopText(plan.endJourney),
      arrive: `Arrive ${formatClock(plan.endJourney.arriveSec)}`,
      wait: '', stay: '', deadline: '',
      journey: plan.endJourney,
    });
  }
  return rows;
}

/** Turn a successful result into rows to show. Returns undefined when the result has no plan (see `describeProblem`). */
export function viewPlan(result: MultiStopResult, request: Pick<MultiStopRequest, 'order' | 'end' | 'origin'>): PlanView | undefined {
  const plan = result.plan;
  if (!result.ok || !plan) return undefined;
  const endName = request.end === 'origin' ? request.origin.name ?? 'Start' : undefined;
  const rows = rowsOf(plan, endName);
  const finish = `Done at ${formatClock(plan.finishSec)} (${formatDuration(plan.durationSec)} from ${formatClock(plan.startSec)})`;
  let orderNote = 'Visiting the stops in your order.';
  let saving = '';
  if (request.order === 'free') {
    const method = result.method === 'exact' ? 'checked every order' : 'tried many orders, not every one';
    const names = plan.order.map((i) => plan.visits.find((v) => v.stopIndex === i)?.stop.name ?? `stop ${i + 1}`).join(', then ');
    orderNote = `Best order (${method}): ${names}.`;
    if (result.savedSec !== undefined && result.savedSec > 0) saving = `This order finishes ${formatDuration(result.savedSec)} sooner than your order.`;
    else if (result.given) saving = 'Your order is already the quickest found, so nothing was moved.';
    else saving = 'Your order does not work with the arrive-by times, so it is not compared.';
  }
  if (result.budgetExhausted) orderNote += ' The search stopped early, so a better order may exist.';
  return { finish, rows, orderNote, saving };
}
