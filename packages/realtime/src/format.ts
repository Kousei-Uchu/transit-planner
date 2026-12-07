import type { Journey, TransitLeg } from '@transit/engine';

/** "on time" within 30 s, otherwise whole minutes. Positive is late. */
export function formatDelay(delaySec: number): string {
  const minutes = Math.round(Math.abs(delaySec) / 60);
  if (minutes === 0) return 'on time';
  return delaySec > 0 ? `${minutes} min late` : `${minutes} min early`;
}

/** One line for a leg, or undefined when there is nothing live to say. */
export function legLiveNote(leg: TransitLeg): string | undefined {
  const live = leg.live;
  if (!live) return undefined;
  if (live.cancelled) return 'Cancelled';
  if (live.boardingSkipped) return 'Will not stop where you board';
  if (live.alightingSkipped) return 'Will not stop where you get off';
  return `${formatDelay(live.departDelaySec)}${live.estimated ? ' (estimated)' : ''}`;
}

/** One line for a whole journey, or undefined when no live data was applied. */
export function journeyLiveNote(journey: Journey): string | undefined {
  const live = journey.live;
  if (!live) return undefined;
  if (live.coverage === 'none') return 'No live data for this trip yet. Showing the timetable.';
  if (live.anyCancelled) return 'A service on this journey is cancelled.';
  if (live.connections.some((c) => c.level === 'missed')) return 'You would miss a connection at current times.';
  if (live.connections.some((c) => c.level === 'tight')) return 'A connection is tight at current times.';
  const partial = live.coverage === 'partial' ? ' (some services have no live data)' : '';
  return `Arriving ${formatDelay(live.arriveDelaySec)}${partial}`;
}

/** How loudly to show the journey's live note: nothing live, plain information, a warning, or a problem. */
export function journeyLiveSeverity(journey: Journey): 'none' | 'info' | 'warn' | 'bad' {
  const live = journey.live;
  if (!live || live.coverage === 'none') return 'none';
  if (live.anyCancelled || live.connections.some((c) => c.level === 'missed')) return 'bad';
  if (live.connections.some((c) => c.level === 'tight') || live.arriveDelaySec >= 300) return 'warn';
  return 'info';
}

/** What went wrong, in one sentence, or undefined when the journey has no disruption. */
export function disruptionNote(journey: Journey): string | undefined {
  const disruption = journey.live?.disruption;
  if (!disruption) return undefined;
  const leg = journey.legs[disruption.legIndex];
  const service = leg && leg.kind === 'transit' ? `${leg.routeShortName || leg.mode} from ${leg.from.name}` : 'a service';
  switch (disruption.kind) {
    case 'cancelled':
      return `The ${service} is cancelled.`;
    case 'skipped':
      return `The ${service} will skip a stop you need.`;
    default:
      return `You would miss the ${service}.`;
  }
}
