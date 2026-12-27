/**
 * Licence profiles and their limits (M10c; docs/road-navigation.md section 4). NSW only. The rules are dated data.
 * No road engine uses them yet. International licences are not researched, so there is no profile for them.
 * The licence is the traveller's own entry and is not checked.
 */
export type LicenceId = 'L' | 'P1' | 'P2' | 'full';

export interface LicenceRules {
  name: string;
  /** Never drive faster than this, whatever the sign says. */
  capKmh?: number;
  /** No phone use at all while driving, hands-free and speaker included. */
  phoneBan: boolean;
  /** Places this licence may not drive. Names only: the outlines still need a source. */
  bannedAreas: readonly string[];
  /** Conditions to remind of that do not change the route. */
  conditions: readonly string[];
}

export const NSW_RULES_CHECKED_ON = '2026-12-08';

export const NSW_LICENCES: Record<LicenceId, LicenceRules> = {
  L: {
    name: 'Learner',
    capKmh: 90,
    phoneBan: true,
    bannedAreas: ['Parramatta Park', 'Moore Park', 'Centennial Park'],
    conditions: ['A supervisor must sit beside you.', 'No towing.'],
  },
  P1: {
    name: 'Red P (P1)',
    capKmh: 90,
    phoneBan: true,
    bannedAreas: [],
    conditions: [
      'No high-performance vehicles.',
      'Only the transmission type of your test car.',
      'Trailers up to 250 kg unloaded.',
    ],
  },
  P2: { name: 'Green P (P2)', capKmh: 100, phoneBan: true, bannedAreas: [], conditions: ['No high-performance vehicles.'] },
  full: { name: 'Full', phoneBan: false, bannedAreas: [], conditions: [] },
};

/** The speed to plan with: the lower of the posted limit and the licence cap. */
export const licenceSpeedKmh = (postedKmh: number, licence: LicenceId): number =>
  Math.min(postedKmh, NSW_LICENCES[licence].capKmh ?? Infinity);

export interface LicenceTrip {
  /** Sydney clock time of leaving, minutes after midnight. */
  departMin: number;
  durationMin: number;
  /** Undefined when not stated: the reminder is then shown, since it cannot be ruled out. */
  driverAge?: number;
  passengersUnder21?: number;
}

/** Whether any part of the trip falls between 11 pm and 5 am. */
function atNight(departMin: number, durationMin: number): boolean {
  const start = ((departMin % 1440) + 1440) % 1440;
  return start >= 23 * 60 || start < 5 * 60 || start + durationMin > 23 * 60;
}

/** Reminders for this trip. They never change the route. */
export function licenceReminders(licence: LicenceId, trip: LicenceTrip): string[] {
  const out = [...NSW_LICENCES[licence].conditions];
  const under25 = trip.driverAge === undefined || trip.driverAge < 25;
  const tooMany = trip.passengersUnder21 === undefined || trip.passengersUnder21 > 1;
  if (licence === 'P1' && under25 && tooMany && atNight(trip.departMin, trip.durationMin)) {
    out.unshift('Between 11 pm and 5 am, under 25s on red Ps may carry only one passenger under 21 (some exemptions).');
  }
  if (NSW_LICENCES[licence].phoneBan) out.push('No phone use while driving, hands-free and speaker included.');
  return out;
}

/** Shown before driving mode starts on an L or P profile (Q8, owner). Wording proposed, not read by a lawyer. */
export function licenceDisclaimer(licence: LicenceId): string | undefined {
  if (licence === 'full') return undefined;
  return 'While you are on L or P plates, this app must not be used by the driver, only by a passenger. The app, its developers and maintainers accept no responsibility or liability for any consequence of improper use.';
}
