import type { ServiceCalendar } from './types';

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Converts 'YYYY-MM-DD' to a YYYYMMDD integer for cheap comparisons. */
export function dateKey(iso: string): number {
  const match = ISO_DATE.exec(iso);
  if (!match) throw new Error(`Invalid date "${iso}", expected YYYY-MM-DD`);
  return Number(match[1]) * 10_000 + Number(match[2]) * 100 + Number(match[3]);
}

/** Day of week for a calendar date. 0 = Sunday ... 6 = Saturday. Timezone independent. */
export function weekdayOf(iso: string): number {
  const match = ISO_DATE.exec(iso);
  if (!match) throw new Error(`Invalid date "${iso}", expected YYYY-MM-DD`);
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))).getUTCDay();
}

/** The calendar date `days` after (or before, when negative) `iso`, as YYYY-MM-DD. Timezone independent. */
export function addDays(iso: string, days: number): string {
  const match = ISO_DATE.exec(iso);
  if (!match) throw new Error(`Invalid date "${iso}", expected YYYY-MM-DD`);
  const moved = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + days));
  const pad = (n: number, width: number): string => String(n).padStart(width, '0');
  return `${pad(moved.getUTCFullYear(), 4)}-${pad(moved.getUTCMonth() + 1, 2)}-${pad(moved.getUTCDate(), 2)}`;
}

/**
 * Returns one flag per service: 1 if it runs on `iso`, otherwise 0.
 * Exceptions win over the weekly pattern, matching GTFS calendar_dates rules
 * (removed beats the weekly pattern, added beats everything).
 */
export function activeServiceFlags(services: readonly ServiceCalendar[], iso: string): Uint8Array {
  const key = dateKey(iso);
  const weekday = weekdayOf(iso);
  const flags = new Uint8Array(services.length);

  services.forEach((service, index) => {
    let runs = service.weekdays[weekday] && key >= service.startDate && key <= service.endDate;
    if (service.removed.includes(key)) runs = false;
    if (service.added.includes(key)) runs = true;
    flags[index] = runs ? 1 : 0;
  });

  return flags;
}
