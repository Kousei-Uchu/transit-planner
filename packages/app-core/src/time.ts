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
