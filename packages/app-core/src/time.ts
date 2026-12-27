/** Planner times are seconds since local midnight and may pass 86400 after midnight. */
const pad = (n: number): string => String(n).padStart(2, '0');

export function formatClock(seconds: number): string {
  const m = ((Math.round(seconds / 60) % 1440) + 1440) % 1440;
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}${seconds >= 86400 ? ' +1' : ''}`;
}
export function formatDuration(seconds: number): string {
  const m = Math.max(0, Math.round(seconds / 60));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${pad(m % 60)} min`;
}
export function formatRange(lowSec: number, highSec: number): string {
  const lo = Math.round(lowSec / 60);
  const hi = Math.round(highSec / 60);
  return lo === hi ? `${lo} min` : `${lo} to ${hi} min`;
}
export function parseClock(text: string): number {
  const [h, m] = text.split(':').map(Number);
  return (h ?? 0) * 3600 + (m ?? 0) * 60;
}
/** Current Sydney date (YYYY-MM-DD) and time (HH:MM, rounded up to 5 min), whatever the device time zone. */
export function sydneyNow(now: Date = new Date()): { date: string; time: string } {
  const p: Record<string, string> = {};
  for (const part of new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Australia/Sydney', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(now)) p[part.type] = part.value;
  const hour = p.hour === '24' ? '00' : p.hour;
  const mins = Math.ceil(parseClock(`${hour}:${p.minute}`) / 300) * 5;
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${pad(Math.floor(mins / 60) % 24)}:${pad(mins % 60)}` };
}

/**
 * The planner's clock for a journey planned on `planDate` (YYYY-MM-DD or YYYYMMDD): seconds since Sydney midnight of that
 * date, counted past 86400 after midnight. This is the clock `trackJourney` expects. Whole seconds, whatever the device
 * time zone. Returns undefined when `planDate` is not a valid date.
 */
export function serviceClockSec(planDate: string, now: Date = new Date()): number | undefined {
  const m = /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(planDate);
  if (!m) return undefined;
  const p: Record<string, string> = {};
  for (const part of new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Australia/Sydney', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).formatToParts(now)) p[part.type] = part.value;
  const hour = Number(p.hour === '24' ? '0' : p.hour);
  const sinceMidnight = hour * 3600 + Number(p.minute) * 60 + Number(p.second);
  // Whole days between the plan date and Sydney's today, using UTC dates so daylight saving cannot shift the count.
  const days = Math.round((Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day)) - Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) / 86_400_000);
  return days * 86400 + sinceMidnight;
}
